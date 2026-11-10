import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { CLINE_BRANCH, KIMI_BRANCH, PATH_MARK, patchClineDispatcher, patchKimiDispatcher } from '../src/dispatch-patch.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const CLI = path.join(ROOT, 'tools', 'patch-dispatcher.mjs');

// The shape of the shared dispatcher: a run_agent() case and the cmd_run()
// whitelist. Kept as a fixture so the transform is tested without root access.
const FIXTURE = [
  '#!/usr/bin/env bash',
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
  '  case $agent in codex|opencode|goose) ;; *) die "unknown agent \'$agent\'";; esac',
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
