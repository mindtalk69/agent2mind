import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { validateRoleConfig, testRoleConnection, validateEffortAndFallback } from '../src/role-validate.mjs';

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

test('validateEffortAndFallback accepts the operator Hermes setup and normalizes it', () => {
  const providers = [
    { id: 'openrouter', models: ['google/gemini-3.1-flash-lite', 'google/gemini-2.5-flash', 'z-ai/glm-5.1'] },
    { id: 'deepseek', models: ['deepseek-v4-pro'] }
  ];
  const v = validateEffortAndFallback('hermes', {
    provider: 'openrouter', model: 'google/gemini-3.1-flash-lite',
    fallback: [{ provider: 'openrouter', model: 'google/gemini-2.5-flash' }, { provider: 'deepseek', model: 'deepseek-v4-pro' }, { provider: 'openrouter', model: 'z-ai/glm-5.1' }]
  }, providers);
  assert.equal(v.ok, true, String(v.errors));
  assert.equal(v.reasoningEffort, null);
  assert.equal(v.fallback.length, 3);
  // Effort on the OpenRouter primary is refused with the reason, not silently kept.
  const e = validateEffortAndFallback('hermes', { provider: 'openrouter', model: 'google/gemini-3.1-flash-lite', reasoningEffort: 'high' }, providers);
  assert.match(e.errors[0], /OpenRouter publishes supported efforts per model/);
  // DeepSeek v4 primary takes its plugin levels.
  assert.equal(validateEffortAndFallback('hermes', { provider: 'deepseek', model: 'deepseek-v4-pro', reasoningEffort: 'max' }, providers).ok, true);
});

test('validateEffortAndFallback names a malformed fallback entry instead of dropping it (RV S1)', () => {
  const providers = [{ id: 'anthropic', models: ['claude-opus-5-5', 'claude-sonnet-5-5'] }];
  for (const bad of ['', 'claude sonnet', null, { provider: 'anthropic' }, { provider: 'anthropic', model: '  ' }]) {
    const v = validateEffortAndFallback('orchestrator', { provider: 'anthropic', model: 'claude-opus-5-5', fallback: [{ provider: 'anthropic', model: 'claude-sonnet-5-5' }, bad] }, providers);
    assert.equal(v.ok, false, JSON.stringify(bad));
    assert.match(v.errors.join('\n'), /fallback entry 2: model must be/);
  }
});
