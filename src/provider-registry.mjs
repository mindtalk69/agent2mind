import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import * as P from './paths.mjs';
import { backupFile } from './backup.mjs';
import { PROVIDER_KINDS, PROVIDER_KIND_IDS, kindMeta, providerEnvKey, canonicalEndpoint, canonicalKind, foundryGooseEndpoint, piAzureKeyEnvName } from './provider-kinds.mjs';
import { ADAPTERS, canBind, providerEnv, kindDefaultEndpoint } from './provider-adapters.mjs';
import { providerKeyInfo, providerKeyFile } from './provider-vault.mjs';
import { CLOUD_REGIONS, projectEquirectangular } from './geo.mjs';

const read = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
const ID_RE = /^[a-z][a-z0-9-]{1,31}$/;
const MODEL_RE = /^[^\s]+$/;

export const providersFile = () => process.env.AGENT2MIND_PROVIDERS || P.dataFile('providers.json');

export function loadProviders({ file = providersFile() } = {}) {
  const raw = read(file);
  if (!raw) return { version: 1, providers: [] };
  let j;
  try { j = JSON.parse(raw); } catch { return { version: 1, providers: [] }; }
  if (!j || !Array.isArray(j.providers)) return { version: 1, providers: [] };
  // Heal an origin-only first-party endpoint on read as well as on write, so an
  // older providers.json still points the adapters at /v1.
  const providers = j.providers.map((p) => {
    if (!p || typeof p !== 'object') return p;
    const kind = canonicalKind(p.kind);
    const endpoint = canonicalEndpoint(kind, p.endpoint || p.baseUrl);
    return { ...p, kind, ...(endpoint && endpoint !== p.endpoint ? { endpoint } : {}) };
  });
  return { version: 1, ...j, providers };
}

export function saveProviders(data, { file = providersFile(), backup = true } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const next = JSON.stringify({ version: 1, updated: new Date().toISOString(), providers: data.providers || [],
    models: data.models || [], targets: data.targets || [], bindings: data.bindings || [] }, null, 2) + '\n';
  const before = read(file);
  const saved = backup && before ? backupFile(file) : null;
  // Write-then-rename works even when the other account owns the existing file:
  // both accounts have write access to the repo directory through its ACL.
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, next, { mode: 0o644 });
  fs.renameSync(tmp, file);
  return { file, backup: saved, providers: data.providers || [] };
}

// Explicit targets never inherit the service account's HOME. Only the legacy
// default target uses the existing process-level path configuration.
export function defaultTarget() {
  return { id: 'default', account: os.userInfo().username, home: P.HOME,
    providersPath: providersFile(), statePath: P.STATE_DIR, appliesItself: true };
}

export function targetPath(target, relative = '') {
  if (!target || !path.isAbsolute(target.home || '')) throw new Error('target home must be absolute');
  const home = path.resolve(target.home);
  const resolved = path.resolve(home, relative);
  const tail = path.relative(home, resolved);
  if (tail === '..' || tail.startsWith('..' + path.sep) || path.isAbsolute(tail)) {
    throw new Error('path escapes target home');
  }
  return resolved;
}

// Real path of a file that may not exist yet: realpath of its deepest existing ancestor plus the
// remaining segments, so a symlinked directory cannot move a write elsewhere (review N1).
export function realPathOf(file) {
  let cur = path.resolve(String(file || ''));
  const rest = [];
  for (;;) {
    try { return path.join(fs.realpathSync(cur), ...rest.reverse()); }
    catch { const parent = path.dirname(cur); if (parent === cur) return path.resolve(String(file || '')); rest.push(path.basename(cur)); cur = parent; }
  }
}
export function sameRealDir(a, b) { return realPathOf(a) === realPathOf(b); }
// Only this agent home may apply its own provider plan; any other self-applying target is
// downgraded to pending, never written (security review S-B1, T17a F1). Every route that turns a
// stored or posted target into a plan goes through here or through strategy safeTargets().
export function homeSafeTarget(target) {
  return target && target.appliesItself && !sameRealDir(target.home, P.HOME) ? { ...target, appliesItself: false } : target;
}

export function normalizeTarget(raw) {
  if (!raw || !ID_RE.test(raw.id || '') || !String(raw.account || '').trim()) throw new Error('invalid target');
  const home = targetPath(raw);
  const target = { id: raw.id, account: String(raw.account), home,
    providersPath: raw.providersPath && path.isAbsolute(raw.providersPath)
      ? path.resolve(raw.providersPath) : targetPath({ home }, raw.providersPath || '.config/agent2mind/providers.json'),
    statePath: targetPath({ home }, raw.statePath || '.config/agent2mind'),
    appliesItself: raw.appliesItself === true };
  return target;
}

