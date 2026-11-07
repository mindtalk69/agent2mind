import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { saveAaKey, aaKeyInfo, removeAaKey, maskKey } from '../src/keys.mjs';

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-keys-'));
  const home = path.join(root, 'home');
  const stateDir = path.join(home, '.config', 'agent2mind');
  fs.mkdirSync(path.join(home, '.hermes'), { recursive: true });
  fs.mkdirSync(stateDir, { recursive: true });
  fs.writeFileSync(path.join(home, '.hermes', '.env'), 'OTHER=keep\nAA_API_KEY=old-key-value\n', { mode: 0o600 });
  fs.writeFileSync(path.join(home, '.hermes', 'config.yaml'), 'mcp_servers:\n  artificial-analysis:\n    url: https://mcp.artificialanalysis.ai/mcp\n');
  return { root, home, stateDir };
}

test('AA key is stored mode 600 and synced into the Hermes profile', () => {
  const { root, home, stateDir } = fixture();
  const key = 'AA-test-1234567890abcdef';
  const saved = saveAaKey(key, { home, stateDir });
  const file = path.join(stateDir, 'aa.key');
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(fs.readFileSync(file, 'utf8').trim(), key);
  assert.equal(saved.sync.changed, true);
  assert.equal(fs.statSync(saved.sync.file).mode & 0o777, 0o600);
  const env = fs.readFileSync(path.join(home, '.hermes', '.env'), 'utf8');
  assert.match(env, /OTHER=keep/);
  assert.match(env, new RegExp('AA_API_KEY=' + key));
  assert.doesNotMatch(env, /old-key-value/);
  const info = aaKeyInfo({ home, stateDir, env: {} });
  assert.equal(info.found, true);
  assert.equal(info.configHasAA, true);
  assert.equal(info.masked, maskKey(key));
  assert.notEqual(info.masked, key);
  fs.rmSync(root, { recursive: true, force: true });
});

test('removing the key removes both the vault entry and the Hermes env line', () => {
  const { root, home, stateDir } = fixture();
  saveAaKey('AA-remove-1234567890', { home, stateDir });
  removeAaKey({ home, stateDir });
  assert.equal(fs.existsSync(path.join(stateDir, 'aa.key')), false);
  const env = fs.readFileSync(path.join(home, '.hermes', '.env'), 'utf8');
  assert.doesNotMatch(env, /AA_API_KEY=/);
  assert.match(env, /OTHER=keep/);
  assert.equal(aaKeyInfo({ home, stateDir, env: {} }).found, false);
  fs.rmSync(root, { recursive: true, force: true });
});

test('a malformed key is refused before any write', () => {
  const { root, home, stateDir } = fixture();
  assert.throws(() => saveAaKey('bad key with spaces', { home, stateDir }), /does not look like/);
  assert.equal(fs.existsSync(path.join(stateDir, 'aa.key')), false);
  fs.rmSync(root, { recursive: true, force: true });
});
