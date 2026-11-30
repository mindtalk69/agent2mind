// Per-role configuration validation and connection/model-availability testing.
// Reuses the provider registry, key vault and discovery path — no new network code.

import { validateProvider } from './provider-registry.mjs';
import { providerKeyInfo, readProviderKey } from './provider-vault.mjs';
import { discoverProviderModels } from './provider-discovery.mjs';
import { normalizeRole, ROLES, fallbackList, MAX_FALLBACK } from './role-config.mjs';
import { roleCapabilities } from './role-capabilities.mjs';

const modelId = (m) => (m && (m.id || m.slug || m.name || m.model)) || '';
const stripPrefix = (s) => String(s || '').replace(/^[^/]+\//, '');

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

// Server-side gate for POST /api/roles/apply: the role must be a known role, the
// provider a registered one, and the model either one of the ids the provider's
// registry row lists or — when the row lists none — any well-formed string.
// One distinct error per failed condition; fails closed.
export function validateRoleAssignment(roleId, cfg = {}, providers = []) {
  const errors = [];
  if (!ROLES.includes(roleId)) errors.push(`unknown role "${roleId}" (expected one of: ${ROLES.join(', ')})`);
  const provider = typeof cfg.provider === 'string' ? cfg.provider.trim() : '';
  const model = typeof cfg.model === 'string' ? cfg.model.trim() : '';
  if (!provider) errors.push('provider is required');
  if (!model) errors.push('model is required');
  else if (/\s/.test(model)) errors.push('model must not contain whitespace');
  if (provider) {
    const row = providers.find((p) => p && p.id === provider);
    if (!row) errors.push(`provider "${provider}" is not registered`);
    else if (model && !/\s/.test(model)) {
      const refs = providerModelRefs(row);
      if (refs.length && !refs.includes(model)) {
        const shown = refs.slice(0, 12).join(', ');
        errors.push(`model "${model}" is not registered for provider "${provider}" (registered: ${shown}${refs.length > 12 ? `, +${refs.length - 12} more` : ''})`);
      }
    }
  }
  // Runtime fit: Claude Code runs Anthropic models only (incident 2026-11-27: the Settings tab
  // wrote gpt-6.1-sol into ~/.claude/settings.json).
  if (roleId === 'orchestrator' && provider && provider !== 'anthropic') {
    errors.push(`orchestrator runs in Claude Code, which runs Anthropic models only (provider "${provider}")`);
  }
  const extra = validateEffortAndFallback(roleId, { ...cfg, provider, model }, providers);
  errors.push(...extra.errors);
  return { ok: errors.length === 0, errors, roleId, provider, model, reasoningEffort: extra.reasoningEffort, fallback: extra.fallback };
}

// T20 effort + fallback check. Effort must be one of the values the role's runtime supports
// (role-capabilities.mjs); each fallback must be a registered provider and, when that provider
// lists models, one of them. Unset effort / empty fallback are always valid.
export function validateEffortAndFallback(roleId, cfg = {}, providers = []) {
  const errors = [];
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
  for (const f of fallback) {
    const label = `fallback ${f.provider || '(no provider)'}:${f.model}`;
    if (roleId === 'orchestrator' && f.provider !== 'anthropic') { errors.push(`${label}: Claude Code runs Anthropic models only`); continue; }
    const row = providers.find((p) => p && p.id === f.provider);
    if (!row) { errors.push(`${label}: provider is not registered`); continue; }
    const refs = providerModelRefs(row);
    if (refs.length && !refs.includes(f.model)) errors.push(`${label}: model is not registered for provider "${f.provider}"`);
  }
  return { ok: errors.length === 0, errors, reasoningEffort: effort, fallback };
}

// Non-network validation against the provider registry + key vault.
export function validateRoleConfig(roleId, cfg, providers = [], { stateDir, env = process.env } = {}) {
  const c = normalizeRole(roleId, cfg);
  const errors = [];
  if (!c.provider) errors.push('provider is required');
  if (!c.model) errors.push('model is required');
  if (c.model && /\s/.test(c.model)) errors.push('model must not contain whitespace');
  if (c.provider) {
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
  stateDir, env = process.env, timeoutMs = 15000, discoverImpl = discoverProviderModels, keyImpl = readProviderKey
} = {}) {
  const c = normalizeRole(roleId, cfg);
  const base = { roleId, provider: c.provider, model: c.model };
  const v = validateRoleConfig(roleId, cfg, providers, { stateDir, env });
  if (!v.ok) return { ...base, ok: false, error: 'invalid config', errors: v.errors };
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
