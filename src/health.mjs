import fs from 'node:fs';
import path from 'node:path';
import * as P from './paths.mjs';
import { AGENTS } from './agents.mjs';
import { CODEX_AUXILIARY_MODELS } from './fleet-audit.mjs';

// Failure taxonomy. Each class is something the owner can act on:
// pay, re-login, change model, fix the brief, or fix the dispatcher.
export const CLASSES = [
  { id: 'billing', label: 'Needs payment / credits', re: /\b402\b|out of credits|affords|credit|quota|billing/i },
  { id: 'auth',    label: 'Auth / credential',       re: /\b401\b|UNAUTHENTICATED|re-?login|requires a credential|sign in|logged out|auth(entication)? (expired|failed)/i },
  { id: 'model',   label: 'Model gone / capacity',   re: /model unavailable|not available|at capacity|go-only|has been removed|no longer|deprecated/i },
  { id: 'timeout', label: 'Timed out',               re: /timed? ?out|timeout/i },
  { id: 'process', label: 'Process died',            re: /exited 1|state failed|crashed|killed|segfault/i },
  { id: 'scope',   label: 'Left the brief',          re: /out[- ]of[- ]scope|outside the scope|wrong place|\.harnesskit/i },
  { id: 'repair',  label: 'Owner had to repair',     re: /lead (fixed|made|added|then|replaced|removed|batched|swapped|read|ran|reviewed|found)/i },
  { id: 'slow',    label: 'Slow',                    re: /\b(3[0-9]|[4-9][0-9]|[1-9][0-9]{2}) min\b/i }
];

export function classify(note) {
  if (!note) return [];
  return CLASSES.filter((c) => c.re.test(note)).map((c) => c.id);
}

const RESULT_WEIGHT = [
  [/^merged/i, 1], [/^done(?!.*unmerged)/i, 0.75], [/^fixed/i, 0.45],
  [/^sent (back|up)/i, 0.2], [/^dropped/i, 0], [/^[a-z]/i, 0.5]
];

export function resultWeight(result) {
  const r = (result || '').trim();
  for (const [re, w] of RESULT_WEIGHT) if (re.test(r)) return w;
  return 0.5;
}

export function parseRoutingLog(text) {
  const rows = [];
  for (const line of text.split('\n')) {
    if (!/^\d{4}-\d{2}-\d{2}/.test(line)) continue;
    const parts = line.split('|').map((s) => s.trim());
    if (parts.length < 5) continue;
    rows.push({
      date: parts[0], agent: parts[1], lane: parts[2],
      files: parts[3], result: parts[4],
      note: parts.slice(5).join(' | '),
      classes: classify(parts.slice(5).join(' | '))
    });
  }
  return rows;
}

export function agentStats(rows, agentId) {
  const mine = rows.filter((r) => r.agent === agentId);
  const reasons = {};
  for (const r of mine) for (const c of r.classes) reasons[c] = (reasons[c] || 0) + 1;
  const last = mine.slice(-20);
  const score = last.length ? Math.round((last.reduce((s, r) => s + resultWeight(r.result), 0) / last.length) * 100) : null;
  const half = Math.ceil(last.length / 2);
  const older = last.slice(0, half), newer = last.slice(half);
  const avg = (arr) => (arr.length ? arr.reduce((s, r) => s + resultWeight(r.result), 0) / arr.length : null);
  const a = avg(older), b = avg(newer);
  const byResult = {};
  for (const r of mine) { const k = (r.result || 'unknown').split(',')[0].trim(); byResult[k] = (byResult[k] || 0) + 1; }
  return {
    agent: agentId, dispatches: mine.length, score,
    trend: a != null && b != null ? Math.round((b - a) * 100) : null,
    reasons, byResult,
    lastDate: mine.length ? mine[mine.length - 1].date : null,
    lastNote: mine.length ? mine[mine.length - 1].note.slice(0, 160) : null
  };
}

export function fleetHealth(rows) {
  const agents = {};
  for (const a of AGENTS) agents[a.id] = agentStats(rows, a.id);
  const totals = { dispatches: rows.length };
  for (const c of CLASSES) totals[c.id] = rows.filter((r) => r.classes.includes(c.id)).length;
  return { agents, totals };
}

// ---- spend ----
const SESSION_DIRS = {
  pi:     [['.pi', 'agent', 'sessions']],
  grok:   [['.grok', 'sessions']],
  codex:  [['.codex', 'sessions']],
  opencode: [['.local', 'share', 'opencode']]
};
const USAGE_KEYS = {
  input: ['input', 'input_tokens', 'prompt_tokens'], output: ['output', 'output_tokens', 'completion_tokens'],
  cache: ['cacheRead', 'cache_read_input_tokens', 'cached_tokens'], total: ['totalTokens', 'total_tokens']
};

