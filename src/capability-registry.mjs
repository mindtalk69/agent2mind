import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import * as P from './paths.mjs';
import { findModelAvailabilityRow } from './capabilities.mjs';
import { laneModelAvailability } from './capacity.mjs';
import { canonicalTypes } from './ladder.mjs';
import { requestedIdentity, reasoningFromFlags, aaEvidence, modelgrepEvidence, aaCatalog, modelgrepLookup, createEvidenceCache, openrouterCatalog, openrouterEvidence, modelgrepRanking, MODELGREP_RANKINGS_URL, sameModelId } from './model-evidence.mjs';

// Capability registry: two linked records, kept apart on purpose.
//
//   model profile   what a catalog says about one exact model configuration
//   worker profile  what one worker in one project is, runs and has done
//
// Every model field carries its own provenance. Unknown stays null; it is never
// turned into false, zero or "verified". The evidence adapters are model-evidence.mjs;
// this file only joins, versions and labels what they return. Advisory only: nothing
// here changes a lane, a model or a dispatch.

export const REGISTRY_DEFAULTS = Object.freeze({
  // Model catalogs change over weeks, not minutes. One background pass a day, plus a
  // pass when a lane's model changes; both reuse the 24 h evidence cache, so a model
  // switch usually costs one modelgrep call and no Artificial Analysis calls.
  refreshMs: 24 * 60 * 60 * 1000,
  expiryMs: 24 * 60 * 60 * 1000,
  // AA free tier is 100 MCP calls/day, shared with assessments. A background refresh
  // stops paging while this many remain, leaving them for assessments.
  aaReserve: 40,
  // A cached catalog older than this is fetched again when it lacks a configured model.
  recheckAfterMs: 6 * 60 * 60 * 1000,
  expiryBySource: {},              // e.g. { modelgrep: 3600000 }
  expiryByField: {}                // e.g. { 'pricing.prompt': 3600000 }, wins over source
});

const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const iso = (ms) => new Date(ms).toISOString();

// Which measurement a value really came from. modelgrep republishes Artificial Analysis,
// so an artificial_analysis_* number seen there is the same measurement, not a second one.
export function originOf(source, metric) {
  if (source === 'artificial-analysis' || String(metric).startsWith('artificial_analysis_')) return 'artificial-analysis';
  if (String(metric).startsWith('design_arena_')) return 'design-arena';
  return source;
}

function expiryFor(cfg, source, metric) {
  return cfg.expiryByField[metric] ?? cfg.expiryBySource[source] ?? cfg.expiryMs;
}

export function freshness(expiresAt, now = Date.now()) {
  if (!expiresAt) return 'unknown';
  return now < Date.parse(expiresAt) ? 'fresh' : 'stale';
}

/* ---------- model profile ------------------------------------------------------------------- */

// evidence: records from aaEvidence / modelgrepEvidence for ONE identity.
// previous: the same model's profile from the last snapshot, used only to carry
// fields forward, labelled stale, when a source is down.
export function buildModelProfile(identity, records, { now = Date.now(), config = {}, previous = null } = {}) {
  const cfg = { ...REGISTRY_DEFAULTS, ...config };
  const fields = {};
  const sources = [];
  for (const r of records || []) {
    sources.push({ source: r.source, status: r.status, fetchedAt: r.fetchedAt || null, matched: r.matched || null, candidates: (r.candidates || []).slice(0, 6), limitations: r.limitations || [], derivedFrom: r.derivedFrom || [] });
    if (r.status !== 'matched' && r.status !== 'config-unverified') continue;
    for (const m of r.metrics || []) {
      const origin = originOf(r.source, m.metric);
      const f = (fields[m.metric] ||= { metric: m.metric, observations: [] });
      f.observations.push({
        value: typeof m.value === 'boolean' ? m.value : num(m.value), unit: m.unit || null, benchmarkVersion: m.version || null,
        kind: m.kind || 'measured',
        source: r.source, origin, derivedFrom: r.derivedFrom || [], sourceUrl: r.sourceUrl || null,
        // The measurement date is rarely published. releaseDate is the model's, not the score's.
        sourceDate: null, modelReleaseDate: (r.matched && r.matched.releaseDate) || null,
        retrievedAt: r.fetchedAt, expiresAt: iso(Date.parse(r.fetchedAt) + expiryFor(cfg, r.source, m.metric)),
        ...(r.stale ? { stale: true } : {}),
        identityStatus: r.status
      });
    }
  }
  for (const f of Object.values(fields)) resolveField(f, now);
  // Source outage: keep the last good fields, never present them as fresh.
  const live = new Set(sources.filter((s) => s.status === 'matched' || s.status === 'config-unverified').map((s) => s.source));
  const down = sources.filter((s) => s.status === 'unavailable').map((s) => s.source);
  for (const old of Object.values((previous && previous.fields) || {})) {
    if (fields[old.metric]) continue;
    if (!old.observations.some((o) => down.includes(o.source) && !live.has(o.source))) continue;
    fields[old.metric] = { ...old, stale: true, staleReason: `source unavailable: ${down.join(', ')}`, freshness: 'stale' };
  }
  return { identity: { model: identity.model, reasoning: identity.reasoning, slug: identity.slug, wanted: identity.wanted }, sources, fields };
}

