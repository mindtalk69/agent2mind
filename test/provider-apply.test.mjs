import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { plan, apply, verify } from '../src/provider-apply.mjs';
import { providerEnvExports } from '../src/provider-registry.mjs';
import { providerKeyFile } from '../src/provider-vault.mjs';

function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'provider-apply-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const file = path.join(home, 'providers.json');
  const target = { id: 'local', home, account: os.userInfo().username, appliesItself: true,
    providersPath: file, statePath: path.join(home, 'state') };
  fs.writeFileSync(file, JSON.stringify({ providers: [{ id: 'test-provider', kind: 'custom-openai', endpoint: 'http://127.0.0.1:1/v1' }],
    models: [{ id: 'model', providerId: 'test-provider', deployment: 'model', wireApi: 'responses' }],
    bindings: [{ agent: 'codex', target: 'local', mode: 'provider', providerId: 'test-provider', modelId: 'model' }] }));
  return { home, file, target, options: { targets: [target], agents: ['codex'], file } };
}

const snapshot = (dir) => fs.readdirSync(dir, { recursive: true }).sort().map((name) => {
  const file = path.join(dir, name);
  const stat = fs.statSync(file);
  return [name, stat.mode, stat.isFile() ? fs.readFileSync(file, 'hex') : null];
});

test('planning is read-only; apply backs up actual existing contents with mode 600', (t) => {
  const f = fixture(t);
  const initial = plan(f.options);
  const file = initial.targets[0].changes[0].file;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'old content');
  const before = snapshot(f.home);
  const preview = plan(f.options);
  assert.deepEqual(snapshot(f.home), before);
  assert.equal(preview.findings.length, 0);
  assert.equal(apply(preview).written.length, 0);
  const result = apply(preview, { yes: true });
  assert.equal(result.errors.length, 0);
  assert.equal(result.written.length, 1);
  assert.equal(result.written[0].backup, result.backups[0]);
  assert.equal(fs.readFileSync(result.backups[0], 'utf8'), 'old content');
  assert.equal(fs.statSync(result.backups[0]).mode & 0o777, 0o600);
});

test('foreign and non-self-applying targets stay pending even with force', (t) => {
  const f = fixture(t);
  for (const target of [{ ...f.target, account: f.target.account + '-other' }, { ...f.target, appliesItself: false }]) {
    const before = snapshot(f.home);
    const preview = plan({ ...f.options, targets: [target] });
    assert.equal(preview.pending.length, 1);
    const result = apply(preview, { yes: true, force: true });
    assert.equal(result.pending.length, 1);
    assert.equal(result.written.length, 0);
    assert.deepEqual(snapshot(f.home), before);
  }
});

test('pre-change digest refuses drift, while force backs up the drifted content', (t) => {
  const f = fixture(t);
  const preview = plan(f.options);
  const file = preview.targets[0].changes[0].file;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'external edit');
  const refused = apply(preview, { yes: true });
  assert.equal(refused.refused.length, 1);
  assert.equal(fs.readFileSync(file, 'utf8'), 'external edit');
  const forced = apply(preview, { yes: true, force: true });
  assert.equal(forced.written.length, 1);
  assert.equal(fs.readFileSync(forced.backups[0], 'utf8'), 'external edit');
});

test('unmanaged adapter reason survives JSON serialization', (t) => {
  const f = fixture(t);
  const registry = JSON.parse(fs.readFileSync(f.file));
  registry.bindings[0].agent = 'qwen';
  fs.writeFileSync(f.file, JSON.stringify(registry));
  const result = JSON.parse(JSON.stringify(plan({ ...f.options, agents: ['qwen'] })));
  assert.match(result.targets[0].skipped[0].reason, /app-managed/);
  assert.equal(result.targets[0].changes.length, 0);
});

