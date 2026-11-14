import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LIFECYCLE, SCHEMA_VERSION, normalizeDispatchTask, normalizeDispatchSnapshot, normalizeOrcaSnapshot,
  mergeAttemptHistory, countsFromTasks, deriveAgentStates, reviewFromTasks, createLiveFeed
} from '../src/live-state.mjs';

const run = (over = {}) => ({
  id: 'proj/agent-pi-fix@2026-01-01T10:00:00+07:00',
  project: 'proj', worktree: 'agent-pi-fix', agent: 'pi', state: 'running', base: 'main',
  started: '2026-01-01T10:00:00+07:00', finished: null, exit: null, commits: null,
  terminal: false, log: { phase: 'agent', at: '2026-01-01T10:00:01+07:00', bytes: 120, mtime: '2026-01-01T10:01:00+07:00' },
  ...over
});

const availability = (over = {}) => ({
  id: 'pi', availability: 'ready', readiness: 'ready', dispatchable: true, model: 'model', lane: 'tests', source: 'machine scan', ...over
});

test('dispatch lifecycle distinguishes requested, running, returned and accepted', () => {
  const queued = normalizeDispatchTask(run({ state: 'queued', started: null, log: null }));
  assert.equal(queued.lifecycle, 'queued');
  assert.equal(queued.state, 'queued');

  const assigned = normalizeDispatchTask(run({ state: 'assigned', log: null }));
  assert.equal(assigned.lifecycle, 'dispatching');
  assert.equal(assigned.state, 'assigned');
  assert.notEqual(assigned.lifecycle, 'running');

  const setup = normalizeDispatchTask(run({ state: 'setup', log: { phase: 'setup', bytes: 12 } }));
  assert.equal(setup.lifecycle, 'dispatching');
  assert.equal(setup.tool.label, 'dependency setup');

  const running = normalizeDispatchTask(run({ state: 'running' }));
  assert.equal(running.lifecycle, 'running');
  assert.equal(running.state, 'running');

  const done = normalizeDispatchTask(run({ state: 'done', terminal: true, exit: 0, commits: 2, finished: '2026-01-01T10:05:00+07:00' }));
  assert.equal(done.lifecycle, 'completed');
  assert.equal(done.accepted, false);
  assert.equal(done.verification, 'pending');
  assert.match(done.reason, /not yet reviewed/);

  const unknown = normalizeDispatchTask(run({ state: 'mystery' }));
  assert.equal(unknown.lifecycle, 'unknown');
  assert.notEqual(unknown.lifecycle, 'queued');
});

test('timeout and setup failure are failures; cancellation is its own terminal state', () => {
  assert.equal(normalizeDispatchTask(run({ state: 'timeout', terminal: true, exit: 124 })).lifecycle, 'failed');
  assert.equal(normalizeDispatchTask(run({ state: 'setup-failed', terminal: true })).lifecycle, 'failed');
  assert.equal(normalizeDispatchTask(run({ state: 'failed', terminal: true, exit: 2, result: 'cancelled by operator' })).lifecycle, 'cancelled');
});

test('Orca maps pending/ready/dispatched without inventing running or acceptance', () => {
  const snap = (status, extra = {}) => ({
    available: true,
    run: { id: 'run-1', objective: 'test' },
    tasks: [{ id: 'T1', status, title: 'Task one', deps: [], result: extra.result || null, updatedAt: '2026-01-01T10:00:00Z' }],
    workers: extra.workers || [],
    gates: extra.gates || [],
    runs: []
  });
  const pending = normalizeOrcaSnapshot(snap('pending'));
  assert.equal(pending.tasks[0].lifecycle, 'queued');
  assert.equal(pending.tasks[0].accepted, false);

  const ready = normalizeOrcaSnapshot(snap('ready'));
  assert.equal(ready.tasks[0].lifecycle, 'verifying_assignment');

  const requested = normalizeOrcaSnapshot(snap('dispatched'));
  assert.equal(requested.tasks[0].lifecycle, 'dispatching');
  assert.notEqual(requested.tasks[0].lifecycle, 'running');
  assert.match(requested.tasks[0].reason, /no worker/);

  const live = normalizeOrcaSnapshot(snap('dispatched', { workers: [{ dispatch: 'D1', task: 'T1', agent: 'pi', liveness: 'live', startedAt: '2026-01-01T10:00:01Z' }] }));
  assert.equal(live.tasks[0].lifecycle, 'running');
  assert.equal(live.tasks[0].attemptId, 'orca:run-1:T1@D1');

  const unverifiable = normalizeOrcaSnapshot(snap('dispatched', { workers: [{ dispatch: 'D1', task: 'T1', agent: 'pi', liveness: 'unverifiable' }] }));
  assert.equal(unverifiable.tasks[0].lifecycle, 'dispatching');
  assert.equal(unverifiable.tasks[0].uncertain, true);

  const done = normalizeOrcaSnapshot(snap('completed'));
  assert.equal(done.tasks[0].lifecycle, 'completed');
  assert.equal(done.tasks[0].accepted, false);
  assert.equal(done.tasks[0].verification, 'pending');

  const failed = normalizeOrcaSnapshot(snap('failed', { result: 'exit 1' }));
  assert.equal(failed.tasks[0].lifecycle, 'failed');
  assert.equal(failed.tasks[0].review.state, 'awaiting_orchestrator');

  const gate = normalizeOrcaSnapshot(snap('blocked', { gates: [{ id: 'G1', task: 'T1', status: 'open', question: 'Approve the migration?' }] }));
  assert.equal(gate.tasks[0].lifecycle, 'awaiting_human');
  assert.match(gate.tasks[0].reason, /decision gate/);
});

