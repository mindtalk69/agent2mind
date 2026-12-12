import { randomUUID } from 'node:crypto';

// Canonical execution state for the dashboard.
//
// One record per task (not per source row), one lifecycle vocabulary, one set
// of counts, one ordered patch stream. The existing transports are readers:
// agent-dispatch worktree status files and the read-only Orca monitor. Nothing
// here start, stops, retries or accepts work.
//
// Vocabulary notes:
//   - `lifecycle` is the task's real stage. `state` is the coarse execution
//     state the map/animations already understand, derived from `lifecycle`.
//   - A dispatcher request is never `running`; only a reported agent process
//     is. A zero exit is never `accepted`; acceptance is a separate fact.
//   - Agent availability (scan), agent execution (tasks) and source
//     connectivity are three different fields and are never inferred from one
//     another.
//   - A failed attempt stays in `attempts` as history. It does not make a
//     currently healthy agent unavailable or failed.

export const SCHEMA_VERSION = 1;

export const LIFECYCLE = {
  queued: { label: 'Queued', tone: 'violet', panel: 'queued', active: true, execution: 'queued', rank: 1 },
  verifying_assignment: { label: 'Verifying assignment', tone: 'violet', panel: 'queued', active: true, execution: 'queued', rank: 2 },
  dispatching: { label: 'Dispatching', tone: 'violet', panel: 'assigned', active: true, execution: 'starting', rank: 3 },
  running: { label: 'Running', tone: 'cyan', panel: 'running', active: true, execution: 'running', rank: 4 },
  waiting: { label: 'Waiting', tone: 'amber', panel: 'waiting', active: true, execution: 'waiting', rank: 5 },
  blocked: { label: 'Blocked', tone: 'amber', panel: 'waiting', active: true, execution: 'waiting', rank: 5 },
  verifying: { label: 'Verifying results', tone: 'cyan', panel: 'waiting', active: true, execution: 'waiting', rank: 5 },
  awaiting_review: { label: 'Awaiting review', tone: 'amber', panel: 'waiting', active: true, execution: 'waiting', rank: 5 },
  awaiting_orchestrator: { label: 'Awaiting Orchestrator decision', tone: 'amber', panel: 'waiting', active: true, execution: 'waiting', rank: 5 },
  awaiting_human: { label: 'Awaiting human decision', tone: 'amber', panel: 'waiting', active: true, execution: 'waiting', rank: 5 },
  cancelling: { label: 'Cancelling', tone: 'amber', panel: 'cancelling', active: true, execution: 'waiting', rank: 5 },
  completed: { label: 'Completed', tone: 'mint', panel: 'completed', terminal: true, execution: 'completed', rank: 9 },
  failed: { label: 'Failed', tone: 'coral', panel: 'failed', terminal: true, execution: 'failed', rank: 9 },
  cancelled: { label: 'Cancelled', tone: 'idle', panel: 'cancelled', terminal: true, execution: 'cancelled', rank: 9 },
  unknown: { label: 'Unknown', tone: 'idle', panel: 'unknown', active: false, execution: 'unknown', rank: 8 }
};

export const TERMINAL = new Set(['completed', 'failed', 'cancelled']);
export const ACTIVE = new Set(Object.keys(LIFECYCLE).filter((key) => LIFECYCLE[key].active));
export const REVIEW_STATES = new Set(['awaiting_review', 'awaiting_orchestrator', 'awaiting_human']);
const ATTEMPT_CAP = 20;
const TASK_CAP = 400;
const coordinationSignatures = new WeakMap();
const messageJson = new WeakMap();

export function serializeLiveMessage(message) {
  let json = messageJson.get(message);
  if (json === undefined) {
    json = JSON.stringify(message);
    messageJson.set(message, json);
  }
  return json;
}

export function coordinationSignature(value) {
  if (!value || typeof value !== 'object') return value == null ? null : JSON.stringify(value);
  let signature = coordinationSignatures.get(value);
  if (signature === undefined) {
    signature = JSON.stringify(value, (key, child) => key === 'generatedAt' || key === 'ageMs' || /AgeMs$/.test(key) ? undefined : child);
    coordinationSignatures.set(value, signature);
  }
  return signature;
}

export function liveCoordinationView(coordination) {
  if (!coordination || typeof coordination !== 'object' || Array.isArray(coordination)) return coordination;
  const withoutEvents = (handoff) => {
    if (!handoff || typeof handoff !== 'object' || !Object.hasOwn(handoff, 'events')) return handoff;
    const { events, ...liveHandoff } = handoff;
    return liveHandoff;
  };
  const view = { ...coordination };
  if (Array.isArray(coordination.handoffs)) {
    view.handoffs = coordination.handoffs.map(withoutEvents);
  }
  if (coordination.projects && typeof coordination.projects === 'object' && !Array.isArray(coordination.projects)) {
    view.projects = Object.fromEntries(Object.entries(coordination.projects).map(([name, project]) => [
      name,
      project && typeof project === 'object' && Array.isArray(project.handoffs)
        ? { ...project, handoffs: project.handoffs.map(withoutEvents) }
        : project
    ]));
  }
  return view;
}

export function createCoordinationWithClaudeMemo() {
  let lastCoordination = null;
  let lastClaudeSignature = '';
  let lastValue = null;
  return (coordination, claude) => {
    const claudeSignature = JSON.stringify(claude);
    if (lastValue && lastCoordination === coordination && lastClaudeSignature === claudeSignature) return lastValue;
    lastCoordination = coordination;
    lastClaudeSignature = claudeSignature;
    lastValue = { ...coordination, claude };
    return lastValue;
  };
}

