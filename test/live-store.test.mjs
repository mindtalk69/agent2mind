import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/live-store.js';
import { LIFECYCLE as SERVER_LIFECYCLE } from '../src/live-state.mjs';

const LS = globalThis.LIVE_STATE;
const AT = '2026-01-01T10:00:00.000Z';

function task(over = {}) {
  const lifecycle = over.lifecycle || 'queued';
  const spec = LS.LIFECYCLE[lifecycle] || LS.LIFECYCLE.unknown;
  return {
    id: 'p/agent-pi-fix@1', source: 'live', sourceKind: 'dispatch', project: 'p',
    runId: '1', worktree: 'agent-pi-fix', agent: 'pi', label: 'agent-pi-fix',
    lifecycle, state: spec.panel, stageLabel: spec.label, stageTone: spec.tone,
    active: !!spec.active, terminal: !spec.active, accepted: false, verification: lifecycle === 'completed' ? 'pending' : 'none',
    review: lifecycle === 'completed' ? { state: 'unreviewed' } : lifecycle === 'failed' ? { state: 'awaiting_orchestrator' } : { state: 'none' },
    attempt: 1, attemptId: 'p/agent-pi-fix@1#1', attempts: [],
    assignedAt: AT, startedAt: AT, endedAt: lifecycle === 'completed' || lifecycle === 'failed' ? AT : null,
    exit: null, commits: null, reason: '', dependsOn: [], tool: null, log: { bytes: 10, phase: 'agent' },
    output: '', outputBytes: 0, truncated: false, updatedAt: AT, ...over
  };
}

function snapshot(tasks, over = {}) {
  return {
    schemaVersion: 1, kind: 'snapshot', source: 'live', bootId: 'boot-1', revision: 1, seq: 1,
    generatedAt: AT, lastSyncAt: AT, stale: false,
    connection: { state: 'connected', detail: 'initial snapshot', at: AT },
    scope: { scopeKind: 'project', project: 'p' }, tasks,
    agents: [{ id: 'pi', availability: 'ready', dispatchable: true, model: 'm', source: 'machine scan' }],
    gates: [], review: null, counts: null, context: { kind: 'standalone' }, ...over
  };
}

function patch(seq, tasks, over = {}) {
  return {
    type: 'patch', source: 'live', bootId: 'boot-1', seq, revision: seq,
    at: `2026-01-01T10:00:0${Math.min(9, seq)}.000Z`, lastSyncAt: AT,
    tasks, removed: [], connection: { state: 'connected' }, ...over
  };
}

test('lifecycle vocabulary is identical on both sides of the wire', () => {
  assert.deepEqual(Object.keys(LS.LIFECYCLE).sort(), Object.keys(SERVER_LIFECYCLE).sort());
  for (const key of Object.keys(SERVER_LIFECYCLE)) {
    assert.equal(LS.LIFECYCLE[key].label, SERVER_LIFECYCLE[key].label, key);
    assert.equal(LS.LIFECYCLE[key].tone, SERVER_LIFECYCLE[key].tone, key);
    assert.equal(LS.LIFECYCLE[key].panel, SERVER_LIFECYCLE[key].panel, key);
  }
});

test('snapshot establishes one state, no animation backlog, and derived counts', () => {
  const store = LS.createStore('live');
  const result = LS.applySnapshot(store, snapshot([
    task({ id: 'p/a@1', agent: 'pi', lifecycle: 'running' }),
    task({ id: 'p/b@1', agent: 'codex', lifecycle: 'completed', accepted: false })
  ]));
  assert.equal(result.initial, true);
  assert.deepEqual(result.effects, []);
  assert.equal(store.events.length, 0);
  assert.equal(store.seq, 1);
  assert.equal(store.stale, false);
  const counts = LS.countsFor(store, { project: 'p' });
  assert.equal(counts.scope.total, 2);
  assert.equal(counts.scope.running, 1);
  assert.equal(counts.scope.completed, 1);
  assert.equal(counts.scope.accepted, 0);
  assert.equal(LS.scopeTasks(store, { project: 'p' }).length, counts.scope.total);
  assert.equal(LS.agentStates(store).pi.execution, 'running');
});

