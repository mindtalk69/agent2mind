// T31: env.sh supplies *_FLAGS as defaults so a project's lane pin passed by agent-project wins.
// Found 2026-11-28: agent-dispatch sources env.sh on every run, and plain `export X="value"` replaced the
// per-project flags (copilot ran Auto instead of mai-code-2, codex gpt-6.1 instead of 6.2, agy Flash
// instead of Hydrogen).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { envFileContent, validateStrategy } from '../src/strategy.mjs';

const strategy = { agents: [
  { id: 'copilot', enabled: true, model: 'fusion', modelFlag: '--model', baseFlags: '' },
  { id: 'codex', enabled: true, model: 'gpt-6.1-sol', modelFlag: '--model', baseFlags: '--approve-for-me' }
] };

test('env.sh writes every flag variable as a default', () => {
  const out = envFileContent(strategy);
  assert.match(out, /^export COPILOT_FLAGS="\$\{COPILOT_FLAGS---model fusion\}"$/m);
  assert.match(out, /^export CODEX_FLAGS="\$\{CODEX_FLAGS---approve-for-me --model gpt-6\.1-sol\}"$/m);
});

test('sourcing env.sh keeps an explicitly passed value and fills in the default otherwise', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-env-'));
  const file = path.join(dir, 'env.sh');
  fs.writeFileSync(file, envFileContent(strategy) + '\n');
  const sh = (env) => spawnSync('bash', ['-c', `. "${file}"; printf '%s|%s' "$COPILOT_FLAGS" "$CODEX_FLAGS"`], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: dir, ...env } }).stdout;
  assert.equal(sh({}), '--model fusion|--approve-for-me --model gpt-6.1-sol', 'defaults when nothing is passed');
  assert.equal(sh({ COPILOT_FLAGS: '--model mai-code-2', CODEX_FLAGS: '--approve-for-me --model gpt-6.2-sol' }),
    '--model mai-code-2|--approve-for-me --model gpt-6.2-sol', 'the project pin passed by agent-project wins');
  assert.equal(sh({ COPILOT_FLAGS: '' }).split('|')[0], '', 'an explicitly empty value wins too (lane with no flags -> dispatcher default)');
});

test('readEnvFlags reads the configured value from the default form and from the old form', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-home-'));
  const state = path.join(home, 'state');
  fs.mkdirSync(state, { recursive: true });
  fs.writeFileSync(path.join(state, 'env.sh'), 'export COPILOT_FLAGS="${COPILOT_FLAGS---model fusion}"\nexport CODEX_FLAGS="${CODEX_FLAGS:---approve-for-me}"\nexport PI_FLAGS="--model old-form"\n');
  const r = spawnSync(process.execPath, ['--input-type=module', '-e',
    'import { readEnvFlags } from "' + path.resolve('src/scan.mjs') + '"; const f = readEnvFlags(); console.log(JSON.stringify({ c: f.COPILOT_FLAGS && f.COPILOT_FLAGS.value, x: f.CODEX_FLAGS && f.CODEX_FLAGS.value, p: f.PI_FLAGS && f.PI_FLAGS.value }));'],
    { encoding: 'utf8', env: { ...process.env, HOME: home, AGENT2MIND_AGENT_HOME: home, AGENT2MIND_STATE: state } });
  assert.deepEqual(JSON.parse(r.stdout.trim().split('\n').pop()), { c: '--model fusion', x: '--approve-for-me', p: '--model old-form' }, r.stderr);
});

// env.sh is sourced as shell code, so a flag or model with `$`, a backtick, `"` or `\` must never reach it.
test('shell metacharacters in flags or models are rejected on save and left out of env.sh', () => {
  const bad = { agents: [
    { id: 'copilot', enabled: true, model: 'fusion', modelFlag: '--model', extraFlags: '--x $(touch /tmp/a2m-pwned)' },
    { id: 'codex', enabled: true, model: 'gpt`id`', modelFlag: '--model' },
    { id: 'qwen', enabled: true, model: 'q', modelFlag: '--model', baseFlags: '--a "b"', providerModels: { azure: 'm\\x' } }
  ] };
  const errors = validateStrategy(bad);
  assert.ok(errors.some((e) => e.startsWith('copilot: extraFlags')), errors.join('; '));
  assert.ok(errors.some((e) => e.startsWith('codex: model')), errors.join('; '));
  assert.ok(errors.some((e) => e.startsWith('qwen: baseFlags')), errors.join('; '));
  assert.ok(errors.some((e) => e.startsWith('qwen: azure model')), errors.join('; '));
  assert.deepEqual(validateStrategy(strategy), [], 'normal flags still pass');

  const out = envFileContent(bad);
  for (const v of ['COPILOT_FLAGS', 'CODEX_FLAGS', 'QWEN_FLAGS']) {
    assert.doesNotMatch(out, new RegExp(`^export ${v}=`, 'm'));
    assert.match(out, new RegExp(`^# ${v} left out: `, 'm'));
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-env-'));
  const file = path.join(dir, 'env.sh');
  fs.writeFileSync(file, out);
  const r = spawnSync('bash', ['-c', `. "${file}"; printf ok`], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: dir } });
  assert.equal(r.stdout, 'ok', r.stderr);
  assert.equal(fs.existsSync('/tmp/a2m-pwned'), false);
  fs.rmSync(dir, { recursive: true, force: true });
});