export function loadTargets(options = {}) {
  return (loadProviders(options).targets || []).map(normalizeTarget);
}

export function saveTargets(targets, options = {}) {
  const rows = targets.map(normalizeTarget);
  if (new Set(rows.map((t) => t.id)).size !== rows.length) throw new Error('duplicate target');
  return saveProviders({ ...loadProviders(options), targets: rows }, options);
}

export function resolveTarget(strategy, id = 'default', { file = providersFile() } = {}) {
  const targets = [...(strategy?.targets || []), ...(loadProviders({ file }).targets || [])];
  const target = targets.find((t) => t.id === id);
  if (target) return homeSafeTarget(normalizeTarget(target));
  if (id === 'default') return { ...defaultTarget(), providersPath: file };
  throw new Error(`unknown target: ${id}`);
}

export function normalizeModel(raw) {
  if (!raw || !MODEL_RE.test(raw.id || '') || !ID_RE.test(raw.providerId || '') ||
      !MODEL_RE.test(raw.deployment || raw.id || '') ||
      !['responses', 'chat'].includes(raw.wireApi)) throw new Error('invalid model');
  if (raw.verifiedAt != null && !Number.isFinite(Date.parse(raw.verifiedAt))) throw new Error('invalid model verifiedAt');
  return { id: raw.id, providerId: raw.providerId, deployment: raw.deployment || raw.id,
    wireApi: raw.wireApi, source: raw.source || 'manual', verifiedAt: raw.verifiedAt || null };
}

export function saveModels(models, options = {}) {
  const data = loadProviders(options);
  const rows = models.map(normalizeModel);
  if (new Set(rows.map((m) => m.id)).size !== rows.length) throw new Error('duplicate model');
  for (const m of rows) if (!data.providers.some((p) => p.id === m.providerId)) throw new Error(`unknown provider: ${m.providerId}`);
  return saveProviders({ ...data, models: rows }, options);
}

export function loadModels(options = {}) {
  return (loadProviders(options).models || []).map(normalizeModel);
}

export function normalizeBinding(raw) {
  if (!raw || !raw.agent || !ID_RE.test(raw.target || '') || !['native', 'provider'].includes(raw.mode)) throw new Error('invalid binding');
  if (raw.mode === 'provider' && !ID_RE.test(raw.providerId || '')) throw new Error('binding requires providerId');
  if (raw.modelId && !MODEL_RE.test(raw.modelId)) throw new Error('invalid binding modelId');
  const fallback = raw.fallback || [];
  if (!Array.isArray(fallback) || fallback.some((id) => !ID_RE.test(id) || id === raw.providerId)) throw new Error('invalid binding fallback');
  return { agent: raw.agent, target: raw.target, mode: raw.mode,
    providerId: raw.mode === 'native' ? null : raw.providerId,
    modelId: raw.modelId || null, fallback: [...new Set(fallback)] };
}

// Keep legacy fields intact for existing callers. Explicit pairs always win,
// including an explicit native binding that overrides a legacy provider.
export function migrateBindings(strategy) {
  const next = clone(strategy || {});
  next.bindings = (next.bindings || []).map(normalizeBinding);
  for (const a of next.agents || []) {
    if (next.bindings.some((b) => b.agent === a.id && b.target === 'default')) continue;
    const providerId = a.provider && a.provider !== 'native' ? a.provider : null;
    next.bindings.push(normalizeBinding({ agent: a.id, target: 'default',
      mode: providerId ? 'provider' : 'native', providerId,
      modelId: providerId ? a.providerModels?.[providerId] : a.model,
      fallback: a.providerFallback || [] }));
  }
  return next;
}

export function loadBindings(options = {}) {
  return (loadProviders(options).bindings || []).map(normalizeBinding);
}

export function saveBindings(bindings, options = {}) {
  const rows = bindings.map(normalizeBinding);
  if (new Set(rows.map((b) => JSON.stringify([b.agent, b.target]))).size !== rows.length) throw new Error('duplicate binding');
  return saveProviders({ ...loadProviders(options), bindings: rows }, options);
}

export function resolveBinding(strategy, agent, { target = 'default', file = providersFile() } = {}) {
  const resolvedTarget = resolveTarget(strategy, target, { file });
  const explicit = [...(strategy?.bindings || []), ...loadBindings({ file })]
    .find((b) => b.agent === agent && b.target === target);
  const binding = explicit ? normalizeBinding(explicit) : target === 'default'
    ? migrateBindings(strategy).bindings.find((b) => b.agent === agent && b.target === target) : null;
  if (!binding) throw new Error(`unknown binding: ${agent}/${target}`);
  return { ...binding, resolvedTarget };
}

