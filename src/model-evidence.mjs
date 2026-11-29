import fs from 'node:fs';
import path from 'node:path';
import * as P from './paths.mjs';
import { readAaKey } from './keys.mjs';

// External model evidence for Hermes assessments.
//
// Two documented sources, both advisory:
//   - Artificial Analysis MCP (https://mcp.artificialanalysis.ai/mcp), the
//     preferred source. Only the free model-list tool is used by default: the
//     Pro/Commercial tools return 403 below their plan *and still use quota*.
//   - modelgrep (https://modelgrep.com/api/v1/models), which republishes
//     OpenRouter, Artificial Analysis and Design Arena data. Agreement with AA
//     is therefore not independent confirmation.
//
// Nothing here proves a model is installed, enabled, assigned or will succeed.
// A failed lookup is recorded as unavailable; no score is ever substituted.

export const EVIDENCE_DEFAULTS = Object.freeze({
  ttlMs: 24 * 60 * 60 * 1000,       // reuse a fetched catalog/record this long
  failureBackoffMs: 10 * 60 * 1000, // first retry delay after a failed lookup
  maxBackoffMs: 6 * 60 * 60 * 1000,
  timeoutMs: 20000,
  maxPages: 6,                      // AA free list is ~4 pages of 200
  limitChars: 75000,
  minQuotaReserve: 10              // AA free tier: 100 MCP calls/day; keep a reserve
});

export const AA_MCP_URL = 'https://mcp.artificialanalysis.ai/mcp';
export const AA_FREE_TOOL = 'aa_language_models_free';
export const AA_FREE_ENDPOINT = 'https://artificialanalysis.ai/api/v2/language/models/free';
export const MODELGREP_URL = 'https://modelgrep.com/api/v1/models';

// Projection keeps a 200-row page under the 75k-character MCP result limit.
// Measured 2026-11-11: all 15 fields ≈ 96k (truncated), 12 fields ≈ 73k; this
// set is the routing-relevant minimum. A truncated page fails as `truncated`.
const AA_FIELDS = [
  'tier', 'intelligence_index_version', 'pagination',
  'data.slug', 'data.name',
  'data.evaluations.artificial_analysis_intelligence_index',
  'data.pricing.price_1m_input_tokens', 'data.pricing.price_1m_output_tokens',
  'data.performance.median_output_tokens_per_second'
];

/* ---------- identity ------------------------------------------------------------------------ */

