import fs from 'node:fs';
import { execFileAsync } from './exec-file.mjs';
import { which } from './scan.mjs';
import { ORCA_AGENT } from './orca-deploy.mjs';
import { redactSecrets } from './strategy.mjs';

// Read-only Orca orchestration observer. It runs only list/show/read commands.
// It never calls `orchestration check` (that consumes the coordinator's FIFO
// deliveries), and never sends, updates, stops, releases or starts anything.
// The Orca runtime is per-user: it is reachable only when this server runs as
// the account that owns orca-serve (orca on mlk-server).

const READ_ONLY = new Set(['status', 'run-list', 'task-list', 'worker-list', 'worker-show', 'worker-read', 'gate-list']);
const FROM_ORCA = Object.fromEntries(Object.entries(ORCA_AGENT).map(([a2m, id]) => [id, a2m]));

// Outside an Orca terminal the orchestration skill says to prefer orca-ide:
// on Linux a bare `orca` can be the GNOME screen reader.
export function resolveOrcaBin(env = process.env, find = which) {
  if (env.ORCA_CLI_COMMAND) return env.ORCA_CLI_COMMAND;
  const ide = find('orca-ide');
  if (ide) return ide;
  const bare = find('orca');
  if (!bare) return null;
  try { if (fs.realpathSync(bare) === '/usr/bin/orca') return null; } catch {}
  return bare;
}

export async function orcaExec(bin, args, timeout = 8000) {
  const verb = args[0] === 'orchestration' ? args[1] : args[0];
  if (!READ_ONLY.has(verb)) return { ok: false, json: null, error: 'refusing non-read-only Orca command: ' + verb };
  const { stdout, stderr, message } = await execFileAsync(bin, [...args, '--json'], {
    timeout, maxBuffer: 8 << 20, encoding: 'utf8'
  }).catch((error) => {
    if (error.stdout === undefined) throw error;
    return error;
  });
  let json = null;
  try { json = JSON.parse(stdout || ''); } catch {}
  if (json) return { ok: json.ok !== false, json, error: json.ok === false ? errorText(json) : null };
  return { ok: false, json: null, error: redactSecrets(String(stderr || message || 'no JSON from orca').trim().slice(-300)) };
}

// Prefer the stable code (e.g. no_active_sender_terminal) over the long message.
const errorText = (j) => String((j.error && (j.error.code || j.error.message)) || j.message || 'orca reported an error');

// Row field names are not part of the published command schema, so each
// accessor accepts the plausible alternatives and treats anything else as
// absent (the orchestration guide: unknown optional fields are absent).
export const pick = (o, ...keys) => {
  for (const k of keys) {
    const v = k.split('.').reduce((x, p) => (x == null ? x : x[p]), o);
    if (v != null && v !== '' && typeof v !== 'object') return v;
  }
  return null;
};

export function rowsOf(json, ...names) {
  const r = json && (json.result !== undefined ? json.result : json);
  if (Array.isArray(r)) return r;
  if (!r || typeof r !== 'object') return [];
  for (const n of names) if (Array.isArray(r[n])) return r[n];
  return Object.values(r).find(Array.isArray) || [];
}

export function normalizeTask(t) {
  const deps = t && (t.deps || t.dependsOn || t.depends_on || t.dependencies);
  const result = pick(t, 'result', 'resultText');
  return {
    id: String(pick(t, 'id', 'taskId', 'task_id') || ''),
    status: String(pick(t, 'status', 'state') || '').toLowerCase() || null,
    title: redactSecrets(String(pick(t, 'title', 'taskTitle', 'name', 'spec') || '')).slice(0, 200),
    deps: Array.isArray(deps) ? deps.map((d) => String(d && typeof d === 'object' ? d.id || d.taskId || '' : d)).filter(Boolean) : [],
    result: result != null ? redactSecrets(String(result)).slice(0, 400) : null,
    updatedAt: pick(t, 'updatedAt', 'updated_at', 'createdAt', 'created_at')
  };
}

export function normalizeWorker(w) {
  const agent = pick(w, 'agent', 'agentId', 'dispatch.agent', 'launch.agent');
  const wait = w && w.observation && w.observation.agentWait;
  return {
    dispatch: String(pick(w, 'dispatchId', 'dispatch_id', 'dispatch.id', 'id') || ''),
    task: String(pick(w, 'taskId', 'task_id', 'task.id', 'dispatch.taskId') || ''),
    agent: agent ? (FROM_ORCA[agent] || String(agent)) : null,
    orcaAgent: agent || null,
    liveness: pick(w, 'projection.liveness.verdict', 'projection.liveness.state', 'projection.liveness', 'liveness'),
    livenessReason: pick(w, 'projection.liveness.reason', 'liveness.reason'),
    terminalState: pick(w, 'terminalState', 'terminal_state', 'terminal.state'),
    // undefined = Orca never looked; null = looked, no wait; object = parked on a human prompt
    agentWait: wait === undefined ? undefined : wait ? { evidence: pick(wait, 'evidence', 'kind') || 'reported' } : null,
    startedAt: pick(w, 'startedAt', 'started_at', 'createdAt', 'created_at')
  };
}

