import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { CLINE_BRANCH, KIMI_BRANCH, PATH_MARK, patchClineDispatcher, patchGenericDispatcher, patchKimiDispatcher } from '../src/dispatch-patch.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const CLI = path.join(ROOT, 'tools', 'patch-dispatcher.mjs');
const SHARED_DISPATCH = '/usr/local/bin/agent-dispatch';

// The shared dispatcher's run_agent() case and cmd_run() whitelist and child launch.
// Kept as a fixture so the transform is tested without the installed script.
const FIXTURE = [
  '#!/usr/bin/env bash',
  'die()  { echo "agent-dispatch: $*" >&2; exit 1; }',
  'need() { command -v "$1" >/dev/null 2>&1 || die "\'$1\' not found in PATH"; }',
  '# shellcheck disable=SC2086  # *_FLAGS are intentionally word-split',
  'run_agent() {',
  '  local agent=$1 prompt=$2',
  '  case $agent in',
  '    codex)    need codex;    codex exec ${CODEX_FLAGS:---approve-for-me} "$prompt" ;;',
  '    goose)    need goose;    goose run ${GOOSE_FLAGS:-} -t "$prompt" ;;',
  '    *) die "unknown agent \'$agent\' (codex|opencode|goose)" ;;',
  '  esac',
  '}',
  '',
  'cmd_run() {',
  '  local agent=$1 prompt=$2 tmo=30s',
  '  case $agent in codex|opencode|goose) ;; *) die "unknown agent \'$agent\'";; esac',
  '  export -f run_agent need die',
  '  local rc=0',
  '  timeout -k 30s "$tmo" bash -c \'run_agent "$@"\' _ "$agent" "$prompt" >> .agent.log 2>&1 < /dev/null || rc=$?',
  '  return "$rc"',
  '}',
  ''
].join('\n');

test('the kimi branch is inserted after goose and extends the cmd_run whitelist', () => {
  const out = patchKimiDispatcher(FIXTURE);
  assert.equal(out.changed, true);
  assert.equal(out.already, false);
  const lines = out.text.split('\n');
  assert.equal(lines.length, FIXTURE.split('\n').length + 1);
  const gooseAt = lines.findIndex((l) => /^\s*goose\)/.test(l));
  assert.match(lines[gooseAt + 1], /^\s*kimi\)\s+need kimi;/);
  assert.equal(lines[gooseAt + 1], KIMI_BRANCH);
  assert.match(lines[gooseAt + 1], /KIMI_FLAGS:---auto/);
  assert.match(lines[gooseAt + 1], /-p "\$prompt"/);
  assert.match(lines[gooseAt + 1], /<\/dev\/null/);
  assert.match(out.text, /case \$agent in codex\|opencode\|goose\|kimi\)/);
  assert.match(out.text, /codex\|opencode\|goose\|kimi\)"/);
});

test('patching twice is a no-op, so a re-run cannot duplicate the branch', () => {
  const first = patchKimiDispatcher(FIXTURE);
  const second = patchKimiDispatcher(first.text);
  assert.equal(second.changed, false);
  assert.equal(second.already, true);
  assert.equal(second.text, first.text);
});

test('the cline branch lands after kimi and extends the same whitelist', () => {
  const withKimi = patchKimiDispatcher(FIXTURE).text;
  const out = patchClineDispatcher(withKimi);
  assert.equal(out.changed, true);
  const lines = out.text.split('\n');
  const kimiAt = lines.findIndex((l) => /^\s*kimi\)/.test(l));
  assert.match(lines[kimiAt + 1], /^\s*cline\)\s+need cline;/);
  assert.equal(lines[kimiAt + 1], CLINE_BRANCH);
  assert.match(out.text, /codex\|opencode\|goose\|kimi\|cline\)/);
  const again = patchClineDispatcher(out.text);
  assert.equal(again.changed, false);
  assert.equal(again.already, true);
  assert.equal(again.text, out.text);
});

test('--path prepends the shared CLI dir in the copy only, once', () => {
  const out = patchKimiDispatcher(FIXTURE, { pathPrepend: '/repo/.agents/bin/' });
  const lines = out.text.split('\n');
  assert.equal(lines[0], '#!/usr/bin/env bash', 'shebang stays first');
  assert.equal(lines[1], PATH_MARK);
  assert.equal(lines[2], 'export PATH="/repo/.agents/bin:$PATH"');
  assert.equal(out.pathLine, 'export PATH="/repo/.agents/bin:$PATH"');
  const again = patchKimiDispatcher(out.text, { pathPrepend: '/repo/.agents/bin' });
  assert.equal(again.changed, false);
  assert.equal(again.already, true);
  // A different directory is not silently swapped in; regenerate the copy instead.
  const other = patchKimiDispatcher(out.text, { pathPrepend: '/elsewhere' });
  assert.equal(other.changed, false);
  assert.equal(other.text, out.text);
  assert.throws(() => patchKimiDispatcher(FIXTURE, { pathPrepend: '/bad"\npath' }), /cannot contain/);
});

