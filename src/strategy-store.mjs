// Versioned AI strategies: named, immutable role+policy revisions with
// per-project assignment. The global roles.json stays the fallback: anything
// unbound or missing resolves to loadRoles(), byte-for-byte today's behavior.
//
// Storage: data/strategies/<name>/rev-<N>.json plus data/strategies/index.json
// ({ strategies, assignments }). Only validated revisions are saved; saving
// with different content creates a new revision, never an edit.

import fs from 'node:fs';
import path from 'node:path';
import * as P from './paths.mjs';
import { backupFile } from './backup.mjs';
import { normalizeRoles, loadRoles, ROLES, REQUIRED_ROLES, REVIEWER_POLICIES } from './role-config.mjs';
import { validateRoleAssignment, validateOrchestratorProfiles, validateEffortAndFallback } from './role-validate.mjs';

const read = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };

export const strategiesDir = (dir) => dir || process.env.AGENT2MIND_STRATEGIES || P.dataFile('strategies');
export const strategyNameOk = (name) => typeof name === 'string' && /^[a-z0-9-]{1,32}$/.test(name);

const strategyDir = (name, dir) => path.join(strategiesDir(dir), name);
// S1: the revision filename is only built from a validated strategy name and
// a positive integer revision, so traversal-shaped references never reach the
// filesystem. Callers that take untrusted input go through loadStrategyRevision,
// which returns null instead of touching a path outside the strategies dir.
const revFile = (name, rev, dir) => {
  if (!strategyNameOk(name)) throw new Error(`invalid strategy name: ${String(name)}`);
  if (!Number.isInteger(rev) || rev <= 0) throw new Error(`invalid revision: ${String(rev)}`);
  return path.join(strategyDir(name, dir), `rev-${rev}.json`);
};
export const indexFile = (dir) => path.join(strategiesDir(dir), 'index.json');

export const DECISION_ENGINES = ['jev-decision', 'ms-decision'];

function list(v) { return Array.isArray(v) ? v.filter((x) => x !== undefined) : []; }

export function normalizeStrategyPolicy(raw = {}) {
  const p = raw && typeof raw === 'object' ? raw : {};
  const decision = p.decision && typeof p.decision === 'object' ? p.decision : {};
  const execution = p.execution && typeof p.execution === 'object' ? p.execution : {};
  const validation = p.validation && typeof p.validation === 'object' ? p.validation : {};
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  return {
    decision: {
      primary: typeof decision.primary === 'string' ? decision.primary : null,
      highImpactHoldOnEscalate: decision.highImpactHoldOnEscalate !== false
    },
    execution: {
      maxDirectExecutionMinutes: num(execution.maxDirectExecutionMinutes),
      maxDirectExecutionCostUsd: num(execution.maxDirectExecutionCostUsd)
    },
    validation: {
      reviewerPolicy: typeof validation.reviewerPolicy === 'string' ? validation.reviewerPolicy : null,
      reverifyDays: Number.isInteger(validation.reverifyDays) ? validation.reverifyDays : null
    }
  };
}

export function validateStrategyPolicy(raw = {}) {
  const errors = [];
  const policy = normalizeStrategyPolicy(raw);
  if (!DECISION_ENGINES.includes(policy.decision.primary)) {
    errors.push(`decision.primary must be one of: ${DECISION_ENGINES.join(', ')}`);
  }
  const mins = policy.execution.maxDirectExecutionMinutes;
  const cost = policy.execution.maxDirectExecutionCostUsd;
  if (mins === null || mins <= 0) errors.push('execution.maxDirectExecutionMinutes must be a positive number');
  if (cost === null || cost <= 0) errors.push('execution.maxDirectExecutionCostUsd must be a positive number');
  if (!REVIEWER_POLICIES.includes(policy.validation.reviewerPolicy)) {
    errors.push(`validation.reviewerPolicy must be one of: ${REVIEWER_POLICIES.join(', ')}`);
  }
  if (policy.validation.reverifyDays === null || policy.validation.reverifyDays <= 0) {
    errors.push('validation.reverifyDays must be a positive integer');
  }
  return { ok: errors.length === 0, errors, policy };
}

