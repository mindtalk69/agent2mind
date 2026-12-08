export const REVIEWER_MODES = ['lanes', 'dedicated'];
const DEFAULT_PROFILE = 'default';
const DEFAULT_REVIEWER_PROFILES = { [DEFAULT_PROFILE]: { mode: 'lanes' } };

export function validateReviewerProfile(name, profile) {
  const errors = [];
  if (typeof name !== 'string' || !/^[a-z0-9-]{1,32}$/.test(name)) errors.push('name must match ^[a-z0-9-]{1,32}$');
  if (!profile || typeof profile !== 'object' || Array.isArray(profile)) return { ok: false, errors: [...errors, 'profile must be an object'] };
  if (!REVIEWER_MODES.includes(profile.mode)) errors.push('unknown reviewer mode (expected lanes or dedicated)');
  if (profile.mode === 'lanes' && Object.keys(profile).some((key) => key !== 'mode')) errors.push('lanes mode only supports the mode field');
  if (profile.mode === 'dedicated') {
    if (typeof profile.agent !== 'string' || !profile.agent.trim() || ['hermes', 'jev'].includes(profile.agent.trim())) {
      errors.push('dedicated agent must be a non-empty string other than hermes or jev');
    }
    if (typeof profile.model !== 'string' || !profile.model.trim()) errors.push('dedicated model must be a non-empty string');
    if (profile.fallback !== undefined && !['lanes', 'hold'].includes(profile.fallback)) errors.push('fallback must be lanes or hold');
  }
  return { ok: errors.length === 0, errors };
}

export function resolveReviewerProfile(policy, roles) {
  const name = policy?.reviewer ?? roles?.defaultReviewerProfile ?? DEFAULT_PROFILE;
  if (typeof name !== 'string') return { ok: false, error: 'reviewer profile name must be a string' };
  const invalidProfiles = roles?.invalidReviewerProfiles;
  if (invalidProfiles && Object.hasOwn(invalidProfiles, name)) {
    return { ok: false, error: `invalid reviewer profile "${name}": ${invalidProfiles[name]}` };
  }
  const profiles = roles?.reviewerProfiles;
  const configured = profiles && Object.keys(profiles).length > 0;
  if (!configured && policy?.reviewer === undefined && roles?.defaultReviewerProfile === undefined) {
    return { ok: true, implicit: true, name: DEFAULT_PROFILE, mode: 'lanes' };
  }
  const available = configured ? profiles : DEFAULT_REVIEWER_PROFILES;
  if (!Object.hasOwn(available, name)) return { ok: false, error: `unknown reviewer profile "${name}"` };
  const profile = available[name];
  const validation = validateReviewerProfile(name, profile);
  if (!validation.ok) return { ok: false, error: `invalid reviewer profile "${name}": ${validation.errors.join('; ')}` };
  if (profile.mode === 'lanes') return { ok: true, name, mode: profile.mode };
  return { ok: true, name, mode: profile.mode, agent: profile.agent, model: profile.model, fallback: profile.fallback ?? 'hold' };
}