const str = (value, max = 400) => (value == null ? null : String(value).slice(0, max));
const iso = (value, fallback = null) => {
  if (value == null || value === '') return fallback;
  if (typeof value === 'number' || typeof value === 'bigint') {
    const d = new Date(Number(value));
    return Number.isNaN(d.getTime()) ? fallback : d.toISOString();
  }
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? str(value) : d.toISOString();
};
const later = (a, b) => {
  if (!a) return b || null;
  if (!b) return a;
  const da = Date.parse(a);
  const db = Date.parse(b);
  if (Number.isNaN(da)) return b;
  if (Number.isNaN(db)) return a;
  return da >= db ? a : b;
};
const clean = (value) => String(value || '').toLowerCase().replace(/[\s_]+/g, '-');

export function lifecycleFor(rawState, { terminal = false, result = '' } = {}) {
  const s = clean(rawState);
  switch (s) {
    case 'queued': case 'pending': case 'created': return 'queued';
    case 'verifying-assignment': case 'verifying_assignment': case 'assignment': case 'assignment-check':
    case 'assignment-verification': case 'checking-assignment': case 'ready': return 'verifying_assignment';
    case 'assigned': case 'dispatching': case 'dispatch-requested': case 'requested': case 'starting':
    case 'setup': case 'preparing': case 'preflight': return 'dispatching';
    case 'running': case 'working': case 'active': case 'in-progress': return 'running';
    case 'waiting': case 'wait': case 'paused': case 'on-hold': return 'waiting';
    case 'blocked': case 'blocked-on-gate': case 'gate': return 'blocked';
    case 'verifying': case 'verification': case 'validating': case 'checking-results': return 'verifying';
    case 'awaiting-review': case 'review': case 'in-review': case 'awaiting_review': return 'awaiting_review';
    case 'awaiting-orchestrator': case 'orchestrator-decision': case 'needs-decision':
    case 'awaiting_orchestrator': return 'awaiting_orchestrator';
    case 'awaiting-human': case 'human-decision': case 'needs-human':
    case 'awaiting_human': case 'human-review': return 'awaiting_human';
    case 'cancelling': case 'cancel-requested': case 'stopping': return 'cancelling';
    case 'done': case 'completed': case 'complete': case 'success': case 'succeeded': return 'completed';
    case 'failed': case 'error': case 'errored': case 'timeout': case 'timed-out': case 'setup-failed':
    case 'crashed': case 'killed': return /cancel/i.test(String(result || rawState || '')) ? 'cancelled' : 'failed';
    case 'cancelled': case 'canceled': return 'cancelled';
    default: break;
  }
  if (terminal) return 'unknown';
  return 'unknown';
}

const CATEGORY_MAP = Object.freeze({
  ui: 'implementation',
  api: 'implementation',
  core: 'implementation',
  perf: 'implementation',
  tail: 'implementation',
  migration: 'implementation',
  research: 'research',
  tests: 'testing',
  review: 'review',
  docs: 'documentation',
  integration: 'integration'
});

export function categoryFor(taskType) {
  if (typeof taskType !== 'string') return null;
  const key = taskType.trim().toLowerCase();
  return CATEGORY_MAP[key] || null;
}

export function stage(task) {
  return LIFECYCLE[task && task.lifecycle] || LIFECYCLE.unknown;
}

export function deriveReviewState(lifecycle, raw = {}) {
  if (raw && raw.review && typeof raw.review === 'object') return { state: raw.review.state || 'none', ...raw.review };
  if (lifecycle === 'completed') return { state: 'unreviewed', required: true };
  if (lifecycle === 'failed') return { state: 'awaiting_orchestrator', required: true };
  if (lifecycle === 'awaiting_review') return { state: 'unreviewed', required: true };
  if (lifecycle === 'awaiting_orchestrator') return { state: 'awaiting_orchestrator', required: true };
  if (lifecycle === 'awaiting_human') return { state: 'awaiting_human', required: true };
  return { state: 'none', required: false };
}

function taskBase({ id, project, runId, worktree, agent, label, lifecycle, assignedAt, startedAt, endedAt,
  exit, commits, reason, dependsOn, attempt, attemptId, attempts, sourceKind, log, updatedAt, dispatch,
  statusRaw, uncertain, accepted, verification, review, projectScope, taskType, categorySource }) {
  const spec = LIFECYCLE[lifecycle] ? lifecycle : 'unknown';
  const cleanType = typeof taskType === 'string' && taskType.trim() ? taskType.trim().toLowerCase() : null;
  const category = categoryFor(cleanType);
  return {
    id: String(id),
    source: 'live',
    sourceKind: sourceKind || 'dispatch',
    project: project || null,
    projectScope: projectScope || project || null,
    runId: runId || null,
    worktree: worktree || null,
    dispatch: dispatch || null,
    agent: agent || null,
    label: label || id,
    taskType: category ? cleanType : null,
    category,
    categorySource: category ? (categorySource || null) : null,
    lifecycle: spec,
    state: LIFECYCLE[spec].panel,
    stageLabel: LIFECYCLE[spec].label,
    stageTone: LIFECYCLE[spec].tone,
    active: !!LIFECYCLE[spec].active,
    terminal: !!LIFECYCLE[spec].terminal,
    accepted: !!accepted,
    verification: verification || (spec === 'completed' ? 'pending' : 'none'),
    review: review || deriveReviewState(spec),
    attempt: Math.max(1, Number(attempt) || 1),
    attemptId: attemptId || `${id}#1`,
    attempts: Array.isArray(attempts) ? attempts.slice(-ATTEMPT_CAP) : [],
    assignedAt: assignedAt || null,
    startedAt: startedAt || null,
    endedAt: endedAt || null,
    exit: exit == null || exit === '' ? null : Number(exit),
    commits: commits == null || commits === '' ? null : Number(commits),
    reason: reason ? str(reason, 600) : '',
    dependsOn: Array.isArray(dependsOn) ? dependsOn.map(String) : [],
    statusRaw: statusRaw || null,
    uncertain: !!uncertain,
    tool: log && log.phase === 'setup' ? { label: 'dependency setup', at: log.at || null } : null,
    log: log || null,
    output: '',
    outputBytes: 0,
    truncated: false,
    updatedAt: updatedAt || endedAt || startedAt || assignedAt || null,
    stale: false
  };
}