export function normalizeGate(g) {
  return {
    id: String(pick(g, 'id', 'gateId') || ''),
    task: String(pick(g, 'taskId', 'task_id', 'task') || ''),
    status: String(pick(g, 'status', 'state') || '').toLowerCase() || null,
    question: redactSecrets(String(pick(g, 'question', 'prompt', 'title') || '')).slice(0, 200)
  };
}

export async function orcaSnapshot({ run = '', bin = resolveOrcaBin(), exec = orcaExec } = {}) {
  if (!bin) return { available: false, reason: 'Orca CLI not found (looked for ORCA_CLI_COMMAND, orca-ide, orca)' };
  const st = await exec(bin, ['status']);
  const runtime = st.json && st.json.result && st.json.result.runtime;
  if (!st.ok || !runtime || runtime.reachable !== true) {
    return { available: false, bin, reason: st.error || `Orca runtime is ${runtime ? runtime.state : 'unknown'} for this server user` };
  }
  const runsOut = await exec(bin, ['orchestration', 'run-list', '--limit', '20']);
  const runs = rowsOf(runsOut.json, 'runs', 'rows').map((r) => ({
    id: String(pick(r, 'id', 'runId', 'run_id') || ''),
    objective: redactSecrets(String(pick(r, 'objective', 'title', 'name') || '')).slice(0, 300),
    createdAt: pick(r, 'createdAt', 'created_at')
  })).filter((r) => r.id);
  const chosen = runs.find((r) => r.id === run) || runs[0] || null;
  if (!chosen) return { available: true, bin, runs: [], run: null, tasks: [], workers: [], gates: [], errors: runsOut.ok ? [] : [runsOut.error] };
  const [tasksOut, workersOut, gatesOut] = await Promise.all([
    exec(bin, ['orchestration', 'task-list', '--run', chosen.id, '--brief']),
    exec(bin, ['orchestration', 'worker-list', '--run', chosen.id, '--include-remote', '--limit', '100']),
    exec(bin, ['orchestration', 'gate-list', '--run', chosen.id])
  ]);
  return {
    available: true,
    bin,
    runs,
    run: chosen,
    tasks: rowsOf(tasksOut.json, 'tasks', 'rows').map(normalizeTask).filter((t) => t.id),
    workers: rowsOf(workersOut.json, 'workers', 'rows', 'dispatches').map(normalizeWorker).filter((w) => w.dispatch),
    gates: rowsOf(gatesOut.json, 'gates', 'rows').map(normalizeGate).filter((g) => g.id),
    errors: [['task-list', tasksOut], ['worker-list', workersOut], ['gate-list', gatesOut]]
      .filter(([, x]) => !x.ok).map(([verb, x]) => `${verb}: ${x.error}`)
  };
}

// Bounded, cursor-paged worker output, redacted. The cursor is Orca's own.
export async function orcaWorkerRead(dispatch, cursor, { bin = resolveOrcaBin(), exec = orcaExec } = {}) {
  if (!bin) return { ok: false, error: 'Orca CLI not found' };
  if (!/^[A-Za-z0-9._:-]+$/.test(String(dispatch || ''))) return { ok: false, error: 'invalid dispatch id' };
  const args = ['orchestration', 'worker-read', '--dispatch', String(dispatch), '--limit', '200'];
  if (cursor) args.push('--cursor', String(cursor));
  const out = await exec(bin, args);
  if (!out.ok) return { ok: false, error: out.error };
  const r = (out.json && out.json.result) || {};
  const rows = rowsOf(out.json, 'rows', 'lines', 'entries', 'output');
  const text = rows.length
    ? rows.map((x) => (typeof x === 'string' ? x : pick(x, 'text', 'line', 'content', 'message') || '')).join('\n')
    : String(pick(r, 'text', 'output') || '');
  return {
    ok: true,
    text: redactSecrets(text ? text.replace(/\n?$/, '\n') : ''),
    cursor: pick(r, 'cursor', 'nextCursor', 'page.nextCursor'),
    source: pick(r, 'source', 'sourceKind'),
    sourceChanged: !!(r.sourceChanged || r.source_changed)
  };
}