// One value per metric, chosen only when the origins agree. Disagreement is kept as a
// conflict with every observation, and value stays null: no silent winner. A null value
// means "this source did not report it", so it is not a value and cannot create a conflict.
function resolveField(f, now) {
  // A source that says it republishes another (modelgrep -> openrouter) is not a second
  // origin when that source reported the same field.
  const reported = f.observations.filter((o) => o.value != null);
  const present = new Set(reported.map((o) => o.origin));
  for (const o of reported) {
    const up = o.derivedFrom.find((d) => d !== o.origin && present.has(d));
    if (up && o.origin === o.source) o.origin = up;
  }
  const byOrigin = new Map();
  for (const o of reported) {
    const current = byOrigin.get(o.origin);
    if (!current || (current.source !== o.origin && o.source === o.origin)) byOrigin.set(o.origin, o);
  }
  const distinct = [...byOrigin.values()];
  f.independentOrigins = distinct.map((o) => o.origin);
  f.republished = reported.filter((o) => o.source !== o.origin).map((o) => o.source);
  const values = new Set();
  const republishedDiffers = [];
  for (const { source, origin, value } of reported) {
    const representative = byOrigin.get(origin);
    // A copy only contributes a value when the origin did not report one itself.
    if (source === origin || representative.source !== origin) values.add(value);
    else if (value !== representative.value) republishedDiffers.push({ source, value });
  }
  if (republishedDiffers.length) f.republishedDiffers = republishedDiffers;
  f.conflict = values.size > 1;
  const pick = distinct[0];
  f.value = f.conflict || !pick ? null : pick.value;
  f.unit = f.conflict || !pick ? null : pick.unit;
  f.benchmarkVersion = f.conflict ? null : pick && pick.benchmarkVersion;
  // An agreed value stays fresh until the last supporting origin expires.
  const supportExpiry = f.conflict ? null : distinct.filter((o) => !o.stale).map((o) => o.expiresAt).sort().at(-1);
  f.expiresAt = supportExpiry || distinct.map((o) => o.expiresAt).sort()[0] || null;
  f.freshness = !supportExpiry && pick?.stale ? 'stale' : freshness(f.expiresAt, now);
  f.stale = f.freshness === 'stale';
}

/* ---------- worker profile ------------------------------------------------------------------ */

// One rule for which model configuration a lane runs, used by both refresh and snapshot.
// The catalog identity is lane.catalogModel when set (an explicit mapping from the name the agent
// sends, e.g. DeepSeek's alias "deepseek-flash", to the exact catalog id
// "deepseek/deepseek-v4.1-flash-1017"); otherwise the configured model itself. Never inferred.
export function laneIdentity(lane, agent) {
  const sent = lane.model || (agent && agent.currentModel) || '';
  const id = requestedIdentity({ agent: lane.agent, model: lane.catalogModel || sent, reasoning: lane.effort || reasoningFromFlags(lane.flags) || null });
  return { ...id, sent };
}

const bool = (v) => (typeof v === 'boolean' ? v : null);
// A known false on either the lane or the agent excludes; null only when both are unknown.
const eitherFalse = (a, b) => (a === false || b === false ? false : a === null && b === null ? null : true);

// A lane is the project's own assignment; its model is the configured model.
// observed* comes from execution records (capabilities.agents[].observedModel). Unknown stays null.
export function buildWorkerProfile({ project, lane, agent, freshnessDays, now = Date.now() }) {
  const ident = laneIdentity(lane, agent);
  const configured = ident.sent || null;          // the name the agent is configured to send
  const observed = (agent && agent.observedModel) || null;
  const reasoning = ident.reasoning;
  const health = (agent && agent.health) || {};
  const modelAvailable = agent && configured ? laneModelAvailability({
    lane, model: configured, modelRow: findModelAvailabilityRow(agent, configured), freshnessDays, now
  }).available : null;
  // Tools are booleans or unknown (null). Only shell is declared by a lane today.
  const tools = { shell: typeof lane.shell === 'boolean' ? lane.shell : null };
  return {
    key: `${project}/${lane.agent}`,
    project, worker: lane.agent, lane: lane.lane || '',
    configured: {
      model: configured, reasoning, catalogModel: lane.catalogModel || null,
      // A mapped name usually means another provider serves the catalog's figures: trust only
      // facts about the model itself unless the lane says the catalog's provider is its own.
      catalogFacts: lane.catalogFacts === 'all' || !lane.catalogModel ? 'all' : 'model-only'
    },
    observed: { model: observed, at: (agent && agent.observedAt) || null },
    // 'unknown' when either side is missing; different strings are a real drift, never a typo-match.
    modelMatch: configured && observed ? (configured === observed ? 'same' : 'differs') : 'unknown',
    advertised: { tasks: (agent && agent.tasks) || [], tools },
    readiness: {
      // The lane carries project-specific machine facts too; a known false at either scope wins.
      ready: eitherFalse(bool(lane.ready), bool(agent && agent.ready)),
      dispatchable: eitherFalse(bool(lane.dispatchable), bool(agent && agent.dispatchable)),
      enabled: lane.enabled !== false, flagVerified: agent ? bool(agent.flagVerified) : null,
      modelAvailable,
      caveats: lane.caveats || [], capacity: (agent && agent.capacity) || null
    },
    // task-tested: counts only. A score with no sample is reported as unknown, not 0.
    // Health is logged per agent, across every project and model it ran. It is not
    // evidence for this configuration, and the scope says so.
    outcomes: { scope: 'agent, all projects and models', dispatches: health.dispatches ?? null, score: health.dispatches ? health.score ?? null : null, reasons: health.reasons || {} },
    userNote: lane.userNote || lane.note || null,
    generatedAt: iso(now)
  };
}