// Default-target bindings migrated from legacy deployment selections may refer
// to a deployment absent from the separate model catalog. Named targets stay strict.
function bindingModel(binding, provider, registry) {
  if (!binding.modelId || binding.mode === 'native') return null;
  const model = (registry.models || []).find((m) => m.id === binding.modelId && m.providerId === binding.providerId);
  if (model) return model;
  if (binding.target === 'default' && provider) return {
    id: binding.modelId, providerId: provider.id, deployment: binding.modelId,
    wireApi: provider.wireApi || kindMeta(provider.kind).codexWireApi || 'responses'
  };
  throw new Error(`unknown model: ${binding.modelId}`);
}

// Pure resolution against supplied records; adapters can pass home explicitly
// and never fall back to process.env.HOME for a named target.
export function resolveBindingRecords(binding, target, registry) {
  const b = normalizeBinding(binding);
  if (b.target !== target.id) throw new Error('binding target mismatch');
  const resolvedTarget = normalizeTarget(target);
  const provider = b.mode === 'native' ? null : registry.providers.find((p) => p.id === b.providerId);
  if (b.mode === 'provider' && !provider) throw new Error(`unknown provider: ${b.providerId}`);
  const model = bindingModel(b, provider, registry);
  return { binding: b, target: resolvedTarget, home: resolvedTarget.home, provider, model };
}

function modelRows(models) {
  const rows = Array.isArray(models) ? models : String(models || '').split(',');
  const out = [];
  for (const row of rows) {
    if (row == null) continue;
    const item = typeof row === 'string' ? { id: row.trim() } : row;
    const id = String(item.id || '').trim();
    if (!id) continue;
    if (!MODEL_RE.test(id)) throw new Error(`model id "${id}" must be one token (no whitespace)`);
    out.push({
      id,
      ...(item.label ? { label: String(item.label) } : {}),
      ...(item.deployment ? { deployment: String(item.deployment) } : {})
    });
  }
  const seen = new Set();
  return out.filter((m) => (seen.has(m.id) ? false : (seen.add(m.id), true)));
}

