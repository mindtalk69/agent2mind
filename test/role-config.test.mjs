import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  ROLES, DEFAULT_ROLES, REQUIRED_ROLES, REVIEWER_POLICIES,
  normalizeRole, normalizeRoles, loadRoles, saveRoles, roleConfig,
  rolesConfigured, listRoleBackups, restoreRoleBackup
} from '../src/role-config.mjs';

test('normalizeRoles creates all five roles, unset (empty) until configured', () => {
  const { roles } = normalizeRoles({});
  assert.deepEqual(Object.keys(roles).sort(), [...ROLES].sort());
  for (const id of ROLES) {
    assert.equal(roles[id].provider, '', `${id} provider starts unset`);
    assert.equal(roles[id].model, '', `${id} model starts unset`);
    assert.deepEqual(roles[id].fallback, []);
    assert.equal(roles[id].temperature, null);
    assert.equal(roles[id].maxTokens, null);
  }
});

test('normalizeRole clamps out-of-range numerics and drops whitespace models', () => {
  const r = normalizeRole('orchestrator', {
    provider: 'anthropic', model: ' sonnet ', temperature: 9, maxTokens: -1, retries: 99, fallback: ['opus', 'bad model', '', 3]
  });
  assert.equal(r.model, 'sonnet');
  assert.equal(r.temperature, null, 'temperature >2 is rejected');
  assert.equal(r.maxTokens, null, 'negative maxTokens rejected');
  assert.equal(r.retries, null, 'retries >10 rejected');
  assert.deepEqual(r.fallback, [{ provider: 'anthropic', model: 'opus' }], 'legacy string -> role provider');
});

test('fallback: ordered {provider, model}, cross-provider, max 3, deduped, never the primary', () => {
  const r = normalizeRole('hermes', {
    provider: 'openrouter', model: 'google/gemini-3.1-flash-lite',
    fallback: [
      { provider: 'openrouter', model: 'google/gemini-2.5-flash' },
      { provider: 'deepseek', model: 'deepseek-v4-pro' },
      'google/gemini-2.5-flash',
      { provider: 'openrouter', model: 'google/gemini-3.1-flash-lite' },
      { provider: 'openrouter', model: 'z-ai/glm-5.1' },
      { provider: 'openrouter', model: 'z-ai/glm-5.3' },
      { provider: 'x', model: 'bad model' }, null, 7
    ]
  });
  assert.deepEqual(r.fallback, [
    { provider: 'openrouter', model: 'google/gemini-2.5-flash' },
    { provider: 'deepseek', model: 'deepseek-v4-pro' },
    { provider: 'openrouter', model: 'z-ai/glm-5.1' }
  ]);
});

test('roles.json written before the {provider, model} change loads with the same models', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-roles-legacy-'));
  const file = path.join(dir, 'roles.json');
  fs.writeFileSync(file, JSON.stringify({ version: 1, roles: { orchestrator: { provider: 'anthropic', model: 'claude-opus-5-5', fallback: ['claude-sonnet-5-5', 'claude-haiku-5-5'] } } }));
  assert.deepEqual(loadRoles({ file }).roles.orchestrator.fallback, [
    { provider: 'anthropic', model: 'claude-sonnet-5-5' },
    { provider: 'anthropic', model: 'claude-haiku-5-5' }
  ]);
});

test('roleConfig resolves a provider-less fallback entry to the provider the role runs', () => {
  const roles = normalizeRoles({ roles: { orchestrator: { model: 'opus', fallback: ['sonnet'] } } }).roles;
  assert.deepEqual(roles.orchestrator.fallback, [{ provider: '', model: 'sonnet' }], 'store keeps it unset');
  assert.deepEqual(roleConfig(roles, 'orchestrator').fallback, [{ provider: 'anthropic', model: 'sonnet' }]);
});

test('reviewer policy only accepts the four known values; unknown -> null', () => {
  assert.equal(normalizeRole('reviewer', { reviewerPolicy: 'mandatory' }).reviewerPolicy, 'mandatory');
  assert.equal(normalizeRole('reviewer', { reviewerPolicy: 'bogus' }).reviewerPolicy, null);
  assert.equal(normalizeRole('orchestrator', { reviewerPolicy: 'mandatory' }).reviewerPolicy, undefined, 'non-reviewer has no policy');
  assert.deepEqual(REVIEWER_POLICIES, ['disabled', 'advisory', 'automatic', 'mandatory']);
});

