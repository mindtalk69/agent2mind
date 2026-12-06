import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultCoordinators, orchestratorProfiles, resolveOwner } from '../src/orchestrator-owner.mjs';
import { resolveCoordinators } from '../src/plan.mjs';

const roles = {
  roles: { orchestrator: { provider: 'anthropic', model: 'opus', fallback: [{ provider: 'anthropic', model: 'sonnet' }], reasoningEffort: 'high' } },
  orchestratorProfiles: { 'gpt-lead': { agent: 'codex', provider: 'openai', model: 'fixture-model' } }
};

test('the implicit default uses the stored Claude role', () => {
  const legacy = { roles: roles.roles };
  assert.deepEqual(orchestratorProfiles(legacy), {
    default: { agent: 'claude', provider: 'anthropic', model: 'opus', fallback: [{ provider: 'anthropic', model: 'sonnet' }], reasoningEffort: 'high' }
  });
  assert.deepEqual(defaultCoordinators({}, legacy), ['claude', 'hermes', 'jev']);
  assert.deepEqual(defaultCoordinators({}, null), ['claude', 'hermes', 'jev']);
});

test('the project profile determines the owner and coordinator list', () => {
  const policy = { orchestrator: 'gpt-lead' };
  const configured = { ...roles, defaultOrchestratorProfile: 'default' };
  assert.deepEqual(resolveOwner(policy, configured), {
    ok: true, profile: 'gpt-lead', agent: 'codex', provider: 'openai', model: 'fixture-model', error: null
  });
  assert.deepEqual(defaultCoordinators(policy, configured), ['codex', 'hermes', 'jev']);
  assert.deepEqual(resolveCoordinators(policy, configured), { coordinators: new Set(['codex', 'hermes', 'jev']), error: null });
});

test('the configured default profile applies when the project names none', () => {
  assert.deepEqual(defaultCoordinators({}, { ...roles, defaultOrchestratorProfile: 'gpt-lead' }), ['codex', 'hermes', 'jev']);
});

test('a stored default profile replaces the implicit Claude profile', () => {
  const configured = { ...roles, orchestratorProfiles: { default: roles.orchestratorProfiles['gpt-lead'] } };
  assert.deepEqual(defaultCoordinators({}, configured), ['codex', 'hermes', 'jev']);
});

test('unknown profiles report an error and retain the legacy coordinator list', () => {
  const policy = { orchestrator: 'unknown' };
  assert.deepEqual(resolveOwner(policy, roles), {
    ok: false, profile: 'unknown', agent: null, provider: null, model: null, error: 'unknown orchestrator profile "unknown"'
  });
  assert.deepEqual(defaultCoordinators(policy, roles), ['claude', 'hermes', 'jev']);
});

test('a stored profile without an agent reports an error', () => {
  const result = resolveOwner({ orchestrator: 'incomplete' }, { orchestratorProfiles: { incomplete: {} } });
  assert.equal(result.ok, false);
  assert.match(result.error, /incomplete.*agent/);
});

test('the coordinator list deduplicates the profile owner', () => {
  const configured = { orchestratorProfiles: { default: { agent: 'hermes' } } };
  assert.deepEqual(defaultCoordinators({}, configured), ['hermes', 'jev']);
});

test('explicit coordinators take precedence over the project profile', () => {
  const policy = { orchestrator: 'gpt-lead', coordinators: ['hermes', 'jev'] };
  assert.deepEqual(resolveCoordinators(policy, roles), { coordinators: new Set(['hermes', 'jev']), error: null });
});