test('a dispatch request is not running; only a confirmed running patch starts work', () => {
  const store = LS.createStore('live');
  LS.applySnapshot(store, snapshot([task({ lifecycle: 'queued' })]));
  const dispatched = LS.applyPatch(store, patch(2, [task({ lifecycle: 'dispatching' })]));
  assert.equal(dispatched.applied, true);
  assert.deepEqual(dispatched.effects, []);
  assert.equal(store.tasks['p/agent-pi-fix@1'].state, 'assigned');
  assert.equal(store.tasks['p/agent-pi-fix@1'].lifecycle, 'dispatching');

  const running = LS.applyPatch(store, patch(3, [task({ lifecycle: 'running' })]));
  assert.equal(running.applied, true);
  assert.ok(running.effects.some((fx) => fx.kind === 'assign'));
  assert.equal(store.tasks['p/agent-pi-fix@1'].state, 'running');
});

test('duplicate and out-of-order patches are ignored; a gap asks for reconciliation', () => {
  const store = LS.createStore('live');
  LS.applySnapshot(store, snapshot([task({ lifecycle: 'running' })]));
  assert.equal(LS.applyPatch(store, patch(1, [task({ lifecycle: 'completed' })])).duplicate, true);
  assert.equal(store.tasks['p/agent-pi-fix@1'].lifecycle, 'running');

  const gap = LS.applyPatch(store, patch(4, [task({ lifecycle: 'completed' })]));
  assert.equal(gap.needsResync, true);
  assert.equal(store.needsResync, true);
  assert.equal(store.seq, 1);
  assert.equal(store.tasks['p/agent-pi-fix@1'].lifecycle, 'running');
  assert.equal(LS.freshness(store, Date.parse(AT) + 1000).state, 'reconnecting');

  const resync = LS.applySnapshot(store, snapshot([task({ lifecycle: 'completed' })], { seq: 5, revision: 5 }));
  assert.equal(resync.applied, true);
  assert.equal(store.needsResync, false);
  assert.equal(store.tasks['p/agent-pi-fix@1'].lifecycle, 'completed');
  assert.deepEqual(resync.effects, []);
});

test('a late patch from a previous attempt cannot overwrite the current attempt', () => {
  const store = LS.createStore('live');
  const current = task({ lifecycle: 'running', attempt: 2, attemptId: 'p/a@2', attempts: [{ id: 'p/a@1', n: 1, lifecycle: 'failed' }] });
  LS.applySnapshot(store, snapshot([current]));
  const late = LS.applyPatch(store, patch(2, [task({ lifecycle: 'failed', attempt: 1, attemptId: 'p/a@1', endedAt: AT })]));
  assert.equal(late.applied, true); // the patch itself is in order
  assert.equal(store.tasks['p/agent-pi-fix@1'].lifecycle, 'running');
  assert.equal(store.tasks['p/agent-pi-fix@1'].attempt, 2);
  assert.equal(store.lateAttempts, 1);
});

test('terminal tasks never revive on the same attempt', () => {
  const store = LS.createStore('live');
  LS.applySnapshot(store, snapshot([task({ lifecycle: 'completed', endedAt: AT })]));
  const late = LS.applyPatch(store, patch(2, [task({ lifecycle: 'running' })]));
  assert.equal(late.applied, true);
  assert.equal(store.tasks['p/agent-pi-fix@1'].lifecycle, 'completed');
  assert.equal(store.staleEvents, 1);
});

test('a backend restart replaces state without replaying animations', () => {
  const store = LS.createStore('live');
  LS.applySnapshot(store, snapshot([task({ lifecycle: 'running' })]));
  const restarted = LS.applySnapshot(store, snapshot([task({ lifecycle: 'queued' })], { bootId: 'boot-2', seq: 1, revision: 1 }));
  assert.equal(restarted.restart, true);
  assert.deepEqual(restarted.effects, []);
  assert.equal(store.tasks['p/agent-pi-fix@1'].lifecycle, 'queued');
  // The same stable task id is replaced by the new authoritative record; an
  // absent id would instead be archived locally.
  assert.equal(store.archived['p/agent-pi-fix@1'], undefined);
  assert.ok(store.events.some((event) => event.type === 'state.sync'));
});