test('saveRoles / loadRoles round-trips and backs up; restore rolls back', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-roles-'));
  const file = path.join(dir, 'roles.json');

  const first = saveRoles({ roles: { reviewer: { provider: 'kimi', model: 'k3.1-pro', reviewerPolicy: 'advisory' } } }, { file });
  assert.equal(loadRoles({ file }).roles.reviewer.model, 'k3.1-pro');
  assert.equal(loadRoles({ file }).roles.reviewer.reviewerPolicy, 'advisory');
  assert.equal(loadRoles({ file }).roles.orchestrator.model, '', 'unconfigured role stays unset in the store');

  const second = saveRoles({ roles: { reviewer: { provider: 'kimi', model: 'k3.1-pro', reviewerPolicy: 'mandatory' } } }, { file });
  const backups = listRoleBackups({ file });
  assert.equal(backups.length, 1, 'exactly one backup');
  assert.equal(second.backup, backups[0]);

  const restored = restoreRoleBackup(backups[0], { file, backup: false });
  assert.equal(restored.ok, true);
  assert.equal(loadRoles({ file }).roles.reviewer.reviewerPolicy, 'advisory', 'restored previous version');
});

test('a load/save round-trip preserves optional orchestrator profile fields', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-roles-profiles-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'roles.json');
  const profiles = {
    orchestratorProfiles: { 'gpt-lead': { agent: 'codex', provider: 'openai', model: 'fixture-model', fallback: ['fixture-fallback'], reasoningEffort: 'high' } },
    defaultOrchestratorProfile: 'gpt-lead'
  };

  for (const fields of [profiles, { orchestratorProfiles: profiles.orchestratorProfiles }, { defaultOrchestratorProfile: profiles.defaultOrchestratorProfile }, {}]) {
    fs.writeFileSync(file, JSON.stringify({ roles: {}, ...fields }));
    const loaded = loadRoles({ file });
    const saved = saveRoles(loaded, { file, backup: false });
    const written = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const config of [loaded, saved, written]) {
      for (const key of Object.keys(profiles)) {
        assert.equal(Object.hasOwn(config, key), Object.hasOwn(fields, key), key);
        assert.deepEqual(config[key], fields[key]);
      }
    }
  }
});

test('rolesConfigured is false until every required role is explicitly set', () => {
  assert.equal(rolesConfigured({}), false, 'fresh is not configured');
  const { roles } = normalizeRoles({});
  assert.equal(rolesConfigured(roles), false, 'defaults do not count as configured');
  const set = { ...roles, orchestrator: { ...roles.orchestrator, provider: 'anthropic', model: 'sonnet' }, hermes: { ...roles.hermes, provider: 'deepseek', model: 'deepseek-chat' }, 'jev-decision': { ...roles['jev-decision'], provider: 'jev', model: 'jev-latest' }, reviewer: { ...roles.reviewer, provider: 'kimi', model: 'k3.1-pro' } };
  assert.equal(rolesConfigured(set), true, 'all required roles set');
  assert.ok(REQUIRED_ROLES.includes('reviewer') && !REQUIRED_ROLES.includes('ms-decision'), 'ms-decision is optional');
});

test('roleConfig is the runtime view: unset falls back to DEFAULT_ROLES', () => {
  const c = roleConfig(normalizeRoles({}).roles, 'orchestrator');
  assert.equal(c.provider, DEFAULT_ROLES.orchestrator.provider);
  assert.equal(c.model, DEFAULT_ROLES.orchestrator.model);
  assert.equal(roleConfig(null, 'nope').provider, '', 'unknown id resolves to empty provider');
  const override = roleConfig({ orchestrator: { provider: 'openrouter', model: 'gpt-6' } }, 'orchestrator');
  assert.equal(override.provider, 'openrouter');
  assert.equal(override.model, 'gpt-6');
});