test('planning a dsh→deepseek binding writes no file change; the env-only adapter is skipped', (t) => {
  const f = fixture(t);
  const registry = JSON.parse(fs.readFileSync(f.file));
  registry.providers[0] = { id: 'deepseek-main', kind: 'deepseek', endpoint: '', models: [], auth: { mode: 'api-key', envKey: 'DEEPSEEK_API_KEY' } };
  registry.models[0] = { id: 'model', providerId: 'deepseek-main', deployment: 'deepseek-v4-pro', wireApi: 'chat' };
  registry.bindings[0] = { agent: 'dsh', target: 'local', mode: 'provider', providerId: 'deepseek-main', modelId: 'model' };
  fs.writeFileSync(f.file, JSON.stringify(registry));
  const result = JSON.parse(JSON.stringify(plan({ ...f.options, agents: ['dsh'] })));
  assert.equal(result.targets[0].changes.length, 0);
  assert.match(result.targets[0].skipped[0].reason, /app-managed/);
});

test('a dsh→deepseek binding renders env.sh exports that reference the vault, never the key', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'provider-dsh-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'providers.json');
  const stateDir = path.join(dir, 'state');
  const strategy = { agents: [{ id: 'dsh', enabled: true, model: 'deepseek-v4-pro', provider: 'deepseek-main', providerFallback: [], providerModels: {} }] };
  const keyFile = providerKeyFile('deepseek-main', { stateDir });
  fs.mkdirSync(path.dirname(keyFile), { recursive: true });
  fs.writeFileSync(keyFile, 'sentinel-deepseek-key-value\n');
  // Without an endpoint: only the key line, referencing the vault file.
  fs.writeFileSync(file, JSON.stringify({ version: 1, providers: [{ id: 'deepseek-main', kind: 'deepseek', endpoint: '', models: [{ id: 'deepseek-v4-pro' }], auth: { mode: 'api-key', envKey: 'DEEPSEEK_API_KEY' } }] }));
  let lines = providerEnvExports(strategy, { file, stateDir });
  let text = lines.join('\n');
  assert.ok(lines.some((l) => /^export DEEPSEEK_API_KEY="\$\(cat ".*providers\/deepseek-main\.key" 2>\/dev\/null\)"$/.test(l)), text);
  assert.ok(!lines.some((l) => l.startsWith('export DEEPSEEK_BASE_URL=')), 'no endpoint set -> dsh keeps its built-in endpoint');
  assert.ok(!text.includes('sentinel-deepseek-key-value'), 'the key value never appears in the rendered text');
  // With an endpoint: the override line appears next to the key line.
  fs.writeFileSync(file, JSON.stringify({ version: 1, providers: [{ id: 'deepseek-main', kind: 'deepseek', endpoint: 'https://api.deepseek.com', models: [{ id: 'deepseek-v4-pro' }], auth: { mode: 'api-key', envKey: 'DEEPSEEK_API_KEY' } }] }));
  lines = providerEnvExports(strategy, { file, stateDir });
  text = lines.join('\n');
  assert.ok(lines.some((l) => /^export DEEPSEEK_API_KEY="\$\(cat ".*providers\/deepseek-main\.key" 2>\/dev\/null\)"$/.test(l)), text);
  assert.equal(lines.filter((l) => /^export DEEPSEEK_BASE_URL=/.test(l)).length, 1, text);
  assert.ok(!text.includes('sentinel-deepseek-key-value'), 'the key value never appears in the rendered text');
});

test('verification reports missing credentials and unreachable endpoints honestly', async (t) => {
  const f = fixture(t);
  assert.equal((await verify('codex', f.target, { env: {} })).error, 'missing credential');
  fs.mkdirSync(path.join(f.target.statePath, 'providers'), { recursive: true });
  fs.writeFileSync(path.join(f.target.statePath, 'providers', 'test-provider.key'), 'test-key');
  const result = await verify('codex', f.target, { env: {},
    fetchImpl: async () => { throw new Error('offline'); } });
  assert.equal(result.ok, false);
  assert.equal(result.error, 'api_unreachable');
});