function walkJsonl(dir, acc = [], depth = 0) {
  if (depth > 5) return acc;
  let names = [];
  try { names = fs.readdirSync(dir, { withFileTypes: true }); } catch { return acc; }
  for (const e of names) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkJsonl(p, acc, depth + 1);
    else if (e.name.endsWith('.jsonl')) { try { acc.push({ p, mtime: fs.statSync(p).mtimeMs }); } catch {} }
  }
  return acc;
}

// Session logs spell the model differently per agent. Keep this read-only:
// observed model is evidence of what ran, never a replacement for the
// configured model in strategy/scan.
export function modelFromEvent(o) {
  if (!o || typeof o !== 'object') return null;
  const candidates = [
    o.model, o.modelId, o.modelID, o.model_id,
    o.message && o.message.model,
    o.turn_context && o.turn_context.model,
    o.payload && o.payload.model,
    o.payload && o.payload.model_id,
    o.payload && o.payload.modelId,
    o.data && o.data.model,
    o.data && o.data.modelID
  ];
  for (const v of candidates) {
    if (typeof v !== 'string') continue;
    const s = v.trim();
    if (!s || s.length > 160 || s.includes('<')) continue;
    return s;
  }
  return null;
}

export function spendFromSessions({ maxFiles = 250 } = {}) {
  const byAgent = {};
  let scanned = 0;
  for (const [agent, rels] of Object.entries(SESSION_DIRS)) {
    const dirs = rels.map((r) => path.join(P.HOME, ...r));
    let files = [];
    for (const d of dirs) files = files.concat(walkJsonl(d));
    files.sort((a, b) => b.mtime - a.mtime);
    const take = files.slice(0, maxFiles);
    const acc = { input: 0, output: 0, cache: 0, total: 0, files: 0, models: {}, lastModel: null, lastAt: null };
    for (const f of take) {
      let raw = '';
      try { raw = fs.readFileSync(f.p, 'utf8'); } catch { continue; }
      if (!raw.includes('usage') && !raw.includes('_tokens') && !raw.includes('model')) continue;
      for (const line of raw.split('\n')) {
        if (line.length < 20 || (!line.includes('age') && !line.includes('tokens') && !line.includes('model'))) continue;
        let o; try { o = JSON.parse(line); } catch { continue; }
        const u = o.usage || (o.message && o.message.usage) || o.token_count || o.tokens;
        if (u && typeof u === 'object') {
          const get = (keys) => { for (const k of keys) if (typeof u[k] === 'number') return u[k]; return 0; };
          acc.input += get(USAGE_KEYS.input); acc.output += get(USAGE_KEYS.output);
          acc.cache += get(USAGE_KEYS.cache); acc.total += get(USAGE_KEYS.total);
        }
        const model = modelFromEvent(o);
        if (model) {
          acc.models[model] = (acc.models[model] || 0) + 1;
          if (agent === 'codex' && CODEX_AUXILIARY_MODELS.includes(model)) continue;
          const at = o.timestamp || o.time || o.ts || o.createdAt || (o.message && o.message.timestamp) || null;
          if (at) {
            if (!acc.lastAt || String(at) > String(acc.lastAt)) { acc.lastModel = model; acc.lastAt = at; }
          } else if (!acc.lastModel) {
            acc.lastModel = model;
          }
        }
      }
      acc.files++; scanned++;
    }
    byAgent[agent] = acc;
  }
  const sum = (k) => Object.values(byAgent).reduce((s, a) => s + a[k], 0);
  return { byAgent, scanned, total: { input: sum('input'), output: sum('output'), cache: sum('cache'), total: sum('total') } };
}

export function gateStats(logPath = P.GATE_LOG) {
  let raw = '';
  try { raw = fs.readFileSync(logPath, 'utf8'); } catch { return null; }
  const rows = raw.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  const byDay = {};
  for (const r of rows) {
    const d = (r.ts || '').slice(0, 10) || 'unknown';
    byDay[d] = byDay[d] || { runs: 0, accept: 0, escalate: 0, tokens: 0 };
    byDay[d].runs++;
    if (r.verdict === 'accept') byDay[d].accept++; else if (r.verdict === 'escalate') byDay[d].escalate++;
    byDay[d].tokens += ((r.usage && r.usage.input_tokens) || 0) + ((r.usage && r.usage.output_tokens) || 0);
  }
  const failed = {};
  for (const r of rows) for (const f of (r.failed || '').split(',').filter(Boolean)) failed[f] = (failed[f] || 0) + 1;
  return {
    runs: rows.length,
    accept: rows.filter((r) => r.verdict === 'accept').length,
    escalate: rows.filter((r) => r.verdict === 'escalate').length,
    failed, byDay,
    tokens: rows.reduce((s, r) => s + ((r.usage && r.usage.input_tokens) || 0) + ((r.usage && r.usage.output_tokens) || 0), 0)
  };
}