// "openai/gpt-5.6-sol" -> "gpt-5-6-sol". Only spelling is normalized; the
// version and variant stay part of the identity.
export function modelSlug(model) {
  return String(model || '').trim().toLowerCase()
    .replace(/^[a-z0-9_-]+\//, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

// "GPT-5.2 Codex (Xhigh)" -> "xhigh"; "(Medium, Default Fallback)" -> "medium".
export function configFromName(name) {
  const m = String(name || '').match(/\(([^)]+)\)\s*$/);
  if (!m) return null;
  return m[1].split(',')[0].trim().toLowerCase().replace(/\s+/g, '-') || null;
}

// Reasoning/effort declared in a lane's flags, when the lane states one.
export function reasoningFromFlags(flags) {
  const s = String(flags || '');
  const m = s.match(/model_reasoning_effort\s*=\s*["']?([A-Za-z-]+)/)
    || s.match(/--(?:reasoning[-_])?effort[=\s]+["']?([A-Za-z-]+)/)
    || s.match(/--thinking[=\s]+["']?([A-Za-z-]+)/);
  return m ? m[1].toLowerCase() : null;
}

export function requestedIdentity({ agent = null, model = '', reasoning = null } = {}) {
  const slug = modelSlug(model);
  const config = reasoning ? String(reasoning).toLowerCase() : null;
  return { agent, model: String(model || ''), reasoning: config, slug, wanted: config ? `${slug}-${config}` : slug };
}

// Decide whether a catalog entry describes the *same* model configuration.
//
// AA lists each reasoning configuration as its own entry: "gemini-3-5-flash"
// is "(High)" while "gemini-3-5-flash-minimal" is "(Minimal)". A similar name
// is not the same model, so the only accepted forms are:
//   matched           exact slug for the declared configuration
//   config-unverified the base slug matched but the lane declares no
//                     configuration, so the entry's own variant may differ
//   unmatched         anything else (near names are listed as candidates only)
export function matchIdentity(requested, entries = []) {
  const rows = Array.isArray(entries) ? entries : [];
  const candidates = rows
    .filter((e) => e && e.slug && (e.slug === requested.slug || e.slug.startsWith(requested.slug + '-')))
    .map((e) => e.slug)
    .slice(0, 12);
  if (!requested.slug) return { status: 'unmatched', entry: null, candidates: [], limitations: ['no model id to match'] };

  const exact = rows.find((e) => e && e.slug === requested.wanted);
  if (exact) {
    const entryConfig = configFromName(exact.name);
    const limitations = [];
    if (requested.reasoning && entryConfig && entryConfig !== requested.reasoning) {
      limitations.push(`entry name says "${entryConfig}", lane declares "${requested.reasoning}"`);
      return { status: 'unmatched', entry: null, candidates, limitations };
    }
    if (!requested.reasoning && entryConfig) {
      return { status: 'config-unverified', entry: exact, candidates, limitations: [`entry "${exact.name}" is the ${entryConfig} configuration; the lane does not declare its reasoning setting`] };
    }
    return { status: 'matched', entry: exact, candidates, limitations };
  }
  if (!requested.reasoning) {
    const base = rows.find((e) => e && e.slug === requested.slug);
    if (base) {
      const entryConfig = configFromName(base.name);
      return {
        status: 'config-unverified',
        entry: base,
        candidates,
        limitations: [`entry "${base.name}" is the ${entryConfig || 'default'} configuration; the lane does not declare its reasoning setting`]
      };
    }
  }
  return {
    status: 'unmatched',
    entry: null,
    candidates,
    limitations: [candidates.length
      ? `no entry for "${requested.wanted}"; similar configurations exist but are not the same model`
      : `no entry for "${requested.wanted}"`]
  };
}

/* ---------- cache --------------------------------------------------------------------------- */

export function defaultEvidenceCache() {
  return process.env.AGENT2MIND_EVIDENCE_CACHE || path.join(P.STATE_DIR, 'evidence-cache.json');
}

export function createEvidenceCache({ file = defaultEvidenceCache(), config = EVIDENCE_DEFAULTS } = {}) {
  const cfg = { ...EVIDENCE_DEFAULTS, ...(config || {}) };
  let state = null;
  const load = () => {
    if (state) return state;
    try { state = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { state = null; }
    if (!state || typeof state !== 'object' || !state.entries) state = { schema: 1, entries: {} };
    return state;
  };
  const save = () => {
    if (!file) return;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(state), { mode: 0o600 });
      fs.renameSync(tmp, file);
    } catch { /* the cache is an optimization; a write failure only costs a refetch */ }
  };
  return {
    file,
    config: cfg,
    // fresh value, a backoff marker, or nothing
    get(key, now = Date.now()) {
      const row = load().entries[key];
      if (!row) return null;
      if (row.ok && now - Date.parse(row.at) < cfg.ttlMs) return { ...row, fresh: true, ageMs: now - Date.parse(row.at) };
      if (!row.ok && row.retryAfter && now < Date.parse(row.retryAfter)) return { ...row, fresh: false, backoff: true };
      return { ...row, fresh: false };
    },
    put(key, value, now = Date.now()) {
      load().entries[key] = { ok: true, at: new Date(now).toISOString(), value, failures: 0 };
      save();
    },
    fail(key, error, now = Date.now()) {
      const prior = load().entries[key];
      const failures = (prior && !prior.ok ? prior.failures || 0 : 0) + 1;
      const delay = Math.min(cfg.failureBackoffMs * 2 ** (failures - 1), cfg.maxBackoffMs);
      // Keep the last good value next to the failure: callers may show it as
      // stale evidence, never as fresh.
      load().entries[key] = {
        ok: false, at: new Date(now).toISOString(), error: String(error || 'error'), failures,
        retryAfter: new Date(now + delay).toISOString(),
        lastGood: prior && prior.ok ? { at: prior.at, value: prior.value } : (prior && prior.lastGood) || null
      };
      save();
    }
  };
}

/* ---------- Artificial Analysis MCP client ---------------------------------------------------- */

function parseRpcBody(text, contentType) {
  if (String(contentType || '').includes('event-stream')) {
    const line = String(text).split('\n').filter((l) => l.startsWith('data:')).pop();
    return line ? JSON.parse(line.slice(5)) : null;
  }
  return text ? JSON.parse(text) : null;
}

// Minimal streamable-HTTP MCP client: initialize once, then tools/list and
// tools/call. The key goes only into the x-api-key header.
export function createAaClient({ key, url = AA_MCP_URL, fetchImpl = globalThis.fetch, timeoutMs = EVIDENCE_DEFAULTS.timeoutMs } = {}) {
  let session = null;
  let initialized = false;
  let seq = 0;
  const rpc = async (method, params, notify = false) => {
    const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-api-key': key };
    if (session) headers['mcp-session-id'] = session;
    const body = notify ? { jsonrpc: '2.0', method, params } : { jsonrpc: '2.0', id: ++seq, method, params };
    const res = await fetchImpl(url, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
    const sid = res.headers && typeof res.headers.get === 'function' ? res.headers.get('mcp-session-id') : null;
    if (sid) session = sid;
    if (notify) return null;
    const text = await res.text();
    if (!res.ok) { const e = new Error(`http_${res.status}`); e.code = `http_${res.status}`; throw e; }
    const parsed = parseRpcBody(text, res.headers && res.headers.get ? res.headers.get('content-type') : '');
    if (parsed && parsed.error) { const e = new Error(parsed.error.message || 'rpc_error'); e.code = 'rpc_error'; throw e; }
    return parsed ? parsed.result : null;
  };
  const ensure = async () => {
    if (initialized) return;
    await rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'agent2mind-hermes', version: '1' } });
    await rpc('notifications/initialized', {}, true);
    initialized = true;
  };
  return {
    async listTools() { await ensure(); const r = await rpc('tools/list', {}); return (r && r.tools) || []; },
    async call(name, args = {}) {
      await ensure();
      const r = await rpc('tools/call', { name, arguments: args });
      const text = ((r && r.content) || []).map((c) => c.text || '').join('\n');
      if (r && r.isError) { const e = new Error(text.slice(0, 300) || 'tool_error'); e.code = 'tool_error'; throw e; }
      return text;
    }
  };
}

// Fetch (or reuse) the AA free model catalog. Help is read first, as the
// server documents; the tool list must contain the free tool before any
// quota-using call is made.
export async function aaCatalog({ client = null, key = undefined, cache = createEvidenceCache(), now = Date.now(), config = EVIDENCE_DEFAULTS, fetchImpl } = {}) {
  const cfg = { ...EVIDENCE_DEFAULTS, ...(config || {}) };
  const cacheKey = `aa:catalog:${AA_FREE_TOOL}`;
  const apiKey = key === undefined ? readAaKey() : key;
  if (!client && !apiKey) return { ok: false, error: 'no_credentials', detail: 'no Artificial Analysis key for this account (AA_API_KEY, ~/.config/agent2mind/aa.key, ~/.hermes/.env)' };
  const cached = cache.get(cacheKey, now);
  if (cached && cached.fresh) return { ok: true, cached: true, ageMs: cached.ageMs, fetchedAt: cached.at, ...cached.value };
  if (cached && cached.backoff) return { ok: false, error: 'backoff', detail: cached.error, retryAfter: cached.retryAfter, lastGood: cached.lastGood || null };

  const aa = client || createAaClient({ key: apiKey, fetchImpl, timeoutMs: cfg.timeoutMs });
  try {
    const tools = await aa.listTools();
    const names = new Set(tools.map((t) => t.name));
    let help = null;
    if (names.has('artificial_analysis_help')) help = (await aa.call('artificial_analysis_help', {})).slice(0, 2000);
    if (!names.has(AA_FREE_TOOL)) throw Object.assign(new Error(`${AA_FREE_TOOL} is not offered by this MCP server`), { code: 'tool_missing' });
    const entries = [];
    let tier = null;
    let indexVersion = null;
    let pages = 0;
    let usage = null;
    for (let page = 1; page <= cfg.maxPages; page += 1) {
      // Budget: never spend the last calls of the daily quota on paging.
      if (usage && usage.remaining <= cfg.minQuotaReserve) {
        throw Object.assign(new Error(`AA quota low (${usage.remaining}/${usage.limit} remaining, resets ${usage.resetsAt || 'unknown'})`), { code: 'quota_low' });
      }
      const text = await aa.call(AA_FREE_TOOL, { query: { page }, fields: AA_FIELDS, limit_chars: cfg.limitChars });
      pages += 1;
      let body;
      try { const parsed = parseAaPage(text); body = parsed.body; usage = parsed.usage || usage; }
      catch (e) { throw Object.assign(new Error(e.code === 'truncated' ? e.message : 'AA page was not JSON'), { code: e.code === 'truncated' ? 'truncated' : 'bad_response' }); }
      tier = body.tier || tier;
      indexVersion = body.intelligence_index_version ?? indexVersion;
      for (const row of body.data || []) entries.push(row);
      if (!body.pagination || !body.pagination.has_more) break;
    }
    const value = { tier, indexVersion, pages, usage, tool: AA_FREE_TOOL, endpoint: AA_FREE_ENDPOINT, helpRead: !!help, entries };
    cache.put(cacheKey, value, now);
    return { ok: true, cached: false, ageMs: 0, fetchedAt: new Date(now).toISOString(), ...value };
  } catch (e) {
    const code = errorCode(e);
    cache.fail(cacheKey, code, now);
    return { ok: false, error: code, detail: String((e && e.message) || e).slice(0, 300) };
  }
}

// Error label: a DOMException TimeoutError carries a numeric code (23); the
// name is the meaningful part.
export function errorCode(e, fallback = 'unreachable') {
  if (e && e.name === 'TimeoutError') return 'timeout';
  if (e && typeof e.code === 'string' && e.code) return e.code;
  return fallback;
}

// AA appends a usage line after the JSON body:
//   "Artificial Analysis API usage: tier=free; mcp_calls=97/100 remaining; resets=<ISO>"
export function parseAaPage(text) {
  const raw = String(text || '');
  const at = raw.lastIndexOf('\nArtificial Analysis API usage:');
  const body = at === -1 ? raw : raw.slice(0, at);
  if (/\n…truncated at \d+ of \d+ characters/.test(body)) throw Object.assign(new Error('AA result was truncated; narrow the field projection'), { code: 'truncated' });
  const tail = at === -1 ? '' : raw.slice(at + 1);
  let usage = null;
  const m = tail.match(/tier=([a-z]+);\s*mcp_calls=(\d+)\/(\d+) remaining(?:;\s*resets=(\S+))?/);
  if (m) usage = { tier: m[1], remaining: Number(m[2]), limit: Number(m[3]), resetsAt: m[4] || null };
  return { body: JSON.parse(body), usage };
}

const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

export function aaEvidence(identity, catalog, { now = Date.now() } = {}) {
  const base = {
    source: 'artificial-analysis',
    sourceUrl: AA_FREE_ENDPOINT,
    via: `${AA_MCP_URL} (${AA_FREE_TOOL})`,
    requested: identity,
    independentOf: [],
    attribution: 'Data: Artificial Analysis (https://artificialanalysis.ai/)'
  };
  if (!catalog || !catalog.ok) {
    return {
      ...base, status: 'unavailable', reason: (catalog && catalog.error) || 'unavailable', fetchedAt: null, matched: null, metrics: [],
      limitations: [catalog && catalog.error === 'no_credentials' ? 'Artificial Analysis credentials are missing for this account' : `Artificial Analysis lookup failed (${(catalog && catalog.error) || 'unknown'})`]
    };
  }
  const match = matchIdentity(identity, catalog.entries);
  const limitations = [...match.limitations, 'benchmarks are advisory; they do not prove local availability, permission or task success'];
  if (catalog.tier === 'free') limitations.push('free tier: per-model detail endpoints were not called');
  if (!match.entry) {
    return { ...base, status: 'unmatched', fetchedAt: catalog.fetchedAt, cached: !!catalog.cached, ageMs: catalog.ageMs ?? null, matched: null, candidates: match.candidates, metrics: [], limitations };
  }
  const e = match.entry;
  const ev = e.evaluations || {};
  const version = catalog.indexVersion != null ? `v${catalog.indexVersion}` : null;
  const metrics = [
    { metric: 'artificial_analysis_intelligence_index', value: num(ev.artificial_analysis_intelligence_index), version },
    { metric: 'price_1m_input_tokens_usd', value: num(e.pricing && e.pricing.price_1m_input_tokens) },
    { metric: 'price_1m_output_tokens_usd', value: num(e.pricing && e.pricing.price_1m_output_tokens) },
    { metric: 'median_output_tokens_per_second', value: num(e.performance && e.performance.median_output_tokens_per_second) }
  ];
  const missing = metrics.filter((m) => m.value == null).map((m) => m.metric);
  if (missing.length) limitations.push(`not reported by the source: ${missing.join(', ')}`);
  return {
    ...base,
    status: match.status,
    fetchedAt: catalog.fetchedAt,
    cached: !!catalog.cached,
    ageMs: catalog.ageMs ?? Math.max(0, now - Date.parse(catalog.fetchedAt)),
    matched: { id: e.id || null, slug: e.slug, name: e.name || null, config: configFromName(e.name), creator: (e.model_creator && e.model_creator.name) || null, releaseDate: e.release_date || null },
    candidates: match.candidates,
    metrics: metrics.filter((m) => m.value != null),
    limitations
  };
}

/* ---------- modelgrep ----------------------------------------------------------------------- */

const MODELGREP_DERIVED = ['openrouter', 'artificial-analysis', 'design-arena'];

// Exact id only: "gpt-5.6-sol" may match "openai/gpt-5.6-sol" (provider
// prefix only), never a search hit with a different name. The old MCP
// fallback returned rows[0], which silently equated similar names.
export function sameModelId(candidate, wanted) {
  const c = String(candidate || '').toLowerCase();
  const w = String(wanted || '').toLowerCase();
  if (!c || !w) return false;
  if (c === w) return true;
  return !w.includes('/') && c.split('/').pop() === w;
}

export const MODELGREP_RANKINGS_URL = 'https://modelgrep.com/api/v1/rankings';
export const RANKING_TTL_MS = 60 * 60 * 1000;
export const RANKING_MAX_STALE_MS = 7 * 24 * 60 * 60 * 1000;

function staleRanking(lastGood, now) {
  const age = now - Date.parse(lastGood?.at);
  if (lastGood?.value?.ok && age >= 0 && age <= RANKING_MAX_STALE_MS) {
    return { ...lastGood.value, cached: true, stale: true, staleAt: lastGood.at };
  }
  return null;
}

export async function modelgrepRanking(collection, { fetchImpl = globalThis.fetch, cache = null, now = Date.now(), timeoutMs = 10000 } = {}) {
  const slug = String(collection || '').trim();
  const cacheKey = `modelgrep:ranking:${slug}`;
  const hit = cache ? cache.get(cacheKey, now) : null;
  if (hit && hit.ok && now - Date.parse(hit.at) < RANKING_TTL_MS) return { ...hit.value, cached: true };
  if (hit && hit.backoff) return staleRanking(hit.lastGood, now) ?? { ok: false, error: hit.error, fetchedAt: hit.at, cached: true };
  const fetchedAt = new Date(now).toISOString();
  try {
    const res = await fetchImpl(`${MODELGREP_RANKINGS_URL}/${encodeURIComponent(slug)}`, {
      headers: { accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs)
    });
    if (!res.ok) throw Object.assign(new Error(`http_${res.status}`), { code: res.status === 404 ? 'empty-collection' : `http_${res.status}` });
    const body = await res.json();
    if (!Number.isInteger(body.count) || body.count <= 0 || !Array.isArray(body.data) || !body.data.length) {
      throw Object.assign(new Error('empty-collection'), { code: 'empty-collection' });
    }
    const value = { ok: true, slug, answer: body.answer ?? null, count: body.count, data: body.data, fetchedAt };
    if (cache) cache.put(cacheKey, value, now);
    return value;
  } catch (e) {
    const error = errorCode(e, 'modelgrep_unreachable');
    if (cache) cache.fail(cacheKey, error, now);
    return staleRanking(cache?.get(cacheKey, now)?.lastGood, now) ?? { ok: false, error, fetchedAt };
  }
}

// Collections supply their own order; raw Elo is never a substitute.
export function orderEvidenceShortlist(shortlist, rankings = []) {
  const usable = rankings.filter((r) => r.ok && r.count > 0 && r.data?.length);
  const position = (lane, ranking) => ranking.data.findIndex((row) =>
    sameModelId(row.id || row.model?.id || row.model, lane.model));
  return [...shortlist].sort((a, b) => {
    const capacity = Number(!!a.busy) - Number(!!b.busy);
    if (capacity) return capacity;
    for (const ranking of usable) {
      const ai = position(a, ranking), bi = position(b, ranking);
      if (ai !== bi) return (ai < 0 ? Infinity : ai) - (bi < 0 ? Infinity : bi);
    }
    return 0;
  });
}

export async function modelgrepLookup(model, { fetchImpl = globalThis.fetch, cache = null, now = Date.now(), timeoutMs = 10000 } = {}) {
  const id = String(model || '').replace(/^openrouter\//, '').trim();
  if (!id) return { ok: false, error: 'model is required' };
  const cacheKey = `modelgrep:${id}`;
  const hit = cache ? cache.get(cacheKey, now) : null;
  if (hit && hit.fresh) return { ...hit.value, cached: true, ageMs: hit.ageMs };
  if (hit && hit.backoff) return { ok: false, error: 'backoff', detail: hit.error, retryAfter: hit.retryAfter };
  const headers = { accept: 'application/json' };
  let payload = null;
  let candidates = [];
  try {
    const res = await fetchImpl(`${MODELGREP_URL}/${id.split('/').map(encodeURIComponent).join('/')}`, { headers, signal: AbortSignal.timeout(timeoutMs) });
    if (res.ok) { try { const data = (await res.json()).data; if (data && sameModelId(data.id, id)) payload = data; } catch {} }
    if (!payload) {
      const q = await fetchImpl(`${MODELGREP_URL}?q=${encodeURIComponent(id)}&limit=5`, { headers, signal: AbortSignal.timeout(timeoutMs) });
      if (q.ok) {
        const rows = (await q.json()).data || [];
        payload = rows.find((m) => sameModelId(m.id, id)) || null;
        candidates = rows.map((m) => m.id).filter(Boolean).slice(0, 5);
      } else if (q.status >= 500) {
        throw Object.assign(new Error(`http_${q.status}`), { code: `http_${q.status}` });
      }
    }
  } catch (e) {
    const code = errorCode(e, 'modelgrep_unreachable');
    if (cache) cache.fail(cacheKey, code, now);
    return { ok: false, error: code, detail: String((e && e.message) || e).slice(0, 300) };
  }
  if (!payload) {
    const value = { ok: false, error: 'unmatched', model: id, candidates, fetchedAt: new Date(now).toISOString() };
    if (cache) cache.put(cacheKey, value, now);
    return value;
  }
  const value = {
    ok: true, source: MODELGREP_URL, fetchedAt: new Date(now).toISOString(),
    model: {
      id: payload.id, name: payload.name, maker: payload.maker,
      context_length: payload.context_length, max_output: payload.max_output,
      pricing: payload.pricing, performance: payload.performance,
      capabilities: payload.capabilities, benchmarks: payload.benchmarks,
      url: payload.url
    }
  };
  if (cache) cache.put(cacheKey, value, now);
  return value;
}

export function modelgrepEvidence(identity, lookup, { now = Date.now() } = {}) {
  const base = {
    source: 'modelgrep', sourceUrl: MODELGREP_URL, requested: identity, independentOf: [],
    derivedFrom: MODELGREP_DERIVED
  };
  const limitations = ['modelgrep republishes Artificial Analysis and OpenRouter data; agreement with Artificial Analysis is not independent confirmation'];
  if (!lookup || (!lookup.ok && lookup.error !== 'unmatched')) {
    return { ...base, status: 'unavailable', reason: (lookup && lookup.error) || 'unavailable', fetchedAt: null, matched: null, metrics: [], limitations: [`modelgrep lookup failed (${(lookup && lookup.error) || 'unknown'})`, ...limitations] };
  }
  if (!lookup.ok) {
    return { ...base, status: 'unmatched', fetchedAt: lookup.fetchedAt || null, cached: !!lookup.cached, matched: null, candidates: lookup.candidates || [], metrics: [], limitations: [`no exact modelgrep id for "${identity.model}"`, ...limitations] };
  }
  const m = lookup.model || {};
  const metrics = [];
  if (num(m.context_length) != null) metrics.push({ metric: 'context_length_tokens', value: num(m.context_length) });
  if (num(m.max_output) != null) metrics.push({ metric: 'max_output_tokens', value: num(m.max_output) });
  // Contract checked live 2026-11-17: pricing.unit is "usd_per_million_tokens" and pricing
  // also carries booleans (caching: false). Only real numbers are prices; a boolean is not 0.
  if (m.pricing && typeof m.pricing === 'object') {
    const unit = typeof m.pricing.unit === 'string' ? m.pricing.unit : null;
    for (const [k, v] of Object.entries(m.pricing)) if (typeof v === 'number' && Number.isFinite(v)) metrics.push({ metric: `pricing.${k}`, value: v, unit });
  }
  // Advertised by the catalog, not tested here. false is a real "no"; absent stays absent.
  if (m.capabilities && typeof m.capabilities === 'object') {
    for (const [k, v] of Object.entries(m.capabilities)) if (typeof v === 'boolean') metrics.push({ metric: `capability.${k}`, value: v, kind: 'advertised' });
  }
  // Republished measurements, named as the original source names them so the registry
  // counts each measurement once (see capability-registry originOf).
  const aa = m.benchmarks && m.benchmarks.artificial_analysis;
  if (aa && typeof aa === 'object') {
    for (const [k, name] of [['intelligence', 'artificial_analysis_intelligence_index'], ['coding', 'artificial_analysis_coding_index'], ['agentic', 'artificial_analysis_agentic_index']]) {
      if (num(aa[k]) != null) metrics.push({ metric: name, value: num(aa[k]), republishedFrom: 'artificial-analysis' });
    }
  }
  const da = m.benchmarks && m.benchmarks.design_arena;
  if (da && num(da.elo) != null) metrics.push({ metric: 'design_arena_elo', value: num(da.elo), category: da.category || null, republishedFrom: 'design-arena' });
  if (identity.reasoning) limitations.push(`modelgrep does not distinguish the "${identity.reasoning}" reasoning configuration`);
  return {
    ...base,
    status: 'matched',
    fetchedAt: lookup.fetchedAt,
    cached: !!lookup.cached,
    ageMs: lookup.ageMs ?? Math.max(0, now - Date.parse(lookup.fetchedAt)),
    matched: { id: m.id, name: m.name || null, maker: m.maker || null, url: m.url || null },
    metrics,
    limitations
  };
}

/* ---------- OpenRouter ---------------------------------------------------------------------- */

// Public catalog, no key: GET https://openrouter.ai/api/v1/models. Contract checked live
// 2026-11-17: pricing is USD per token as strings; supported_parameters lists "tools",
// "structured_outputs", "reasoning"; reasoning.supported_efforts lists effort names;
// benchmarks.artificial_analysis republishes AA indexes. The OpenRouter MCP server
// (https://mcp.openrouter.ai/mcp) needs an interactive OAuth login and a key that expires
// in 7 days, so the unattended service uses the REST catalog instead.
export const OPENROUTER_MODELS_URL = 'https://openrouter.ai/api/v1/models';

export async function openrouterCatalog({ fetchImpl = globalThis.fetch, cache = null, now = Date.now(), timeoutMs = 15000 } = {}) {
  const key = 'openrouter:catalog';
  const hit = cache ? cache.get(key, now) : null;
  if (hit && hit.fresh) return { ...hit.value, cached: true, ageMs: hit.ageMs };
  if (hit && hit.backoff) return { ok: false, error: 'backoff', retryAfter: hit.retryAfter };
  try {
    const res = await fetchImpl(OPENROUTER_MODELS_URL, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) throw Object.assign(new Error(`http_${res.status}`), { code: `http_${res.status}` });
    const rows = (await res.json()).data;
    if (!Array.isArray(rows)) throw Object.assign(new Error('unexpected response shape'), { code: 'bad_shape' });
    const value = { ok: true, fetchedAt: new Date(now).toISOString(), models: rows.filter((m) => m && typeof m.id === 'string') };
    if (cache) cache.put(key, value, now);
    return value;
  } catch (e) {
    const code = errorCode(e, 'openrouter_unreachable');
    if (cache) cache.fail(key, code, now);
    return { ok: false, error: code };
  }
}

const perM = (v) => { const n = num(v); return n == null ? null : Math.round(n * 1e6 * 1e6) / 1e6; };

export function openrouterEvidence(identity, catalog, { now = Date.now() } = {}) {
  const base = { source: 'openrouter', sourceUrl: OPENROUTER_MODELS_URL, requested: identity, independentOf: [], derivedFrom: [] };
  if (!catalog || !catalog.ok) return { ...base, status: 'unavailable', reason: (catalog && catalog.error) || 'unavailable', fetchedAt: null, matched: null, metrics: [], limitations: [`OpenRouter catalog lookup failed (${(catalog && catalog.error) || 'unknown'})`] };
  const wanted = String(identity.model || '').replace(/^openrouter\//, '');
  const m = catalog.models.find((x) => sameModelId(x.id, wanted));
  if (!m) {
    const candidates = catalog.models.map((x) => x.id).filter((x) => x.split('/').pop().startsWith(wanted.split('/').pop())).slice(0, 5);
    return { ...base, status: 'unmatched', fetchedAt: catalog.fetchedAt, cached: !!catalog.cached, matched: null, candidates, metrics: [], limitations: [`no exact OpenRouter id for "${identity.model}"${candidates.length ? '; similar ids are not the same model' : ''}`] };
  }
  const unit = 'usd_per_million_tokens';
  const sp = Array.isArray(m.supported_parameters) ? m.supported_parameters : null;
  const metrics = [];
  const add = (metric, value, extra = {}) => { if (value != null) metrics.push({ metric, value, ...extra }); };
  add('context_length_tokens', num(m.context_length));
  add('max_output_tokens', num(m.top_provider && m.top_provider.max_completion_tokens));
  add('pricing.input', perM(m.pricing && m.pricing.prompt), { unit });
  add('pricing.output', perM(m.pricing && m.pricing.completion), { unit });
  add('pricing.cache_read', perM(m.pricing && m.pricing.input_cache_read), { unit });
  if (sp) {
    add('capability.tools', sp.includes('tools'), { kind: 'advertised' });
    add('capability.structured', sp.includes('structured_outputs') || sp.includes('response_format'), { kind: 'advertised' });
    add('capability.reasoning', sp.includes('reasoning') || sp.includes('include_reasoning'), { kind: 'advertised' });
  }
  const inMods = m.architecture && Array.isArray(m.architecture.input_modalities) ? m.architecture.input_modalities : null;
  if (inMods) add('capability.vision', inMods.includes('image'), { kind: 'advertised' });
  const aa = m.benchmarks && m.benchmarks.artificial_analysis;
  if (aa) for (const [k, name] of [['intelligence_index', 'artificial_analysis_intelligence_index'], ['coding_index', 'artificial_analysis_coding_index'], ['agentic_index', 'artificial_analysis_agentic_index']]) add(name, num(aa[k]), { republishedFrom: 'artificial-analysis' });
  const limitations = ['OpenRouter lists what its providers serve; a coding agent may call the model another way'];
  const efforts = m.reasoning && Array.isArray(m.reasoning.supported_efforts) ? m.reasoning.supported_efforts : null;
  if (identity.reasoning && efforts && !efforts.includes(identity.reasoning)) limitations.push(`lane declares reasoning "${identity.reasoning}"; OpenRouter lists ${efforts.join(', ')}`);
  return { ...base, status: 'matched', fetchedAt: catalog.fetchedAt, cached: !!catalog.cached, ageMs: catalog.ageMs ?? Math.max(0, now - Date.parse(catalog.fetchedAt)),
    matched: { id: m.id, name: m.name || null, canonical: m.canonical_slug || null, url: `https://openrouter.ai/${m.id}` }, metrics, limitations };
}
