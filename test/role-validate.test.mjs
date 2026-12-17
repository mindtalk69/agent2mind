import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { validateRoleConfig, testRoleConnection, validateEffortAndFallback, validateRoleAssignment, nativeAgentFor, staleRoleEntries } from '../src/role-validate.mjs';
import { validateOrchestratorProfile, validateOrchestratorProfiles, validateProjectOrchestrator } from '../src/role-validate.mjs';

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

const driftedModel = 'google/gemini-2.5-flash';
const activeModel = 'google/gemini-3.1-flash-lite';
const registry = [{ id: 'openrouter', models: [{ deployment: activeModel }] }, { id: 'free', models: [] }];
const savedHermes = { provider: 'openrouter', model: activeModel, fallback: [driftedModel, { provider: 'free', model: 'other' }] };
const staleFallback = { kind: 'fallback', index: 0, provider: 'openrouter', model: driftedModel, reason: 'model-not-registered' };

test('unchanged fallback membership failures warn, including after reordering', () => {
  assert.equal(validateRoleAssignment('hermes', savedHermes, registry).ok, false);
  const options = { saved: savedHermes };
  const v = validateEffortAndFallback('hermes', savedHermes, registry, options);
  assert.equal(v.ok, true);
  assert.match(v.warnings[0], /fallback openrouter:google\/gemini-2.5-flash: model is not registered/);
  assert.deepEqual(v.stale, [staleFallback]);

  const reordered = { ...savedHermes, fallback: [savedHermes.fallback[1], { provider: 'openrouter', model: driftedModel }] };
  const assignment = validateRoleAssignment('hermes', reordered, registry, options);
  assert.equal(assignment.ok, true);
  assert.deepEqual(assignment.warnings, v.warnings);
  assert.deepEqual(assignment.stale, [{ ...staleFallback, index: 1 }]);
});

test('registry drift cannot excuse changes to a provider, model or entry kind', () => {
  const stalePrimary = { provider: 'removed', model: 'removed-primary', fallback: [] };
  for (const [saved, cfg, error] of [
    [savedHermes, { ...savedHermes, model: driftedModel }, /^model .* is not registered/],
    [savedHermes, { ...savedHermes, fallback: [...savedHermes.fallback, 'new-model'] }, /fallback openrouter:new-model/],
    [savedHermes, { ...savedHermes, fallback: ['replacement'] }, /fallback openrouter:replacement/],
    [savedHermes, { ...savedHermes, fallback: [{ provider: 'removed', model: driftedModel }] }, /fallback removed:.*provider is not registered/],
    [savedHermes, { ...savedHermes, provider: 'removed' }, /fallback removed:.*provider is not registered/],
    [stalePrimary, { ...savedHermes, fallback: [stalePrimary] }, /fallback removed:removed-primary/],
    [stalePrimary, { ...stalePrimary, provider: 'different' }, /provider "different" is not registered/],
    [stalePrimary, { ...stalePrimary, model: 'different' }, /provider "removed" is not registered/]
  ]) {
    const v = validateRoleAssignment('hermes', cfg, registry, { saved });
    assert.equal(v.ok, false, JSON.stringify(cfg));
    assert.ok(v.errors.some((message) => error.test(message)), v.errors.join('\n'));
  }
  const unchanged = validateRoleAssignment('hermes', stalePrimary, registry, { saved: stalePrimary });
  assert.equal(unchanged.ok, true);
  assert.match(unchanged.warnings[0], /provider "removed" is not registered/);
  assert.deepEqual(unchanged.stale, [{ kind: 'primary', provider: 'removed', model: 'removed-primary', reason: 'provider-not-registered' }]);
});

