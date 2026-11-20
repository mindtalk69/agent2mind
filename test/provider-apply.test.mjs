import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { plan, apply, verify } from '../src/provider-apply.mjs';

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