// When no catalog matches the model name, say how to fix it: set catalogModel to one exact id.
// Candidates are only what the sources themselves returned as similar names; none is chosen.
export function namingHint(w, model) {
  const sources = (model && model.sources) || [];
  if (!sources.length || sources.some((s) => s.status === 'matched' || s.status === 'config-unverified')) return [];
  const near = [...new Set(sources.flatMap((s) => s.candidates || []))].slice(0, 4);
  return [`no catalog matches "${w.configured.catalogModel || w.configured.model}"; set catalogModel in this lane to the exact catalog id${near.length ? ' (similar ids: ' + near.join(', ') + ')' : ''} — see docs/MODEL-NAMES.md`];
}

// Description generated from the profile. Suitability, availability and evidence
// freshness are three separate lines so no single badge implies the others.
export function describeWorker(profile, model, now = Date.now()) {
  const f = (model && model.fields) || {};
  const fresh = Object.values(f).map((x) => x.freshness);
  const evidence = !model ? 'no catalog evidence' : !Object.keys(f).length ? 'catalog has no matching entry' : fresh.includes('stale') ? 'some catalog evidence is stale' : 'catalog evidence is within its expiry';
  const w = profile;
  return {
    configuredModel: w.configured.model, observedModel: w.observed.model, modelMatch: w.modelMatch,
    suitability: {
      advertisedTasks: w.advertised.tasks,
      testedOutcomes: w.outcomes.dispatches ? `${w.outcomes.dispatches} logged dispatches (${w.outcomes.scope}; none attributed to this configuration)` : 'none logged',
      missingTools: Object.entries(w.advertised.tools).filter(([, v]) => v === false).map(([k]) => k),
      unknownTools: Object.entries(w.advertised.tools).filter(([, v]) => v === null).map(([k]) => k)
    },
    availability: w.readiness.ready === null ? 'unknown' : w.readiness.ready && w.readiness.dispatchable && w.readiness.enabled ? 'ready' : 'not ready',
    limitations: [...w.readiness.caveats, ...namingHint(w, model), ...(model ? model.sources.flatMap((s) => s.limitations) : [])],
    evidenceFreshness: evidence,
    userNote: w.userNote   // kept apart; generation never rewrites it
  };
}

/* ---------- snapshot, store, versions ------------------------------------------------------- */

const sha = (o) => crypto.createHash('sha256').update(JSON.stringify(o)).digest('hex');

export function buildSnapshot({ caps, evidenceByModel = {}, previous = null, now = Date.now(), config = {} }) {
  const agents = new Map(((caps && caps.agents) || []).map((a) => [a.id, a]));
  const models = {};
  const workers = [];
  for (const p of (caps && caps.projects) || []) {
    for (const lane of projectLanes(p)) {
      const w = buildWorkerProfile({ project: p.name, lane, agent: agents.get(lane.agent), freshnessDays: p.freshnessDays ?? p.fleet?.policy?.freshnessDays, now });
      const id = laneIdentity(lane, agents.get(lane.agent));
      w.modelKey = id.wanted || null;
      if (id.wanted && !models[id.wanted]) {
        models[id.wanted] = buildModelProfile(id, evidenceByModel[id.wanted] || [], { now, config, previous: previous && previous.models[id.wanted] });
      }
      w.description = describeWorker(w, models[w.modelKey], now);
      workers.push(w);
    }
  }
  // The version tracks facts that change advice (configuration, observed model, values),
  // not the clock: a refresh that learns nothing new does not create a version.
  const facts = {
    workers: workers.map((w) => [w.key, w.configured, w.observed.model, w.readiness.ready, w.readiness.modelAvailable, w.outcomes.dispatches]),
    models: Object.fromEntries(Object.entries(models).map(([k, m]) => [k, Object.values(m.fields).map((x) => [x.metric, x.value, x.conflict, x.stale])]))
  };
  // The lanes this snapshot was built from: lets a restarted scheduler notice a lane change.
  return { schema: 1, generatedAt: iso(now), factsHash: sha(facts), lanesFingerprint: lanesFingerprint(caps), models, workers };
}

export function defaultRegistryDir() {
  return process.env.AGENT2MIND_CAPABILITY_DIR || path.join(P.STATE_DIR, 'capability-snapshots');
}