function validUrl(value) {
  try {
    const u = new URL(value);
    if (u.username || u.password) return false;
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch { return false; }
}

export function validateProvider(raw) {
  const errors = [];
  if (!raw || typeof raw !== 'object') return ['provider must be an object'];
  raw = { ...raw, kind: canonicalKind(raw.kind) };
  if (!ID_RE.test(String(raw.id || ''))) errors.push('id must be 2-32 chars: a-z, 0-9 or -');
  if (!Object.prototype.hasOwnProperty.call(PROVIDER_KINDS, raw.kind)) errors.push(`kind must be one of: ${PROVIDER_KIND_IDS.join(', ')}`);
  const meta = Object.prototype.hasOwnProperty.call(PROVIDER_KINDS, raw.kind) ? PROVIDER_KINDS[raw.kind] : null;
  if (raw.auth && raw.auth.mode && meta && !meta.authModes.includes(raw.auth.mode)) {
    errors.push(`auth.mode must be one of: ${meta.authModes.join(', ')}`);
  }
  if (raw.registrationMethod != null && !['api-key', 'cli', 'browser', 'endpoint'].includes(raw.registrationMethod)) errors.push('invalid registrationMethod');
  if (raw.validation != null && (typeof raw.validation !== 'object' || typeof raw.validation.ok !== 'boolean' || !['status', 'method', 'validatedAt'].every((k) => typeof raw.validation[k] === 'string'))) errors.push('invalid validation record');
  const endpoint = String(raw.endpoint || raw.baseUrl || '').trim();
  if (endpoint && !validUrl(endpoint)) errors.push('endpoint must be an http(s) URL');
  if (meta && ['azure-foundry', 'azure-openai', 'custom-openai', 'qwen'].includes(raw.kind) && !endpoint) {
    errors.push(`endpoint is required for ${meta.label}`);
  }
  // A `{WorkspaceId}` template parses as a URL, so the generic check above
  // cannot reject it; a Qwen endpoint must be the operator's real workspace.
  if (raw.kind === 'qwen' && /[{}]/.test(endpoint)) {
    errors.push('endpoint must be the actual workspace URL; replace the {WorkspaceId} template with your workspace id');
  }
  if (raw.apiVersion != null && String(raw.apiVersion).trim() && /\s/.test(String(raw.apiVersion))) errors.push('apiVersion must not contain whitespace');
  if (raw.wireApi != null && String(raw.wireApi).trim() && !['responses', 'chat'].includes(String(raw.wireApi))) errors.push('wireApi must be responses or chat');
  if (raw.auth && raw.auth.envKey != null && String(raw.auth.envKey).trim() && !/^[A-Z][A-Z0-9_]*$/.test(String(raw.auth.envKey))) {
    errors.push('auth.envKey must be an uppercase environment name');
  }
  // Where the provider runs, for the dashboard map: a known cloud region or declared coordinates.
  if (raw.region != null && String(raw.region).trim() && !Object.hasOwn(CLOUD_REGIONS, String(raw.region).trim().toLowerCase())) errors.push('region must be a known cloud region such as southeastasia or us-east-1');
  if (raw.geo != null && !projectEquirectangular(raw.geo)) errors.push('geo must be { lat, lon } within -90..90 and -180..180');
  if (raw.gooseId != null && String(raw.gooseId).trim() && !/^[a-z][a-z0-9_]*$/.test(String(raw.gooseId))) errors.push('gooseId must be a lowercase identifier');
  let models = [];
  try { models = modelRows(raw.models); } catch (e) { errors.push(String(e.message || e)); }
  return errors;
}

export function normalizeProvider(raw) {
  const errors = validateProvider(raw);
  if (errors.length) {
    const err = new Error('invalid provider: ' + errors.join('; '));
    err.status = 400;
    throw err;
  }
  raw = { ...raw, kind: canonicalKind(raw.kind) };
  const meta = kindMeta(raw.kind);
  const id = String(raw.id).trim().toLowerCase();
  return {
    id,
    label: String(raw.label || meta.label).trim(),
    kind: raw.kind,
    endpoint: canonicalEndpoint(raw.kind, raw.endpoint || raw.baseUrl),
    ...(raw.baseUrl && raw.baseUrl !== raw.endpoint ? { baseUrl: canonicalEndpoint(raw.kind, raw.baseUrl) } : {}),
    ...(raw.apiVersion ? { apiVersion: String(raw.apiVersion).trim() } : {}),
    ...(raw.wireApi ? { wireApi: String(raw.wireApi) } : {}),
    ...(raw.gooseId ? { gooseId: String(raw.gooseId) } : {}),
    ...(raw.region && String(raw.region).trim() ? { region: String(raw.region).trim().toLowerCase() } : {}),
    ...(raw.geo ? { geo: { lat: Number(raw.geo.lat), lon: Number(raw.geo.lon), ...(raw.geo.label ? { label: String(raw.geo.label).trim().slice(0, 60) } : {}) } } : {}),
    auth: {
      mode: (raw.auth && raw.auth.mode) || meta.authModes[0],
      envKey: (raw.auth && raw.auth.envKey) || meta.envKey
    },
    ...(raw.registrationMethod ? { registrationMethod: raw.registrationMethod } : {}),
    ...(raw.validation ? { validation: { ok: raw.validation.ok, status: raw.validation.status, method: raw.validation.method, validatedAt: raw.validation.validatedAt, ...(raw.validation.detail ? { detail: String(raw.validation.detail) } : {}) } } : {}),
    models: modelRows(raw.models),
    source: raw.source === 'import' ? 'import' : 'manual',
    createdAt: raw.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
}

// `/api/providers/<id>/<suffix>` → id, or null when the path has no id segment.
// `/api/providers/discover` also ends with `/discover`; without this guard it
// parsed as an empty id and the generic (unregistered) discover route was
// unreachable, so the form's "Test key & fetch models" always answered
// "provider not registered".
export function providerRouteId(pathname, suffix) {
  const prefix = '/api/providers/';
  const tail = '/' + suffix;
  const value = String(pathname || '');
  if (!value.startsWith(prefix) || !value.endsWith(tail)) return null;
  const raw = value.slice(prefix.length, value.length - tail.length);
  if (!raw || raw.includes('/')) return null;
  try { return decodeURIComponent(raw); } catch { return null; }
}

export function providerById(id, { file = providersFile() } = {}) {
  return loadProviders({ file }).providers.find((p) => p.id === String(id || '').trim().toLowerCase()) || null;
}

export function addProvider(raw, { file = providersFile() } = {}) {
  const data = loadProviders({ file });
  const provider = normalizeProvider(raw);
  if (data.providers.some((p) => p.id === provider.id)) throw new Error('provider already registered: ' + provider.id);
  data.providers.push(provider);
  saveProviders(data, { file });
  return provider;
}

export function updateProvider(id, raw, { file = providersFile() } = {}) {
  const data = loadProviders({ file });
  const idx = data.providers.findIndex((p) => p.id === String(id || '').trim().toLowerCase());
  if (idx < 0) throw new Error('unknown provider: ' + id);
  const previous = data.providers[idx];
  const changed = ['kind', 'endpoint', 'apiVersion', 'wireApi', 'auth', 'registrationMethod'].some((k) => k in raw && JSON.stringify(raw[k]) !== JSON.stringify(previous[k]));
  const next = normalizeProvider({ ...previous, ...(changed ? { validation: undefined } : {}), ...raw, id: previous.id });
  next.createdAt = data.providers[idx].createdAt || next.createdAt;
  data.providers[idx] = next;
  saveProviders(data, { file });
  return next;
}

export function removeProvider(id, { file = providersFile() } = {}) {
  const data = loadProviders({ file });
  const before = data.providers.length;
  data.providers = data.providers.filter((p) => p.id !== String(id || '').trim().toLowerCase());
  if (data.providers.length === before) throw new Error('unknown provider: ' + id);
  saveProviders(data, { file });
  return data.providers;
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

export function bindProvider(strategy, { agent, provider, fallback = [], model = '' }, { file = providersFile() } = {}) {
  if (!strategy || !Array.isArray(strategy.agents)) throw new Error('strategy must have an agents array');
  const entry = strategy.agents.find((a) => a.id === agent);
  if (!entry) throw new Error(`unknown agent: ${agent}`);
  const wanted = String(provider || 'native').trim();
  const fallbacks = (Array.isArray(fallback) ? fallback : String(fallback || '').split(','))
    .map((x) => String(x || '').trim()).filter(Boolean);
  const registry = loadProviders({ file });
  const byId = Object.fromEntries(registry.providers.map((p) => [p.id, p]));
  const primary = wanted === 'native' ? null : byId[wanted];
  if (wanted !== 'native' && !primary) throw new Error(`unknown provider: ${wanted}`);
  const primaryCheck = canBind(agent, primary || 'native');
  if (!primaryCheck.ok) throw new Error(primaryCheck.reason);
  if (primary && !(primary.models || []).length && !model) {
    throw new Error(`provider ${primary.id} has no models yet; fetch its deployments/models first or enter a model`);
  }
  const seen = new Set([wanted]);
  const fallbackProviders = [];
  for (const id of fallbacks) {
    if (id === wanted) throw new Error('a provider cannot be its own fallback');
    const p = byId[id];
    if (!p) throw new Error(`unknown fallback provider: ${id}`);
    if (seen.has(id)) continue;
    seen.add(id);
    const check = canBind(agent, p);
    if (!check.ok) throw new Error(check.reason);
    if (!(p.models || []).length) throw new Error(`fallback provider ${id} has no models yet; fetch them first`);
    fallbackProviders.push(p);
  }
  if (model && !MODEL_RE.test(String(model))) throw new Error('model must be one token (no whitespace)');
  const next = clone(strategy);
  const target = next.agents.find((a) => a.id === agent);
  target.provider = wanted;
  target.providerFallback = fallbackProviders.map((p) => p.id);
  target.providerModels = { ...(target.providerModels || {}) };
  if (model) target.providerModels[wanted] = String(model);
  else if (primary) target.providerModels[wanted] = String((primary.models[0] || {}).id || '');
  for (const p of fallbackProviders) {
    if (!target.providerModels[p.id]) target.providerModels[p.id] = String((p.models[0] || {}).id || '');
  }
  // The Fleet card, the generated lane and the model flag all read agent.model.
  // A provider binding must therefore also record the bound model there, not
  // only in providerModels; OpenCode addresses it as <provider>/<model>.
  const boundModel = target.providerModels[wanted] || '';
  if (wanted !== 'native' && boundModel) {
    target.model = agent === 'opencode' && !String(boundModel).startsWith(wanted + '/')
      ? `${wanted}/${boundModel}`
      : String(boundModel);
  }
  return { strategy: next, provider: primary, fallback: fallbackProviders, model: target.providerModels[wanted] || '' };
}

export function unbindProvider(strategy, id) {
  const next = clone(strategy);
  let changed = false;
  for (const a of next.agents) {
    if (a.provider === id) { a.provider = 'native'; changed = true; }
    if (Array.isArray(a.providerFallback) && a.providerFallback.includes(id)) {
      a.providerFallback = a.providerFallback.filter((x) => x !== id);
      changed = true;
    }
    if (a.providerModels && Object.prototype.hasOwnProperty.call(a.providerModels, id)) {
      delete a.providerModels[id];
      changed = true;
    }
  }
  return { strategy: next, changed };
}

export function providerModelFor(strategy, agent, providerId) {
  const entry = (strategy && strategy.agents || []).find((a) => a.id === agent) || {};
  const id = providerId || entry.provider;
  if (!id || id === 'native') return entry.model || '';
  return (entry.providerModels && entry.providerModels[id]) || '';
}

// Resolve the provider a dispatch should use. `fallback: true` picks the first
// configured fallback; otherwise the default binding is used.
export function resolveProvider(strategy, agent, { file = providersFile(), fallback = false, providerId = '', target = 'default' } = {}) {
  const explicit = [...(strategy?.bindings || []), ...loadBindings({ file })].some((b) => b.agent === agent && b.target === target);
  if (explicit || target !== 'default') {
    const binding = resolveBinding(strategy, agent, { target, file });
    const resolvedTarget = binding.resolvedTarget;
    const registry = loadProviders({ file: resolvedTarget.providersPath });
    const wanted = providerId || (fallback ? binding.fallback[0] : binding.providerId);
    const selected = { ...binding, mode: wanted ? 'provider' : 'native', providerId: wanted || null,
      modelId: wanted === binding.providerId ? binding.modelId : null, fallback: [] };
    const result = resolveBindingRecords(selected, resolvedTarget, registry);
    const check = canBind(agent, result.provider || 'native');
    if (!check.ok) throw new Error(check.reason);
    return { agent, provider: result.provider, kind: result.provider?.kind || 'native',
      model: result.model?.deployment || (result.provider?.models || [])[0]?.id ||
        (binding.mode === 'native' ? binding.modelId || '' : ''),
      source: result.provider ? (fallback ? 'fallback' : 'default') : 'native',
      experimental: !!check.experimental, target: resolvedTarget, home: resolvedTarget.home };
  }
  const entry = (strategy && strategy.agents || []).find((a) => a.id === agent) || {};
  const wanted = providerId || (fallback ? (entry.providerFallback || [])[0] : entry.provider);
  if (!wanted || wanted === 'native') return { agent, provider: null, kind: 'native', model: entry.model || '', source: 'native' };
  const provider = providerById(wanted, { file });
  if (!provider) throw new Error(`unknown provider binding for ${agent}: ${wanted}`);
  const model = providerModelFor(strategy, agent, wanted) || (provider.models[0] || {}).id || '';
  const check = canBind(agent, provider);
  if (!check.ok) throw new Error(check.reason);
  return { agent, provider, kind: provider.kind, model, source: fallback ? 'fallback' : 'default', experimental: !!check.experimental };
}

function keyRef(id, { stateDir = P.STATE_DIR } = {}) {
  const file = providerKeyFile(id, { stateDir });
  const home = P.HOME;
  if (home && file.startsWith(home + path.sep)) return '$HOME/' + path.relative(home, file).split(path.sep).join('/');
  return file;
}

const ENV_NAME = /^[A-Z_][A-Z0-9_]*$/;

// The placeholder endpoint the ownership probe below renders with. It lives
// only in the probe render: a skipped binding reports a fixed error category,
// never error text, so nothing of it can leak into a report.
const PROBE_ENDPOINT = 'https://a2m-owned-names-probe.invalid/v1';
const vaultReference = (file) => `$(cat "${file}" 2>/dev/null)`;

// `keyMarker` is a random token handed to the adapter in place of the vault path for this call only,
// so the one command substitution env.sh may contain - the vault reference - cannot be forged by a
// catalog value (endpoint, deployment, model): those are escaped like any other value. The variable
// name comes from providers.json too and is re-checked here, not only on save.
function envLine(name, value, { keyMarker = '', keyFile = '', asDefault = false } = {}) {
  if (!ENV_NAME.test(String(name))) return null;
  const raw = String(value);
  // One export per line: env.sh rewrites keep operator lines by matching `export X=` per line, so a value
  // with CR/LF would split into a second line that a later rewrite keeps unescaped. Leave it out.
  if (/[\r\n]/.test(raw)) return null;
  const vaultKey = keyMarker && keyFile && raw === vaultReference(keyMarker);
  // A literal closing brace would end the default's parameter expansion.
  const specialChars = asDefault ? /[\\"$`}]/g : /[\\"$`]/g;
  const safe = vaultKey ? vaultReference(keyFile) : raw.replace(specialChars, '\\$&');
  const assignment = asDefault ? `\${${name}-${safe}}` : safe;
  return `export ${name}="${assignment}"`;
}

// Exports for env.sh, plus the ownership bookkeeping Apply needs to decide
// which preserved lines it may drop. One pass over the bindings renders the
// lines and derives ownership, so it always matches exactly what this
// same render wrote:
// - `lines`: the export lines for env.sh.
// - `owned`: every variable name this pass rendered a line for. A name is
//   owned only when `envLine` returned a line for it — a value `envLine`
//   rejects (a CR/LF injection attempt) owns nothing, so its preserved
//   operator line stays. No placeholder probe feeds this set: a name nothing
//   writes now (a Tencent/codebuddy binding with no endpoint) owns nothing
//   and its operator line is preserved. A duplicate of a line another
//   binding already rendered still counts as written.
// - `defaultOnly`: endpoint variables an adapter writes only for a
//   non-default endpoint (dsh), mapped to that kind's default URL. Nothing is
//   written for them now, so a preserved line survives unless its value is
//   exactly the kind default — the stale kind-default line Apply itself once
//   wrote (compared by the caller with `sameEndpoint`). A kind with no
//   default endpoint records nothing: an empty default must never compare
//   equal to a preserved value, or a line nothing replaces would be dropped.
// - `retired`: shared Azure names no longer written by resource-keyed Pi
//   bindings, mapped to their former values. Any current export wins.
// The probe that finds those variables renders the same binding with a
// placeholder endpoint: a name the probe writes but the configured binding
// does not is an override-only endpoint variable.
// Each binding commits its lines, owned names and default entries only after
// both the configured render and the placeholder probe succeed. The catch records it
// in `skipped` (strategy agent id, provider id) so Apply can report the skip
// instead of dropping it silently, and the remaining bindings still render
// and still own their names.
// `skipped[].error` is a fixed category, never error text: no part of the
// thrown value, the provider's fields or a message is copied out, because
// pattern redaction cannot be complete (a key need not look like one — a
// hand-edited provider can make its kind a key). One of:
// - 'unknown-kind' — the provider's kind is not a known kind, checked against
//   PROVIDER_KIND_IDS before anything renders (never by parsing a message);
// - 'probe-failed' — the configured render succeeded, the placeholder probe
//   threw;
// - 'render-failed' — anything else.
// The category is decided by state captured before the throw and the catch
// reads no property of the thrown value, so the catch itself can never throw
// and later bindings always render.
export function providerEnvExportInfo(strategy, { file = providersFile(), stateDir = P.STATE_DIR, probeEnv = providerEnv, sharedAsDefaults = true } = {}) {
  const lines = [];
  const owned = new Set();
  const defaultOnly = new Map();
  const retired = new Map([
    ['AZURE_OPENAI_BASE_URL', new Set()],
    ['AZURE_OPENAI_API_KEY', new Set()]
  ]);
  const skipped = [];
  const seen = new Set();
  for (const entry of (strategy && strategy.agents) || []) {
    if (!entry.enabled) continue;
    const ids = [entry.provider, ...(entry.providerFallback || [])].filter((id, i, all) => id && id !== 'native' && all.indexOf(id) === i);
    for (const id of ids) {
      let error = 'render-failed';
      try {
        const provider = providerById(id, { file });
        if (!provider) continue;
        // Check the kind against the known kinds before anything renders:
        // kindMeta would throw on it, and its message would carry the kind.
        if (!PROVIDER_KIND_IDS.includes(canonicalKind(provider.kind))) {
          skipped.push({ agent: entry.id, provider: id, error: 'unknown-kind' });
          continue;
        }
        const model = providerModelFor(strategy, entry.id, id);
        const keyFile = provider.auth.mode === 'azure-cli' ? '' : keyRef(provider.id, { stateDir });
        const keyMarker = keyFile ? `a2m-key-${randomUUID()}` : '';
        const args = { keyFile: keyMarker, model, agentId: entry.id };
        const env = providerEnv(provider, args);
        const piKeyName = entry.id === 'pi' ? piAzureKeyEnvName(provider) : '';
        const bLines = [];
        const bOwned = new Set();
        for (const [name, value] of Object.entries(env)) {
          const asDefault = sharedAsDefaults && !name.startsWith('A2M_') && name !== piKeyName;
          const line = envLine(name, value, { keyMarker, keyFile, asDefault });
          if (!line) continue;
          bOwned.add(name);
          bLines.push(line);
        }
        // The configured render succeeded; from here a throw is the probe's.
        error = 'probe-failed';
        const probe = { ...provider, endpoint: PROBE_ENDPOINT };
        const bDefault = new Map();
        for (const name of Object.keys(probeEnv(probe, args))) {
          if (!(name in env)) {
            const def = kindDefaultEndpoint(provider.kind);
            if (def) bDefault.set(name, def);
          }
        }
        // Keep distinct values for a shared name. When it is unset at launch,
        // the first default fills it and subsequent defaults keep that value.
        for (const line of bLines) {
          if (seen.has(line)) continue;
          seen.add(line);
          lines.push(line);
        }
        for (const name of bOwned) owned.add(name);
        for (const [name, def] of bDefault) defaultOnly.set(name, def);
        if (piKeyName) {
          const endpoint = foundryGooseEndpoint(provider.endpoint || provider.baseUrl);
          if (endpoint && !/[\r\n]/.test(endpoint)) retired.get('AZURE_OPENAI_BASE_URL').add(endpoint);
          if (keyFile) retired.get('AZURE_OPENAI_API_KEY').add(vaultReference(keyFile));
        }
      } catch {
        // The category was decided before the throw; nothing of the thrown
        // value is read here, so the catch can never throw itself.
        skipped.push({ agent: entry.id, provider: id, error });
      }
    }
  }
  for (const [name, values] of retired) {
    if (owned.has(name) || !values.size) retired.delete(name);
  }
  return { lines, owned, defaultOnly, retired, skipped };
}

export function providerEnvExports(strategy, opts = {}) {
  // Login files and the `provider env` command assign values directly.
  return providerEnvExportInfo(strategy, { ...opts, sharedAsDefaults: false }).lines;
}

export function providerState(strategy, scan, { file = providersFile(), stateDir = P.STATE_DIR, env = process.env } = {}) {
  const data = loadProviders({ file });
  const strategyAgents = (strategy && strategy.agents) || [];
  const boundTo = (id) => strategyAgents.filter((a) => a.provider === id || (a.providerFallback || []).includes(id)).map((a) => a.id);
  const providers = data.providers.map((p) => {
    try {
      const meta = kindMeta(p.kind);
      const key = providerKeyInfo(p.id, { kind: p.kind, envKey: providerEnvKey(p), stateDir, env });
      const agents = boundTo(p.id);
      const support = Object.values(ADAPTERS).map((a) => ({
        agent: a.id, label: a.label, ...canBind(a.id, p)
      })).filter((x) => x.ok);
      return {
        ...p,
        validationStatus: p.validation?.ok === true || (key.found && (p.models || []).length > 0) || ['azure-cli', 'none'].includes(p.auth?.mode) ? 'accepted' : key.found || (p.models || []).length > 0 ? 'registered' : 'needs-setup',
        kindLabel: meta.label,
        envKey: providerEnvKey(p),
        endpointKey: meta.endpointKey,
        credential: { found: key.found, masked: key.masked, fingerprint: key.fingerprint, source: key.source, file: key.file },
        agents,
        adapters: support.map((x) => x.agent),
        experimental: support.filter((x) => x.experimental).map((x) => x.agent),
        docs: meta.docs
      };
    } catch (e) {
      return { ...p, validationStatus: 'needs-setup', kindLabel: String(p.kind || 'invalid'), error: String((e && e.message) || e), credential: { found: false }, agents: [], adapters: [] };
    }
  });
  const bindings = Object.values(ADAPTERS).map((adapter) => {
    const a = strategyAgents.find((x) => x.id === adapter.id) || {};
    const primary = a.provider || 'native';
    const primaryProvider = primary === 'native' ? 'native' : (providers.find((p) => p.id === primary) || { id: primary, kind: '__missing__' });
    const check = canBind(adapter.id, primaryProvider);
    const fallbackExperimental = (a.providerFallback || []).some((id) => {
      const p = providers.find((x) => x.id === id);
      return p ? !!canBind(adapter.id, p).experimental : false;
    });
    return {
      agent: adapter.id,
      label: adapter.label,
      supports: adapter.supports,
      writes: adapter.writes,
      note: adapter.note,
      provider: primary,
      fallback: a.providerFallback || [],
      model: providerModelFor(strategy, adapter.id, primary),
      providerModels: a.providerModels || {},
      ok: check.ok,
      experimental: !!check.experimental || fallbackExperimental,
      reason: check.reason || null,
      configured: !!(scan && (scan.agents || []).find((x) => x.id === adapter.id && x.ready))
    };
  });
  return {
    file,
    kinds: PROVIDER_KIND_IDS.map((id) => ({ id, ...PROVIDER_KINDS[id] })),
    providers,
    bindings,
    checks: {
      missingCredential: providers.filter((p) => !p.credential.found && !['azure-cli', 'none'].includes(p.auth?.mode || 'api-key')).map((p) => p.id),
      missingModels: providers.filter((p) => !(p.models || []).length).map((p) => p.id),
      unbound: bindings.filter((b) => b.provider === 'native').map((b) => b.agent),
      unsupported: bindings.filter((b) => !b.ok).map((b) => b.agent)
    }
  };
}