/* ---------- agent-dispatch worktree snapshots ------------------------------------------------ */

export function normalizeDispatchTask(run, { now = new Date() } = {}) {
  if (!run || !run.id) return null;
  let lifecycle = lifecycleFor(run.state, { terminal: run.terminal, result: run.result || '' });
  // agent-dispatch writes no pid; a run still marked running with no process
  // in its worktree ended without a final status (killed shell, reboot).
  const orphaned = lifecycle === 'running' && run.orphaned === true;
  if (orphaned) lifecycle = 'waiting';
  const state = clean(run.state);
  const started = iso(run.started, null);
  const finished = iso(run.finished, null);
  const log = run.log ? {
    bytes: Number(run.log.bytes) || 0,
    mtime: iso(run.log.mtime, null),
    phase: run.log.phase || null,
    at: logAt(run.log.at) || null
  } : null;
  let reason = '';
  if (lifecycle === 'completed') reason = `agent exited with code ${run.exit == null ? 0 : run.exit} · ${run.commits == null ? 0 : run.commits} commit(s) ahead of ${run.base || 'base'} (result not yet reviewed)`;
  else if (state === 'timeout') reason = `stopped by the dispatcher timeout (exit ${run.exit == null ? 'unknown' : run.exit})`;
  else if (state === 'setup-failed') reason = 'dependency setup failed before the agent started';
  else if (lifecycle === 'failed') reason = `agent exited with code ${run.exit == null ? 'unknown' : run.exit}`;
  else if (lifecycle === 'dispatching' && log && log.phase === 'setup') reason = 'dependency setup before the agent starts';
  else if (orphaned) reason = 'marked running, but no process is working in its worktree; it ended without a final status';
  else if (lifecycle === 'unknown' && state) reason = `the source reported an unrecognised state: ${state}`;
  const verification = lifecycle === 'completed' || lifecycle === 'failed' ? 'pending' : 'none';
  const review = lifecycle === 'failed'
    ? { state: 'awaiting_orchestrator', required: true, note: 'a confirmed failure returns to the Orchestrator' }
    : deriveReviewState(lifecycle);
  const task = taskBase({
    id: run.id, sourceKind: 'dispatch', project: run.project, projectScope: run.project,
    runId: started || String(run.id), worktree: run.worktree,
    agent: run.agent || null, label: run.worktree || run.id,
    lifecycle, assignedAt: started, startedAt: log && log.phase === 'agent' ? started : null,
    endedAt: finished, exit: run.exit, commits: run.commits, reason, dependsOn: run.dependsOn,
    attempt: 1, attemptId: `${run.id}#1`, attempts: [], log,
    updatedAt: later(finished, later(log && log.mtime, started)) || now.toISOString(),
    statusRaw: state, verification, review, accepted: run.accepted === true,
    taskType: run.taskType || null, categorySource: 'brief'
  });
  if (lifecycle === 'completed' && state === 'done' && run.commits != null) {
    task.reason = `agent exited with code ${run.exit == null ? 0 : run.exit} · ${run.commits} commit(s) ahead of ${run.base || 'base'} (result not yet reviewed)`;
  }
  return task;
}