// Full save gate: roles (per-role assignment + profiles + required roles) and
// policy. providers/agents come from the registry and the live scan; nothing
// is invented here. Returns the normalized input on success.
export function validateStrategyInput(input = {}, { providers = [], agents = [] } = {}) {
  const errors = [];
  const src = input && typeof input === 'object' ? input : {};
  // Accept the roles map, a roles document, or { roles: <either> } (the
  // global loadRoles() envelope and saved revisions are documents).
  const maybeDoc = src.roles && typeof src.roles === 'object' ? src.roles : null;
  const doc = maybeDoc && maybeDoc.roles && typeof maybeDoc.roles === 'object' ? maybeDoc : src;
  const rawMap = doc.roles && typeof doc.roles === 'object' ? doc.roles : doc;
  // S2: validate the RAW per-role fields with the existing validators BEFORE
  // lossy normalization. normalizeRoles drops malformed fallback entries, so
  // validating only the normalized shape would accept a shorter fallback list
  // than the submitted configuration. An invalid entry rejects the save.
  // Roles that configure nothing (no provider and no model) stay unset;
  // required roles are still caught by the check below.
  for (const id of ROLES) {
    const raw = rawMap[id];
    if (!raw || typeof raw !== 'object') continue;
    const rawProvider = typeof raw.provider === 'string' ? raw.provider.trim() : '';
    const rawModel = typeof raw.model === 'string' ? raw.model.trim() : '';
    if (!rawProvider && !rawModel) {
      // pi S1: an unset optional role (ms-decision) configures nothing, but a
      // fallback entry it carries is still submitted configuration — a
      // malformed entry is rejected here, never silently dropped by
      // normalization (which would apply a shorter fallback list).
      const fv = validateEffortAndFallback(id, raw, providers, { agents });
      for (const e of fv.errors) errors.push(`role "${id}": ${e}`);
      continue;
    }
    const v = validateRoleAssignment(id, raw, providers, { agents });
    for (const e of v.errors) errors.push(`role "${id}": ${e}`);
  }
  const normalized = normalizeRoles(doc);
  for (const id of REQUIRED_ROLES) {
    if (!normalized.roles[id].provider || !normalized.roles[id].model) {
      errors.push(`role "${id}" requires a provider and a model`);
    }
  }
  const pv = validateOrchestratorProfiles(normalized, providers, { agents });
  for (const e of pv.errors) errors.push(e);
  const pp = validateStrategyPolicy(src.policy);
  for (const e of pp.errors) errors.push(e);
  return { ok: errors.length === 0, errors, roles: normalized, policy: pp.policy };
}

export function loadStrategyIndex({ dir } = {}) {
  const raw = read(indexFile(dir));
  if (!raw) return { strategies: {}, assignments: {} };
  try {
    const j = JSON.parse(raw);
    return {
      strategies: j && typeof j.strategies === 'object' && j.strategies ? j.strategies : {},
      assignments: j && typeof j.assignments === 'object' && j.assignments ? j.assignments : {}
    };
  } catch { return { strategies: {}, assignments: {} }; }
}

