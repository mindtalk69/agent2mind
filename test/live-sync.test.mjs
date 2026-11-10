import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/live-store.js';
import {
  createLiveFeed, normalizeDispatchSnapshot, normalizeOrcaSnapshot, countsFromTasks, reviewFromTasks
} from '../src/live-state.mjs';

const LS = globalThis.LIVE_STATE;
const AT = '2026-01-01T10:00:00.000Z';

const run = (over = {}) => ({
  id: 'demo/agent-codex@2026-01-01T10:00:00+07:00',
  project: 'demo', worktree: 'agent-codex', agent: 'codex', state: 'queued', base: 'main',
  started: '2026-01-01T10:00:00+07:00', finished: null, exit: null, commits: null,
  terminal: false, log: { phase: null, at: null, bytes: 0, mtime: null }, ...over
});

const agents = [{ id: 'codex', availability: 'ready', readiness: 'ready', dispatchable: true, model: 'gpt', source: 'machine scan' }];

function collector(rawRef) {
  return async () => ({ tasks: normalizeDispatchSnapshot({ runs: rawRef.runs }), availability: agents, gates: [] });
}

async function settle(feed, store) {
  // The first read is the authoritative snapshot; later reads are ordered
  // patches. This mimics the browser's SSE/poll reader without wall-clock
  // timers.
  if (!store.bootId && feed.initialized) {
    LS.applySnapshot(store, feed.snapshot());
    feed.__applied = (feed.__messages || []).length;
    return [];
  }
  const messages = feed.__messages || [];
  const from = feed.__applied || 0;
  const effects = [];
  for (const message of messages.slice(from)) {
    const result = LS.applyServerMessage(store, message);
    if (result && result.effects) effects.push(...result.effects);
    if (result && result.needsResync) throw new Error('unexpected resync');
  }
  feed.__applied = messages.length;
  return effects;
}

function wire(feed) {
  feed.__messages = [];
  feed.__applied = 0;
  feed.subscribe((message) => feed.__messages.push(message));
}

function assertCountsAgree(store, project) {
  const scope = project ? LS.scopeTasks(store, { project }) : LS.scopeTasks(store, {});
  const counts = LS.countsFor(store, { project });
  assert.equal(counts.scope.total, scope.length);
  assert.equal(Object.values(counts.scope.byLifecycle).reduce((a, b) => a + b, 0), scope.length);
  const summary = LS.orchestratorSummary(store, { project });
  assert.equal(summary.scope.total, scope.length);
  const review = LS.reviewGate(store, { project });
  assert.equal(review.pending, summary.review.pending);
}

test('end to end: queued → verification → dispatch → running → verification → review → completed', async () => {
  const raw = { runs: [run()] };
  const feed = createLiveFeed({ source: 'dispatch', collect: collector(raw), pollMs: 60_000 });
  wire(feed);
  await feed.ready();
  const store = LS.createStore('live');
  await settle(feed, store);
  assert.equal(store.tasks[run().id].lifecycle, 'queued');

  const steps = [
    ['assignment', 'verifying_assignment', 'queued', false],
    ['assigned', 'dispatching', 'assigned', false],
    ['running', 'running', 'running', true],
    ['waiting', 'waiting', 'waiting', false],
    ['verifying', 'verifying', 'waiting', false],
    ['review', 'awaiting_review', 'waiting', false],
    ['done', 'completed', 'completed', true]
  ];
  let sawRunningEffect = false;
  for (const [rawState, lifecycle, panelState, terminal] of steps) {
    raw.runs = [run({ state: rawState, terminal, exit: terminal ? 0 : null, commits: terminal ? 1 : null, finished: terminal ? AT : null })];
    await feed.refresh();
    const effects = await settle(feed, store);
    const task = store.tasks[run().id];
    assert.equal(task.lifecycle, lifecycle, rawState);
    assert.equal(task.state, panelState, rawState);
    assertCountsAgree(store, 'demo');
    if (lifecycle === 'running') {
      sawRunningEffect = true;
      assert.ok(effects.some((fx) => fx.kind === 'assign'), 'confirmed running starts the working animation');
    }
    if (lifecycle === 'dispatching') assert.ok(!effects.some((fx) => fx.kind === 'assign'), 'a dispatch request does not animate work');
    if (lifecycle === 'completed') {
      assert.ok(!LS.isActive(task));
      assert.equal(task.accepted, false);
      assert.equal(task.verification, 'pending');
      assert.equal(LS.reviewGate(store, { project: 'demo' }).awaitingReview, 1);
    }
  }
  assert.equal(sawRunningEffect, true);
});