test('disconnection retains the last known data and labels it stale', () => {
  const store = LS.createStore('live');
  LS.applySnapshot(store, snapshot([task({ lifecycle: 'running' })]));
  const lost = LS.applyConnection(store, { type: 'connection', seq: 2, revision: 2, at: AT, connection: { state: 'disconnected', detail: 'server stopped' } });
  assert.equal(lost.applied, true);
  assert.equal(store.tasks['p/agent-pi-fix@1'].lifecycle, 'running');
  assert.equal(store.stale, true);
  const fresh = LS.freshness(store, Date.parse(AT) + 5000);
  assert.equal(fresh.state, 'disconnected');
  assert.equal(fresh.stale, true);
  assert.equal(fresh.lastSyncAt, AT);
});

test('heartbeats confirm connectivity and revision, not task progress', () => {
  const store = LS.createStore('live');
  LS.applySnapshot(store, snapshot([task({ lifecycle: 'running' })]));
  const before = { ...store.tasks['p/agent-pi-fix@1'] };
  const beatAt = '2026-01-01T10:00:30.000Z';
  LS.touchHeartbeat(store, { type: 'heartbeat', at: beatAt, revision: 1, seq: 1, lastSyncAt: beatAt, connection: { state: 'connected' } });
  assert.equal(store.lastSyncAt, beatAt);
  assert.equal(store.lastHeartbeatAt, beatAt);
  assert.deepEqual({ ...store.tasks['p/agent-pi-fix@1'] }, before);
  assert.equal(store.tasks['p/agent-pi-fix@1'].lifecycle, 'running');
  LS.touchHeartbeat(store, { type: 'heartbeat', at: beatAt, revision: 4, seq: 9, connection: { state: 'connected' } });
  assert.equal(store.needsResync, true);
});

test('a stale connection is never presented as current state', () => {
  const store = LS.createStore('live');
  LS.applySnapshot(store, snapshot([task({ lifecycle: 'idle' })]));
  const fresh = LS.freshness(store, Date.parse(AT) + 1000, { staleAfter: 15000 });
  assert.equal(fresh.state, 'connected');
  const stale = LS.freshness(store, Date.parse(AT) + 60000, { staleAfter: 15000 });
  assert.equal(stale.state, 'stale');
  assert.equal(stale.stale, true);
  assert.equal(LS.lastSyncLabel(store, Date.parse(AT) + 60000).includes('1m ago'), true);
});

test('agent availability stays separate from execution and history', () => {
  const store = LS.createStore('live');
  LS.applySnapshot(store, snapshot([
    task({ id: 'p/fail@1', agent: 'pi', lifecycle: 'failed', endedAt: AT, reason: 'tests failed' })
  ]));
  const pi = LS.agentStates(store).pi;
  assert.equal(pi.availability, 'ready');
  assert.equal(pi.execution, 'idle');
  assert.equal(pi.health, 'ok');
  assert.equal(pi.historicalFailure.taskId, 'p/fail@1');
});

test('project counts and fleet counts use the same task records', () => {
  const store = LS.createStore('live');
  LS.applySnapshot(store, snapshot([
    task({ id: 'p/a@1', project: 'p', lifecycle: 'running' }),
    task({ id: 'q/b@1', project: 'q', lifecycle: 'completed', endedAt: AT })
  ]));
  const counts = LS.countsFor(store, { project: 'p' });
  assert.equal(counts.fleet.total, 2);
  assert.equal(counts.scope.total, 1);
  assert.equal(counts.scope.running, 1);
  assert.equal(counts.fleet.completed, 1);
  assert.equal(Object.values(counts.fleet.byLifecycle).reduce((a, b) => a + b, 0), counts.fleet.total);
});

test('review gate is derived from the same tasks and never claims acceptance', () => {
  const store = LS.createStore('live');
  LS.applySnapshot(store, snapshot([
    task({ id: 'p/a@1', lifecycle: 'completed', accepted: false, endedAt: AT }),
    task({ id: 'p/b@1', lifecycle: 'failed', endedAt: AT })
  ]));
  const review = LS.reviewGate(store, { project: 'p' });
  assert.equal(review.awaitingReview, 1);
  assert.equal(review.awaitingOrchestrator, 1);
  assert.equal(review.accepted, 0);
  assert.equal(review.pending, 2);
});