export function saveStrategyIndex(idx, { dir } = {}) {
  const file = indexFile(dir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const next = JSON.stringify({ updated: new Date().toISOString(), strategies: idx.strategies || {}, assignments: idx.assignments || {} }, null, 2) + '\n';
  const before = read(file);
  const backup = before ? backupFile(file) : null;
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  // The service reads data/*.json directly: world-readable like roles.json
  // (backups stay owner-only via backupFile). See test/readable.test.mjs.
  fs.writeFileSync(tmp, next, { mode: 0o644 });
  fs.renameSync(tmp, file);
  try { fs.chmodSync(file, 0o644); } catch {}
  return { file, backup };
}

export function listRevisions(name, { dir } = {}) {
  if (!strategyNameOk(name)) return [];
  const d = strategyDir(name, dir);
  let names;
  try { names = fs.readdirSync(d); } catch { return []; }
  return names
    .map((n) => (n.match(/^rev-(\d+)\.json$/) || [])[1])
    .filter(Boolean).map(Number).sort((a, b) => a - b);
}

const revNumber = (rev) => {
  if (typeof rev === 'number') return rev;
  if (typeof rev === 'string' && /^[0-9]+$/.test(rev.trim())) return Number(rev.trim());
  return NaN;
};

export function loadStrategyRevision(name, rev, { dir } = {}) {
  // S1: validate before building any path. Invalid references read nothing
  // and return the documented fallback (null), without filesystem access.
  const n = revNumber(rev);
  if (!strategyNameOk(name) || !Number.isInteger(n) || n <= 0) return null;
  const raw = read(revFile(name, n, dir));
  if (!raw) return null;
  try {
    const j = JSON.parse(raw);
    if (!j || typeof j !== 'object' || Number(j.revision) !== n || j.name !== name) return null;
    return j;
  } catch { return null; }
}

// Create rev-1 of a new strategy from the current global roles or from an
// existing revision. Refuses when the name is taken: later content goes
// through saveStrategyRevision.
export function createStrategy(name, { description = '', from = null } = {}, ctx = {}) {
  if (!strategyNameOk(name)) return { ok: false, errors: ['name must contain 1–32 lowercase letters, digits, or hyphens'] };
  if (listRevisions(name, ctx).length) return { ok: false, errors: [`strategy "${name}" already exists; save a new revision instead`] };
  let roles = null;
  if (from && typeof from === 'object' && from.strategy) {
    const src = loadStrategyRevision(from.strategy, from.revision, ctx);
    if (!src) return { ok: false, errors: [`revision ${from.strategy}/rev-${from.revision} not found`] };
    roles = src.roles;
  } else {
    roles = loadRoles();
  }
  const policy = from && typeof from === 'object' && from.policy ? from.policy : {
    decision: { primary: 'jev-decision', highImpactHoldOnEscalate: true },
    execution: { maxDirectExecutionMinutes: 30, maxDirectExecutionCostUsd: 5 },
    validation: { reviewerPolicy: 'mandatory', reverifyDays: 14 }
  };
  return saveStrategyRevision(name, { roles, policy, description }, ctx);
}

function writeRevision(name, { roles, policy, description = '', provenance = null }, { dir } = {}) {
  fs.mkdirSync(strategyDir(name, dir), { recursive: true });
  // B3: immutable publication with no-clobber semantics. The revision file is
  // created by linking the temp file into place (same directory, so same
  // filesystem): linkSync fails with EEXIST instead of replacing an existing
  // revision. On conflict another writer published that number first, so the
  // directory is re-listed and the save retries with the next number. A
  // published rev-N.json is never replaced. (renameSync would atomically
  // REPLACE the destination, which prevents torn JSON but not a concurrent
  // writer silently changing a published revision's content.)
  let rev = Math.max(0, ...listRevisions(name, { dir })) + 1;
  for (;;) {
    const file = revFile(name, rev, dir);
    const doc = {
      name, revision: rev, created: new Date().toISOString(), description,
      roles, policy, ...(provenance ? { provenance } : {})
    };
    const tmp = `${file}.tmp-${process.pid}-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
    fs.writeFileSync(tmp, JSON.stringify(doc, null, 2) + '\n', { mode: 0o644 });
    try {
      fs.linkSync(tmp, file);
    } catch (e) {
      try { fs.rmSync(tmp, { force: true }); } catch {}
      if (e && e.code === 'EEXIST') {
        rev = Math.max(rev + 1, Math.max(0, ...listRevisions(name, { dir })) + 1);
        continue;
      }
      throw e;
    }
    try { fs.rmSync(tmp, { force: true }); } catch {}
    const idx = loadStrategyIndex({ dir });
    const prev = idx.strategies[name];
    const prevLatest = (prev && Number.isInteger(prev.latest) && prev.latest > 0) ? prev.latest : 0;
    idx.strategies[name] = rev >= prevLatest
      ? { latest: rev, description: doc.description, updated: doc.created }
      : { latest: Math.max(rev, prevLatest), description: prev.description, updated: prev.updated };
    const saved = saveStrategyIndex({ ...idx }, { dir });
    return { ok: true, name, revision: rev, file, backup: saved.backup };
  }
}

export function saveStrategyRevision(name, input = {}, ctx = {}) {
  if (!strategyNameOk(name)) return { ok: false, errors: ['name must contain 1–32 lowercase letters, digits, or hyphens'] };
  const v = validateStrategyInput(input, ctx);
  if (!v.ok) return { ok: false, errors: v.errors };
  const desc = typeof input.description === 'string' ? input.description : '';
  return writeRevision(name, { roles: v.roles, policy: v.policy, description: desc }, ctx);
}

// Verbatim migration snapshot: preserves the given roles document exactly
// (identical semantics is the requirement), recording registry/live drift as
// warnings in provenance instead of refusing. Only the first revision of a
// name can be a snapshot; every later revision goes through the strict gate.
// B2: the source document is an argument, never the live working-tree
// data/roles.json — tests and the migration tool pass the exact committed
// file they built from.
export function snapshotRolesAsRevision(name, rolesDoc, { description = '', providers = [], agents = [], scannedAgents = false, migratedFrom = 'data/roles.json' } = {}, { dir } = {}) {
  if (!strategyNameOk(name)) return { ok: false, errors: ['name must contain 1–32 lowercase letters, digits, or hyphens'] };
  if (listRevisions(name, { dir }).length) {
    return { ok: false, errors: [`strategy "${name}" already exists; save a new revision instead`] };
  }
  const normalized = normalizeRoles(rolesDoc);
  const policy = normalizeStrategyPolicy({
    decision: { primary: 'jev-decision', highImpactHoldOnEscalate: true },
    execution: { maxDirectExecutionMinutes: 30, maxDirectExecutionCostUsd: 5 },
    validation: { reviewerPolicy: 'mandatory', reverifyDays: 14 }
  });
  const v = validateStrategyInput({ roles: normalized, policy }, { providers, agents });
  const written = writeRevision(name, {
    roles: normalized, policy, description,
    provenance: {
      migratedFrom,
      validatedAt: new Date().toISOString(),
      scannedAgents,
      warnings: v.ok ? [] : v.errors
    }
  }, { dir });
  return { ...written, warnings: v.ok ? [] : v.errors };
}

export function snapshotGlobalAsRevision(name, { description = '', providers = [], agents = [], scannedAgents = false } = {}, { dir } = {}) {
  return snapshotRolesAsRevision(name, loadRoles(), { description, providers, agents, scannedAgents }, { dir });
}

// S5: full stored-JSON diff between two revisions. Every supported stored
// roles-document leaf is compared — per-role settings (provider, model,
// fallback, effort, temperature, tokens, timeout, retries, reviewerPolicy),
// the orchestrator/decision/reviewer profile maps, their defaults, and the
// policy leaves — so the UI never reports "no differences" for a material
// stored change. Only revision/provenance metadata (name, revision, created)
// is excluded. Compares what is stored, never live state.
const isDiffObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

function diffObjects(a, b, base, out) {
  if (isDiffObject(a) && isDiffObject(b)) {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      diffObjects(a[k], b[k], base ? `${base}.${k}` : k, out);
    }
    return;
  }
  if (JSON.stringify(a) !== JSON.stringify(b)) out.push({ path: base, from: a ?? null, to: b ?? null });
}

export function diffRevisions(name, from, to, { dir } = {}) {
  // S1: an invalid strategy name is rejected before any path is built.
  if (!strategyNameOk(name)) return { ok: false, errors: ['unknown strategy'] };
  const a = loadStrategyRevision(name, from, { dir });
  const b = loadStrategyRevision(name, to, { dir });
  if (!a || !b) return { ok: false, errors: ['both revisions must exist'] };
  const out = [];
  for (const id of ROLES) {
    const ra = (a.roles.roles || {})[id] || {};
    const rb = (b.roles.roles || {})[id] || {};
    diffObjects(ra, rb, `roles.${id}`, out);
  }
  for (const key of ['orchestratorProfiles', 'decisionProfiles', 'reviewerProfiles', 'invalidReviewerProfiles']) {
    diffObjects(a.roles[key] || {}, b.roles[key] || {}, `roles.${key}`, out);
  }
  for (const key of ['defaultOrchestratorProfile', 'defaultDecisionProfile', 'defaultReviewerProfile']) {
    diffObjects(a.roles[key] ?? null, b.roles[key] ?? null, `roles.${key}`, out);
  }
  const flat = (o, pfx, acc) => {
    for (const [k, v] of Object.entries(o || {})) {
      if (v && typeof v === 'object' && !Array.isArray(v)) flat(v, `${pfx}.${k}`, acc);
      else acc[`${pfx}.${k}`] = v;
    }
    return acc;
  };
  const pa = flat(a.policy, 'policy', {});
  const pb = flat(b.policy, 'policy', {});
  for (const k of new Set([...Object.keys(pa), ...Object.keys(pb)])) {
    if (JSON.stringify(pa[k]) !== JSON.stringify(pb[k])) out.push({ path: k, from: pa[k] ?? null, to: pb[k] ?? null });
  }
  if (a.description !== b.description) out.push({ path: 'description', from: a.description || '', to: b.description || '' });
  return { ok: true, name, from, to, changes: out };
}

// Bind a project to a validated revision, or null to clear back to global.
// knownProjects guards against typos; pass [] to skip the check.
export function assignStrategy(project, ref = {}, { dir, knownProjects = null } = {}) {
  if (typeof project !== 'string' || !project) return { ok: false, errors: ['project is required'] };
  if (Array.isArray(knownProjects) && !knownProjects.includes(project)) {
    return { ok: false, errors: [`unknown project "${project}"`] };
  }
  if (ref == null || ref.strategy == null) {
    const idx = loadStrategyIndex({ dir });
    if (!idx.assignments[project]) return { ok: true, cleared: true, project };
    delete idx.assignments[project];
    const saved = saveStrategyIndex(idx, { dir });
    return { ok: true, cleared: true, project, backup: saved.backup };
  }
  const { strategy, revision } = ref;
  if (!strategyNameOk(strategy)) return { ok: false, errors: ['strategy name is invalid'] };
  const revs = listRevisions(strategy, { dir });
  if (!revs.includes(Number(revision))) return { ok: false, errors: [`revision ${strategy}/rev-${revision} does not exist`] };
  if (Number(revision) !== Math.max(...revs)) {
    return { ok: false, errors: [`revision ${strategy}/rev-${revision} is superseded by rev-${Math.max(...revs)}; assign the latest`] };
  }
  const idx = loadStrategyIndex({ dir });
  idx.assignments[project] = { strategy, revision: Number(revision) };
  const saved = saveStrategyIndex(idx, { dir });
  return { ok: true, project, strategy, revision: Number(revision), backup: saved.backup };
}

export function listStrategies({ dir } = {}) {
  const idx = loadStrategyIndex({ dir });
  const strategies = {};
  for (const [name, meta] of Object.entries(idx.strategies)) {
    strategies[name] = { ...meta, revisions: listRevisions(name, { dir }) };
  }
  return { strategies, assignments: idx.assignments };
}

// B1: provenance lives in a separate export. strategySourceForProject
// returns 'global' or { strategy, revision }; malformed bindings (missing or
// invalid strategy/revision, unknown revision) resolve to 'global' without
// throwing, so a bad index entry can never break the scheduler.
export function strategySourceForProject(project, { dir } = {}) {
  if (typeof project !== 'string' || !project) return 'global';
  const idx = loadStrategyIndex({ dir });
  const ref = idx.assignments[project];
  if (!ref || typeof ref !== 'object') return 'global';
  if (!strategyNameOk(ref.strategy)) return 'global';
  const rev = revNumber(ref.revision);
  if (!Number.isInteger(rev) || rev <= 0) return 'global';
  if (!listRevisions(ref.strategy, { dir }).includes(rev)) return 'global';
  return { strategy: ref.strategy, revision: rev };
}

// Project-aware role resolution for the scheduler. Bound project → the
// assigned revision's stored roles; anything else → loadRoles() (global).
// B1: returns the roles document itself — the same shape as loadRoles() — so
// `roles.roles || roles` keeps working and profile resolvers see top-level
// profiles. B4: the revision's policy.validation.reviewerPolicy always wins
// over the stored role's reviewerPolicy, in both directions (mandatory over
// disabled, and disabled over mandatory). The policy is applied after loading
// the stored roles, so the strategy's explicit review choice at assignment
// time overrides whatever the snapshotted role says; both scheduler gates
// read only that resolved field.
export function readRolesForProject(project, { dir } = {}) {
  const source = strategySourceForProject(project, { dir });
  if (source === 'global') return loadRoles();
  const rev = loadStrategyRevision(source.strategy, source.revision, { dir });
  if (!rev) return loadRoles();
  const roles = rev.roles;
  const want = rev.policy && rev.policy.validation && rev.policy.validation.reviewerPolicy;
  if (typeof want === 'string' && REVIEWER_POLICIES.includes(want)
    && roles && roles.roles && roles.roles.reviewer) {
    roles.roles.reviewer = { ...roles.roles.reviewer, reviewerPolicy: want };
  }
  return roles;
}
