import { loadRoles } from './role-config.mjs';

export const DEFAULT_PROFILE = 'default';
export const NON_WORKER_COORDINATORS = Object.freeze(['hermes', 'jev']);

export function orchestratorProfiles(roles) {
  const { provider, model, fallback, reasoningEffort } = roles?.roles?.orchestrator ?? {};
  return {
    [DEFAULT_PROFILE]: { agent: 'claude', provider, model, fallback: fallback || [], reasoningEffort },
    ...roles?.orchestratorProfiles
  };
}

export function resolveOwner(policy, roles) {
  if (roles === undefined) roles = loadRoles();
  const profile = policy?.orchestrator ?? roles?.defaultOrchestratorProfile ?? DEFAULT_PROFILE;
  const profiles = orchestratorProfiles(roles);
  const unresolved = { ok: false, profile, agent: null, provider: null, model: null };
  if (!Object.hasOwn(profiles, profile)) {
    return { ...unresolved, error: `unknown orchestrator profile "${profile}"` };
  }
  const { agent, provider, model } = profiles[profile] ?? {};
  if (typeof agent !== 'string') {
    return { ...unresolved, error: `orchestrator profile "${profile}" must have a string agent` };
  }
  return { ok: true, profile, agent, provider, model, error: null };
}

export function defaultCoordinators(policy, roles) {
  const owner = resolveOwner(policy, roles);
  return [...new Set([owner.ok ? owner.agent : 'claude', ...NON_WORKER_COORDINATORS])];
}