test('staleRoleEntries reports registry drift and skips native and non-Anthropic orchestrator entries', () => {
  const missingPrimary = { ...savedHermes, model: 'old-primary' };
  assert.deepEqual(staleRoleEntries('hermes', missingPrimary, registry), [
    { kind: 'primary', provider: 'openrouter', model: 'old-primary', reason: 'model-not-registered' },
    staleFallback
  ]);
  assert.deepEqual(staleRoleEntries('reviewer', { provider: 'native', model: 'hy3', fallback: ['other'] }, registry), []);
  assert.deepEqual(staleRoleEntries('orchestrator', missingPrimary, registry), []);
  const invalid = validateRoleAssignment('orchestrator', missingPrimary, registry, { saved: missingPrimary });
  assert.equal(invalid.ok, false);
  assert.match(invalid.errors.join('\n'), /Anthropic models only/);
  assert.deepEqual(invalid.stale, []);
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

const opusProfile = { agent: 'claude', provider: 'anthropic', model: 'claude-opus-5-5' };
const gptProfile = { agent: 'codex', provider: 'native', model: 'gpt-6.2-sol' };
const geminiProfile = { agent: 'agy', provider: 'native', model: 'gemini-4-hydrogen-high' };
const profileProviders = [{ id: 'anthropic', models: [{ id: opusProfile.model }, 'claude-sonnet-5-5'] }];
const profileAgents = [
  { id: 'claude', ready: true, models: [opusProfile.model, 'claude-sonnet-5-5', 'claude-opus-5-4'] },
  { id: 'codex', ready: true, models: [{ id: gptProfile.model }] },
  { id: 'agy', models: [geminiProfile.model, 'gemini-4-flash'] }
];

test('orchestrator profiles accept top-tier models on their own runtimes', () => {
  const opus = { ...opusProfile, reasoningEffort: 'xhigh', fallback: [{ provider: 'native', model: 'claude-opus-5-4' }] };
  for (const profile of [opus, gptProfile, geminiProfile]) {
    assert.deepEqual(validateOrchestratorProfile('project-lead', profile, profileProviders, { agents: profileAgents }), { ok: true, errors: [] });
  }
  assert.equal(validateOrchestratorProfile('gpt', gptProfile, [], { agents: [{ id: 'codex', models: [] }] }).ok, true);
});

test('orchestrator profiles reject incompatible runtimes, coordinators, and models below class', () => {
  for (const [profile, error] of [
    [{ ...gptProfile, provider: 'anthropic' }, /provider "anthropic".*codex/],
    [{ ...opusProfile, model: 'claude-sonnet-5-5' }, /model "claude-sonnet-5-5" is below the orchestrator minimum class for claude/],
    [{ ...geminiProfile, model: 'gemini-4-flash' }, /model "gemini-4-flash" is below the orchestrator minimum class for agy/],
    [{ ...opusProfile, agent: 'hermes' }, /hermes.*is a non-worker coordinator and cannot own a project/],
    [{ ...opusProfile, agent: 'jev' }, /jev.*is a non-worker coordinator and cannot own a project/],
    [{ ...opusProfile, agent: 'constructor' }, /unknown.*agent/]
  ]) {
    const result = validateOrchestratorProfile('lead', profile, profileProviders, { agents: profileAgents });
    assert.equal(result.ok, false);
    assert.match(result.errors.join('\n'), error);
  }
});

test('orchestrator profiles check registration and the selected agent scan row', () => {
  for (const agents of [[], [{ id: 'codex', ready: false, models: [gptProfile.model] }]]) {
    const result = validateOrchestratorProfile('lead', gptProfile, [], { agents });
    assert.equal(result.ok, false);
    assert.match(result.errors.join('\n'), /codex.*ready/);
  }
  const unavailable = validateOrchestratorProfile('lead', { ...gptProfile, model: 'gpt-6.1-sol' }, [], { agents: profileAgents });
  assert.equal(unavailable.ok, false);
  assert.match(unavailable.errors.join('\n'), /model "gpt-6.1-sol".*codex/);

  const opts = { agents: profileAgents };
  const unknownProvider = validateOrchestratorProfile('lead', opusProfile, [], opts);
  assert.equal(unknownProvider.ok, false);
  assert.match(unknownProvider.errors.join('\n'), /provider "anthropic" is not registered/);
  const unknownModel = validateOrchestratorProfile('lead', { ...opusProfile, model: 'claude-opus-5-4' }, profileProviders, opts);
  assert.equal(unknownModel.ok, false);
  assert.match(unknownModel.errors.join('\n'), /model "claude-opus-5-4" is not registered for provider "anthropic"/);
  const emptyRegistry = validateOrchestratorProfile('lead', opusProfile, [{ id: 'anthropic', models: [] }], opts);
  assert.equal(emptyRegistry.ok, false);
  assert.match(emptyRegistry.errors.join('\n'), /model "claude-opus-5-5" is not registered for provider "anthropic"/);
});

test('orchestrator profiles validate fallback entries and Claude-only effort', () => {
  const nativeOpus = { provider: 'native', model: 'claude-opus-5-4' };
  for (const [profile, error] of [
    [{ ...opusProfile, fallback: Array(4).fill(nativeOpus) }, /fallback allows at most 3 models/],
    [{ ...opusProfile, fallback: nativeOpus }, /fallback must be a list/],
    [{ ...opusProfile, fallback: [null] }, /fallback entry 1/],
    [{ ...opusProfile, fallback: [{ ...nativeOpus, provider: 'openai' }] }, /fallback.*provider "openai".*claude/],
    [{ ...opusProfile, fallback: [{ ...nativeOpus, model: 'claude-sonnet-5-5' }] }, /fallback.*minimum class for claude/],
    [{ ...opusProfile, reasoningEffort: 'max' }, /effort "max" is not supported/],
    [{ ...gptProfile, reasoningEffort: 'high' }, /effort is not supported for codex profiles yet/],
    [{ ...geminiProfile, reasoningEffort: 'high' }, /effort is not supported for agy profiles yet/]
  ]) {
    const result = validateOrchestratorProfile('lead', profile, profileProviders, { agents: profileAgents });
    assert.equal(result.ok, false);
    assert.match(result.errors.join('\n'), error);
  }
});

test('orchestrator profile collection validates shape, names, and the selected default', () => {
  for (const orchestratorProfiles of [[], 'lead', null, new Date()]) {
    const result = validateOrchestratorProfiles({ orchestratorProfiles });
    assert.equal(result.ok, false);
    assert.match(result.errors.join('\n'), /orchestratorProfiles must be a plain object/);
  }
  const invalid = validateOrchestratorProfiles({
    orchestratorProfiles: { 'Bad name': gptProfile, invalid: [] }, defaultOrchestratorProfile: 'missing'
  }, [], { agents: profileAgents });
  assert.equal(invalid.ok, false);
  assert.match(invalid.errors.join('\n'), /profile "Bad name": .*name/);
  assert.match(invalid.errors.join('\n'), /profile "invalid": .*plain object/);
  assert.match(invalid.errors.join('\n'), /profile "missing": .*defaultOrchestratorProfile/);

  assert.deepEqual(validateOrchestratorProfiles({ defaultOrchestratorProfile: 'default' }), { ok: true, errors: [] });
  assert.deepEqual(validateOrchestratorProfiles({
    orchestratorProfiles: { lead: gptProfile }, defaultOrchestratorProfile: 'lead'
  }, [], { agents: profileAgents }), { ok: true, errors: [] });
});

test('orchestrator profile validators return errors for malformed JSON field values', () => {
  const malformed = { toString: null };
  for (const field of ['agent', 'provider', 'model', 'reasoningEffort']) {
    const result = validateOrchestratorProfile('lead', { ...opusProfile, [field]: malformed }, profileProviders, { agents: profileAgents });
    assert.equal(result.ok, false, field);
  }
  assert.equal(validateOrchestratorProfiles({ defaultOrchestratorProfile: malformed }).ok, false);
});

test('project orchestrator selection requires a known profile and explicit permission for an owner lane', () => {
  const roles = { orchestratorProfiles: { lead: gptProfile } };
  const unknown = validateProjectOrchestrator({ policy: { orchestrator: 'missing' } }, roles);
  assert.equal(unknown.ok, false);
  assert.equal(unknown.owner.ok, false);
  assert.deepEqual(unknown.errors, ['unknown orchestrator profile "missing"']);

  const policy = { orchestrator: 'lead' };
  const lanes = [{ agent: 'codex' }];
  const conflict = validateProjectOrchestrator({ policy, lanes }, roles);
  assert.equal(conflict.ok, false);
  assert.equal(conflict.owner.agent, 'codex');
  assert.deepEqual(conflict.errors, ['owner codex also has a worker lane; set policy.allowOwnerLane to allow it']);
  assert.equal(validateProjectOrchestrator({ policy: { ...policy, allowOwnerLane: true }, lanes }, roles).ok, true);
  assert.equal(validateProjectOrchestrator({ policy, lanes: [{ agent: 'codex', enabled: false }] }, roles).ok, true);
});