test('counts always derive from the same records as the task views', () => {
  const tasks = [
    normalizeDispatchTask(run({ id: 'p/a@1', agent: 'pi', state: 'running', project: 'p' })),
    normalizeDispatchTask(run({ id: 'p/b@1', agent: 'codex', state: 'done', terminal: true, exit: 0, project: 'other' })),
    normalizeDispatchTask(run({ id: 'p/c@1', agent: 'codex', state: 'running', project: 'p' }))
  ];
  const counts = countsFromTasks(tasks, { project: 'p' });
  assert.equal(counts.fleet.total, 3);
  assert.equal(counts.scope.total, 2);
  assert.equal(counts.scope.running, 2);
  assert.equal(counts.fleet.completed, 1);
  assert.equal(Object.values(counts.scope.byLifecycle).reduce((a, b) => a + b, 0), counts.scope.total);
  assert.equal(counts.fleet.accepted, 0);
});

test('agent availability, execution and connectivity are separate; a past failure is history', () => {
  const tasks = [
    normalizeDispatchTask(run({ id: 'p/fail@1', agent: 'pi', state: 'failed', terminal: true, exit: 2, finished: '2026-01-01T10:05:00+07:00' }))
  ];
  const agents = deriveAgentStates(tasks, [availability()], { connection: 'connected' });
  const pi = agents.find((a) => a.id === 'pi');
  assert.equal(pi.availability, 'ready');
  assert.equal(pi.execution, 'idle');
  assert.equal(pi.health, 'ok');
  assert.equal(pi.historicalFailure.taskId, 'p/fail@1');

  const offline = deriveAgentStates(tasks, [availability()], { connection: 'disconnected' });
  assert.equal(offline.find((a) => a.id === 'pi').execution, 'unknown');
  assert.equal(offline.find((a) => a.id === 'pi').executionKnown, false);
});

test('attempt history is preserved and a replaced attempt gets a new id', () => {
  const first = normalizeOrcaSnapshot({
    available: true, run: { id: 'run-1' }, runs: [],
    tasks: [{ id: 'T1', status: 'failed', title: 't', deps: [], updatedAt: '2026-01-01T10:00:00Z' }],
    workers: [{ dispatch: 'D1', task: 'T1', agent: 'pi', liveness: 'exited', startedAt: '2026-01-01T09:59:00Z' }],
    gates: []
  }).tasks;
  const second = normalizeOrcaSnapshot({
    available: true, run: { id: 'run-1' }, runs: [],
    tasks: [{ id: 'T1', status: 'dispatched', title: 't', deps: [], updatedAt: '2026-01-01T10:10:00Z' }],
    workers: [{ dispatch: 'D2', task: 'T1', agent: 'codex', liveness: 'live', startedAt: '2026-01-01T10:10:00Z' }],
    gates: []
  }).tasks;
  const merged = mergeAttemptHistory(first, second);
  assert.equal(merged[0].attempt, 2);
  assert.equal(merged[0].attemptId, 'orca:run-1:T1@D2');
  assert.equal(merged[0].attempts.length, 1);
  assert.equal(merged[0].attempts[0].id, 'orca:run-1:T1@D1');
  assert.equal(merged[0].agent, 'codex');
});

test('review gate is derived from task records and never claims acceptance', () => {
  const tasks = [
    normalizeOrcaSnapshot({ available: true, run: { id: 'r' }, runs: [], tasks: [{ id: 'T1', status: 'completed', title: 'a', deps: [], updatedAt: '2026-01-01T10:00:00Z' }], workers: [], gates: [] }).tasks[0],
    normalizeOrcaSnapshot({ available: true, run: { id: 'r' }, runs: [], tasks: [{ id: 'T2', status: 'failed', title: 'b', deps: [], updatedAt: '2026-01-01T10:00:00Z', result: 'exit 1' }], workers: [], gates: [] }).tasks[0]
  ];
  const review = reviewFromTasks(tasks);
  assert.equal(review.awaitingReview, 1);
  assert.equal(review.awaitingOrchestrator, 1);
  assert.equal(review.accepted, 0);
  assert.equal(review.pending, 2);
});

