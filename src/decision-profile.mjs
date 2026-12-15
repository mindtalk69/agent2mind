import { MAX_FALLBACK } from './role-config.mjs';

export const DECISION_PROVIDERS = ['jev', 'mai-decision', 'h2o-lightning', 'laya-local', 'laya-service'];
const DEFAULT_PROFILE = 'default';
const DEFAULT_DECISION_PROFILES = { default: { provider: 'jev', fallback: ['mai-decision'] } };

export function decisionProfiles(roles) {
  return roles?.decisionProfiles && Object.keys(roles.decisionProfiles).length
    ? roles.decisionProfiles : DEFAULT_DECISION_PROFILES;
}

export function validateDecisionProfile(name, profile) {
  const errors = [];
  if (typeof name !== 'string' || !/^[a-z0-9-]{1,32}$/.test(name)) errors.push('name must match ^[a-z0-9-]{1,32}$');
  if (!profile || typeof profile !== 'object' || Array.isArray(profile)) return { ok: false, errors: [...errors, 'profile must be an object'] };
  if (!DECISION_PROVIDERS.includes(profile.provider)) errors.push(`unknown decision provider "${profile.provider}"`);
  const fallback = profile.fallback ?? [];
  if (!Array.isArray(fallback)) errors.push('fallback must be an array');
  else {
    if (fallback.length > MAX_FALLBACK) errors.push(`fallback may contain at most ${MAX_FALLBACK} providers`);
    if (new Set(fallback).size !== fallback.length) errors.push('fallback providers must be unique');
    if (fallback.includes(profile.provider)) errors.push('fallback must not repeat the primary provider');
    for (const provider of fallback) if (!DECISION_PROVIDERS.includes(provider)) errors.push(`unknown decision fallback provider "${provider}"`);
  }
  const options = profile.options;
  if (options !== undefined) {
    if (!options || typeof options !== 'object' || Array.isArray(options)) errors.push('options must be an object');
    else {
      const { endpoint, keyFile, provider, model } = options;
      if (provider !== undefined && (typeof provider !== 'string' || !/^[a-z0-9-]{1,32}$/.test(provider))) {
        errors.push('options.provider must match ^[a-z0-9-]{1,32}$');
      }
      if (model !== undefined && (typeof model !== 'string' || !/^[A-Za-z0-9._:/-]{1,64}$/.test(model))) {
        errors.push('options.model must contain 1–64 letters, digits, or ._:/-');
      }
      if (endpoint !== undefined && (typeof endpoint !== 'string' || !/^https?:\/\//i.test(endpoint) || !URL.canParse(endpoint))) {
        errors.push('options.endpoint must be an HTTP(S) URL string');
      }
      if (keyFile !== undefined && typeof keyFile !== 'string') errors.push('options.keyFile must be a path string');
    }
  }
  return { ok: errors.length === 0, errors };
}

export function resolveDecisionProfile(policy, roles) {
  if ((!roles?.decisionProfiles || Object.keys(roles.decisionProfiles).length === 0)
    && policy?.decision === undefined && roles?.defaultDecisionProfile === undefined) {
    return { ok: true, implicit: true, name: 'default', provider: 'jev', fallback: ['mai-decision'], options: {} };
  }
  const name = policy?.decision ?? roles?.defaultDecisionProfile ?? DEFAULT_PROFILE;
  const profiles = decisionProfiles(roles);
  if (!Object.hasOwn(profiles, name)) return { ok: false, error: `unknown decision profile "${name}"` };
  const profile = profiles[name];
  const validation = validateDecisionProfile(name, profile);
  if (!validation.ok) return { ok: false, error: `invalid decision profile "${name}": ${validation.errors.join('; ')}` };
  return { ok: true, name, provider: profile.provider, fallback: profile.fallback || [], options: profile.options || {} };
}