test('end to end: failure → Orchestrator decision → replacement attempt', async () => {
  const task = { id: 'T1', status: 'failed', title: 'Migrate schema', deps: [], updatedAt: AT, result: 'exit 1' };
  let snap = {
    available: true, run: { id: 'run-1', objective: 'demo' }, runs: [ { id: 'run-1' } ],
    tasks: [task], workers: [{ dispatch: 'D1', task: 'T1', agent: 'pi', liveness: 'exited', startedAt: AT }], gates: []
  };
  const feed = createLiveFeed({
    source: 'orca', scopeKind: 'run', pollMs: 60_000,
    collect: async () => {
      const normalized = normalizeOrcaSnapshot(snap);
      return { tasks: normalized.tasks, gates: normalized.gates, scopeKind: 'run', runId: normalized.runId };
    }
  });
  wire(feed);
  await feed.ready();
  const store = LS.createStore('live');
  await settle(feed, store);
  const failed = store.tasks['orca:run-1:T1'];
  assert.equal(failed.lifecycle, 'failed');
  assert.equal(failed.review.state, 'awaiting_orchestrator');
  assert.equal(LS.reviewGate(store).awaitingOrchestrator, 1);
  assert.equal(LS.countsFor(store).scope.failed, 1);

  snap = {
    available: true, run: { id: 'run-1', objective: 'demo' }, runs: [ { id: 'run-1' } ],
    tasks: [{ id: 'T1', status: 'dispatched', title: 'Migrate schema', deps: [], updatedAt: '2026-01-01T10:10:00Z' }],
    workers: [{ dispatch: 'D2', task: 'T1', agent: 'codex', liveness: 'live', startedAt: '2026-01-01T10:10:00Z' }], gates: []
  };
  await feed.refresh();
  await settle(feed, store);
  const replacement = store.tasks['orca:run-1:T1'];
  assert.equal(replacement.lifecycle, 'running');
  assert.equal(replacement.attempt, 2);
  assert.equal(replacement.attemptId, 'orca:run-1:T1@D2');
  assert.equal(replacement.attempts.length, 1);
  assert.equal(replacement.attempts[0].id, 'orca:run-1:T1@D1');
  assert.equal(replacement.attempts[0].lifecycle, 'failed');
  assertCountsAgree(store, null);
});

test('end to end: human decision gate and confirmed cancellation are distinct', async () => {
  let snap = {
    available: true, run: { id: 'run-2' }, runs: [],
    tasks: [{ id: 'T1', status: 'blocked', title: 'Delete old data', deps: [], updatedAt: AT }],
    workers: [], gates: [{ id: 'G1', task: 'T1', status: 'open', question: 'Approve deleting the old table?' }]
  };
  const feed = createLiveFeed({
    source: 'orca', scopeKind: 'run', pollMs: 60_000,
    collect: async () => {
      const normalized = normalizeOrcaSnapshot(snap);
      return { tasks: normalized.tasks, gates: normalized.gates, scopeKind: 'run', runId: normalized.runId };
    }
  });
  wire(feed);
  await feed.ready();
  const store = LS.createStore('live');
  await settle(feed, store);
  assert.equal(store.tasks['orca:run-2:T1'].lifecycle, 'awaiting_human');
  assert.equal(LS.reviewGate(store).awaitingHuman, 1);

  // A dispatcher-level cancellation request is not a confirmed cancellation.
  snap = {
    available: true, run: { id: 'run-2' }, runs: [],
    tasks: [{ id: 'T2', status: 'pending', title: 'Optional benchmark', deps: [], updatedAt: AT }],
    workers: [], gates: []
  };
  await feed.refresh();
  await settle(feed, store);
  const queued = store.tasks['orca:run-2:T2'];
  assert.equal(queued.lifecycle, 'queued');
  assert.equal(queued.accepted, false);

  snap = {
    available: true, run: { id: 'run-2' }, runs: [],
    tasks: [{ id: 'T2', status: 'failed', title: 'Optional benchmark', deps: [], updatedAt: AT, result: 'cancelled by operator' }],
    workers: [], gates: []
  };
  await feed.refresh();
  await settle(feed, store);
  assert.equal(store.tasks['orca:run-2:T2'].lifecycle, 'cancelled');
  assert.equal(store.tasks['orca:run-2:T2'].review.state, 'none');
});

test('multiple concurrent tasks on one agent keep separate records and counts', async () => {
  const raw = { runs: [
    run({ id: 'demo/a@1', worktree: 'a', state: 'running' }),
    run({ id: 'demo/b@1', worktree: 'b', state: 'running' }),
    run({ id: 'demo/c@1', worktree: 'c', state: 'done', terminal: true, exit: 0, project: 'other' })
  ] };
  const feed = createLiveFeed({ source: 'dispatch', collect: collector(raw), pollMs: 60_000 });
  wire(feed);
  await feed.ready();
  const store = LS.createStore('live');
  await settle(feed, store);
  const summary = LS.agentSummary(store, 'codex', 'demo');
  assert.equal(summary.active.length, 2);
  assert.equal(summary.counts.active, 2);
  assert.equal(new Set(summary.active.map((t) => t.id)).size, 2);
  const counts = LS.countsFor(store, { project: 'demo' });
  assert.equal(counts.scope.running, 2);
  assert.equal(counts.fleet.total, 3);
  assertCountsAgree(store, 'demo');
});

