// Centralized role model configuration for the five global roles.
// Roles reference providers by id (the provider registry stays the source of
// truth for credentials/models); this file owns the per-role runtime settings.
//
// Two layers:
//   - normalize*  → the *config store* (roles.json): empty/null means "unset".
//   - roleConfig  → the *runtime* view: unset values fall back to DEFAULT_ROLES,
//                   so existing behaviour keeps working before a role is set.

import fs from 'node:fs';
import path from 'node:path';
import * as P from './paths.mjs';
import { backupFile } from './backup.mjs';
import { validateDecisionProfile } from './decision-profile.mjs';
import { validateReviewerProfile } from './reviewer-profile.mjs';

const read = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };

export const ROLES = ['orchestrator', 'hermes', 'jev-decision', 'ms-decision', 'reviewer'];
export const REVIEWER_POLICIES = ['disabled', 'advisory', 'automatic', 'mandatory'];

// Roles that must be configured (provider + model) before the system counts as
// "set up" — drives the first-run gate. ms-decision is an optional challenger.
export const REQUIRED_ROLES = ['orchestrator', 'hermes', 'jev-decision', 'reviewer'];

// Runtime defaults: what each role already runs today. These only apply when the
// config store has no explicit value, so nothing breaks on first boot.
export const DEFAULT_ROLES = {
  orchestrator: { provider: 'anthropic', model: 'sonnet', fallback: [], reasoningEffort: null, temperature: null, maxTokens: null, timeoutMs: 90000, retries: 1 },
  hermes: { provider: 'deepseek', model: 'deepseek-chat', fallback: [], reasoningEffort: null, temperature: null, maxTokens: null, timeoutMs: 120000, retries: 2 },
  'jev-decision': { provider: 'azure-openai', model: '', fallback: [], reasoningEffort: null, temperature: null, maxTokens: null, timeoutMs: 60000, retries: 1 },
  'ms-decision': { provider: 'azure-openai', model: '', fallback: [], reasoningEffort: null, temperature: null, maxTokens: null, timeoutMs: 60000, retries: 1 },
  reviewer: { provider: 'kimi', model: 'kimi-code/k3.1-pro', fallback: [], reasoningEffort: null, temperature: null, maxTokens: null, timeoutMs: 90000, retries: 1, reviewerPolicy: 'automatic' }
};

export const rolesFile = () => process.env.AGENT2MIND_ROLES || P.dataFile('roles.json');

const str = (v, def) => (typeof v === 'string' && v.trim() ? v.trim() : def);
const num = (v, def, min = null, max = null) =>
  (typeof v === 'number' && Number.isFinite(v) && (min === null || v >= min) && (max === null || v <= max)) ? v : def;
export const MAX_FALLBACK = 3;
const modelId = (m) => (typeof m === 'string' && m.trim() && !/\s/.test(m.trim()) ? m.trim() : '');

