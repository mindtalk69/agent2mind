import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { validateRoleConfig, testRoleConnection } from '../src/role-validate.mjs';

const provider = { id: 'deepseek', kind: 'custom-openai', endpoint: 'https://api.deepseek.com/v1', auth: { mode: 'api-key', envKey: 'DEEPSEEK_API_KEY' } };
const env = { DEEPSEEK_API_KEY: 'sk-test-123' };

test('validateRoleConfig reports missing, unregistered, and unkeyed providers', () => {
  const missing = validateRoleConfig('hermes', {}, [provider], { env });
  assert.equal(missing.ok, false);
  assert.ok(missing.errors.some((e) => e.includes('provider is required')), String(missing.errors));

  const unreg = validateRoleConfig('hermes', { provider: 'nope', model: 'x' }, [provider], { env });
  assert.ok(unreg.errors.some((e) => e.includes('not registered')));

  // Isolate the vault: a real key file on the machine must not satisfy this case.
  const emptyState = fs.mkdtempSync(path.join(os.tmpdir(), 'role-validate-'));
  const unkeyed = validateRoleConfig('hermes', { provider: 'deepseek', model: 'x' }, [provider], { env: {}, stateDir: emptyState });
  assert.ok(unkeyed.errors.some((e) => e.includes('no key configured')));
  fs.rmSync(emptyState, { recursive: true, force: true });

  const ok = validateRoleConfig('hermes', { provider: 'deepseek', model: 'deepseek-chat' }, [provider], { env });
  assert.equal(ok.ok, true, String(ok.errors));
});

test('testRoleConnection reports real latency and model availability', async () => {
  const discover = async () => ({ ok: true, count: 2, models: [{ id: 'deepseek-chat' }, { id: 'deepseek-reasoner' }], endpoint: 'https://api.deepseek.com/v1/models' });
  const key = () => 'sk-test';
  const r = await testRoleConnection('hermes', { provider: 'deepseek', model: 'deepseek-chat' }, [provider], { env, discoverImpl: discover, keyImpl: key });
  assert.equal(r.ok, true);
  assert.equal(r.modelFound, true);
  assert.ok(r.latencyMs >= 0);
  assert.deepEqual(r.models, ['deepseek-chat', 'deepseek-reasoner']);

  const miss = await testRoleConnection('hermes', { provider: 'deepseek', model: 'deepseek-v4-pro' }, [provider], { env, discoverImpl: discover, keyImpl: key });
  assert.equal(miss.modelFound, false);

  const fail = await testRoleConnection('hermes', { provider: 'deepseek', model: 'deepseek-chat' }, [provider], { env, discoverImpl: async () => ({ ok: false, error: 'http_401', status: 401 }), keyImpl: key });
  assert.equal(fail.ok, false);
  assert.equal(fail.error, 'http_401');
});

test('testRoleConnection short-circuits on invalid config without a network call', async () => {
  let called = false;
  const r = await testRoleConnection('hermes', { provider: '', model: '' }, [provider], { env, discoverImpl: async () => { called = true; return { ok: true, models: [] }; } });
  assert.equal(r.ok, false);
  assert.equal(r.error, 'invalid config');
  assert.equal(called, false, 'no network when config invalid');
});