test('a dispatcher without the expected anchors fails loudly instead of half-patching', () => {
  assert.throws(() => patchKimiDispatcher(''), /empty/);
  assert.throws(() => patchKimiDispatcher('run_agent() {\n  case $agent in\n  esac\n}\n'), /goose/);
  assert.throws(
    () => patchKimiDispatcher('run_agent() {\n    goose) need goose ;;\n}\n'),
    /fallback/
  );
  const noWhitelist = FIXTURE.replace(/  case \$agent in codex\|opencode\|goose\).*\n/, '');
  assert.throws(() => patchKimiDispatcher(noWhitelist), /whitelist/);
});

test('the CLI writes a private copy, refuses the shared dispatcher, and reports --check', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-dispatch-'));
  const source = path.join(dir, 'agent-dispatch');
  fs.writeFileSync(source, FIXTURE, { mode: 0o755 });

  const refused = spawnSync(process.execPath, [CLI, '--source', source, '--out', '/usr/local/bin/agent-dispatch'], { encoding: 'utf8' });
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /refusing to write the shared root-owned dispatcher/);

  const needs = spawnSync(process.execPath, [CLI, '--source', source, '--check'], { encoding: 'utf8' });
  assert.equal(needs.status, 1);
  assert.match(needs.stdout, /needs a kimi\) branch/);

  const out = path.join(dir, 'agent-dispatch.kimi');
  const wrote = spawnSync(process.execPath, [CLI, '--source', source, '--out', out], { encoding: 'utf8' });
  assert.equal(wrote.status, 0, wrote.stderr);
  assert.equal(fs.statSync(out).mode & 0o111, 0o111);
  assert.match(fs.readFileSync(out, 'utf8'), /^\s*kimi\)/m);

  const already = spawnSync(process.execPath, [CLI, '--source', out, '--check'], { encoding: 'utf8' });
  assert.equal(already.status, 0);
  assert.match(already.stdout, /already has a kimi\) branch/);

  const withPath = path.join(dir, 'agent-dispatch.kimi-path');
  const pathed = spawnSync(process.execPath, [CLI, '--source', source, '--out', withPath, '--path', '/repo/.agents/bin'], { encoding: 'utf8' });
  assert.equal(pathed.status, 0, pathed.stderr);
  assert.match(fs.readFileSync(withPath, 'utf8'), /export PATH="\/repo\/\.agents\/bin:\$PATH"/);
});

test('the generic CLI writes a private copy and detects the template helper', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-dispatch-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const source = path.join(dir, 'agent-dispatch');
  const out = path.join(dir, 'agent-dispatch.generic');
  fs.writeFileSync(source, FIXTURE);
  const cli = (...args) => spawnSync(process.execPath, [CLI, '--agent', 'generic', ...args], { encoding: 'utf8' });

  const needs = cli('--source', source, '--check');
  assert.equal(needs.status, 1, needs.stderr);
  assert.match(needs.stdout, /needs the generic run-template branch/);

  const refused = cli('--source', source, '--out', SHARED_DISPATCH);
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /refusing to write the shared root-owned dispatcher/);
  if (fs.existsSync(SHARED_DISPATCH)) {
    const alias = path.join(dir, 'shared-dispatch');
    fs.symlinkSync(SHARED_DISPATCH, alias);
    const refusedAlias = cli('--source', source, '--out', alias);
    assert.equal(refusedAlias.status, 2);
    assert.match(refusedAlias.stderr, /refusing to write the shared root-owned dispatcher/);
  }

  const wrote = cli('--source', source, '--out', out);
  assert.equal(wrote.status, 0, wrote.stderr);
  assert.equal(fs.statSync(out).mode & 0o111, 0o111);
  assert.equal(fs.readFileSync(source, 'utf8'), FIXTURE);

  const already = cli('--source', out, '--check');
  assert.equal(already.status, 0, already.stderr);
  assert.match(already.stdout, /has the generic run-template branch/);
});

