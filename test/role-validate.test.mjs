import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { validateRoleConfig, testRoleConnection, validateEffortAndFallback, validateRoleAssignment, nativeAgentFor } from '../src/role-validate.mjs';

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

// Provider "native": the reviewer agent's own CLI login (e.g. codebuddy/hy3 on Tencent CodeBuddy Pro).
const nativeAgents = [{ id: 'codebuddy', ready: true, model: { value: 'hy3', source: '~/.codebuddy/settings.json' } }];

test('nativeAgentFor returns the first ready agent running the model', () => {
  assert.equal(nativeAgentFor('hy3', nativeAgents).id, 'codebuddy');
  assert.equal(nativeAgentFor('hy3', [{ id: 'off', ready: false, model: { value: 'hy3' } }]), null, 'an installed-but-not-ready row is not proof');
  assert.equal(nativeAgentFor('hy3', [{ id: 'other', ready: true, model: { value: 'glm-5' } }]), null, 'another model is not a match');
  assert.equal(nativeAgentFor('hy3', [{ id: 'flat', ready: true, model: 'hy3' }]).id, 'flat', 'a plain string model counts');
  assert.equal(nativeAgentFor('hy3', [{ id: 'listed', ready: true, model: { value: null }, models: ['hy3', 'glm-5'] }]).id, 'listed', 'the advertised models array counts');
  assert.equal(nativeAgentFor('hy3', []), null, 'no agents: null');
});

test('reviewer native validates against the scan, not the registry or the key vault', () => {
  const ok = validateRoleAssignment('reviewer', { provider: 'native', model: 'hy3' }, [], { agents: nativeAgents });
  assert.equal(ok.ok, true, String(ok.errors));
  const cfgOk = validateRoleConfig('reviewer', { provider: 'native', model: 'hy3' }, [], { env: {}, stateDir: '/nonexistent', agents: nativeAgents });
  assert.equal(cfgOk.ok, true, String(cfgOk.errors));

  const missing = validateRoleAssignment('reviewer', { provider: 'native', model: 'hy3' }, [], { agents: [] });
  assert.equal(missing.ok, false);
  assert.match(missing.errors.join('\n'), /no ready agent runs "hy3" on its own login/);
  const notReady = validateRoleConfig('reviewer', { provider: 'native', model: 'hy3' }, [], { env: {}, agents: [{ id: 'codebuddy', ready: false, model: { value: 'hy3' } }] });
  assert.equal(notReady.ok, false);
  assert.match(notReady.errors.join('\n'), /no ready agent runs "hy3" on its own login/);
});

test('native is reviewer-only: rejected as primary and as fallback for every other role', () => {
  const providers = [{ id: 'deepseek', models: ['deepseek-chat'] }];
  for (const roleId of ['orchestrator', 'hermes', 'jev-decision', 'ms-decision']) {
    const primary = validateRoleAssignment(roleId, { provider: 'native', model: 'hy3' }, providers, { agents: nativeAgents });
    assert.equal(primary.ok, false, roleId);
    assert.match(primary.errors.join('\n'), /provider "native" is only for the reviewer role/, roleId);
    const cfg = validateRoleConfig(roleId, { provider: 'native', model: 'hy3' }, providers, { env: {}, agents: nativeAgents });
    assert.match(cfg.errors.join('\n'), /provider "native" is only for the reviewer role/, roleId);
    const fb = validateEffortAndFallback(roleId, { provider: 'deepseek', model: 'deepseek-chat', fallback: [{ provider: 'native', model: 'hy3' }] }, providers, { agents: nativeAgents });
    assert.match(fb.errors.join('\n'), /provider "native" is only for the reviewer role/, roleId);
  }
});

test('reviewer native fallback entries need a ready agent too', () => {
  const agents = [...nativeAgents, { id: 'zcode', ready: true, model: { value: 'glm-5' } }];
  const ok = validateEffortAndFallback('reviewer', { provider: 'native', model: 'hy3', fallback: [{ provider: 'native', model: 'glm-5' }] }, [], { agents });
  assert.equal(ok.ok, true, String(ok.errors));
  const bad = validateEffortAndFallback('reviewer', { provider: 'native', model: 'hy3', fallback: [{ provider: 'native', model: 'ghost-1' }] }, [], { agents });
  assert.equal(bad.ok, false);
  assert.match(bad.errors.join('\n'), /no ready agent runs "ghost-1" on its own login/);
});

test('testRoleConnection for reviewer native reads the scan and never the network or a key', async () => {
  let net = 0; let keys = 0;
  const opts = {
    env: {},
    agents: nativeAgents,
    discoverImpl: async () => { net++; return { ok: true, models: [] }; },
    keyImpl: () => { keys++; return 'sk-never'; }
  };
  const r = await testRoleConnection('reviewer', { provider: 'native', model: 'hy3' }, [], opts);
  assert.deepEqual(r, { roleId: 'reviewer', provider: 'native', model: 'hy3', ok: true, native: true, agent: 'codebuddy', modelFound: true, latencyMs: null, count: null, models: [], error: null });
  assert.equal(net, 0, 'no discovery call');
  assert.equal(keys, 0, 'no key read (Tencent key stays untouched)');

  const bad = await testRoleConnection('reviewer', { provider: 'native', model: 'hy3' }, [], { ...opts, agents: [] });
  assert.equal(bad.ok, false);
  assert.equal(bad.error, 'invalid config');
  assert.match(bad.errors.join('\n'), /no ready agent runs "hy3" on its own login/);
  assert.equal(net, 0);
  assert.equal(keys, 0);
});