// Append-only: a snapshot file is never rewritten except to stamp supersession.
export function createRegistryStore({ dir = defaultRegistryDir() } = {}) {
  const read = (f) => { try { return JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch { return null; } };
  const write = (f, v) => {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmp = path.join(dir, `${f}.${process.pid}.tmp`);
    fs.writeFileSync(tmp, JSON.stringify(v, null, 1), { mode: 0o600 });
    fs.renameSync(tmp, path.join(dir, f));
  };
  const file = (v) => `snapshot-${v}.json`;
  return {
    dir,
    current() { const c = read('current.json'); return c ? read(file(c.version)) : null; },
    get(version) { return /^[0-9a-f]{12}$/.test(String(version)) ? read(file(version)) : null; },
    list() {
      try { return fs.readdirSync(dir).filter((f) => /^snapshot-[0-9a-f]{12}\.json$/.test(f)).map((f) => read(f)).filter(Boolean).sort((a, b) => a.generatedAt.localeCompare(b.generatedAt)); } catch { return []; }
    },
    // Same facts: refresh the clock-bearing fields of the current version in place.
    // New facts: write a new version and mark the old one superseded (kept for audit).
    commit(snap, now = Date.now()) {
      const cur = this.current();
      if (cur && cur.factsHash === snap.factsHash) {
        const next = { ...cur, refreshedAt: iso(now), models: snap.models, workers: snap.workers };
        write(file(cur.version), next);
        return { snapshot: next, changed: false };
      }
      const version = sha([snap.factsHash, cur && cur.version, snap.generatedAt]).slice(0, 12);
      const next = { ...snap, version, previous: cur ? cur.version : null, supersededBy: null, supersededAt: null, refreshedAt: snap.generatedAt };
      if (cur) write(file(cur.version), { ...cur, supersededBy: version, supersededAt: iso(now) });
      write(file(version), next);
      write('current.json', { version, at: iso(now) });
      return { snapshot: next, changed: true, previous: cur ? cur.version : null };
    }
  };
}

/* ---------- refresh ------------------------------------------------------------------------- */

let inflight = null;

// capabilities.json carries lanes at project.lanes; a raw scan at project.fleet.lanes.
function projectLanes(p) {
  return (p && (Array.isArray(p.lanes) ? p.lanes : p.fleet && p.fleet.lanes)) || [];
}

// What a lane is configured to run. A change here is what makes a refresh worth calling.
export function lanesFingerprint(caps) {
  return sha(((caps && caps.projects) || []).flatMap((p) => projectLanes(p).map((l) => [p.name, l.agent, l.model, l.catalogModel || null, l.effort || null, l.flags || '', l.ready ?? null, l.dispatchable ?? null, l.enabled ?? null, l.verifiedAt ?? null])));
}

// Collect evidence for every distinct configured model once, build, commit. Concurrent
// callers share one run. Retries, backoff and the last-good record are the evidence
// cache's job (createEvidenceCache); a failed source yields an 'unavailable' record and
// buildModelProfile carries the earlier fields forward as stale.
export function refreshRegistry({ caps, store = createRegistryStore(), cache = createEvidenceCache(), aa = null, modelgrep = null, openrouter = null, ranking = modelgrepRanking, now = Date.now(), config = {} } = {}) {
  const cfg = { ...REGISTRY_DEFAULTS, ...config };
  if (inflight) return inflight;
  inflight = (async () => {
    const previous = store.current();
    const agents = new Map(((caps && caps.agents) || []).map((a) => [a.id, a]));
    const pending = new Map();
    for (const p of (caps && caps.projects) || []) {
      for (const lane of projectLanes(p)) {
        const id = laneIdentity(lane, agents.get(lane.agent));
        if (id.wanted && !pending.has(id.wanted)) pending.set(id.wanted, { id, model: id.model });
      }
    }
    const getCatalog = (c) => (aa ? aa({ cache: c, now }) : aaCatalog({ cache: c, now, config: { minQuotaReserve: cfg.aaReserve } }));
    let catalog = pending.size ? await getCatalog(cache) : null;
    // Unsure case: a configured model (often a newly added lane) is missing from a cached
    // catalog that is old enough to predate it. Ask the source again, once per pass;
    // failure backoff and the quota reserve still apply.
    const missing = (cat) => [...pending.values()].some(({ id }) => aaEvidence(id, cat, { now }).status === 'unmatched');
    if (catalog && catalog.ok && catalog.cached && (catalog.ageMs ?? 0) >= cfg.recheckAfterMs && missing(catalog)) {
      const fresh = await getCatalog({ ...cache, get: (k, n) => { const r = cache.get(k, n); return r && r.fresh ? null : r; } });
      if (fresh && fresh.ok) catalog = fresh;
    }
    const orCatalog = pending.size ? await (openrouter ? openrouter({ cache, now }) : openrouterCatalog({ cache, now })) : null;
    const codingRanking = pending.size ? await ranking('coding', { cache, now }) : null;
    // The ranking cache owns the stale cutoff, so an unavailable ranking contributes no field.
    const codingRows = codingRanking?.ok ? codingRanking.data : [];
    const evidenceByModel = {};
    for (const [key, { id, model }] of pending) {
      const mg = await (modelgrep ? modelgrep(model, { cache, now }) : modelgrepLookup(model, { cache, now }));
      evidenceByModel[key] = [aaEvidence(id, catalog, { now }), openrouterEvidence(id, orCatalog, { now }), modelgrepEvidence(id, mg, { now })];
      const row = codingRows.find((r) => sameModelId(r?.id || r?.model?.id || r?.model, model));
      const score = row?.metric_value;
      if (Number.isFinite(score) && score >= 0 && score <= 100) {
        evidenceByModel[key].push({
          source: 'modelgrep-ranking', sourceUrl: `${MODELGREP_RANKINGS_URL}/coding`, status: 'matched',
          fetchedAt: codingRanking.fetchedAt, stale: codingRanking.stale,
          metrics: [{ metric: 'modelgrep_coding_composite', value: score }]
        });
      }
    }
    return store.commit(buildSnapshot({ caps, evidenceByModel, previous, now, config: cfg }), now);
  })().finally(() => { inflight = null; });
  return inflight;
}

/* ---------- scheduling ---------------------------------------------------------------------- */

// When to spend network calls. tick() is called with each local capabilities rebuild
// (cheap, no network) and starts a registry refresh only when:
//   - a lane's configured model changed since the last pass, or
//   - the last pass is older than refreshMs (a daily pass by default).
// A service restart is not a change: the last pass time comes from the stored snapshot.
// manual() is the refresh button, limited to one run per cooldown.
export function createRegistryScheduler({ store = createRegistryStore(), refresh = refreshRegistry, refreshMs = REGISTRY_DEFAULTS.refreshMs, cooldownMs = 10 * 60e3, clock = Date.now, log = () => {} } = {}) {
  const cur = store.current();
  const st = { lanes: (cur && cur.lanesFingerprint) || null, lastRunAt: cur ? Date.parse(cur.refreshedAt || cur.generatedAt) : 0, lastReason: null, lastError: null, lastManualAt: 0, running: false };
  const run = async (caps, reason) => {
    st.running = true;
    try {
      const out = await refresh({ caps, store, now: clock() });
      Object.assign(st, { lastRunAt: clock(), lastReason: reason, lastError: null });
      log(`capability registry: ${reason} -> ${out.changed ? 'new version ' + out.snapshot.version : 'no change'}`);
      return { ok: true, reason, changed: out.changed, version: out.snapshot.version };
    } catch (e) {
      // Failed passes wait for the next due time; the evidence cache already backs off per source.
      Object.assign(st, { lastRunAt: clock(), lastReason: reason, lastError: String((e && e.message) || e).slice(0, 300) });
      return { ok: false, reason, error: st.lastError };
    } finally { st.running = false; }
  };
  return {
    tick(caps) {
      if (!caps || st.running) return null;
      const fp = lanesFingerprint(caps);
      const changed = st.lanes !== null && fp !== st.lanes;
      st.lanes = fp;
      if (changed) return run(caps, 'lane model changed');
      if (clock() - st.lastRunAt >= refreshMs) return run(caps, st.lastRunAt ? 'daily refresh' : 'first refresh');
      return null;
    },
    // Fleet refresh button and the manual refresh route share one cooldown.
    manual(caps, reason = 'manual') {
      if (st.running) return Promise.resolve({ ok: false, error: 'a refresh is already running' });
      const wait = st.lastManualAt + cooldownMs - clock();
      if (wait > 0) return Promise.resolve({ ok: false, error: 'cooldown', retryInSeconds: Math.ceil(wait / 1000) });
      st.lastManualAt = clock();
      st.lanes = lanesFingerprint(caps);
      return run(caps, reason);
    },
    status() {
      return { lastRunAt: st.lastRunAt ? iso(st.lastRunAt) : null, lastReason: st.lastReason, lastError: st.lastError, running: st.running, refreshHours: refreshMs / 3600e3, nextDueAt: st.lastRunAt ? iso(st.lastRunAt + refreshMs) : null };
    }
  };
}

/* ---------- catalog consistency checks (JEV) ------------------------------------------------- */

// What the catalog evidence in ONE snapshot says about ONE worker. These are consistency
// checks of recorded evidence, not execution tests: nothing here runs the worker, and the
// result says so. Every check is pass, fail or unknown; unknown is never counted as pass.
export function catalogChecks(snapshot, workerKey, { requiredTools = [] } = {}) {
  const worker = snapshot && (snapshot.workers || []).find((w) => w.key === workerKey);
  const base = { scope: 'catalog-consistency', snapshot: (snapshot && snapshot.version) || null, worker: workerKey, executed: false, note: 'catalog evidence only; no execution test was run' };
  if (!worker) return { ...base, ok: false, error: snapshot ? 'worker not in this snapshot' : 'no snapshot', checks: [], untested: [] };
  const models = (snapshot && snapshot.models) || {};
  const model = worker.modelKey ? models[worker.modelKey] : null;
  const fields = Object.values((model && model.fields) || {});
  const configured = worker.configured || {};
  const checks = [];
  const add = (id, status, detail) => checks.push({ id, status, detail });

  const sources = (model && model.sources) || [];
  if (sources.some((s) => s.status === 'matched')) add('identity', 'pass', `exact catalog entry: ${sources.filter((s) => s.status === 'matched').map((s) => s.source).join(', ')}`);
  else if (sources.some((s) => s.status === 'config-unverified')) add('identity', 'unknown', 'base model matched, but the reasoning configuration is not confirmed');
  else add('identity', 'unknown', `no catalog lists "${configured.model || '(no model)'}"`);

  add('configuration', worker.modelMatch === 'same' ? 'pass' : worker.modelMatch === 'differs' ? 'fail' : 'unknown',
    worker.modelMatch === 'differs' ? `configured ${configured.model}, observed ${(worker.observed || {}).model}` : worker.modelMatch === 'same' ? 'configured model was observed' : 'no run observed for this worker');

  if (!fields.length) add('provenance', 'unknown', 'no catalog fields to check');
  else {
    const bad = fields.filter((f) => !f.observations.length || f.observations.some((o) => !o.source || !o.retrievedAt));
    add('provenance', bad.length ? 'fail' : 'pass', bad.length ? `fields without a source or retrieval time: ${bad.map((f) => f.metric).join(', ')}` : `${fields.length} fields, each with source and retrieval time`);
  }
  if (fields.length) {
    const stale = fields.filter((f) => f.stale);
    add('freshness', stale.length ? 'fail' : 'pass', stale.length ? `stale: ${stale.map((f) => f.metric).join(', ')}` : 'all fields within their expiry');
    const conflicts = fields.filter((f) => f.conflict);
    add('contradictions', conflicts.length ? 'fail' : 'pass', conflicts.length ? `sources disagree on: ${conflicts.map((f) => f.metric).join(', ')}` : 'no conflicting values');
  }
  const tools = (worker.advertised && worker.advertised.tools) || {};
  for (const tool of requiredTools) {
    const v = tools[tool];
    add(`tool:${tool}`, v === true ? 'pass' : v === false ? 'fail' : 'unknown', v === true ? 'declared by the lane' : v === false ? 'lane declares it unavailable' : 'not declared by the lane');
  }
  const r = worker.readiness || {};
  add('readiness', r.ready == null ? 'unknown' : r.ready && r.dispatchable && r.enabled ? 'pass' : 'fail', r.ready == null ? 'agent not seen by the scan' : `ready ${r.ready}, dispatchable ${r.dispatchable}, enabled ${r.enabled}`);

  add('model-available', r.modelAvailable === true ? 'pass' : r.modelAvailable === false ? 'fail' : 'unknown',
    r.modelAvailable === true ? 'the configured model is available' : r.modelAvailable === false ? `the configured model ${configured.model} is unavailable` : 'model availability is unknown');

  const untested = [
    'task success with this exact configuration',
    ...fields.filter((f) => f.metric.startsWith('capability.') && f.value === true).map((f) => `${f.metric.slice(11)} (advertised by a catalog, not tested here)`)
  ];
  return { ...base, ok: !checks.some((c) => c.status === 'fail'), checks, untested };
}

/* ---------- provider-specific facts ------------------------------------------------------------ */

// Price, served context, output limit and speed belong to the provider that serves the model, not
// to the model. With catalogFacts 'model-only' they are unknown for the lane, never borrowed.
export const PROVIDER_SPECIFIC = /^(pricing\.|price_1m_|context_length_tokens$|max_output_tokens$|median_output_tokens_per_second$)/;
export function laneFact(w, model, metric) {
  if (w && w.configured && w.configured.catalogFacts === 'model-only' && PROVIDER_SPECIFIC.test(metric)) return null;
  return field(model, metric);
}

/* ---------- advisory routing (orchestrator) -------------------------------------------------- */

// Points per factor, returned with every recommendation so the ranking can be read.
export const ADVICE_WEIGHTS = Object.freeze({
  base: 50,
  laneMatch: 15,          // the project's lane for this worker names the task type
  benchmarkMax: 15,       // one independent, non-conflicting index, value/5 capped; halved when stale
  generalFallback: 0.5,   // no coding/agentic score yet: the general intelligence index counts half
  outcomesMax: 15,        // (health - 50) / 50 * 15, scaled by min(1, dispatches / 20)
  outcomesFullAt: 20,
  drift: -10              // the worker was observed running a different model
});

const CODE_TYPES = new Set(['core', 'tests', 'perf', 'tail', 'api', 'migration', 'review', 'ui']);
const field = (model, metric) => (model && model.fields && model.fields[metric]) || null;

// requirements: { taskType, tools: [], minContext, vision, maxInputPricePerM }
// Hard requirements exclude only on a known failing value. Unknown keeps the worker but is
// listed as an uncertainty: a missing number never becomes a pass or a fail.
export function adviseWorkers(snapshot, project, requirements = {}) {
  const req = { taskType: '', tools: [], minContext: null, vision: false, maxInputPricePerM: null, ...requirements };
  // A string is one tool, not a list of characters; a missing requirement is no tools.
  req.tools = Array.isArray(req.tools) ? req.tools : typeof req.tools === 'string' ? [req.tools] : [];
  const out = { scope: 'advisory', snapshot: (snapshot && snapshot.version) || null, superseded: !!(snapshot && snapshot.supersededBy), project, requirements: req, weights: ADVICE_WEIGHTS, selected: null, alternatives: [], excluded: [], none: false, reason: '' };
  if (!snapshot) return { ...out, none: true, reason: 'no capability snapshot' };
  const workers = (snapshot.workers || []).filter((w) => w.project === project);
  if (!workers.length) return { ...out, none: true, reason: `no lanes registered for project "${project}"` };
  const models = snapshot.models || {};
  const eligible = [];
  for (const w of workers) {
    const model = w.modelKey ? models[w.modelKey] : null;
    const configured = w.configured || {};
    const why = [];
    const unsure = [];
    if (!configured.model) {
      out.excluded.push({ worker: w.worker, model: null, reasons: ['no configured model'] });
      continue;
    }
    const r = w.readiness || {};
    if (r.enabled === false || r.ready === false || r.dispatchable === false) why.push('not ready or not dispatchable');
    else if (r.ready == null) unsure.push('readiness unknown');
    if (r.modelAvailable === false) why.push(`agent does not advertise its configured model ${configured.model}`);
    else if (r.modelAvailable == null) unsure.push('model availability for this agent unknown');
    const tools = (w.advertised && w.advertised.tools) || {};
    for (const t of req.tools) {
      const v = tools[t];
      if (v === false) why.push(`tool "${t}" unavailable`); else if (v == null) unsure.push(`tool "${t}" not declared`);
    }
    const capacity = (r.capacity && r.capacity.tokenHeadroom) || null;
    if (capacity === 'exhausted') why.push('capacity exhausted');
    else if (capacity === 'low') unsure.push('capacity low');
    const ctx = laneFact(w, model, 'context_length_tokens');
    const borrowed = configured.catalogFacts === 'model-only' ? ' (served by another provider in the catalog; unknown for this lane)' : '';
    // A stale value is not current evidence: it can neither exclude nor be treated as fresh.
    if (req.minContext != null) {
      if (ctx && ctx.stale) unsure.push(`context length stale${ctx.value != null ? ` (${ctx.value})` : ''}${borrowed}`);
      else if (ctx && ctx.value != null && ctx.value < req.minContext) why.push(`context ${ctx.value} < ${req.minContext}`);
      else if (!ctx || ctx.value == null) unsure.push(ctx && ctx.conflict ? 'context length conflicts between sources' : 'context length unknown' + borrowed);
    }
    const vis = laneFact(w, model, 'capability.vision');
    if (req.vision) {
      if (vis && vis.stale) unsure.push(`image input stale${borrowed}`);
      else if (vis && vis.value === false) why.push('no image input (catalog)'); else if (!vis || vis.value == null) unsure.push('image input unknown');
    }
    // Artificial Analysis names its per-1M price differently from the modelgrep/openrouter field.
    const price = laneFact(w, model, 'pricing.input') || laneFact(w, model, 'price_1m_input_tokens_usd');
    if (req.maxInputPricePerM != null) {
      if (price && price.stale) unsure.push(`input price stale${borrowed}`);
      else if (price && price.value != null && price.value > req.maxInputPricePerM) why.push(`input price ${price.value} > ${req.maxInputPricePerM} per 1M`);
      else if (!price || price.value == null) unsure.push('input price unknown' + borrowed);
    }
    if (why.length) { out.excluded.push({ worker: w.worker, model: configured.model, reasons: why }); continue; }

    const W = ADVICE_WEIGHTS;
    const points = [{ factor: 'base', points: W.base }];
    if (req.taskType && canonicalTypes(w.lane).includes(req.taskType)) points.push({ factor: 'lane matches task type', points: W.laneMatch });
    const code = CODE_TYPES.has(req.taskType);
    const want = code ? 'artificial_analysis_coding_index' : 'artificial_analysis_agentic_index';
    const usable = (f) => f && f.value != null && !f.conflict;
    const idx = field(model, want);
    const composite = code ? field(model, 'modelgrep_coding_composite') : null;
    const benchmark = usable(idx) ? idx : usable(composite) ? composite : null;
    const general = field(model, 'artificial_analysis_intelligence_index');
    const drift = w.modelMatch === 'differs';
    if (drift) {
      // The benchmark belongs to the configured model; it is not evidence for what ran.
      const bench = benchmark || (usable(general) ? general : null);
      if (bench) {
        points.push({ factor: `${bench.metric} ${bench.value} (0 points: the running model differs from configured ${configured.model})`, points: 0 });
        unsure.push(`benchmark ${bench.metric} is not for the running model (configured ${configured.model}, observed ${(w.observed || {}).model}); it differs`);
      } else if (idx && idx.conflict) unsure.push(`${idx.metric} conflicts between sources`);
      else unsure.push('no benchmark for this configuration');
    } else if (benchmark) {
      const p = Math.min(W.benchmarkMax, Math.round(benchmark.value / 5)) * (benchmark.stale ? 0.5 : 1);
      points.push({ factor: `${benchmark.metric} ${benchmark.value}${benchmark.stale ? ' (stale, halved)' : ''}`, points: p });
    } else if (usable(general)) {
      // A new model often has only the general index at first; it counts half and says so.
      const p = Math.min(W.benchmarkMax, Math.round(general.value / 5)) * W.generalFallback * (general.stale ? 0.5 : 1);
      points.push({ factor: `general intelligence index ${general.value} (no ${want.replace('artificial_analysis_', '').replace('_index', '')} score yet; half weight${general.stale ? ', stale' : ''})`, points: p });
      unsure.push(`no ${want.replace('artificial_analysis_', '').replace(/_index$/, '')} benchmark yet; general index used at half weight`);
    } else unsure.push(idx && idx.conflict ? `${idx.metric} conflicts between sources` : 'no benchmark for this configuration');
    const o = w.outcomes || {};
    if (o.dispatches && o.score != null) {
      const p = Math.round(((o.score - 50) / 50) * W.outcomesMax * Math.min(1, o.dispatches / W.outcomesFullAt) * 10) / 10;
      points.push({ factor: `logged outcomes: health ${o.score} over ${o.dispatches} dispatches (${o.scope})`, points: p });
    } else unsure.push('no logged outcomes');
    if (drift) points.push({ factor: `observed running ${(w.observed || {}).model}, configured ${configured.model}`, points: W.drift });
    else if (w.modelMatch === 'unknown') unsure.push('running model not observed');
    const score = Math.round(points.reduce((a, b) => a + b.points, 0) * 10) / 10;
    eligible.push({ worker: w.worker, lane: w.lane, model: configured.model, score, points, uncertainties: unsure });
  }
  eligible.sort((a, b) => b.score - a.score || a.uncertainties.length - b.uncertainties.length || a.worker.localeCompare(b.worker) || String(a.lane || '').localeCompare(String(b.lane || '')));
  if (!eligible.length) return { ...out, none: true, reason: 'no registered worker meets the hard requirements' };
  return { ...out, selected: eligible[0], alternatives: eligible.slice(1) };
}

/* ---------- evidence for JEV ----------------------------------------------------------------- */

// The actual values Hermes sends JEV for each candidate, from one snapshot. null means unknown,
// never false or zero. Conflicting or stale facts are named, not hidden.
export function jevEvidence(snapshot, project, agents = [], { requiredTools = [] } = {}) {
  if (!snapshot) return { capabilitySnapshot: null, note: 'no capability snapshot; facts unknown', candidates: [] };
  
  const candidates = [];
  for (const agent of [...new Set(agents)].slice(0, 8)) {
    const w = (snapshot.workers || []).find((x) => x.project === project && x.worker === agent);
    if (!w) { candidates.push({ worker: agent, registered: false }); continue; }
    const model = w.modelKey ? snapshot.models[w.modelKey] : null;
    const fields = Object.values((model && model.fields) || {});
    const checks = catalogChecks(snapshot, w.key, { requiredTools });
    const val = (_m, metric) => { const f = laneFact(w, model, metric); return f && !f.conflict ? f.value : null; };
    candidates.push({
      worker: agent, registered: true, lane: w.lane,
      configuredModel: w.configured.model, reasoning: w.configured.reasoning, observedModel: w.observed.model, modelMatch: w.modelMatch,
      canRunConfiguredModel: w.readiness.modelAvailable, ready: w.readiness.ready, dispatchable: w.readiness.dispatchable, caveats: w.readiness.caveats.slice(0, 4),
      facts: {
        contextTokens: val(model, 'context_length_tokens'), maxOutputTokens: val(model, 'max_output_tokens'),
        tools: val(model, 'capability.tools'), structuredOutput: val(model, 'capability.structured'),
        reasoning: val(model, 'capability.reasoning'), imageInput: val(model, 'capability.vision'),
        priceInputUsdPerM: val(model, 'pricing.input'), priceOutputUsdPerM: val(model, 'pricing.output'),
        codingIndex: val(model, 'artificial_analysis_coding_index'), agenticIndex: val(model, 'artificial_analysis_agentic_index'),
        intelligenceIndex: val(model, 'artificial_analysis_intelligence_index')
      },
      catalogFacts: w.configured.catalogFacts,
      providerFactsUnknown: w.configured.catalogFacts === 'model-only' ? 'price, context, output limit and speed are served by another provider in the catalog; unknown for this lane' : null,
      conflictingFacts: fields.filter((f) => f.conflict).map((f) => f.metric),
      staleFacts: fields.filter((f) => f.stale).map((f) => f.metric),
      loggedOutcomes: { dispatches: w.outcomes.dispatches, healthScore: w.outcomes.score, scope: w.outcomes.scope },
      catalogChecks: checks.checks.map((c) => `${c.id}:${c.status}`),
      untested: checks.untested.slice(0, 6)
    });
  }
  return { capabilitySnapshot: snapshot.version || null, superseded: !!snapshot.supersededBy, project, note: 'null = unknown (not false); facts are catalog-advertised, not tested on this task', candidates };
}

/* ---------- validate a proposed lane assignment (Projects dropdown) -------------------------- */

// The checks Hermes's eligibility uses, applied to a lane that does not exist yet. Uses only the
// current snapshot's evidence (no network); a model the snapshot has never seen is reported as
// unknown until the next refresh. Verdict: block (cannot run / not ready), warn (anything unknown,
// failing or unmatched), ok (every check passes).
export function validateAssignment({ caps, snapshot, projects = [], agent, model, catalogModel = null } = {}) {
  const a = ((caps && caps.agents) || []).find((x) => x.id === agent) || null;
  const lane = { agent, lane: (a && a.lane) || '', model: model || (a && a.currentModel) || null, catalogModel: catalogModel || null, shell: true };
  const id = laneIdentity(lane, a);
  const modelProfile = (snapshot && id.wanted && snapshot.models && snapshot.models[id.wanted]) || null;
  return {
    snapshot: (snapshot && snapshot.version) || null, agent, model: lane.model, catalogModel: lane.catalogModel,
    note: modelProfile ? 'catalog evidence from the current snapshot' : 'this model is not in the current snapshot; its catalog evidence is unknown until the next registry refresh',
    results: [...new Set(projects)].slice(0, 20).map((project) => {
      const w = buildWorkerProfile({ project, lane, agent: a });
      w.modelKey = id.wanted || null;
      const mini = { version: snapshot && snapshot.version, models: modelProfile ? { [id.wanted]: modelProfile } : {}, workers: [w] };
      const cc = catalogChecks(mini, w.key, {});
      const st = Object.fromEntries(cc.checks.map((c) => [c.id, c.status]));
      const blockers = [];
      if (!a) blockers.push(`agent ${agent} is not installed or not scanned`);
      if (st.readiness === 'fail') blockers.push('agent is not ready, dispatchable or enabled');
      if (st['model-available'] === 'fail') blockers.push(`agent does not advertise ${lane.model}`);
      const verdict = blockers.length ? 'block' : cc.checks.some((c) => c.status !== 'pass') ? 'warn' : 'ok';
      return { project, verdict, blockers, checks: cc.checks, hints: namingHint(w, modelProfile), untested: cc.untested };
    })
  };
}
