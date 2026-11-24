// Per-role configuration validation and connection/model-availability testing.
// Reuses the provider registry, key vault and discovery path — no new network code.

import { validateProvider } from './provider-registry.mjs';
import { providerKeyInfo, readProviderKey } from './provider-vault.mjs';
import { discoverProviderModels } from './provider-discovery.mjs';
import { normalizeRole } from './role-config.mjs';

const modelId = (m) => (m && (m.id || m.slug || m.name || m.model)) || '';
const stripPrefix = (s) => String(s || '').replace(/^[^/]+\//, '');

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