function logAt(value) {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/* ---------- interactive agent sessions (see agent-sessions.mjs) ------------------------------- */

// An agent CLI working in a terminal outside agent-dispatch and Orca runs.
// `running` while it uses CPU, `waiting` at its prompt. No log, no worktree.
export function normalizeSessionTask(session, { now = new Date() } = {}) {
  if (!session || !session.id || !session.agent) return null;
  const lifecycle = session.running ? 'running' : 'waiting';
  return taskBase({
    id: session.id, sourceKind: 'session', project: session.project, projectScope: session.project,
    runId: session.id, worktree: null, agent: session.agent,
    label: `${session.agent} session${session.project ? ' · ' + session.project : ''}`,
    lifecycle, assignedAt: session.since, startedAt: session.since, endedAt: null,
    exit: null, commits: null,
    reason: session.running ? 'interactive session is working (CPU activity)' : 'interactive session is at its prompt',
    dependsOn: [], attempt: 1, attemptId: `${session.id}#1`, attempts: [], log: null,
    updatedAt: session.lastActiveAt || session.since || now.toISOString(),
    statusRaw: lifecycle, verification: 'none', review: deriveReviewState(lifecycle),
    taskType: null, categorySource: null
  });
}

export function normalizeDispatchSnapshot(raw, { now = new Date() } = {}) {
  const runs = Array.isArray(raw) ? raw : (raw && raw.runs) || [];
  const tasks = [];
  for (const run of runs) {
    const task = normalizeDispatchTask(run, { now });
    if (task) tasks.push(task);
    if (tasks.length >= TASK_CAP) break;
  }
  tasks.sort((a, b) => String(a.assignedAt || '').localeCompare(String(b.assignedAt || '')) || a.id.localeCompare(b.id));
  return tasks;
}

export function agentAvailabilityFromScan(scan) {
  const out = [];
  for (const agent of (scan && scan.agents) || []) {
    if (!agent || !agent.id) continue;
    out.push({
      id: agent.id,
      availability: !agent.ready ? 'unready' : agent.dispatchable === false ? 'manual' : 'ready',
      readiness: agent.ready ? 'ready' : 'not-ready',
      dispatchable: agent.dispatchable !== false,
      scanMissing: !!agent.scanMissing,
      model: agent.model && agent.model.value ? agent.model.value : agent.model || null,
      lane: agent.lane || null,
      source: 'machine scan'
    });
  }
  return out;
}

/* ---------- Orca orchestration snapshots ----------------------------------------------------- */

export function normalizeOrcaTask(task, { runId, worker, gate, now = new Date() } = {}) {
  if (!task || !task.id || !runId) return null;
  const id = `orca:${runId}:${task.id}`;
  const status = clean(task.status);
  let lifecycle = 'unknown';
  let reason = '';
  let uncertain = false;
  if (status === 'completed') lifecycle = 'completed';
  else if (status === 'failed') lifecycle = /cancel/i.test(String(task.result || '')) ? 'cancelled' : 'failed';
  else if (status === 'blocked') {
    lifecycle = gate && /approv|human|operator|confirm|permission/i.test(String(gate.question || '')) ? 'awaiting_human' : 'awaiting_orchestrator';
    reason = gate && gate.question ? `decision gate: ${gate.question}` : 'blocked by a decision gate';
  } else if (status === 'pending' || status === 'ready') {
    if (task.deps && task.deps.length) { lifecycle = 'waiting'; reason = 'waiting for ' + task.deps.join(', '); }
    else if (status === 'ready') lifecycle = 'verifying_assignment';
    else lifecycle = 'queued';
  } else if (status === 'dispatched') {
    if (!worker) { lifecycle = 'dispatching'; reason = 'dispatch requested; no worker is attached yet'; }
    else if (worker.agentWait) { lifecycle = 'awaiting_human'; reason = 'waiting for a human answer in the worker terminal'; }
    else if (worker.liveness === 'exited') { lifecycle = 'waiting'; reason = 'worker exited without settling; the coordinator decides next'; }
    else if (worker.liveness === 'live') { lifecycle = 'running'; }
    else { lifecycle = 'dispatching'; uncertain = true; reason = 'worker liveness is unverifiable; progress is not confirmed'; }
  } else if (status === 'cancelled') lifecycle = 'cancelled';
  else if (status) reason = `the source reported an unrecognised task status: ${status}`;
  const started = iso(worker && worker.startedAt, null);
  const updated = iso(task.updatedAt, null);
  const attemptId = worker && worker.dispatch ? `${id}@${worker.dispatch}` : `${id}@pending`;
  const verification = lifecycle === 'completed' ? 'pending' : lifecycle === 'failed' ? 'pending' : 'none';
  const review = lifecycle === 'failed'
    ? { state: 'awaiting_orchestrator', required: true, note: 'a confirmed failure returns to the Orchestrator' }
    : lifecycle === 'awaiting_human'
      ? { state: 'awaiting_human', required: true, note: reason || 'a decision gate is waiting for a human' }
      : deriveReviewState(lifecycle);
  return taskBase({
    id, sourceKind: 'orca', project: null, projectScope: null, runId,
    worktree: worker ? worker.dispatch : null, dispatch: worker ? worker.dispatch : null,
    agent: (worker && worker.agent) || null, label: task.title || task.id,
    lifecycle, assignedAt: started, startedAt: lifecycle === 'running' || TERMINAL.has(lifecycle) ? started : null,
    endedAt: TERMINAL.has(lifecycle) ? later(updated, started) : null,
    exit: null, commits: null, reason, dependsOn: task.deps || [],
    attempt: 1, attemptId, attempts: [], updatedAt: later(updated, started) || now.toISOString(),
    statusRaw: status, uncertain, verification, review,
    log: null,
    taskType: task.taskType || null, categorySource: 'orca'
  });
}

export function normalizeOrcaSnapshot(snap, { now = new Date(), gates = null } = {}) {
  if (!snap || !snap.available || !snap.run) {
    return { available: false, reason: (snap && snap.reason) || 'Orca is unavailable', tasks: [], gates: [], workers: [] };
  }
  const runId = snap.run.id;
  const allGates = Array.isArray(gates) ? gates : (snap.gates || []);
  const workersByTask = new Map();
  for (const worker of snap.workers || []) {
    if (!worker || !worker.task) continue;
    // The source lists newest first; the current attempt is the newest worker.
    if (!workersByTask.has(worker.task)) workersByTask.set(worker.task, worker);
  }
  const gatesByTask = new Map();
  for (const gate of allGates) {
    if (!gate || !gate.task) continue;
    if (/resolv|closed|answer/i.test(String(gate.status || ''))) continue;
    if (!gatesByTask.has(gate.task)) gatesByTask.set(gate.task, gate);
  }
  const tasks = [];
  for (const task of snap.tasks || []) {
    const normalized = normalizeOrcaTask(task, {
      runId, worker: workersByTask.get(task.id) || null, gate: gatesByTask.get(task.id) || null, now
    });
    if (normalized) tasks.push(normalized);
    if (tasks.length >= TASK_CAP) break;
  }
  tasks.sort((a, b) => String(a.assignedAt || '').localeCompare(String(b.assignedAt || '')) || a.id.localeCompare(b.id));
  return {
    available: true,
    runId,
    run: snap.run,
    runs: snap.runs || [],
    tasks,
    gates: allGates,
    workers: snap.workers || [],
    errors: snap.errors || []
  };
}

/* ---------- attempts, counts, agents, review ------------------------------------------------- */

function attemptOf(task) {
  return {
    n: task.attempt,
    id: task.attemptId,
    agent: task.agent || null,
    startedAt: task.startedAt || task.assignedAt || null,
    endedAt: task.endedAt || null,
    lifecycle: task.lifecycle,
    state: task.state,
    exit: task.exit,
    reason: task.reason || ''
  };
}

// Attempt history is kept even when the source only reports the current one.
// A retry has a different attempt id; late patches for the previous attempt
// therefore fail the id check on the client instead of overwriting the new one.
export function mergeAttemptHistory(previousTasks, nextTasks) {
  const previous = new Map((previousTasks || []).map((task) => [task.id, task]));
  const out = [];
  for (const task of nextTasks || []) {
    const prev = previous.get(task.id);
    if (!prev) { out.push(task); continue; }
    const prior = Array.isArray(prev.attempts) ? prev.attempts.slice() : [];
    const prevAttempt = prev.attemptId || `${task.id}#${prev.attempt || 1}`;
    const nextAttempt = task.attemptId || `${task.id}#${prev.attempt || 1}`;
    const pendingToWorker = /@pending$/.test(prevAttempt) && !/@pending$/.test(nextAttempt);
    const newAttempt = prevAttempt !== nextAttempt && !pendingToWorker;
    if (newAttempt) prior.push(attemptOf(prev));
    task.attempts = prior.slice(-ATTEMPT_CAP);
    if (newAttempt) task.attempt = Math.max(1, prior.length + 1);
    else { task.attempt = Number(prev.attempt) || task.attempt || 1; task.attemptId = nextAttempt; }
    if (/@pending$/.test(nextAttempt)) task.attemptId = nextAttempt;
    // A source that never exposes acceptance stays unaccepted.
    task.accepted = !!(prev.accepted || task.accepted);
    out.push(task);
  }
  return out;
}

export function countsFromTasks(tasks, { project = null, scopeKind = 'project' } = {}) {
  const rows = Array.isArray(tasks) ? tasks : [];
  const bucket = (list) => {
    const byLifecycle = {};
    const byState = {};
    let active = 0;
    let accepted = 0;
    for (const task of list) {
      const lifecycle = LIFECYCLE[task.lifecycle] ? task.lifecycle : 'unknown';
      byLifecycle[lifecycle] = (byLifecycle[lifecycle] || 0) + 1;
      byState[task.state] = (byState[task.state] || 0) + 1;
      if (LIFECYCLE[lifecycle].active) active += 1;
      if (task.accepted) accepted += 1;
    }
    const get = (key) => byLifecycle[key] || 0;
    return {
      total: list.length,
      active,
      queued: get('queued') + get('verifying_assignment'),
      queuedOnly: get('queued'),
      verifyingAssignment: get('verifying_assignment'),
      assigned: get('dispatching'),
      dispatching: get('dispatching'),
      running: get('running'),
      waiting: get('waiting') + get('blocked'),
      verifying: get('verifying'),
      awaitingReview: get('awaiting_review'),
      awaitingOrchestrator: get('awaiting_orchestrator'),
      awaitingHuman: get('awaiting_human'),
      cancelling: get('cancelling'),
      completed: get('completed'),
      failed: get('failed'),
      cancelled: get('cancelled'),
      unknown: get('unknown'),
      accepted,
      byLifecycle,
      byState
    };
  };
  if (scopeKind === 'run') return { scopeKind, project: null, fleet: bucket(rows), scope: bucket(rows) };
  return {
    scopeKind,
    project: project || null,
    fleet: bucket(rows),
    scope: project ? bucket(rows.filter((task) => task.project === project)) : bucket(rows)
  };
}

const EXEC_RANK = { running: 5, waiting: 4, starting: 3, queued: 2, completed: 1, failed: 1, cancelled: 1, unknown: 0 };

export function deriveAgentStates(tasks, availability = [], { connection = 'connected', now = new Date() } = {}) {
  const records = new Map();
  for (const agent of availability || []) {
    if (!agent || !agent.id) continue;
    records.set(agent.id, {
      id: agent.id,
      availability: agent.availability || 'unknown',
      readiness: agent.readiness || null,
      dispatchable: agent.dispatchable !== false,
      availabilitySource: agent.source || 'machine scan',
      model: agent.model || null,
      lane: agent.lane || null,
      execution: 'idle',
      executionKnown: connection === 'connected',
      connection,
      activeTaskIds: [],
      runningTaskIds: [],
      waitingTaskIds: [],
      lastResult: null,
      historicalFailure: null,
      health: 'ok'
    });
  }
  const ensure = (id) => {
    if (!records.has(id)) {
      records.set(id, {
        id,
        availability: 'unknown',
        readiness: null,
        dispatchable: null,
        availabilitySource: 'execution records only',
        model: null,
        lane: null,
        execution: 'idle',
        executionKnown: connection === 'connected',
        connection,
        activeTaskIds: [],
        runningTaskIds: [],
        waitingTaskIds: [],
        lastResult: null,
        historicalFailure: null,
        health: 'ok'
      });
    }
    return records.get(id);
  };
  for (const task of tasks || []) {
    if (!task.agent) continue;
    const record = ensure(task.agent);
    record.connection = connection;
    if (LIFECYCLE[task.lifecycle] && LIFECYCLE[task.lifecycle].active) {
      record.activeTaskIds.push(task.id);
      if (task.lifecycle === 'running') record.runningTaskIds.push(task.id);
      else record.waitingTaskIds.push(task.id);
    }
    const at = Date.parse(task.endedAt || task.updatedAt || task.assignedAt || '') || 0;
    if (!record.lastResult || at >= (Date.parse(record.lastResult.at || '') || 0)) {
      if (task.endedAt || TERMINAL.has(task.lifecycle)) {
        record.lastResult = { taskId: task.id, lifecycle: task.lifecycle, state: task.state, at: task.endedAt || task.updatedAt || null, reason: task.reason || '' };
      }
    }
    if (task.lifecycle === 'failed' || task.lifecycle === 'cancelled') {
      const failureAt = task.endedAt || task.updatedAt || null;
      if (!record.historicalFailure || (Date.parse(failureAt || '') || 0) >= (Date.parse(record.historicalFailure.at || '') || 0)) {
        record.historicalFailure = { taskId: task.id, at: failureAt, lifecycle: task.lifecycle, reason: task.reason || '' };
      }
    }
  }
  for (const record of records.values()) {
    if (record.runningTaskIds.length) record.lastKnownExecution = 'running';
    else if (record.waitingTaskIds.length) record.lastKnownExecution = 'waiting';
    else if (record.activeTaskIds.length) record.lastKnownExecution = 'queued';
    else record.lastKnownExecution = 'idle';
    if (connection !== 'connected') {
      // Connectivity is not execution evidence: keep the last known level but
      // never assert it as current while the source is unreachable.
      record.execution = 'unknown';
      record.executionKnown = false;
    } else {
      record.execution = record.lastKnownExecution;
      record.executionKnown = true;
    }
    record.health = record.availability === 'ready' ? 'ok' : 'attention';
  }
  return [...records.values()].sort((a, b) => a.id.localeCompare(b.id));
}

export function reviewFromTasks(tasks) {
  const list = Array.isArray(tasks) ? tasks : [];
  const pending = [];
  let accepted = 0;
  let awaitingReview = 0;
  let awaitingOrchestrator = 0;
  let awaitingHuman = 0;
  for (const task of list) {
    if (task.accepted) accepted += 1;
    const state = task.review && task.review.state;
    if (task.lifecycle === 'awaiting_review' || state === 'unreviewed' || state === 'pending') {
      awaitingReview += 1;
      pending.push({ taskId: task.id, state: 'awaiting_review', label: task.label, agent: task.agent, at: task.endedAt || task.updatedAt });
    } else if (task.lifecycle === 'awaiting_orchestrator' || state === 'awaiting_orchestrator') {
      awaitingOrchestrator += 1;
      pending.push({ taskId: task.id, state: 'awaiting_orchestrator', label: task.label, agent: task.agent, at: task.updatedAt });
    } else if (task.lifecycle === 'awaiting_human' || state === 'awaiting_human') {
      awaitingHuman += 1;
      pending.push({ taskId: task.id, state: 'awaiting_human', label: task.label, agent: task.agent, at: task.updatedAt });
    }
  }
  return { pending: pending.length, awaitingReview, awaitingOrchestrator, awaitingHuman, accepted, items: pending.slice(-50) };
}

export function normalizeGates(gates) {
  return (Array.isArray(gates) ? gates : []).map((gate) => ({
    id: gate.id || null,
    taskId: gate.task || null,
    status: gate.status || null,
    question: gate.question || null
  })).filter((gate) => gate.id || gate.taskId);
}

/* ---------- ordered state stream ------------------------------------------------------------- */

const clone = (value) => JSON.parse(JSON.stringify(value));

function taskSignature(task) {
  return JSON.stringify(task);
}

function publicSnapshot(feed, extra = {}) {
  const connection = { ...feed.connection };
  return {
    schemaVersion: SCHEMA_VERSION,
    kind: 'snapshot',
    source: feed.source,
    bootId: feed.bootId,
    revision: feed.revision,
    seq: feed.seq,
    generatedAt: feed.nowIso(),
    lastSyncAt: feed.lastSyncAt,
    stale: !feed.initialized || connection.state !== 'connected',
    connection,
    scope: { project: feed.project || null, runId: feed.runId || null, scopeKind: feed.scopeKind || 'project' },
    context: feed.context || null,
    dispatcher: feed.dispatcher || null,
    orca: feed.orca || null,
    run: feed.run || null,
    tasks: clone(feed.tasks),
    agents: clone(feed.agents),
    coordination: feed.coordination ? clone(feed.coordination) : null,
    gates: clone(feed.gates),
    review: clone(feed.review),
    counts: clone(feed.counts),
    events: [],
    ...extra
  };
}

export function createLiveFeed({
  source = 'dispatch',
  project = null,
  runId = null,
  scopeKind = 'project',
  collect,
  pollMs = 1500,
  orcaPollMs = 3000,
  heartbeatMs = 15000,
  replayLimit = 200,
  replayBytes = 4 * 1024 * 1024,
  maxBackoffMs = 30000,
  coordinationRefreshMs = Number(process.env.A2M_LIVE_COORDINATION_REFRESH_MS) || 30_000,
  bootId = randomUUID(),
  now = () => new Date()
} = {}) {
  if (typeof collect !== 'function') throw new Error('createLiveFeed requires a collect function');
  const feed = {
    source, project, runId, scopeKind, bootId,
    seq: 0, revision: 0, initialized: false,
    tasks: [], agents: [], gates: [], review: null, counts: null, coordination: null, coordinationSignature: null, coordinationSentAt: 0,
    byId: new Map(), signatures: new Map(), sectionSignatures: new Map(),
    connection: { state: 'connecting', at: null, detail: '', since: null },
    lastSyncAt: null, lastReadAt: null, lastError: null,
    context: null, dispatcher: null, orca: null, run: null,
    patches: [], replaySize: 0, subscribers: new Set(), timer: null, heartbeatTimer: null,
    inflight: null, lastCollectAt: null, failures: 0, staleSince: null,
    nowIso: () => now().toISOString(),
    pollMs: source === 'orca' ? orcaPollMs : pollMs,
    heartbeatMs, replayLimit, replayBytes, maxBackoffMs, coordinationRefreshMs
  };

  const emit = (message) => {
    for (const fn of feed.subscribers) {
      try { fn(message); } catch { /* one broken subscriber must not stop the feed */ }
    }
  };

  const remember = (message) => {
    const bytes = Buffer.byteLength(serializeLiveMessage(message));
    feed.patches.push(message);
    feed.replaySize += bytes;
    while (feed.patches.length > feed.replayLimit || feed.replaySize > feed.replayBytes) {
      const evicted = feed.patches.shift();
      feed.replaySize -= Buffer.byteLength(serializeLiveMessage(evicted));
    }
  };

  const setConnection = (state, detail) => {
    const changed = feed.connection.state !== state || (detail || '') !== (feed.connection.detail || '');
    if (!changed) return false;
    feed.connection = {
      state,
      detail: detail || '',
      at: feed.nowIso(),
      since: state === 'connected' ? feed.connection.since : (feed.connection.state === state ? feed.connection.since : feed.nowIso())
    };
    if (state !== 'connected' && !feed.staleSince) feed.staleSince = feed.nowIso();
    if (state === 'connected') feed.staleSince = null;
    return true;
  };

  const buildCounts = () => countsFromTasks(feed.tasks, { project, scopeKind });
  const buildAgents = () => deriveAgentStates(feed.tasks, feed.availability || [], {
    connection: feed.connection.state === 'connected' ? 'connected' : feed.connection.state === 'connecting' ? 'connecting' : 'disconnected',
    now: now()
  });

  async function collectOnce() {
    try {
      const raw = await collect();
      const nextTasks = mergeAttemptHistory(feed.tasks, raw.tasks || []);
      const nextById = new Map(nextTasks.map((task) => [task.id, task]));
      const changed = [];
      const removed = [];
      for (const task of nextTasks) {
        const before = feed.byId.get(task.id);
        if (!before || feed.signatures.get(task.id) !== taskSignature(task)) changed.push(task);
      }
      for (const task of feed.tasks) if (!nextById.has(task.id)) removed.push(task.id);
      feed.availability = raw.availability === undefined ? (feed.availability || []) : raw.availability;
      feed.gates = normalizeGates(raw.gates || []);
      feed.context = raw.context !== undefined ? raw.context : feed.context;
      feed.dispatcher = raw.dispatcher !== undefined ? raw.dispatcher : feed.dispatcher;
      feed.orca = raw.orca !== undefined ? raw.orca : feed.orca;
      feed.run = raw.run !== undefined ? raw.run : feed.run;
      feed.scopeKind = raw.scopeKind || feed.scopeKind;
      feed.runId = raw.runId || feed.runId;
      const wasDown = feed.connection.state !== 'connected';
      const wasInitialized = feed.initialized;
      feed.failures = 0;
      feed.lastError = null;
      feed.lastReadAt = feed.nowIso();
      feed.lastSyncAt = feed.lastReadAt;
      feed.lastCollectAt = now().getTime();
      feed.staleSince = null;
      feed.tasks = nextTasks;
      feed.byId = nextById;
      feed.signatures = new Map(nextTasks.map((task) => [task.id, taskSignature(task)]));
      feed.agents = buildAgents();
      feed.review = reviewFromTasks(nextTasks);
      feed.counts = buildCounts();
      const nextCoordination = raw.coordination === undefined ? feed.coordination : raw.coordination;
      const nextCoordinationSig = nextCoordination === feed.coordination
        ? feed.coordinationSignature
        : coordinationSignature(nextCoordination);
      const coordinationChanged = nextCoordinationSig !== feed.coordinationSignature;
      feed.coordination = nextCoordination;
      feed.coordinationSignature = nextCoordinationSig;
      const recovered = wasDown && wasInitialized;
      if (!feed.initialized) {
        feed.initialized = true;
        feed.revision = 1;
        feed.seq = 1;
        setConnection('connected', 'initial snapshot');
        feed.sectionSignatures.set('agents', JSON.stringify(feed.agents));
        feed.sectionSignatures.set('review', JSON.stringify(feed.review));
        feed.sectionSignatures.set('counts', JSON.stringify(feed.counts));
        feed.coordinationSentAt = now().getTime();
        return { ok: true, initial: true };
      }
      const connectionChanged = recovered
        ? setConnection('connected', 'reconnected; state reconciled from a fresh snapshot')
        : (wasDown ? setConnection('connected', 'connected') : false);
      if (recovered) {
        // A reconnect replaces state first; only then may it claim connectivity.
        feed.revision += 1;
        feed.seq += 1;
        const message = {
          type: 'snapshot',
          reason: 'reconnected',
          seq: feed.seq,
          revision: feed.revision,
          at: feed.nowIso(),
          snapshot: publicSnapshot(feed, { reason: 'reconnected' })
        };
        remember(message);
        emit(message);
        return { ok: true, recovered: true };
      }
      const sectionChanged = (name, value) => {
        const signature = JSON.stringify(value);
        const changed = signature !== feed.sectionSignatures.get(name);
        feed.sectionSignatures.set(name, signature);
        return changed;
      };
      const agentsChanged = sectionChanged('agents', feed.agents);
      const reviewChanged = sectionChanged('review', feed.review);
      const countsChanged = sectionChanged('counts', feed.counts);
      const refreshCoordination = feed.coordination && now().getTime() - feed.coordinationSentAt >= feed.coordinationRefreshMs;
      const sendCoordination = wasInitialized && (coordinationChanged || refreshCoordination);
      if (!changed.length && !removed.length && !connectionChanged && !agentsChanged && !reviewChanged && !countsChanged && !sendCoordination) {
        if (!feed.connection.since) feed.connection.since = feed.lastSyncAt;
        return { ok: true, changed: false };
      }
      feed.revision += 1;
      feed.seq += 1;
      const message = {
        type: 'patch',
        source,
        bootId,
        seq: feed.seq,
        revision: feed.revision,
        at: feed.nowIso(),
        lastSyncAt: feed.lastSyncAt,
        ...(changed.length ? { tasks: changed } : {}),
        ...(removed.length ? { removed } : {}),
        ...(agentsChanged ? { agents: feed.agents } : {}),
        ...(reviewChanged ? { review: feed.review } : {}),
        ...(countsChanged ? { counts: feed.counts } : {}),
        ...(sendCoordination ? { coordination: feed.coordination } : {}),
        ...(connectionChanged ? { connection: { ...feed.connection } } : {})
      };
      if (sendCoordination) feed.coordinationSentAt = now().getTime();
      remember(message);
      emit(message);
      return { ok: true, changed: true, seq: feed.seq };
    } catch (error) {
      feed.lastCollectAt = null;
      feed.failures += 1;
      const detail = String((error && error.message) || error || 'source read failed');
      feed.lastError = detail;
      const state = feed.failures >= 3 ? 'disconnected' : 'reconnecting';
      const changed = setConnection(state, detail);
      feed.agents = buildAgents();
      feed.counts = buildCounts();
      if (changed) {
        feed.revision += 1;
        feed.seq += 1;
        const message = {
          type: 'connection',
          source,
          bootId,
          seq: feed.seq,
          revision: feed.revision,
          at: feed.nowIso(),
          lastSyncAt: feed.lastSyncAt,
          connection: { ...feed.connection },
          stale: true,
          detail
        };
        remember(message);
        emit(message);
      }
      return { ok: false, error: detail };
    }
  }

  const snapshot = () => publicSnapshot(feed);

  function patchesAfter(since, boot) {
    const n = Number(since);
    if (!Number.isFinite(n) || n < 0) return null;
    if (boot && boot !== feed.bootId) return null;
    if (n === feed.seq) return [];
    if (n > feed.seq) return null;
    const usable = feed.patches.filter((message) => message.seq > n);
    if (!usable.length) return null;
    if (usable.some((message) => message.type === 'snapshot')) return null;
    if (usable[0].seq !== n + 1) return null;
    for (let i = 1; i < usable.length; i += 1) if (usable[i].seq !== usable[i - 1].seq + 1) return null;
    return usable;
  }

  function missedRange(since) {
    const n = Number(since);
    if (!Number.isFinite(n)) return null;
    const first = feed.patches.length ? feed.patches[0].seq : feed.seq + 1;
    if (n + 1 >= first) return null;
    return { from: n + 1, to: first - 1, updates: Math.max(0, first - 1 - n) };
  }

  function schedule() {
    if (feed.timer || !feed.subscribers.size) return;
    const run = async () => {
      feed.timer = null;
      if (!feed.subscribers.size) return;
      await feedApi.refresh();
      if (feed.subscribers.size) {
        const base = feed.pollMs;
        const wait = feed.failures ? Math.min(feed.maxBackoffMs, base * 2 ** Math.min(feed.failures, 5)) : base;
        feed.timer = setTimeout(run, wait);
        feed.timer.unref?.();
      }
    };
    feed.timer = setTimeout(run, 0);
    feed.timer.unref?.();
  }

  function heartbeatMessage() {
    return {
      type: 'heartbeat',
      at: feed.nowIso(),
      revision: feed.revision,
      seq: feed.seq,
      connection: { ...feed.connection },
      lastSyncAt: feed.lastSyncAt,
      stale: feed.connection.state !== 'connected'
    };
  }

  const feedApi = {
    get bootId() { return bootId; },
    get seq() { return feed.seq; },
    get revision() { return feed.revision; },
    get connection() { return { ...feed.connection }; },
    get lastSyncAt() { return feed.lastSyncAt; },
    get initialized() { return feed.initialized; },
    get subscribers() { return feed.subscribers.size; },
    snapshot,
    collectOnce,
    patchesAfter,
    missedRange,
    heartbeatMessage,
    subscribe(fn) {
      if (typeof fn !== 'function') return () => {};
      feed.subscribers.add(fn);
      if (!feed.heartbeatTimer) {
        feed.heartbeatTimer = setInterval(() => emit(heartbeatMessage()), feed.heartbeatMs);
        feed.heartbeatTimer.unref?.();
      }
      schedule();
      return () => {
        feed.subscribers.delete(fn);
        if (!feed.subscribers.size) {
          if (feed.timer) { clearTimeout(feed.timer); feed.timer = null; }
          if (feed.heartbeatTimer) { clearInterval(feed.heartbeatTimer); feed.heartbeatTimer = null; }
        }
      };
    },
    async ready() {
      if (!feed.initialized) await feedApi.refresh();
      return snapshot();
    },
    async refresh({ maxAgeMs = 0 } = {}) {
      if (feed.inflight) return feed.inflight;
      if (feed.lastCollectAt != null && now().getTime() - feed.lastCollectAt < maxAgeMs) return { ok: true, cached: true };
      const collecting = collectOnce();
      feed.inflight = collecting;
      try { return await collecting; } finally { if (feed.inflight === collecting) feed.inflight = null; }
    },
    stop() {
      if (feed.timer) clearTimeout(feed.timer);
      if (feed.heartbeatTimer) clearInterval(feed.heartbeatTimer);
      feed.timer = null;
      feed.heartbeatTimer = null;
      feed.subscribers.clear();
    }
  };
  return feedApi;
}