test('feed emits ordered snapshots/patches, ignores no-op reads, and never replays a snapshot as animation', async () => {
  let state = [
    normalizeDispatchTask(run({ id: 'p/a@1', state: 'queued', started: null, log: null }))
  ];
  let fail = false;
  const feed = createLiveFeed({
    source: 'dispatch',
    collect: async () => {
      if (fail) throw new Error('source unavailable');
      return { tasks: state, availability: [availability()] };
    },
    pollMs: 60_000
  });
  const messages = [];
  feed.subscribe((message) => messages.push(message));
  const first = await feed.ready();
  assert.equal(first.kind, 'snapshot');
  assert.equal(first.seq, 1);
  assert.equal(feed.connection.state, 'connected');

  state = [normalizeDispatchTask(run({ id: 'p/a@1', state: 'running' }))];
  await feed.refresh();
  assert.equal(messages.filter((m) => m.type === 'patch').length, 1);
  const patch = messages.find((m) => m.type === 'patch');
  assert.equal(patch.seq, 2);
  assert.equal(patch.tasks[0].lifecycle, 'running');

  await feed.refresh(); // same levels: no new sequence number
  assert.equal(feed.seq, 2);

  fail = true;
  await feed.refresh();
  fail = true;
  await feed.refresh();
  await feed.refresh();
  const conn = messages.filter((m) => m.type === 'connection').pop();
  assert.equal(conn.connection.state, 'disconnected');
  assert.equal(feed.snapshot().stale, true);
  // Last known tasks are retained while disconnected.
  assert.equal(feed.snapshot().tasks[0].lifecycle, 'running');

  fail = false;
  state = [normalizeDispatchTask(run({ id: 'p/a@1', state: 'done', terminal: true, exit: 0 }))];
  await feed.refresh();
  const recovered = messages.filter((m) => m.type === 'snapshot').pop();
  assert.equal(recovered.reason, 'reconnected');
  assert.equal(recovered.snapshot.connection.state, 'connected');
  assert.equal(recovered.snapshot.tasks[0].lifecycle, 'completed');
  assert.equal(recovered.snapshot.seq > 2, true);
  // The reconnect snapshot is a replacement, not a backlog of patches.
  assert.equal(feed.patchesAfter(2, feed.bootId), null);
  assert.equal(feed.snapshot().seq, recovered.snapshot.seq);
});

test('coordination changes are part of the same ordered feed', async () => {
  let coordination = { observed: false, hermes: { observed: false, stateLabel: 'Not observed' }, jev: { observed: false, stateLabel: 'Not observed' }, recent: [] };
  const feed = createLiveFeed({
    source: 'dispatch',
    collect: async () => ({ tasks: [normalizeDispatchTask(run({ state: 'running' }))], availability: [availability()], coordination }),
    pollMs: 60_000
  });
  const messages = [];
  feed.subscribe((message) => messages.push(message));
  const snapshot = await feed.ready();
  assert.equal(snapshot.coordination.observed, false);
  assert.equal(feed.snapshot().coordination.observed, false);

  coordination = {
    observed: true,
    hermes: { observed: true, stateLabel: 'Awaiting Hermes acknowledgment' },
    jev: { observed: false, stateLabel: 'Not observed' },
    recent: [{ id: 'c1', type: 'objective.submitted', project: 'p', at: '2026-01-01T10:00:00Z' }]
  };
  await feed.refresh();
  const patch = messages.find((message) => message.type === 'patch');
  assert.ok(patch, 'a coordination-only change emits a patch');
  assert.equal(patch.coordination.observed, true);
  assert.equal(patch.coordination.recent[0].id, 'c1');
  assert.equal(feed.snapshot().coordination.recent[0].id, 'c1');
  feed.stop();
});

test('feed heartbeat carries connectivity and revision but never advances state', async () => {
  const feed = createLiveFeed({
    source: 'dispatch',
    collect: async () => ({ tasks: [normalizeDispatchTask(run({ state: 'running' }))], availability: [availability()] }),
    pollMs: 60_000
  });
  await feed.ready();
  const before = feed.snapshot();
  const beat = feed.heartbeatMessage();
  assert.equal(beat.type, 'heartbeat');
  assert.equal(beat.revision, before.revision);
  assert.equal(beat.connection.state, 'connected');
  assert.equal(feed.seq, before.seq);
  feed.stop();
});

test('schema and lifecycle vocabulary are stable and complete', () => {
  assert.equal(SCHEMA_VERSION, 1);
  for (const key of ['queued', 'verifying_assignment', 'dispatching', 'running', 'waiting', 'blocked', 'verifying', 'awaiting_review', 'awaiting_orchestrator', 'awaiting_human', 'completed', 'failed', 'cancelled']) {
    assert.ok(LIFECYCLE[key], `missing lifecycle ${key}`);
  }
  assert.equal(LIFECYCLE.running.panel, 'running');
  assert.equal(LIFECYCLE.awaiting_review.panel, 'waiting');
  assert.equal(LIFECYCLE.completed.panel, 'completed');
  const typed = normalizeDispatchTask(run({ taskType: 'ui' }));
  assert.equal(typed.taskType, 'ui');
  assert.equal(typed.category, 'implementation');
  assert.equal(typed.categorySource, 'brief');
});
