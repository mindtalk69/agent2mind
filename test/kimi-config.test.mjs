import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { readKimiConfig } from '../src/scan.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const SCAN_URL = pathToFileURL(path.join(ROOT, 'src', 'scan.mjs')).href;

function homeWith({ config = null, flags = null } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-kimi-'));
  const state = path.join(home, '.config', 'agent2mind');
  fs.mkdirSync(path.join(home, '.kimi-code'), { recursive: true });
  fs.mkdirSync(state, { recursive: true });
  if (config != null) fs.writeFileSync(path.join(home, '.kimi-code', 'config.toml'), config);
  if (flags != null) fs.writeFileSync(path.join(state, 'env.sh'), `export KIMI_FLAGS="${flags}"\n`);
  return { home, state, configFile: path.join(home, '.kimi-code', 'config.toml') };
}

function kimiModel(home, state) {
  const code = `import { scanAgents } from ${JSON.stringify(SCAN_URL)};`
    + `const k = scanAgents().find((a) => a.id === 'kimi');`
    + `console.log(JSON.stringify({ value: k.model.value, source: k.model.source, configFile: k.configFile, advertised: k.advertised }));`;
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', code], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, HOME: home, AGENT2MIND_AGENT_HOME: home, AGENT2MIND_STATE: state }
  });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout.trim().split('\n').pop());
}

test('readKimiConfig reads the default_model the CLI names in its own error', () => {
  const { configFile } = homeWith({ config: '# login writes this\ndefault_model = "kimi-k3.1-pro"\n' });
  const cfg = readKimiConfig(configFile);
  assert.equal(cfg.present, true);
  assert.equal(cfg.model, 'kimi-k3.1-pro');
});

test('a comment-only config has no model and a missing file is absent', () => {
  const { configFile, home } = homeWith({ config: '# Login will populate managed entries.\n' });
  assert.deepEqual(readKimiConfig(configFile), { file: configFile, present: true, model: null });
  const missing = readKimiConfig(path.join(home, 'nope.toml'));
  assert.equal(missing.present, false);
  assert.equal(missing.model, null);
});

test('scan reports the config model as current when no flag overrides it', () => {
  const { home, state } = homeWith({ config: 'default_model = "kimi-k3.1-pro"\n' });
  const seen = kimiModel(home, state);
  assert.equal(seen.value, 'kimi-k3.1-pro');
  assert.equal(seen.source, '~/.kimi-code/config.toml');
  assert.ok(seen.advertised.includes('kimi-k3.1-pro'), 'the configured model is advertised evidence');
});

test('an explicit KIMI_FLAGS --model wins over the config default', () => {
  const { home, state } = homeWith({
    config: 'default_model = "kimi-k3.1-pro"\n',
    flags: '--model kimi-flagged'
  });
  const seen = kimiModel(home, state);
  assert.equal(seen.value, 'kimi-flagged');
  assert.notEqual(seen.source, '~/.kimi-code/config.toml');
});
