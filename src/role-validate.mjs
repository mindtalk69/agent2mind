// Per-role configuration validation and connection/model-availability testing.
// Reuses the provider registry, key vault and discovery path — no new network code.

import { validateProvider } from './provider-registry.mjs';
import { providerKeyInfo, readProviderKey } from './provider-vault.mjs';
import { discoverProviderModels } from './provider-discovery.mjs';
import { normalizeRole, ROLES, fallbackList, MAX_FALLBACK } from './role-config.mjs';
import { CLAUDE_CODE_EFFORTS, ORCHESTRATOR_RUNTIMES, meetsOrchestratorClass, roleCapabilities } from './role-capabilities.mjs';
import { DEFAULT_PROFILE, NON_WORKER_COORDINATORS, resolveOwner } from './orchestrator-owner.mjs';

const modelId = (m) => (m && (m.id || m.slug || m.name || m.model)) || '';
const stripPrefix = (s) => String(s || '').replace(/^[^/]+\//, '');

// Pseudo-provider for "the agent runs on its own CLI login" (e.g. codebuddy on a
// Tencent CodeBuddy Pro account). Not a registry row: the proof is a ready scanned agent, never a key probe.
export const NATIVE_PROVIDER = 'native';
const nativeOnlyError = 'provider "native" is only for the reviewer role (it runs on the reviewer agent\'s own CLI login)';
const nativeMissingError = (model) => `no ready agent runs "${model}" on its own login`;

// The first ready scanned agent that runs `model` on its own login. Scan rows carry
// `model: {value, source}`; plain-string models and the advertised `models` array also count.
export function nativeAgentFor(model, agents = []) {
  const want = typeof model === 'string' ? model.trim() : '';
  if (!want) return null;
  for (const a of Array.isArray(agents) ? agents : []) {
    if (!a || a.ready !== true) continue;
    const current = a.model && typeof a.model === 'object' ? a.model.value : a.model;
    if (current === want) return a;
    if (Array.isArray(a.models) && a.models.includes(want)) return a;
  }
  return null;
}

// Model references exactly as the provider registry row holds them: plain
// strings or rows carrying id/deployment (plus discovery-style slug/name/model).
// Nothing is synthesized, reordered or dropped.
export function providerModelRefs(provider) {
  const rows = provider && Array.isArray(provider.models) ? provider.models : [];
  const refs = [];
  for (const row of rows) {
    const values = typeof row === 'string' ? [row]
      : (row && typeof row === 'object' ? [row.id, row.deployment, row.slug, row.name, row.model] : []);
    for (const value of values) {
      const s = typeof value === 'string' ? value.trim() : '';
      if (s && !refs.includes(s)) refs.push(s);
    }
  }
  return refs;
}

function isPlainObject(value) {
  if (!value || typeof value !== 'object') return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

export function validateOrchestratorProfile(name, profile, providers = [], { agents = [] } = {}) {
  const errors = [];
  if (typeof name !== 'string' || !/^[a-z0-9-]{1,32}$/.test(name)) {
    errors.push('name must contain 1–32 lowercase letters, digits, or hyphens');
  }
  if (!isPlainObject(profile)) return { ok: false, errors: [...errors, 'profile must be a plain object'] };

  const { agent, provider, fallback = [], reasoningEffort } = profile;
  const model = typeof profile.model === 'string' ? profile.model : '';
  if (typeof agent !== 'string') return { ok: false, errors: [...errors, 'agent must be a string'] };
  if (NON_WORKER_COORDINATORS.includes(agent)) {
    return { ok: false, errors: [...errors, `agent "${agent}" is a non-worker coordinator and cannot own a project`] };
  }
  if (!Object.hasOwn(ORCHESTRATOR_RUNTIMES, agent)) {
    return { ok: false, errors: [...errors, `unknown orchestrator agent "${agent}"`] };
  }

  const allowedProviders = ORCHESTRATOR_RUNTIMES[agent];
  function checkRuntime(providerId, modelId, prefix = '') {
    if (typeof providerId !== 'string' || !providerId) errors.push(`${prefix}provider is required`);
    else if (!allowedProviders.includes(providerId)) {
      errors.push(`${prefix}provider "${providerId}" is not supported by ${agent} (supported: ${allowedProviders.join(', ')})`);
    }
    if (typeof modelId !== 'string' || !modelId || /\s/.test(modelId)) {
      errors.push(`${prefix}model must be a non-empty id without spaces`);
    } else if (!meetsOrchestratorClass(agent, modelId)) {
      errors.push(`${prefix}model "${modelId}" is below the orchestrator minimum class for ${agent}`);
    }
  }

  checkRuntime(provider, model);
  if (allowedProviders.includes(provider) && provider !== NATIVE_PROVIDER) {
    const row = providers.find((p) => p?.id === provider);
    if (!row) errors.push(`provider "${provider}" is not registered`);
    else if (model && !/\s/.test(model)) {
      const refs = providerModelRefs(row);
      if (!refs.includes(model)) {
        const shown = refs.slice(0, 12).join(', ') || 'none';
        errors.push(`model "${model}" is not registered for provider "${provider}" (registered: ${shown}${refs.length > 12 ? `, +${refs.length - 12} more` : ''})`);
      }
    }
  }

  const readyAgent = agents.find((row) => row?.id === agent && row.ready !== false);
  if (!readyAgent) errors.push(`agent "${agent}" is not installed and ready`);
  else if (model && Array.isArray(readyAgent.models) && readyAgent.models.length
    && !readyAgent.models.some((entry) => (typeof entry === 'string' ? entry : entry?.id) === model)) {
    errors.push(`model "${model}" is not listed by agent "${agent}"`);
  }

  if (!Array.isArray(fallback)) errors.push('fallback must be a list');
  else if (fallback.length > MAX_FALLBACK) errors.push(`fallback allows at most ${MAX_FALLBACK} models (got ${fallback.length})`);
  else {
    for (const [index, entry] of fallback.entries()) {
      const prefix = `fallback entry ${index + 1}: `;
      if (typeof entry === 'string') checkRuntime(provider, entry, prefix);
      else if (isPlainObject(entry)) {
        const { provider: fallbackProvider = provider } = entry;
        checkRuntime(fallbackProvider, entry.model, prefix);
      }
      else errors.push(`${prefix}must be a model id or a provider/model object`);
    }
  }

  if (reasoningEffort != null && reasoningEffort !== '') {
    if (agent !== 'claude') errors.push(`effort is not supported for ${agent} profiles yet`);
    else if (typeof reasoningEffort !== 'string') errors.push('effort must be a string');
    else if (!CLAUDE_CODE_EFFORTS.includes(reasoningEffort)) {
      errors.push(`effort "${reasoningEffort}" is not supported (supported: ${CLAUDE_CODE_EFFORTS.join(', ')})`);
    }
  }
  return { ok: errors.length === 0, errors };
}

export function validateOrchestratorProfiles(roles, providers = [], { agents = [] } = {}) {
  const { orchestratorProfiles = {}, defaultOrchestratorProfile } = roles ?? {};
  if (!isPlainObject(orchestratorProfiles)) return { ok: false, errors: ['orchestratorProfiles must be a plain object'] };

  const errors = [];
  for (const [name, profile] of Object.entries(orchestratorProfiles)) {
    const result = validateOrchestratorProfile(name, profile, providers, { agents });
    for (const error of result.errors) errors.push(`profile "${name}": ${error}`);
  }
  if (defaultOrchestratorProfile != null) {
    if (typeof defaultOrchestratorProfile !== 'string') errors.push('defaultOrchestratorProfile must be a string');
    else if (defaultOrchestratorProfile !== DEFAULT_PROFILE && !Object.hasOwn(orchestratorProfiles, defaultOrchestratorProfile)) {
      errors.push(`profile "${defaultOrchestratorProfile}": unknown defaultOrchestratorProfile`);
    }
  }
  return { ok: errors.length === 0, errors };
}

export function validateProjectOrchestrator({ policy = {}, lanes = [] } = {}, roles) {
  const owner = resolveOwner(policy, roles);
  const errors = [];
  if (!owner.ok) errors.push(owner.error);
  else if (policy?.allowOwnerLane !== true && lanes.some((lane) => lane?.agent === owner.agent && lane.enabled !== false)) {
    errors.push(`owner ${owner.agent} also has a worker lane; set policy.allowOwnerLane to allow it`);
  }
  return { ok: errors.length === 0, errors, owner };
}

function registryIssue(providers, entry) {
  const { kind, provider, model } = entry;
  const label = `fallback ${provider || '(no provider)'}:${model}`;
  const row = providers.find((p) => p && p.id === provider);
  if (!row) return {
    entry: { ...entry, reason: 'provider-not-registered' },
    message: kind === 'primary' ? `provider "${provider}" is not registered` : `${label}: provider is not registered`
  };
  if (!model || /\s/.test(model)) return null;
  const refs = providerModelRefs(row);
  if (!refs.length || refs.includes(model)) return null;
  const shown = refs.slice(0, 12).join(', ');
  return {
    entry: { ...entry, reason: 'model-not-registered' },
    message: kind === 'primary'
      ? `model "${model}" is not registered for provider "${provider}" (registered: ${shown}${refs.length > 12 ? `, +${refs.length - 12} more` : ''})`
      : `${label}: model is not registered for provider "${provider}"`
  };
}

function recordRegistryIssue({ errors, warnings, stale }, issue, savedEntries) {
  if (!issue) return;
  const { entry, message } = issue;
  if (savedEntries.some((saved) => saved?.provider === entry.provider && saved?.model === entry.model)) {
    warnings.push(`${message} (unchanged saved entry)`);
    stale.push(entry);
  } else {
    errors.push(message);
  }
}

export function staleRoleEntries(roleId, cfg = {}, providers = []) {
  const { provider, model, fallback } = normalizeRole(roleId, cfg);
  const entries = fallback.map((entry, index) => ({ kind: 'fallback', index, ...entry }));
  if (provider) entries.unshift({ kind: 'primary', provider, model });
  const stale = [];
  for (const entry of entries) {
    if (entry.provider === NATIVE_PROVIDER || (roleId === 'orchestrator' && entry.provider !== 'anthropic')) continue;
    const issue = registryIssue(providers, entry);
    if (issue) stale.push(issue.entry);
  }
  return stale;
}

// Server-side gate for POST /api/roles/apply: the role must be a known role, the
// provider a registered one, and the model either one of the ids the provider's
// registry row lists or — when the row lists none — any well-formed string.
// Registry drift on an unchanged saved entry is reported as a warning.
export function validateRoleAssignment(roleId, cfg = {}, providers = [], { agents = [], saved } = {}) {
  const diagnostics = { errors: [], warnings: [], stale: [] };
  const { errors, warnings, stale } = diagnostics;
  if (!ROLES.includes(roleId)) errors.push(`unknown role "${roleId}" (expected one of: ${ROLES.join(', ')})`);
  const provider = typeof cfg.provider === 'string' ? cfg.provider.trim() : '';
  const model = typeof cfg.model === 'string' ? cfg.model.trim() : '';
  const incompatible = roleId === 'orchestrator' && provider && provider !== 'anthropic' && provider !== NATIVE_PROVIDER;
  if (!provider) errors.push('provider is required');
  if (!model) errors.push('model is required');
  else if (/\s/.test(model)) errors.push('model must not contain whitespace');
  if (provider) {
    if (provider === NATIVE_PROVIDER) {
      if (roleId !== 'reviewer') errors.push(nativeOnlyError);
      else if (model && !/\s/.test(model) && !nativeAgentFor(model, agents)) errors.push(nativeMissingError(model));
    } else {
      const issue = registryIssue(providers, { kind: 'primary', provider, model });
      recordRegistryIssue(diagnostics, issue, incompatible ? [] : [saved]);
    }
  }
  // Runtime fit: Claude Code runs Anthropic models only (incident 2026-11-27: the Settings tab
  // wrote gpt-6.1-sol into ~/.claude/settings.json).
  if (incompatible) {
    errors.push(`orchestrator runs in Claude Code, which runs Anthropic models only (provider "${provider}")`);
  }
  const extra = validateEffortAndFallback(roleId, { ...cfg, provider, model }, providers, { agents, saved });
  errors.push(...extra.errors);
  warnings.push(...extra.warnings);
  stale.push(...extra.stale);
  return { ok: errors.length === 0, ...diagnostics, roleId, provider, model, reasoningEffort: extra.reasoningEffort, fallback: extra.fallback };
}

// Pure T20 apply gate. It only evaluates supplied evidence; callers own probing,
// JEV requests, persistence, and writes.
export function validateRoleApply(roleId, cfg = {}, providers = [], {
  agents = [], saved, test = null, jev = null, override = null, now = Date.now(), testMaxAgeMs = 10 * 60 * 1000
} = {}) {
  const assignment = validateRoleAssignment(roleId, cfg, providers, { agents, saved });
  const errors = [...assignment.errors];
  const model = assignment.model;
  const provider = assignment.provider;

  const minClass = roleId !== 'orchestrator' || meetsOrchestratorClass('claude', model);
  if (!minClass) errors.push(`model "${model}" is below the orchestrator minimum class for claude`);

  const testedAt = typeof test?.at === 'string' ? Date.parse(test.at) : NaN;
  const liveTest = test?.ok === true
    && test?.modelFound !== false
    && test?.roleId === roleId
    && test?.provider === provider
    && test?.model === model
    && Number.isFinite(testedAt)
    && testedAt <= now
    && now - testedAt <= testMaxAgeMs;
  if (!liveTest) errors.push('a current matching successful live test is required');

  const hasOverride = typeof override?.by === 'string' && override.by.trim() !== ''
    && typeof override?.reason === 'string' && override.reason.trim() !== '';
  const jevAccepted = jev?.decision === 'accept';
  const jevPasses = jevAccepted || hasOverride;
  if (!jevPasses) errors.push('JEV must accept the role change or an operator override with by and reason is required');

  const recordedOverride = !jevAccepted && hasOverride
    ? { by: override.by, reason: override.reason, at: new Date(now).toISOString() }
    : null;
  const checks = { assignment: assignment.ok, minClass, liveTest, jev: jevPasses };
  const blocked = errors.length > 0;
  const { warnings, stale } = assignment;
  return { ok: !blocked, blocked, checks, errors, override: recordedOverride,
    ...(warnings.length ? { warnings, stale } : {}) };
}

// T20 effort + fallback check. Effort must be one of the values the role's runtime supports
// (role-capabilities.mjs); each fallback must be a registered provider and, when that provider
// lists models, one of them. Unset effort / empty fallback are always valid.
export function validateEffortAndFallback(roleId, cfg = {}, providers = [], { agents = [], saved } = {}) {
  const diagnostics = { errors: [], warnings: [], stale: [] };
  const { errors } = diagnostics;
  const provider = typeof cfg.provider === 'string' ? cfg.provider.trim() : '';
  const model = typeof cfg.model === 'string' ? cfg.model.trim() : '';
  const caps = roleCapabilities(roleId, { provider, model });
  const effort = cfg.reasoningEffort == null || cfg.reasoningEffort === '' ? null : String(cfg.reasoningEffort).trim();
  if (effort !== null) {
    if (!caps.effort) errors.push(`effort "${effort}" is not supported: ${caps.effortReason}`);
    else if (!caps.effort.includes(effort)) errors.push(`effort "${effort}" is not supported (supported: ${caps.effort.join(', ')})`);
  }
  const raw = Array.isArray(cfg.fallback) ? cfg.fallback : [];
  if (cfg.fallback != null && !Array.isArray(cfg.fallback)) errors.push('fallback must be a list');
  // A malformed entry is an error, never silently dropped (dropping it would apply a shorter list).
  raw.forEach((e, i) => {
    const m = typeof e === 'string' ? e : (e && typeof e === 'object' ? e.model : null);
    if (typeof m !== 'string' || !m.trim() || /\s/.test(m.trim())) errors.push(`fallback entry ${i + 1}: model must be a non-empty id without spaces`);
  });
  const fallback = fallbackList(raw, { provider, model });
  if (raw.length > MAX_FALLBACK) errors.push(`fallback allows at most ${MAX_FALLBACK} models (got ${raw.length})`);
  if (fallback.length && caps.fallback !== 'models') {
    errors.push(caps.fallback === 'fixed' ? `${roleId} has a fixed fallback (MS Decision); fallback models are not used` : `${roleId} has no fallback`);
  }
  // Resolve legacy string entries using their own saved primary provider.
  const savedFallback = saved ? normalizeRole(roleId, saved).fallback : [];
  for (const [index, f] of fallback.entries()) {
    const label = `fallback ${f.provider || '(no provider)'}:${f.model}`;
    if (f.provider === NATIVE_PROVIDER) {
      if (roleId !== 'reviewer') errors.push(`${label}: ${nativeOnlyError}`);
      else if (!nativeAgentFor(f.model, agents)) errors.push(`${label}: ${nativeMissingError(f.model)}`);
      continue;
    }
    if (roleId === 'orchestrator' && f.provider !== 'anthropic') { errors.push(`${label}: Claude Code runs Anthropic models only`); continue; }
    const issue = registryIssue(providers, { kind: 'fallback', index, ...f });
    recordRegistryIssue(diagnostics, issue, savedFallback);
  }
  return { ok: errors.length === 0, ...diagnostics, reasoningEffort: effort, fallback };
}

// Non-network validation against the provider registry + key vault. A ready scanned
// agent takes the place of registry + key checks for the reviewer's "native" provider.
export function validateRoleConfig(roleId, cfg, providers = [], { stateDir, env = process.env, agents = [] } = {}) {
  const c = normalizeRole(roleId, cfg);
  const errors = [];
  if (!c.provider) errors.push('provider is required');
  if (!c.model) errors.push('model is required');
  if (c.model && /\s/.test(c.model)) errors.push('model must not contain whitespace');
  if (c.provider === NATIVE_PROVIDER) {
    if (roleId !== 'reviewer') errors.push(nativeOnlyError);
    else if (c.model && !/\s/.test(c.model) && !nativeAgentFor(c.model, agents)) errors.push(nativeMissingError(c.model));
  } else if (c.provider) {
    const p = providers.find((x) => x.id === c.provider);
    if (!p) errors.push(`provider "${c.provider}" is not registered`);
    else {
      for (const e of validateProvider(p)) errors.push(`provider: ${e}`);
      const keyed = providerKeyInfo(c.provider, { kind: p.kind, envKey: p.auth && p.auth.envKey, stateDir, env });
      if (!keyed.found) errors.push(`provider "${c.provider}" has no key configured`);
    }
  }
  return { ok: errors.length === 0, errors, roleId, provider: c.provider, model: c.model };
}

// Network connection + dynamic model-availability test. `discoverImpl` and
// `keyImpl` are injectable for tests; defaults hit the real discovery path.
export async function testRoleConnection(roleId, cfg, providers = [], {
  stateDir, env = process.env, timeoutMs = 15000, discoverImpl = discoverProviderModels, keyImpl = readProviderKey, agents = []
} = {}) {
  const c = normalizeRole(roleId, cfg);
  const base = { roleId, provider: c.provider, model: c.model };
  const v = validateRoleConfig(roleId, cfg, providers, { stateDir, env, agents });
  if (!v.ok) return { ...base, ok: false, error: 'invalid config', errors: v.errors };
  if (roleId === 'reviewer' && c.provider === NATIVE_PROVIDER) {
    // The agent's own CLI login is the proof: never probe discovery or a Tencent key
    // (Tencent Token Plan terms).
    const agent = nativeAgentFor(c.model, agents);
    return { ...base, ok: true, native: true, agent: agent.id, modelFound: true, latencyMs: null, count: null, models: [], error: null };
  }
  const p = providers.find((x) => x.id === c.provider);
  const key = keyImpl(c.provider, { kind: p.kind, envKey: p.auth && p.auth.envKey, stateDir, env });
  const started = Date.now();
  let result;
  try { result = await discoverImpl(p, key, { timeoutMs }); }
  catch (e) { result = { ok: false, error: 'api_unreachable', detail: String((e && e.message) || e) }; }
  const latencyMs = Date.now() - started;
  const models = Array.isArray(result && result.models) ? result.models : [];
  const ids = new Set(models.map(modelId).map(stripPrefix).filter(Boolean));
  const modelFound = ids.has(stripPrefix(c.model));
  return {
    ...base,
    ok: !!(result && result.ok),
    latencyMs,
    modelFound,
    count: models.length,
    models: models.map(modelId).filter(Boolean).slice(0, 30),
    error: (result && result.error) || null,
    status: (result && result.status) ?? null,
    endpoint: (result && result.endpoint) || null
  };
}
