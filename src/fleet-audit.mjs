import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { byId } from './agents.mjs';
import { laneFreshness } from './capacity.mjs';
import { billingProvider } from './provider-credit.mjs';
import { preferredReviewerLane } from './review-gate.mjs';
import { roleConfig } from './role-config.mjs';

// Auxiliary codex models are spawned for chores (review/formatting) and are not the model
// the lane selected. Keep the list in one place so a new auxiliary model is a one-line change.
export const CODEX_AUXILIARY_MODELS = Object.freeze(['codex-auto-review']);

const DAY_MS = 86400000;
const DEFAULT_SINCE_DAYS = 14;
const MAX_FILES = 200;

/* ---------- dispatch history readers (read-only, async) -------------------------------------- */

function cutoffMs(since, now) {
  const current = typeof now === 'number' ? now : Date.parse(now);
  const base = Number.isFinite(current) ? current : Date.now();
  // Callers pass a number of days, or nothing for the default window.
  const days = typeof since === 'number' && Number.isFinite(since) ? Math.max(0, since) : DEFAULT_SINCE_DAYS;
  return base - days * DAY_MS;
}

const isoOrNull = (value) => {
  const t = Date.parse(value);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
};

// flagsChangedAt is an ISO string or epoch milliseconds.
const timestampOrNull = (value) => {
  if (value == null || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
};

async function safeReaddir(dir, options) {
  try { return await fsp.readdir(dir, options); } catch { return []; }
}

async function statOrNull(file) {
  try { return await fsp.stat(file); } catch { return null; }
}

async function* linesOf(file) {
  const stream = fs.createReadStream(file, { encoding: 'utf8' });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  try {
    for await (const line of rl) yield line;
  } finally {
    rl.close();
    stream.destroy();
  }
}

async function copilotFiles(home) {
  const dir = path.join(home, '.copilot', 'session-state');
  const out = [];
  for (const entry of await safeReaddir(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const file = path.join(dir, entry.name, 'events.jsonl');
    const stat = await statOrNull(file);
    if (stat && stat.isFile()) out.push({ file, mtime: stat.mtimeMs });
  }
  return out;
}

async function codexFiles(home) {
  const root = path.join(home, '.codex', 'sessions');
  const out = [];
  const walk = async (dir) => {
    for (const entry of await safeReaddir(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) { await walk(file); continue; }
      if (!entry.isFile() || !entry.name.endsWith('.jsonl')) continue;
      const stat = await statOrNull(file);
      if (stat) out.push({ file, mtime: stat.mtimeMs });
    }
  };
  await walk(root);
  return out;
}

function underRoot(cwd, root) {
  const rel = path.relative(root, path.resolve(cwd));
  return rel === '' || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${path.sep}`));
}

function branchOf(cwd, root) {
  const rel = path.relative(root, path.resolve(cwd));
  if (!rel) return path.basename(root);
  return rel.split(path.sep)[0] || path.basename(root);
}

async function readCopilot(file, agent) {
  let start = null;
  let startedAt = null;
  let resolved = null;
  let metrics = null;
  for await (const line of linesOf(file)) {
    if (!line || (!line.includes('session.start') && !line.includes('auto_mode_resolved') && !line.includes('session.shutdown'))) continue;
    let event;
    try { event = JSON.parse(line); } catch { continue; }
    if (!event || typeof event !== 'object') continue;
    if (event.type === 'session.start') {
      start = event.data || {};
      startedAt = start.startTime || event.timestamp || null;
    } else if (event.type === 'session.auto_mode_resolved') {
      resolved = (event.data && event.data.chosenModel) || null;
    } else if (event.type === 'session.shutdown') {
      metrics = (event.data && event.data.accountingSnapshot && event.data.accountingSnapshot.modelMetrics) || null;
    }
  }
  const cwd = start && start.context && start.context.cwd;
  if (!cwd) return null;
  const selected = start.selectedModel || null;
  const modelsUsed = {};
  for (const [model, data] of Object.entries(metrics || {})) {
    const count = data && data.requests ? Number(data.requests.count) : 0;
    if (Number.isFinite(count) && count > 0) modelsUsed[model] = count;
  }
  return {
    agent,
    cwd,
    at: isoOrNull(startedAt),
    selectedModel: selected && selected !== 'auto' ? selected : (resolved || selected || null),
    modelsUsed,
    source: 'copilot'
  };
}

async function readCodex(file, agent) {
  let cwd = null;
  let at = null;
  let selectedModel = null;
  const modelsUsed = {};
  for await (const line of linesOf(file)) {
    if (!line || (!line.includes('session_meta') && !line.includes('turn_context'))) continue;
    let event;
    try { event = JSON.parse(line); } catch { continue; }
    if (!event || typeof event !== 'object') continue;
    if (event.type === 'session_meta') {
      const payload = event.payload || {};
      cwd = payload.cwd || cwd;
      at = payload.timestamp || event.timestamp || at;
      selectedModel = payload.model || payload.selectedModel || selectedModel;
    } else if (event.type === 'turn_context') {
      const payload = event.payload || {};
      if (!cwd && payload.cwd) cwd = payload.cwd;
      const model = payload.model;
      if (!model || CODEX_AUXILIARY_MODELS.includes(model)) continue;
      modelsUsed[model] = (modelsUsed[model] || 0) + 1;
    }
  }
  if (!cwd) return null;
  // A side session that only ran an auxiliary model is not a lane dispatch.
  if (!Object.keys(modelsUsed).length) return null;
  return { agent, cwd, at: isoOrNull(at), selectedModel, modelsUsed, source: 'codex' };
}

export async function dispatchRuns({ agent, home = os.homedir(), worktreeRoot, since, now = Date.now() } = {}) {
  const id = String(agent || '').toLowerCase();
  if (id !== 'copilot' && id !== 'codex') return []; // unknown history is not evidence of a match
  if (!worktreeRoot) return [];
  const root = path.resolve(worktreeRoot);
  const cutoff = cutoffMs(since, now);
  const files = id === 'copilot' ? await copilotFiles(home) : await codexFiles(home);
  const candidates = files
    .filter((entry) => entry.mtime >= cutoff)
    .sort((a, b) => b.mtime - a.mtime)
    .slice(0, MAX_FILES);
  const runs = [];
  for (const candidate of candidates) {
    let run;
    try { run = id === 'copilot' ? await readCopilot(candidate.file, agent) : await readCodex(candidate.file, agent); } catch { continue; }
    if (!run || !run.cwd || !underRoot(run.cwd, root)) continue;
    const started = Date.parse(run.at);
    if (!Number.isFinite(started) || started < cutoff) continue;
    runs.push({ ...run, branch: branchOf(run.cwd, root), at: new Date(started).toISOString() });
  }
  runs.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return runs;
}

/* ---------- pure audit ---------------------------------------------------------------------- */

function normaliseAgents(agents) {
  const rows = Array.isArray(agents) ? agents : (agents && Array.isArray(agents.agents) ? agents.agents : null);
  if (rows) return new Map(rows.filter((agent) => agent && agent.id).map((agent) => [agent.id, agent]));
  if (agents && typeof agents === 'object' && !Array.isArray(agents)) {
    return new Map(Object.entries(agents)
      .filter(([, value]) => value && typeof value === 'object' && !Array.isArray(value))
      .map(([key, value]) => [value.id || key, value]));
  }
  return new Map();
}

const escapeRegExp = (text) => String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function flagsEnforcePin(flags, pin) {
  if (!pin) return false;
  return new RegExp(`(?:^|\\s)(?:--model|-m)(?:\\s+|=)['"]?${escapeRegExp(pin)}['"]?(?=\\s|$)`).test(String(flags || ''));
}

function usedModel(run) {
  const counts = Object.entries((run && run.modelsUsed) || {})
    .filter(([, count]) => Number.isFinite(count) && count > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return counts.length ? counts[0][0] : null;
}

function fieldFetchedAt(model, sourceName) {
  let fallback = null;
  for (const field of Object.values((model && model.fields) || {})) {
    if (field && field.fetchedAt && !fallback) fallback = field.fetchedAt;
    const observations = field && Array.isArray(field.observations) ? field.observations : [];
    const exact = observations.find((item) => item && item.source === sourceName && (item.retrievedAt || item.fetchedAt));
    if (exact) return exact.retrievedAt || exact.fetchedAt;
    const any = observations.find((item) => item && (item.retrievedAt || item.fetchedAt));
    if (any && !fallback) fallback = any.retrievedAt || any.fetchedAt;
  }
  return fallback;
}

function externalEvidence(snapshot, project, agent) {
  if (!snapshot) return { status: 'unavailable', sources: [] };
  const key = `${project}/${agent}`;
  const worker = (Array.isArray(snapshot.workers) ? snapshot.workers : [])
    .find((row) => row && (row.key === key || (row.project === project && row.worker === agent)));
  if (!worker) return { status: 'unavailable', sources: [] };
  const model = worker.modelKey && snapshot.models ? snapshot.models[worker.modelKey] : null;
  const sources = (model && Array.isArray(model.sources) ? model.sources : []).map((source) => ({
    source: source.source || 'unknown',
    status: source.status || 'unknown',
    fetchedAt: source.fetchedAt || fieldFetchedAt(model, source.source) || null
  }));
  if (!sources.length) return { status: 'unavailable', sources: [] };
  // config-unverified still matched a catalog entry; only "unmatched" means no external evidence.
  const matched = sources.some((source) => source.status === 'matched' || source.status === 'config-unverified');
  return { status: matched ? 'matched' : 'none', sources };
}

function creditOf(credits, agentInfo, agent) {
  const provider = billingProvider(agentInfo || { id: agent });
  if (!provider) return { status: 'unknown', provider: null };
  const entry = credits && credits.providers && credits.providers[provider];
  if (!entry) return { provider, status: 'unknown', error: 'not checked', at: null, balances: [] };
  return { provider, status: entry.status || 'unknown', error: entry.error || null, at: entry.at || null, balances: Array.isArray(entry.balances) ? entry.balances : [] };
}

const balanceText = (credit) => credit.balances.map((b) => `${b.total} ${b.currency}`.trim()).join(', ');

function buildLane({ lane, project, agents, snapshot, runs, now, freshnessDays, flagsChangedAt, credits, dryAgents }) {
  const agent = lane.agent;
  const pin = lane.model || null;
  const agentInfo = agents.get(agent) || null;
  // Saved capability snapshots do not carry router declarations.
  const routerModels = Array.isArray(agentInfo?.routerModels) && agentInfo.routerModels.length
    ? agentInfo.routerModels
    : byId(agent)?.routerModels;
  const live = agentInfo ? (agentInfo.currentModel || (agentInfo.model && agentInfo.model.value) || null) : null;
  const ready = lane.ready !== false;
  const enabled = lane.enabled !== false;
  const capabilities = Array.isArray(lane.capabilities) ? lane.capabilities : [];

  const agentRuns = runs
    .filter((run) => run && run.agent === agent)
    .sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0))
    .slice(0, 3)
    .map((run) => ({ branch: run.branch || null, at: run.at || null, used: usedModel(run) }));
  const last = agentRuns[0] || null;

  const external = externalEvidence(snapshot, project, agent);
  const freshness = laneFreshness(lane, { liveModel: live, freshnessDays, now });
  const findings = [];

  if (pin && live && pin !== live) {
    const enforced = flagsEnforcePin(lane.flags, pin);
    findings.push({
      code: 'pin-live-drift',
      severity: enforced ? 'warn' : 'block',
      detail: `pinned ${pin} differs from live ${live}${enforced
        ? `; lane flags pass a model flag for ${pin}, so the pin is enforced`
        : '; lane flags do not pass a model flag, so dispatch runs the live model'}`
    });
  }
  if (last && pin && Array.isArray(routerModels) && routerModels.includes(pin)) {
    findings.push({ code: 'router-pin', severity: 'info', detail: `pinned router ${pin}; last run used ${last.used ?? 'unknown'}` });
  } else if (last && last.used && pin && last.used !== pin) {
    const runAt = Date.parse(last.at);
    const predates = Number.isFinite(flagsChangedAt) && Number.isFinite(runAt) && runAt < flagsChangedAt;
    findings.push({
      code: 'pin-used-drift',
      severity: predates ? 'info' : 'block',
      detail: `last run ${last.at || '(unknown time)'} on ${last.branch || '(unknown branch)'} used ${last.used}, not the pinned ${pin}${predates
        ? ` (run ${last.at} predates the last flag change ${new Date(flagsChangedAt).toISOString()})`
        : ''}`
    });
  }
  if (!live) {
    findings.push({ code: 'live-unknown', severity: 'block', detail: `no live model is known for agent ${agent}` });
  }

  const freshnessReason = (code) => {
    const index = Array.isArray(freshness.codes) ? freshness.codes.indexOf(code) : -1;
    return index >= 0 ? freshness.reasons[index] : null;
  };
  const missing = freshnessReason('verification-missing');
  const invalid = freshnessReason('verification-invalid');
  const old = freshnessReason('verification-old');
  if (missing) findings.push({ code: 'verification-missing', severity: 'warn', detail: missing });
  else if (invalid) findings.push({ code: 'verification-invalid', severity: 'warn', detail: invalid });
  else if (old) findings.push({ code: 'verification-old', severity: 'warn', detail: old });

  if (external.status !== 'matched') {
    const worker = (Array.isArray(snapshot && snapshot.workers) ? snapshot.workers : [])
      .find((row) => row && (row.key === `${project}/${agent}` || (row.project === project && row.worker === agent)));
    const note = worker && worker.description && worker.description.evidenceFreshness;
    findings.push({
      code: 'no-external-evidence',
      severity: 'info',
      detail: `no external evidence ${external.status === 'unavailable' ? 'is available' : 'matched'} for ${pin || `agent ${agent}`}${note ? `: ${note}` : ''}`
    });
  }

  if (!capabilities.length && lane.generalist !== true) {
    findings.push({ code: 'no-capabilities', severity: 'warn', detail: 'lane declares no capabilities and is not a generalist' });
  }
  const credit = creditOf(credits, agentInfo, agent);
  if (credit.status === 'empty') {
    findings.push({ code: 'no-credit', severity: 'block', detail: `${credit.provider} account is empty${credit.balances.length ? ` (${balanceText(credit)})` : ''} at ${credit.at}` });
  } else if (credit.status === 'low') {
    findings.push({ code: 'low-credit', severity: 'warn', detail: `${credit.provider} balance is low: ${balanceText(credit)} at ${credit.at}` });
  } else if (credit.provider && credit.status === 'unknown') {
    findings.push({ code: 'credit-unknown', severity: 'info', detail: `${credit.provider} balance is unknown (${credit.error || 'no balance reported'}); run audit --credits` });
  }
  const creditMark = dryAgents?.get(agent);
  if (creditMark) {
    findings.push({
      code: 'credit-mark', severity: 'block',
      detail: `Hermes credit mark since ${creditMark.at} (${creditMark.signal || 'unknown'}); top up, then: node src/hermes-cli.mjs clear-dry ${agent}`
    });
  }
  if (!ready) findings.push({ code: 'not-ready', severity: 'block', detail: 'lane is not ready' });
  if (!enabled) findings.push({ code: 'disabled', severity: 'block', detail: 'lane is disabled' });

  const hasBlock = findings.some((finding) => finding.severity === 'block');
  const hasVerification = findings.some((finding) => finding.code === 'verification-old' || finding.code === 'verification-missing' || finding.code === 'verification-invalid');
  let verdict = 'ok';
  if (!ready || !enabled || !live || credit.status === 'empty' || creditMark) verdict = 'not-routable';
  else if (hasBlock || hasVerification) verdict = 'stale';

  return { agent, lane: lane.lane || '', pin, live, lastRuns: agentRuns, external, credit, capabilities, ready, enabled, findings, verdict };
}

function reviewerRoleText(role) {
  const label = ({ provider, model }) => provider ? `${model} (${provider})` : model;
  return `${label(role)} (fallback ${role.fallback.map(label).join(', ') || 'none'})`;
}

function buildReview(laneAudits, roles) {
  const reviewLanes = laneAudits
    .filter(({ built }) => built.capabilities.includes('review') && built.verdict !== 'not-routable')
    .map(({ row }) => row);
  const poolLanes = reviewLanes.filter((lane) => lane.advisory !== true);
  const pool = poolLanes.map((lane) => lane.agent);
  const advisory = reviewLanes.filter((lane) => lane.advisory === true).map((lane) => lane.agent);
  const storedRoles = roles?.roles || roles;
  const storedModel = storedRoles?.reviewer?.model;
  const config = typeof storedModel === 'string' && storedModel.trim() ? roleConfig(storedRoles, 'reviewer') : null;
  const role = config ? { provider: config.provider, model: config.model, fallback: config.fallback } : null;
  const matched = role ? preferredReviewerLane(poolLanes, roles, null)?.agent ?? null : null;
  const findings = [];
  if (role && matched === null) {
    findings.push({
      code: 'reviewer-role-unmatched', severity: 'warn',
      detail: `reviewer role ${reviewerRoleText(role)} matches no routable review lane; reviewers follow fleet.json lane order`
    });
  }
  if (pool.length < 2) {
    findings.push({
      code: 'reviewer-shortfall', severity: 'warn',
      detail: `${pool.length} routable review lane(s); high-impact tasks need 2`
    });
  }
  return { pool, advisory, role, matched, findings };
}

export function auditFleet({ fleet, agents, snapshot, runs, project, now = Date.now(), freshnessDays, agentsGeneratedAt, flagsChangedAt, credits = null, dryAgents, roles } = {}) {
  const current = typeof now === 'number' ? now : Date.parse(now);
  const stamp = Number.isFinite(current) ? current : Date.now();
  const flagsAt = timestampOrNull(flagsChangedAt);
  const name = project || (fleet && fleet.project) || null;
  const index = normaliseAgents(agents);
  const generated = agentsGeneratedAt
    || (agents && !Array.isArray(agents) && agents.generatedAt)
    || null;
  const rows = Array.isArray(fleet && fleet.lanes) ? fleet.lanes.filter((lane) => lane && lane.agent) : [];
  const laneAudits = rows.map((row) => ({
    row,
    built: buildLane({
      lane: row, project: name, agents: index, snapshot, runs: Array.isArray(runs) ? runs : [],
      now: stamp, freshnessDays, flagsChangedAt: flagsAt, credits, dryAgents
    })
  }));
  const lanes = laneAudits.map(({ built }) => built);
  const summary = {
    project: name,
    lanes: lanes.length,
    ok: lanes.filter((lane) => lane.verdict === 'ok').length,
    stale: lanes.filter((lane) => lane.verdict === 'stale').length,
    notRoutable: lanes.filter((lane) => lane.verdict === 'not-routable').length,
    flagsChangedAt: flagsAt == null ? null : new Date(flagsAt).toISOString(),
    agentsGeneratedAt: generated,
    creditsAt: (credits && credits.at) || null
  };
  const review = buildReview(laneAudits, roles);
  return { project: name, generatedAt: new Date(stamp).toISOString(), lanes, summary, review };
}

/* ---------- markdown ------------------------------------------------------------------------ */

const cell = (value) => String(value == null || value === '' ? '—' : value).replace(/\|/g, '\\|').replace(/\n/g, ' ');

// UTC date-time at minute precision, e.g. "2026-11-28 09:40".
const utcMinute = (value) => {
  const t = Date.parse(value);
  return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 16).replace('T', ' ') : null;
};

export function auditSummaryLine(summary) {
  return `Summary: ${summary.lanes || 0} lanes · ${summary.ok || 0} ok · ${summary.stale || 0} stale · ${summary.notRoutable || 0} not routable${summary.flagsChangedAt ? ` · flags changed ${summary.flagsChangedAt}` : ''}`;
}

export function auditMarkdown(report) {
  const lanes = Array.isArray(report && report.lanes) ? report.lanes : [];
  const summary = (report && report.summary) || {};
  const out = [];
  out.push(`# Fleet audit — ${report && report.project ? report.project : '(unknown project)'}`, '');
  out.push(`Generated ${report && report.generatedAt ? report.generatedAt : '—'} · agent evidence ${summary.agentsGeneratedAt || 'unavailable'} · credits ${summary.creditsAt || 'not checked'}`);
  out.push('');
  out.push(auditSummaryLine(summary));
  out.push('');
  out.push('| Lane | Pin | Live | Last run used | External | Credit | Verdict |');
  out.push('| --- | --- | --- | --- | --- | --- | --- |');
  for (const lane of lanes) {
    const label = lane.lane ? `${lane.agent} / ${lane.lane}` : lane.agent;
    const last = lane.lastRuns && lane.lastRuns[0];
    const used = last
      ? `${last.used || '—'}${last.branch ? ` (${last.branch})` : ''}${utcMinute(last.at) ? ` ${utcMinute(last.at)}` : ''}`
      : '—';
    const external = lane.external ? `${lane.external.status}${lane.external.sources && lane.external.sources.length ? ` (${lane.external.sources.map((source) => source.source).join(', ')})` : ''}` : '—';
    const credit = lane.credit?.provider ? `${lane.credit.status}${lane.credit.balances.length ? ` (${balanceText(lane.credit)})` : ''}` : '—';
    out.push(`| ${cell(label)} | ${cell(lane.pin)} | ${cell(lane.live)} | ${cell(used)} | ${cell(external)} | ${cell(credit)} | ${cell(lane.verdict)} |`);
  }
  out.push('');
  if (report?.review) {
    const { pool, advisory, role, matched, findings } = report.review;
    out.push('## Reviewers', '');
    out.push(`- **Pool** ${pool.join(', ') || 'none'}`);
    out.push(`- **Advisory** ${advisory.join(', ') || 'none'}`);
    out.push(`- **Role:** ${role ? reviewerRoleText(role) : 'not set (reviewers follow fleet.json lane order)'}`);
    out.push(`- **Match** ${matched ?? 'none'}`);
    for (const finding of findings) out.push(`- **${finding.code}** (${finding.severity}): ${finding.detail}`);
    out.push('');
  }
  for (const lane of lanes) {
    const label = lane.lane ? `${lane.agent} / ${lane.lane}` : lane.agent;
    out.push(`## ${label} — ${lane.verdict}`);
    const findings = Array.isArray(lane.findings) ? lane.findings : [];
    if (!findings.length) out.push('- no findings');
    else for (const finding of findings) out.push(`- **${finding.code}** (${finding.severity}): ${finding.detail}`);
    out.push('');
  }
  return out.join('\n');
}
