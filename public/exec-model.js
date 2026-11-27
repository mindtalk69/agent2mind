/*
 * Execution event model.
 *
 * One visualization state model for both sources:
 *   - live:       events derived from agent-dispatch worktree snapshots (/api/runs)
 *   - simulation: a deterministic, self-contained script; no network, no models
 *
 * A store is bound to one source and rejects events from the other, so
 * simulated tasks, output and history can never leak into live state. Event
 * time (`at`) is data; animation never feeds back into this file. Pure: the
 * browser attaches it to `window.EXEC_MODEL`; `node:test` imports it directly.
 */
(function (root) {
  'use strict';

  // Terminal states never move without an explicit retry, and nothing returns
  // to `queued`. Between those, a task may move freely: a worker can go
  // running -> waiting (human prompt) -> running again. Late events that would
  // break either rule are counted as stale and ignored.
  const RANK = { queued: 1, assigned: 2, running: 3, waiting: 3, cancelling: 4, completed: 9, failed: 9, cancelled: 9 };
  const TERMINAL = new Set(['completed', 'failed', 'cancelled']);
  const LABELS = {
    queued: 'Queued', assigned: 'Assigned', running: 'Working', waiting: 'Waiting',
    cancelling: 'Cancelling', completed: 'Completed', failed: 'Failed', cancelled: 'Cancelled'
  };
  const TONES = {
    queued: 'violet', assigned: 'violet', running: 'cyan', waiting: 'amber',
    cancelling: 'amber', completed: 'mint', failed: 'coral', cancelled: 'idle'
  };
  const OUTPUT_CAP = 48000;
  const EVENT_CAP = 400;
  const CATEGORIES = new Set(['implementation', 'research', 'testing', 'review', 'documentation', 'integration']);

  function createStore(source) {
    return {
      source,
      run: { state: 'idle', objective: '', startedAt: null, endedAt: null },
      tasks: {},
      order: [],
      agents: {},
      events: [],
      seen: {},
      stale: 0,
      connection: { state: source === 'simulation' ? 'simulated' : 'connecting', at: null, detail: '' },
      version: 0
    };
  }

  function ensureTask(store, ev) {
    let task = store.tasks[ev.taskId];
    if (!task) {
      task = store.tasks[ev.taskId] = {
        id: ev.taskId, agent: ev.agent || null, label: ev.label || ev.taskId, project: ev.project || null,
        taskType: null, category: null, categorySource: null,
        state: 'queued', reason: '', output: '', outputBytes: 0, truncated: false, attempt: 1,
        assignedAt: null, startedAt: null, endedAt: null, exit: null, commits: null,
        dependsOn: ev.dependsOn || [], tool: null, handoffFrom: null, retryable: false
      };
      store.order.push(task.id);
    }
    if (ev.agent && !task.agent) task.agent = ev.agent;
    if (ev.label && task.label === task.id) task.label = ev.label;
    if (ev.taskType && !task.taskType) task.taskType = ev.taskType;
    const cat = typeof ev.category === 'string' && CATEGORIES.has(ev.category) ? ev.category : null;
    if (cat && !task.category) {
      task.category = cat;
      task.categorySource = store.source === 'simulation' ? 'simulation' : (ev.categorySource || null);
    }
    // An agent panel shows its most recently assigned task (see task.assigned).
    if (task.agent && !store.agents[task.agent]) store.agents[task.agent] = task.id;
    return task;
  }

  function setState(store, task, next) {
    if (TERMINAL.has(task.state) || (next === 'queued' && task.state !== 'queued')) { store.stale++; return false; }
    if (task.state === 'cancelling' && next !== 'cancelled' && !TERMINAL.has(next)) { store.stale++; return false; }
    task.state = next;
    return true;
  }

  // Returns { applied, effects } — effects are hints for the motion layer only.
  function applyEvent(store, ev) {
    if (!ev || !ev.id || !ev.type) return { applied: false, reason: 'invalid', effects: [] };
    if (ev.source !== store.source) return { applied: false, reason: 'source mismatch', effects: [] };
    if (store.seen[ev.id]) return { applied: false, reason: 'duplicate', effects: [] };
    store.seen[ev.id] = 1;
    store.events.push(ev);
    if (store.events.length > EVENT_CAP) store.events.splice(0, store.events.length - EVENT_CAP);
    store.version++;
    const fx = [];
    const task = ev.taskId ? ensureTask(store, ev) : null;
    const agent = task ? task.agent : ev.agent;
    switch (ev.type) {
      case 'run.started':
        store.run = { state: 'running', objective: ev.objective || '', startedAt: ev.at, endedAt: null };
        fx.push({ kind: 'objective' });
        break;
      case 'run.ended':
        store.run = { ...store.run, state: ev.state || 'completed', endedAt: ev.at };
        break;
      case 'orchestrator.dispatch':
        fx.push({ kind: 'orchestrator-dispatch', to: ev.to || 'hermes', label: ev.label || '' });
        break;
      case 'collab':
        fx.push({ kind: 'collab', from: ev.from || 'hermes', to: ev.from === 'jev' ? 'hermes' : 'jev', direction: ev.from === 'jev' ? 'left' : 'right', label: ev.label || '' });
        break;
      case 'task.queued':
        if (!task.assignedAt) task.assignedAt = ev.at;
        break;
      case 'task.assigned':
        if (!task.assignedAt) task.assignedAt = ev.at;
        if (agent) store.agents[agent] = task.id;
        if (setState(store, task, 'assigned')) fx.push({ kind: 'assign', agent, taskId: task.id, label: task.label || task.id });
        break;
      case 'agent.started':
        if (setState(store, task, 'running')) { task.startedAt = task.startedAt || ev.at; task.reason = ''; }
        break;
      case 'output': {
        // Output is content, not state: late output after completion is kept.
        const text = String(ev.text || '');
        if (ev.partial) task.truncated = true; // first read began mid-log
        task.outputBytes += text.length;
        task.output += text;
        if (task.output.length > OUTPUT_CAP) { task.output = task.output.slice(-OUTPUT_CAP); task.truncated = true; }
        fx.push({ kind: 'output', agent, taskId: task.id, text });
        break;
      }
      case 'tool.started':
        if (!TERMINAL.has(task.state)) { task.tool = { label: ev.label || 'tool', at: ev.at }; fx.push({ kind: 'tool', agent, taskId: task.id, label: task.tool.label, local: ev.local === true }); }
        break;
      case 'tool.ended':
        task.tool = null;
        break;
      case 'task.waiting':
        if (setState(store, task, 'waiting')) task.reason = ev.reason || 'waiting';
        break;
      case 'handoff':
        task.handoffFrom = ev.from || null;
        fx.push({ kind: 'handoff', agent, from: ev.fromAgent || null, taskId: task.id, fromTask: ev.from || null });
        break;
      case 'task.completed':
        if (setState(store, task, 'completed')) {
          Object.assign(task, { endedAt: ev.at, exit: ev.exit ?? null, commits: ev.commits ?? null, reason: ev.reason || '', tool: null });
          fx.push({ kind: 'return', agent, to: ev.to || null, taskId: task.id, label: task.label || task.id }, { kind: 'complete', agent, taskId: task.id });
        }
        break;
      case 'task.failed':
        if (setState(store, task, 'failed')) {
          Object.assign(task, { endedAt: ev.at, exit: ev.exit ?? null, commits: ev.commits ?? null, reason: ev.reason || 'failed', retryable: !!ev.retryable, tool: null });
          fx.push({ kind: 'return', agent, to: ev.to || null, taskId: task.id, label: task.label || task.id }, { kind: 'fail', agent, taskId: task.id, retryable: !!ev.retryable });
        }
        break;
      case 'task.retry':
        if (task.state === 'failed') {
          Object.assign(task, { state: 'assigned', attempt: task.attempt + 1, reason: '', endedAt: null, exit: null, retryable: false });
          if (agent) store.agents[agent] = task.id;
          fx.push({ kind: 'assign', agent, taskId: task.id, label: task.label || task.id, retry: true });
        } else store.stale++;
        break;
      case 'cancel.requested':
        if (setState(store, task, 'cancelling')) task.reason = ev.reason || 'cancellation requested';
        break;
      case 'cancel.confirmed':
        if (!TERMINAL.has(task.state)) Object.assign(task, { state: 'cancelled', endedAt: ev.at, reason: ev.reason || 'cancelled', tool: null });
        else store.stale++;
        break;
      case 'connection.lost':
        store.connection = { state: 'disconnected', at: ev.at, detail: ev.detail || '' };
        break;
      case 'connection.restored':
        store.connection = { state: 'connected', at: ev.at, detail: ev.detail || '' };
        break;
      default:
        break;
    }
    return { applied: true, effects: fx };
  }

  function applyAll(store, events) {
    const effects = [];
    let applied = 0;
    for (const ev of events || []) {
      const r = applyEvent(store, ev);
      if (r.applied) { applied++; effects.push(...r.effects); }
    }
    return { applied, effects };
  }

  /* ---------- live adapter: /api/runs snapshot -> events -------------------------------------- */

  // The dispatcher's status file is a level, not an edge: a short run can go
  // running -> done between polls. Every snapshot is replayed as a full ordered
  // sequence with stable ids, and dedupe absorbs the repeats.
  function snapshotEvents(snapshot) {
    const out = [];
    for (const run of (snapshot && snapshot.runs) || []) {
      if (!run || !run.id) continue;
      const tid = run.id;
      const base = { source: 'live', taskId: tid, agent: run.agent, project: run.project, label: run.worktree };
      out.push({ ...base, id: tid + ':assigned', type: 'task.assigned', at: run.started });
      if (run.state === 'running' || run.terminal) out.push({ ...base, id: tid + ':started', type: 'agent.started', at: run.started });
      const phase = run.log && run.log.phase;
      if (phase === 'setup' && !run.terminal) out.push({ ...base, id: tid + ':setup:start', type: 'tool.started', label: 'dependency setup', local: true, at: run.log.at || run.started });
      if (phase === 'agent' || run.terminal) out.push({ ...base, id: tid + ':setup:end', type: 'tool.ended', at: (run.log && run.log.at) || run.started });
      const end = { ...base, id: tid + ':end', at: run.finished || null, exit: run.exit, commits: run.commits };
      if (run.state === 'done') out.push({ ...end, type: 'task.completed', reason: `exit 0 · ${run.commits ?? 0} commit(s) ahead of ${run.base || 'base'}` });
      else if (run.state === 'failed') out.push({ ...end, type: 'task.failed', reason: `agent exited with code ${run.exit}` });
      else if (run.state === 'timeout') out.push({ ...end, type: 'task.failed', reason: `stopped by the dispatcher timeout (exit ${run.exit})` });
      else if (run.state === 'setup-failed') out.push({ ...end, type: 'task.failed', reason: 'dependency setup failed before the agent started' });
    }
    return out;
  }

  const outputEvent = (task, offset, text, partial = false) => ({
    source: 'live', id: `${task.id}:out:${offset}`, type: 'output', taskId: task.id, agent: task.agent, text, partial, at: null
  });

  /* ---------- live adapter: Orca orchestration snapshot -> events --------------------------- */

  // Orca task status (orchestration task-update): pending, ready, dispatched,
  // completed, failed, blocked; a cancel is `failed` with result `cancelled`.
  // Worker liveness: live | unverifiable | exited — unverifiable is absence of
  // proof, never failure, so it never changes the level. `memo` is owned by
  // the caller and survives polls; an edge is emitted only when a level changes.
  function orcaLevel(task, worker, gate) {
    const s = task.status;
    if (s === 'completed') return { level: 'completed', reason: task.result || '' };
    if (s === 'failed') return /cancel/i.test(task.result || '') ? { level: 'cancelled', reason: task.result } : { level: 'failed', reason: task.result || 'task reported failed' };
    if (s === 'blocked') return { level: 'waiting', reason: gate && gate.question ? 'decision gate: ' + gate.question : 'blocked by a decision gate' };
    if (s === 'pending' && task.deps.length) return { level: 'waiting', reason: 'waiting for ' + task.deps.join(', ') };
    if (s === 'dispatched') {
      if (!worker) return { level: 'assigned', reason: '' };
      if (worker.agentWait) return { level: 'waiting', reason: 'waiting for a human answer in the worker terminal' };
      if (worker.liveness === 'exited') return { level: 'waiting', reason: 'worker exited without settling; the coordinator decides next' };
      if (worker.liveness === 'live') return { level: 'running', reason: '' };
      return { level: 'assigned', reason: '' };
    }
    return { level: 'queued', reason: '' };
  }

  function orcaEvents(snap, memo) {
    const out = [];
    if (!snap || !snap.available || !snap.run) return out;
    memo.seq = memo.seq || 0;
    memo.levels = memo.levels || {};
    const runId = snap.run.id;
    out.push({ source: 'live', id: `orca:${runId}:run`, type: 'run.started', objective: snap.run.objective || '', at: snap.run.createdAt || null });
    const workers = {};
    for (const w of snap.workers || []) if (w.task && !workers[w.task]) workers[w.task] = w; // newest first
    const gates = {};
    for (const g of snap.gates || []) if (g.task && !/resolv|closed|answer/.test(g.status || '')) gates[g.task] = g;
    const type = { queued: 'task.queued', assigned: 'task.assigned', running: 'agent.started', waiting: 'task.waiting', completed: 'task.completed', failed: 'task.failed', cancelled: 'cancel.confirmed' };
    for (const t of snap.tasks || []) {
      const tid = `orca:${runId}:${t.id}`;
      const w = workers[t.id] || null;
      const { level, reason } = orcaLevel(t, w, gates[t.id]);
      const key = `${level}|${reason}|${w ? w.dispatch : ''}`;
      const prev = memo.levels[tid];
      if (prev === key) continue;
      memo.levels[tid] = key;
      const base = { source: 'live', taskId: tid, agent: w ? w.agent : null, label: t.title || t.id, dependsOn: t.deps, at: t.updatedAt || null };
      const n = ++memo.seq;
      if (prev && prev.startsWith('failed|') && level !== 'failed') out.push({ ...base, id: `${tid}:retry:${n}`, type: 'task.retry' });
      if (w && !prev) out.push({ ...base, id: `${tid}:assigned:${w.dispatch}`, type: 'task.assigned', at: w.startedAt || base.at });
      out.push({ ...base, id: `${tid}:${level}:${n}`, type: type[level], reason });
    }
    return out;
  }

  const orcaOutputEvent = (task, cursor, text) => ({
    source: 'live', id: `${task.id}:out:${cursor || 'start'}`, type: 'output', taskId: task.id, agent: task.agent, text, at: null
  });

  function summarize(store) {
    const counts = { queued: 0, assigned: 0, running: 0, waiting: 0, cancelling: 0, completed: 0, failed: 0, cancelled: 0 };
    for (const id of store.order) counts[store.tasks[id].state]++;
    const active = counts.assigned + counts.running + counts.waiting + counts.cancelling;
    return { counts, active, total: store.order.length };
  }

  function taskForAgent(store, agent, project) {
    const id = store.agents[agent];
    const task = id ? store.tasks[id] : null;
    if (!task) return null;
    if (project && task.project && task.project !== project) return null;
    return task;
  }

  function tasksForAgent(store, agent, project) {
    if (!store || !agent) return [];
    return store.order
      .map((id) => store.tasks[id])
      .filter((task) => task && task.agent === agent && (!project || !task.project || task.project === project));
  }

  // An agent panel follows its active runs, never its latest preview: a
  // completed task must not stop the working treatment while other runs are
  // live, and a completed preview beside live runs is labelled a recent
  // result. Rank: running first, then waiting/cancelling, then queued work,
  // then the most recent terminal task. Nothing here invents progress.
  const PRIMARY_RANK = { running: 0, waiting: 1, cancelling: 1, assigned: 2, queued: 2, failed: 3, completed: 4, cancelled: 5 };

  function agentRunSummary(store, agent, project) {
    const tasks = tasksForAgent(store, agent, project);
    const latest = taskForAgent(store, agent, project);
    const active = tasks.filter((task) => !TERMINAL.has(task.state));
    const rank = (task) => (PRIMARY_RANK[task.state] == null ? 6 : PRIMARY_RANK[task.state]);
    const primary = (active.length ? active : tasks).slice()
      .sort((a, b) => rank(a) - rank(b) || store.order.indexOf(b.id) - store.order.indexOf(a.id))[0] || null;
    const counts = { active: 0, waiting: 0 };
    for (const task of active) {
      if (task.state === 'waiting' || task.state === 'cancelling') counts.waiting++;
      else counts.active++;
    }
    return { tasks, active, latest, primary, counts };
  }

  // Truthful multi-run line, e.g. "2 active · 1 waiting". Empty unless the
  // agent holds more than one run; terminal history is never counted here.
  function agentSummaryText(summary) {
    if (!summary || !summary.tasks || summary.tasks.length < 2) return '';
    const bits = [];
    if (summary.counts.active) bits.push(`${summary.counts.active} active`);
    if (summary.counts.waiting) bits.push(`${summary.counts.waiting} waiting`);
    return bits.join(' · ');
  }

  // Relative wall-clock label for ISO timestamps from live runs. Anything
  // else (scripted simulator clocks, missing or invalid stamps) yields '',
  // and the caller shows no time rather than a fabricated one.
  function timeAgo(iso, now) {
    if (!iso || typeof iso !== 'string') return '';
    const then = Date.parse(iso);
    if (!Number.isFinite(then)) return '';
    const base = Number.isFinite(now) ? now : Date.now();
    const min = Math.floor(Math.max(0, base - then) / 60000);
    if (min < 1) return 'just now';
    if (min < 60) return `${min}m ago`;
    const hours = Math.floor(min / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.floor(hours / 24);
    if (days < 7) return `${days}d ago`;
    return new Date(then).toISOString().slice(0, 10);
  }

  // The latest real Hermes–JEV exchange in an event log, or null. Live
  // dispatchers report none, so callers must render a clean standby state.
  function latestCollabEvent(events) {
    if (!Array.isArray(events)) return null;
    for (let i = events.length - 1; i >= 0; i--) {
      const ev = events[i];
      if (ev && ev.type === 'collab') return ev;
    }
    return null;
  }

  /* ---------- simulation -------------------------------------------------------------------- */

  // Neutral demo identities: no real agent ids, providers or model names.
  // sim-e never receives a task: it demonstrates an idle panel beside working agents.
  const SIM_AGENTS = [
    { id: 'sim-a', label: 'Agent A', lane: 'backend', model: 'demo-model-a' },
    { id: 'sim-b', label: 'Agent B', lane: 'tests', model: 'demo-model-b' },
    { id: 'sim-c', label: 'Agent C', lane: 'docs', model: 'demo-model-c' },
    { id: 'sim-d', label: 'Agent D', lane: 'benchmark', model: 'demo-model-d' },
    { id: 'sim-e', label: 'Agent E', lane: 'standby', model: 'demo-model-e' }
  ];

  const lines = (...xs) => xs.map((x) => x + '\n').join('');

  function baseScript() {
    return [
      [0, 'run.started', { objective: 'Add per-key rate limiting to the public API, with tests and docs' }],
      [150, 'orchestrator.dispatch', { to: 'hermes', label: 'Objective → Hermes' }],
      [320, 'orchestrator.dispatch', { to: 'jev', label: 'Context → JEV' }],
      [700, 'collab', { from: 'hermes', label: 'routing check · 3 tasks, 3 agents' }],
      [1600, 'collab', { from: 'jev', label: 'accept · all routes within policy' }],
      [2300, 'task.assigned', { taskId: 'T1', agent: 'sim-a', label: 'Token-bucket middleware', category: 'implementation' }],
      [2500, 'task.assigned', { taskId: 'T2', agent: 'sim-b', label: 'Rate-limit tests', category: 'testing' }],
      [2700, 'task.assigned', { taskId: 'T3', agent: 'sim-c', label: 'Document the limits', dependsOn: ['T1'], category: 'documentation' }],
      [2900, 'task.waiting', { taskId: 'T3', reason: 'waiting for T1 — needs the middleware options' }],
      [3100, 'agent.started', { taskId: 'T1' }],
      [3300, 'agent.started', { taskId: 'T2' }],
      [3500, 'tool.started', { taskId: 'T1', label: 'read src/server.mjs' }],
      [3900, 'output', { taskId: 'T1', text: lines('Reading the request pipeline…', 'Found the router entry point.') }],
      [4300, 'tool.ended', { taskId: 'T1' }],
      [4500, 'output', { taskId: 'T2', text: lines('Planning 14 cases: burst, refill, per-key isolation.') }],
      [5100, 'output', { taskId: 'T1', text: lines('Added TokenBucket(capacity, refillPerSec).', 'Wired middleware before route dispatch.') }],
      [5600, 'tool.started', { taskId: 'T1', label: 'edit src/limit.mjs' }],
      [6300, 'tool.ended', { taskId: 'T1' }],
      [6500, 'output', { taskId: 'T2', text: lines('Wrote test/limit.test.mjs (14 cases).') }]
    ];
  }

  function happyTail() {
    return [
      [7000, 'tool.started', { taskId: 'T2', label: 'run npm test' }],
      [7900, 'output', { taskId: 'T2', text: lines('✔ 14/14 passing') }],
      [8000, 'tool.ended', { taskId: 'T2' }],
      [8200, 'output', { taskId: 'T1', text: lines('Middleware ready: options { capacity, refillPerSec, keyFn }.') }],
      [8400, 'task.completed', { taskId: 'T1', reason: 'middleware committed on the task branch' }],
      [8600, 'handoff', { taskId: 'T3', from: 'T1', fromAgent: 'sim-a' }],
      [8800, 'agent.started', { taskId: 'T3' }],
      [9000, 'task.completed', { taskId: 'T2', reason: '14/14 tests passing' }],
      [9400, 'output', { taskId: 'T3', text: lines('Documenting capacity, refillPerSec and keyFn…') }],
      [10600, 'output', { taskId: 'T3', text: lines('README: added a "Rate limits" section.') }],
      [11200, 'task.completed', { taskId: 'T3', reason: 'docs updated' }],
      [11900, 'run.ended', { state: 'completed' }]
    ];
  }

  function recoveryTail() {
    return [
      [6800, 'task.assigned', { taskId: 'T4', agent: 'sim-d', label: 'Optional load benchmark' }],
      [7000, 'tool.started', { taskId: 'T2', label: 'run npm test' }],
      [7100, 'agent.started', { taskId: 'T4' }],
      [7600, 'output', { taskId: 'T4', text: lines('Starting a 60 s load profile…') }],
      [7900, 'output', { taskId: 'T2', text: lines('✖ 2/14 failing: refill after idle, per-key isolation') }],
      [8000, 'task.failed', { taskId: 'T2', reason: 'tests failed: 2 of 14 (simulated)', retryable: true }],
      [8300, 'cancel.requested', { taskId: 'T4', reason: 'operator cancelled the optional benchmark' }],
      [8700, 'collab', { from: 'hermes', label: 'retry check · T2 after T1 lands' }],
      [9100, 'cancel.confirmed', { taskId: 'T4', reason: 'benchmark stopped; no changes kept' }],
      [9300, 'collab', { from: 'jev', label: 'accept · retry on the same agent' }],
      [9500, 'output', { taskId: 'T1', text: lines('Fixed the refill clock; buckets isolated by key.') }],
      [9800, 'task.completed', { taskId: 'T1', reason: 'middleware committed on the task branch' }],
      [10000, 'task.retry', { taskId: 'T2' }],
      [10000, 'handoff', { taskId: 'T3', from: 'T1', fromAgent: 'sim-a' }],
      [10200, 'agent.started', { taskId: 'T2' }],
      [10300, 'agent.started', { taskId: 'T3' }],
      [11000, 'output', { taskId: 'T2', text: lines('Re-running 14 cases against the fix…') }],
      [11300, 'output', { taskId: 'T3', text: lines('README: added a "Rate limits" section.') }],
      [12200, 'output', { taskId: 'T2', text: lines('✔ 14/14 passing') }],
      [12400, 'task.completed', { taskId: 'T2', reason: '14/14 tests passing on attempt 2' }],
      [12700, 'task.completed', { taskId: 'T3', reason: 'docs updated' }],
      [13400, 'run.ended', { state: 'completed' }]
    ];
  }

  function charactersScript() {
    return [
      [0, 'run.started', { objective: 'Demonstrate character poses, declared categories and transitions across the fleet' }],
      [150, 'orchestrator.dispatch', { to: 'hermes', label: 'Objective → Hermes' }],
      [320, 'orchestrator.dispatch', { to: 'jev', label: 'Context → JEV' }],
      [680, 'collab', { from: 'hermes', label: 'routing check · 4 tasks across implementation, testing, research, documentation' }],
      [1400, 'collab', { from: 'jev', label: 'accept · categories and lanes matched' }],
      [2000, 'task.assigned', { taskId: 'T1', agent: 'sim-a', label: 'Implement rate-limit middleware', category: 'implementation' }],
      [2200, 'task.assigned', { taskId: 'T2', agent: 'sim-b', label: 'Verify rate-limit edge cases', dependsOn: ['T1'], category: 'testing' }],
      [2400, 'task.assigned', { taskId: 'T3', agent: 'sim-c', label: 'Survey upstream token-bucket docs', category: 'research' }],
      [2600, 'task.assigned', { taskId: 'T4', agent: 'sim-d', label: 'Draft operator guide updates', category: 'documentation' }],
      [2800, 'task.waiting', { taskId: 'T2', reason: 'waiting for T1 middleware interface' }],
      [3000, 'agent.started', { taskId: 'T1' }],
      [3200, 'agent.started', { taskId: 'T3' }],
      [3400, 'agent.started', { taskId: 'T4' }],
      [3700, 'tool.started', { taskId: 'T1', label: 'edit src/limit.mjs' }],
      [4100, 'output', { taskId: 'T1', text: lines('Implementing TokenBucket middleware…') }],
      [4400, 'tool.started', { taskId: 'T3', label: 'search docs/rate-limits' }],
      [4800, 'output', { taskId: 'T3', text: lines('Comparing sliding window vs token bucket.') }],
      [5200, 'tool.ended', { taskId: 'T1' }],
      [5600, 'task.completed', { taskId: 'T1', reason: 'middleware committed and verified' }],
      [5800, 'handoff', { taskId: 'T2', from: 'T1', fromAgent: 'sim-a' }],
      [6000, 'agent.started', { taskId: 'T2' }],
      [6400, 'tool.started', { taskId: 'T2', label: 'run node --test' }],
      [7200, 'output', { taskId: 'T2', text: lines('✖ burst boundary test failed (exit 1)') }],
      [7500, 'task.failed', { taskId: 'T2', reason: '1 of 14 tests failed (simulated)', retryable: true }],
      [8000, 'output', { taskId: 'T4', text: lines('Updated GUIDE.md rate-limit section.') }],
      [8400, 'task.completed', { taskId: 'T4', reason: 'operator guide updated' }],
      [8800, 'output', { taskId: 'T3', text: lines('Continuing deep-dive benchmark analysis…') }]
    ];
  }

  function syntheticCharacterFleet(count = 60) {
    const n = Math.max(1, Math.min(200, Number(count) || 60));
    const cats = ['implementation', 'testing', 'research', 'review', 'documentation', 'integration'];
    const agents = [];
    const raw = [
      [0, 'run.started', { objective: `Synthetic ${n}-agent character load test (simulation only)` }],
      [100, 'orchestrator.dispatch', { to: 'hermes', label: 'Objective → Hermes' }],
      [200, 'orchestrator.dispatch', { to: 'jev', label: 'Context → JEV' }]
    ];
    for (let i = 0; i < n; i++) {
      const id = `sim-${String(i + 1).padStart(2, '0')}`;
      const cat = cats[i % cats.length];
      agents.push({ id, label: `Agent ${i + 1}`, lane: cat, model: `demo-model-${(i % 6) + 1}` });
      if (i % 10 === 9) continue; // 10% remain idle
      const tid = `S${i + 1}`;
      raw.push([300 + i * 10, 'task.assigned', { taskId: tid, agent: id, label: `Synthetic ${cat} #${i + 1}`, category: cat }]);
      if (i % 10 === 8) {
        raw.push([1000 + i * 10, 'task.waiting', { taskId: tid, reason: 'waiting for upstream dependency' }]);
      } else {
        raw.push([1000 + i * 10, 'agent.started', { taskId: tid }]);
        if (i % 3 === 0) raw.push([1600 + i * 10, 'tool.started', { taskId: tid, label: `tool-${cat}` }]);
      }
    }
    const events = raw.map(([t, type, data], idx) => ({
      ...data,
      source: 'simulation',
      id: `sim:synthetic:${idx}`,
      type,
      at: t,
      agent: data.agent || null
    }));
    return {
      id: 'synthetic-60',
      title: `Synthetic ${n}-agent fleet`,
      agents,
      events,
      duration: events.length ? events[events.length - 1].at : 0
    };
  }

  // Atomic handoff demo: two concurrent tasks are dispatched together, both
  // workers receive and process them, then one result returns to Hermes while
  // the other goes to Reviewer — with an agent-to-agent handoff mid-flight.
  function atomicDuoScript() {
    return [
      [0, 'run.started', { objective: 'Atomic handoff demo: two concurrent tasks, split results' }],
      [150, 'orchestrator.dispatch', { to: 'hermes', label: 'Objective → Hermes' }],
      [320, 'orchestrator.dispatch', { to: 'jev', label: 'Context → JEV' }],
      [700, 'collab', { from: 'hermes', label: 'routing check · 2 tasks, 2 agents' }],
      [1400, 'collab', { from: 'jev', label: 'accept · routes within policy' }],
      [2000, 'task.assigned', { taskId: 'T1', agent: 'sim-a', label: 'Token-bucket middleware', category: 'implementation' }],
      [2150, 'task.assigned', { taskId: 'T2', agent: 'sim-b', label: 'Rate-limit tests', category: 'testing' }],
      [2600, 'agent.started', { taskId: 'T1' }],
      [2750, 'agent.started', { taskId: 'T2' }],
      [3400, 'output', { taskId: 'T1', text: lines('Added TokenBucket(capacity, refillPerSec).') }],
      [3600, 'output', { taskId: 'T2', text: lines('Planning 14 cases: burst, refill, per-key isolation.') }],
      [4600, 'handoff', { taskId: 'T2', from: 'T1', fromAgent: 'sim-a' }],
      [6200, 'output', { taskId: 'T2', text: lines('Wrote test/limit.test.mjs (14 cases).') }],
      [6800, 'task.completed', { taskId: 'T1', reason: 'middleware committed on the task branch', to: 'hermes' }],
      [7400, 'task.completed', { taskId: 'T2', reason: '14/14 tests passing', to: 'reviewer' }],
      [8000, 'run.ended', { state: 'completed' }]
    ];
  }

  const SCENARIOS = {
    standard: { id: 'standard', title: 'Parallel feature run', agents: [SIM_AGENTS[0], SIM_AGENTS[1], SIM_AGENTS[2], SIM_AGENTS[4]], script: () => baseScript().concat(happyTail()) },
    recovery: { id: 'recovery', title: 'Failure, retry and cancellation', agents: SIM_AGENTS, script: () => baseScript().concat(recoveryTail()) },
    characters: { id: 'characters', title: 'Character demo', agents: SIM_AGENTS, script: () => charactersScript() },
    'atomic-duo': { id: 'atomic-duo', title: 'Atomic handoff demo', agents: [SIM_AGENTS[0], SIM_AGENTS[1], SIM_AGENTS[4]], script: () => atomicDuoScript() }
  };

  function createSimulation(id) {
    const scenario = SCENARIOS[id] || SCENARIOS.standard;
    const agentOf = {};
    const events = scenario.script()
      .map(([t, type, data], i) => ({ t, i, type, data }))
      .sort((a, b) => a.t - b.t || a.i - b.i)
      .map(({ t, i, type, data }) => {
        if (data.agent) agentOf[data.taskId] = data.agent;
        return { ...data, source: 'simulation', id: `sim:${scenario.id}:${i}`, type, at: t, agent: data.agent || agentOf[data.taskId] };
      });
    return { id: scenario.id, title: scenario.title, agents: scenario.agents, events, duration: events.length ? events[events.length - 1].at : 0 };
  }

  const createClock = () => ({ t: 0, cursor: 0, playing: false, speed: 1 });

  // Advance the virtual clock by real milliseconds and return the scripted
  // events now due. Deterministic: the same deltas always yield the same events.
  function stepClock(clock, sim, realMs) {
    if (!clock.playing) return { clock, events: [] };
    const t = Math.min(sim.duration, clock.t + Math.max(0, realMs) * clock.speed);
    const events = [];
    let cursor = clock.cursor;
    while (cursor < sim.events.length && sim.events[cursor].at <= t) events.push(sim.events[cursor++]);
    const done = cursor >= sim.events.length;
    return { clock: { ...clock, t, cursor, playing: done ? false : clock.playing }, events };
  }

  const api = {
    RANK, TERMINAL, LABELS, TONES, OUTPUT_CAP, SCENARIOS, SIM_AGENTS,
    createStore, applyEvent, applyAll, snapshotEvents, outputEvent, orcaLevel, orcaEvents, orcaOutputEvent, summarize, taskForAgent,
    tasksForAgent, agentRunSummary, agentSummaryText, timeAgo, latestCollabEvent,
    createSimulation, createClock, stepClock, syntheticCharacterFleet
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.EXEC_MODEL = api;
})(typeof window !== 'undefined' ? window : globalThis);