// Fallback is an ordered list of {provider, model}; a role may fall back to another provider
// (Hermes: openrouter -> deepseek). A legacy string entry means the role's own provider.
// Kept: at most MAX_FALLBACK, no duplicates, never the primary route itself.
export function fallbackList(v, { provider = '', model = '' } = {}) {
  if (!Array.isArray(v)) return [];
  const out = [];
  const seen = new Set([`${provider}\n${model}`]);
  for (const e of v) {
    const entry = typeof e === 'string'
      ? { provider, model: modelId(e) }
      : { provider: modelId(e && e.provider) || provider, model: modelId(e && e.model) };
    if (!entry.model) continue;
    const key = `${entry.provider}\n${entry.model}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(entry);
    if (out.length === MAX_FALLBACK) break;
  }
  return out;
}

// Config-store normalization: empty/null means "unset", never back-filled.
export function normalizeRole(id, raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const provider = str(r.provider, '');
  const model = str(r.model, '');
  const out = {
    provider,
    model,
    fallback: fallbackList(r.fallback, { provider, model }),
    reasoningEffort: str(r.reasoningEffort, null),
    temperature: num(r.temperature, null, 0, 2),
    maxTokens: num(r.maxTokens, null, 1, 2000000),
    timeoutMs: num(r.timeoutMs, null, 1000, 3600000),
    retries: num(r.retries, null, 0, 10)
  };
  if (id === 'reviewer') out.reviewerPolicy = REVIEWER_POLICIES.includes(r.reviewerPolicy) ? r.reviewerPolicy : null;
  return out;
}

export function normalizeRoles(raw = {}) {
  const src = raw && typeof raw === 'object' && raw.roles && typeof raw.roles === 'object' ? raw.roles : (raw || {});
  const roles = {};
  for (const id of ROLES) roles[id] = normalizeRole(id, src[id]);
  const out = { version: 1, roles };
  if (raw?.orchestratorProfiles !== undefined) out.orchestratorProfiles = raw.orchestratorProfiles;
  if (raw?.defaultOrchestratorProfile !== undefined) out.defaultOrchestratorProfile = raw.defaultOrchestratorProfile;
  if (raw?.decisionProfiles !== undefined) {
    const profiles = {};
    for (const [name, profile] of Object.entries(raw.decisionProfiles || {})) {
      const result = validateDecisionProfile(name, profile);
      if (result.ok) profiles[name] = { provider: profile.provider, fallback: profile.fallback || [], ...(profile.options && { options: profile.options }) };
      else console.warn(`Ignoring invalid decision profile "${name}": ${result.errors.join('; ')}`);
    }
    out.decisionProfiles = profiles;
  }
  if (raw?.defaultDecisionProfile !== undefined) out.defaultDecisionProfile = raw.defaultDecisionProfile;
  if (raw?.reviewerProfiles !== undefined) {
    const profiles = {};
    // Keep prior diagnostics when the normalized roles are saved again.
    const invalidProfiles = new Map(Object.entries(raw.invalidReviewerProfiles || {})
      .filter(([, errors]) => typeof errors === 'string'));
    for (const [name, profile] of Object.entries(raw.reviewerProfiles || {})) {
      const result = validateReviewerProfile(name, profile);
      if (result.ok) {
        profiles[name] = profile.mode === 'dedicated'
          ? { mode: profile.mode, agent: profile.agent, model: profile.model, fallback: profile.fallback ?? 'hold' }
          : { mode: profile.mode };
        invalidProfiles.delete(name);
      } else {
        const errors = result.errors.join('; ');
        invalidProfiles.set(name, errors);
        console.warn(`Ignoring invalid reviewer profile "${name}": ${errors}`);
      }
    }
    out.reviewerProfiles = profiles;
    if (invalidProfiles.size > 0) out.invalidReviewerProfiles = Object.fromEntries(invalidProfiles);
  }
  if (raw?.defaultReviewerProfile !== undefined) out.defaultReviewerProfile = raw.defaultReviewerProfile;
  return out;
}

export function loadRoles({ file = rolesFile() } = {}) {
  const raw = read(file);
  if (!raw) return normalizeRoles({});
  let j;
  try { j = JSON.parse(raw); } catch { return normalizeRoles({}); }
  return normalizeRoles(j);
}

export function saveRoles(data, { file = rolesFile(), backup = true } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const { version, ...config } = normalizeRoles(data);
  const next = JSON.stringify({ version, updated: new Date().toISOString(), ...config }, null, 2) + '\n';
  const before = read(file);
  const saved = backup && before ? backupFile(file) : null;
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, next, { mode: 0o644 });
  fs.renameSync(tmp, file);
  return { file, backup: saved, ...config };
}

// Runtime view: stored value, else DEFAULT_ROLES, else null. Never empty.
export function roleConfig(roles, id) {
  const base = DEFAULT_ROLES[id] || {};
  const s = (roles && roles[id]) || {};
  const provider = s.provider || base.provider || '';
  const model = s.model || base.model || '';
  const out = {
    provider,
    model,
    // Re-normalized against the effective primary: an entry stored without a provider
    // (role provider unset at save time) resolves to the provider the role really runs.
    fallback: fallbackList((s.fallback && s.fallback.length) ? s.fallback : (base.fallback || []), { provider, model }),
    reasoningEffort: s.reasoningEffort != null ? s.reasoningEffort : (base.reasoningEffort ?? null),
    temperature: s.temperature != null ? s.temperature : (base.temperature ?? null),
    maxTokens: s.maxTokens != null ? s.maxTokens : (base.maxTokens ?? null),
    timeoutMs: s.timeoutMs != null ? s.timeoutMs : (base.timeoutMs ?? null),
    retries: s.retries != null ? s.retries : (base.retries ?? null)
  };
  if (id === 'reviewer') out.reviewerPolicy = s.reviewerPolicy || base.reviewerPolicy || 'automatic';
  return out;
}

// First-run gate: true only when every required role is explicitly configured.
export function rolesConfigured(roles) {
  const r = normalizeRoles({ roles }).roles;
  return REQUIRED_ROLES.every((id) => Boolean(r[id] && r[id].provider && r[id].model));
}

// Timestamped backups of roles.json, newest first, for "Restore previous version".
export function listRoleBackups({ file = rolesFile() } = {}) {
  const dir = path.dirname(file);
  const base = path.basename(file);
  let names;
  try { names = fs.readdirSync(dir); } catch { return []; }
  return names
    .filter((n) => n.startsWith(base + '.') && !n.includes('.tmp-'))
    .map((n) => path.join(dir, n))
    .sort()
    .reverse();
}

export function restoreRoleBackup(backupPath, { file = rolesFile(), backup = false } = {}) {
  const raw = read(backupPath);
  if (!raw) return { ok: false, error: 'backup unreadable' };
  let j;
  try { j = JSON.parse(raw); } catch { return { ok: false, error: 'backup is not valid JSON' }; }
  return { ok: true, ...saveRoles(j, { file, backup }) };
}