test('the generic patch preserves the installed dispatcher branches and is idempotent', (t) => {
  if (!fs.existsSync(SHARED_DISPATCH)) return t.skip(`no installed dispatcher at ${SHARED_DISPATCH}`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-dispatch-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const source = fs.readFileSync(SHARED_DISPATCH, 'utf8');
  const patched = patchGenericDispatcher(source);
  assert.equal(patched.already, /^run_template\(\) \{/m.test(source));
  assert.deepEqual(patchGenericDispatcher(patched.text), { text: patched.text, already: true });

  const codex = /^    codex\).*$/m;
  assert.match(source, codex);
  assert.equal(patched.text.match(codex)[0], source.match(codex)[0]);
  const explicitAgents = /^  case \$agent in codex\|opencode[^)]*\) ;;/m;
  assert.match(source, explicitAgents);
  assert.equal(patched.text.match(explicitAgents)[0], source.match(explicitAgents)[0]);
  assert.match(patched.text, /\*\) \[\[ -n \$\(run_template "\$agent"\) \]\] \|\| die "unknown agent '\$agent'";; esac$/m);
  assert.match(patched.text, /^# shellcheck disable=SC2086[^\n]*\nrun_agent\(\) \{/m);

  const copy = path.join(dir, 'agent-dispatch');
  fs.writeFileSync(copy, patched.text);
  const syntax = spawnSync('bash', ['-n', copy], { encoding: 'utf8' });
  assert.ifError(syntax.error);
  assert.equal(syntax.status, 0, syntax.stderr);
});

test('the generic patch throws when any required dispatcher anchor is missing', () => {
  assert.throws(() => patchGenericDispatcher(FIXTURE.replace('run_agent()', 'other_agent()')), /run_agent/);
  assert.throws(() => patchGenericDispatcher(FIXTURE.replace(/^    \*\) die .*\n/m, '')), /run_agent.*fallback/);
  assert.throws(() => patchGenericDispatcher(FIXTURE.replace(/^  case \$agent in codex.*\n/m, '')), /cmd_run.*whitelist/);
  assert.throws(() => patchGenericDispatcher(FIXTURE.replace('export -f run_agent need die', 'export -f run_agent need die other')), /export -f/);
});

test('the generic patch also repairs copies generated by the previous patch', () => {
  const { text } = patchGenericDispatcher(FIXTURE);
  const previous = text.replace('export -f run_agent need die run_template', 'export -f run_agent need die')
    .replace('       local -; set -f\n', '');
  assert.notEqual(previous, text);
  assert.deepEqual(patchGenericDispatcher(previous), { text, already: false });
  assert.deepEqual(patchGenericDispatcher(text), { text, already: true });
});

test('the generic template runs in the cmd_run child shell', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-dispatch-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { text } = patchGenericDispatcher(FIXTURE);
  const copy = path.join(dir, 'agent-dispatch');
  const log = path.join(dir, '.agent.log');
  fs.writeFileSync(copy, text + '\ncmd_run "$@"\n');
  fs.writeFileSync(path.join(dir, 'example.txt'), '');

  const run = (template, flags, expected) => {
    fs.writeFileSync(log, '');
    const result = spawnSync('bash', [copy, 'fooagent', 'hi'], {
      cwd: dir,
      env: { PATH: process.env.PATH, A2M_RUN_FOOAGENT: template, FOOAGENT_FLAGS: flags },
      encoding: 'utf8'
    });
    assert.ifError(result.error);
    const output = fs.readFileSync(log, 'utf8');
    assert.equal(result.status, 0, output || result.stderr);
    assert.equal(output, expected);
  };

  run('echo run', '--model m', 'run --model m hi\n');
  run('echo *', '', '* hi\n');
  run('echo run', '*.txt', 'run *.txt hi\n');
});

test('the generic run_agent fallback word-splits templates without evaluating them', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-dispatch-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { text } = patchGenericDispatcher(FIXTURE);
  const script = [
    'set -euo pipefail',
    'die() { echo "die: $*" >&2; exit 1; }',
    'need() { command -v "$1" >/dev/null || die "need $1"; }',
    text.match(/^run_template\(\) \{[\s\S]*?^}/m)[0],
    text.match(/^run_agent\(\) \{[\s\S]*?^}/m)[0],
    'run_agent "$1" "hi"',
    '[[ $- != *f* ]]'
  ].join('\n');
  const run = (agent, env = {}) => {
    const result = spawnSync('bash', ['-c', script, 'bash', agent], {
      cwd: dir, env: { PATH: process.env.PATH, ...env }, encoding: 'utf8'
    });
    assert.ifError(result.error);
    return result;
  };

  const known = run('fooagent', { A2M_RUN_FOOAGENT: 'echo run', FOOAGENT_FLAGS: '--model m' });
  assert.equal(known.status, 0, known.stderr);
  assert.equal(known.stdout, 'run --model m hi\n');

  const marker = path.join(dir, 'pwned');
  const command = '$(touch ' + marker + ')';
  const literal = run('xx', { A2M_RUN_XX: 'echo ' + command });
  assert.equal(literal.status, 0, literal.stderr);
  assert.equal(literal.stdout, command + ' hi\n');
  assert.equal(fs.existsSync(marker), false);

  for (const [id, env] of [['fooagent', {}], ['Bad;id', {}], ['x', { A2M_RUN_X: 'echo run' }]]) {
    const unknown = run(id, env);
    assert.equal(unknown.status, 1, unknown.stderr);
    assert.match(unknown.stderr, /unknown agent/);
  }
});