test('output is bounded and deduped; tool phases only apply while running', () => {
  const store = LS.createStore('live');
  LS.applySnapshot(store, snapshot([task({ lifecycle: 'running' })]));
  const first = LS.applyLocalEvent(store, { source: 'live', id: 'out:0', type: 'output', taskId: 'p/agent-pi-fix@1', text: 'hello ' });
  assert.equal(first.applied, true);
  assert.equal(LS.applyLocalEvent(store, { source: 'live', id: 'out:0', type: 'output', taskId: 'p/agent-pi-fix@1', text: 'hello ' }).reason, 'duplicate');
  LS.applyLocalEvent(store, { source: 'live', id: 'out:6', type: 'output', taskId: 'p/agent-pi-fix@1', text: 'x'.repeat(LS.OUTPUT_CAP + 10) });
  const taskRow = store.tasks['p/agent-pi-fix@1'];
  assert.equal(taskRow.output.length, LS.OUTPUT_CAP);
  assert.equal(taskRow.truncated, true);
  assert.equal(LS.applyLocalEvent(store, { source: 'live', id: 'tool:1', type: 'tool.started', taskId: 'p/agent-pi-fix@1', label: 'npm test' }).applied, true);
  assert.equal(taskRow.tool.label, 'npm test');
  LS.applySnapshot(store, snapshot([task({ lifecycle: 'waiting' })], { seq: 2, revision: 2 }));
  assert.equal(LS.applyLocalEvent(store, { source: 'live', id: 'tool:2', type: 'tool.started', taskId: 'p/agent-pi-fix@1', label: 'late tool' }).applied, false);
  assert.equal(store.tasks['p/agent-pi-fix@1'].tool, null);
});

test('local output for an unknown task never creates a guessed task', () => {
  const store = LS.createStore('live');
  const result = LS.applyLocalEvent(store, { source: 'live', id: 'x', type: 'output', taskId: 'nope', text: 'x' });
  assert.equal(result.applied, false);
  assert.equal(store.order.length, 0);
});

test('snapshot merge keeps locally accumulated output for the same attempt', () => {
  const store = LS.createStore('live');
  LS.applySnapshot(store, snapshot([task({ lifecycle: 'running' })]));
  LS.applyLocalEvent(store, { source: 'live', id: 'o1', type: 'output', taskId: 'p/agent-pi-fix@1', text: 'local tail' });
  LS.applySnapshot(store, snapshot([task({ lifecycle: 'running' })], { seq: 2, revision: 2, reason: 'reconnected' }));
  assert.equal(store.tasks['p/agent-pi-fix@1'].output, 'local tail');
});

test('simulation cannot enter the live store', () => {
  const store = LS.createStore('live');
  const result = LS.applySnapshot(store, { source: 'simulation', tasks: [task()] });
  assert.equal(result.applied, false);
  assert.equal(store.order.length, 0);
  const sim = LS.createStore('simulation');
  assert.equal(LS.applyPatch(sim, patch(2, [task()])).applied, false);
});

test('events and attempts are bounded', () => {
  const store = LS.createStore('live');
  LS.applySnapshot(store, snapshot([task({ lifecycle: 'queued' })]));
  let seq = 1;
  for (let i = 0; i < 450; i += 1) {
    seq += 1;
    LS.applyPatch(store, patch(seq, [task({ lifecycle: i % 2 ? 'dispatching' : 'queued' })]));
  }
  assert.ok(store.events.length <= LS.EVENT_CAP);
  const history = [];
  for (let i = 0; i < 30; i += 1) history.push({ id: `a${i}`, n: i + 1 });
  LS.applySnapshot(store, snapshot([task({ attempts: history, lifecycle: 'running' })], { seq: seq + 1, revision: seq + 1 }));
  assert.ok(store.tasks['p/agent-pi-fix@1'].attempts.length <= 20);
});

test('a local tool effect is flagged; a model-driven one is not', () => {
  const store = LS.createStore('live');
  LS.applySnapshot(store, snapshot([task({ lifecycle: 'running' })]));
  const local = LS.applyLocalEvent(store, { source: 'live', id: 'tool:l', type: 'tool.started', taskId: 'p/agent-pi-fix@1', label: 'dependency setup', local: true });
  assert.equal(local.effects.find((fx) => fx.kind === 'tool').local, true);
  LS.applyLocalEvent(store, { source: 'live', id: 'tool:l2', type: 'tool.ended', taskId: 'p/agent-pi-fix@1' });
  const model = LS.applyLocalEvent(store, { source: 'live', id: 'tool:m', type: 'tool.started', taskId: 'p/agent-pi-fix@1', label: 'npm test' });
  assert.notEqual(model.effects.find((fx) => fx.kind === 'tool').local, true);
});