test('historical result sits beside active work without stealing the panel', async () => {
  const old = normalizeDispatchSnapshot({ runs: [run({ id: 'demo/old@1', worktree: 'old', state: 'done', terminal: true, exit: 0, started: '2026-01-01T08:00:00Z', assignedAt: '2026-01-01T08:00:00Z', finished: '2026-01-01T08:01:00Z' })] })[0];
  const active = normalizeDispatchSnapshot({ runs: [run({ id: 'demo/new@1', worktree: 'new', state: 'running' })], })[0];
  const feed = createLiveFeed({ source: 'dispatch', collect: async () => ({ tasks: [old, active], availability: agents }), pollMs: 60_000 });
  wire(feed);
  await feed.ready();
  const store = LS.createStore('live');
  await settle(feed, store);
  const summary = LS.agentSummary(store, 'codex', 'demo');
  assert.equal(summary.primary.id, 'demo/new@1');
  assert.equal(summary.latest.id, 'demo/new@1');
  assert.equal(summary.tasks.length, 2);
  assert.ok(summary.tasks.some((t) => t.lifecycle === 'completed'));
});

test('reconnect replaces state without replaying animation; counts stay consistent', async () => {
  let fail = false;
  let raw = { runs: [run({ state: 'running' })] };
  const feed = createLiveFeed({
    source: 'dispatch',
    pollMs: 60_000,
    collect: async () => {
      if (fail) throw new Error('source unavailable');
      return { tasks: normalizeDispatchSnapshot({ runs: raw.runs }), availability: agents };
    }
  });
  wire(feed);
  await feed.ready();
  const store = LS.createStore('live');
  await settle(feed, store);
  fail = true;
  await feed.refresh();
  await feed.refresh();
  await feed.refresh();
  await settle(feed, store);
  assert.equal(store.connection.state, 'disconnected');
  assert.equal(store.tasks[run().id].lifecycle, 'running');
  assert.equal(LS.agentStates(store).codex.execution, 'unknown');

  fail = false;
  raw = { runs: [run({ state: 'done', terminal: true, exit: 0, finished: AT })] };
  await feed.refresh();
  const effects = await settle(feed, store);
  assert.equal(store.connection.state, 'connected');
  assert.equal(store.tasks[run().id].lifecycle, 'completed');
  assert.deepEqual(effects, []);
  assertCountsAgree(store, 'demo');
});

test('project switch keeps a stable record set; fleet counts are separate', async () => {
  const raw = { runs: [
    run({ id: 'demo/a@1', project: 'demo', state: 'running' }),
    run({ id: 'other/b@1', project: 'other', worktree: 'b', state: 'running' })
  ] };
  const feed = createLiveFeed({ source: 'dispatch', collect: collector(raw), pollMs: 60_000 });
  wire(feed);
  await feed.ready();
  const store = LS.createStore('live');
  await settle(feed, store);
  const demo = LS.countsFor(store, { project: 'demo' });
  const other = LS.countsFor(store, { project: 'other' });
  assert.equal(demo.scope.total, 1);
  assert.equal(other.scope.total, 1);
  assert.equal(demo.fleet.total, other.fleet.total);
  assert.equal(store.tasks['demo/a@1'].id, 'demo/a@1');
  assert.equal(LS.agentSummary(store, 'codex', 'demo').primary.id, 'demo/a@1');
  assert.equal(LS.agentSummary(store, 'codex', 'other').primary.id, 'other/b@1');
});

test('backend count helpers and frontend count selectors agree on the same records', () => {
  const tasks = normalizeDispatchSnapshot({ runs: [
    run({ id: 'demo/a@1', state: 'running' }),
    run({ id: 'demo/b@1', worktree: 'b', state: 'failed', terminal: true, exit: 2 }),
    run({ id: 'other/c@1', project: 'other', worktree: 'c', state: 'done', terminal: true, exit: 0 })
  ] });
  const backend = countsFromTasks(tasks, { project: 'demo' });
  const frontend = LS.countsFor(LS.createStore('live'), { project: 'demo' });
  assert.equal(frontend.scope.total, 0);
  const store = LS.createStore('live');
  LS.applySnapshot(store, {
    source: 'live', bootId: 'b', revision: 1, seq: 1, generatedAt: AT, lastSyncAt: AT,
    connection: { state: 'connected' }, tasks, agents, scope: { scopeKind: 'project', project: 'demo' }
  });
  const live = LS.countsFor(store, { project: 'demo' });
  for (const key of ['total', 'active', 'running', 'failed', 'completed', 'accepted']) {
    assert.equal(live.scope[key], backend.scope[key], key);
    assert.equal(live.fleet[key], backend.fleet[key], key);
  }
  assert.equal(reviewFromTasks(tasks).pending, LS.reviewGate(store).pending);
});
