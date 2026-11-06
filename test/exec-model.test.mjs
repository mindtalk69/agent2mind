import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/exec-model.js';

const EM = globalThis.EXEC_MODEL;

const run = (over = {}) => ({
  id: 'proj/agent-pi-fix@2026-01-01T10:00:00+07:00', project: 'proj', worktree: 'agent-pi-fix',
  agent: 'pi', state: 'running', base: 'main', started: '2026-01-01T10:00:00+07:00',
  finished: null, exit: null, commits: null, terminal: false, log: { phase: 'agent', at: null, bytes: 10 }, ...over
});

test('snapshot events map a run to the right task and agent', () => {
  const store = EM.createStore('live');
  EM.applyAll(store, EM.snapshotEvents({ runs: [run()] }));
  const task = EM.taskForAgent(store, 'pi');
  assert.equal(task.id, run().id);
  assert.equal(task.state, 'running');
  assert.equal(task.project, 'proj');
  assert.equal(EM.taskForAgent(store, 'pi', 'other-project'), null);
});

test('replaying the same snapshot (reconnect) never duplicates tasks or events', () => {
  const store = EM.createStore('live');
  const snap = { runs: [run(), run({ id: 'proj/b@x', worktree: 'b', agent: 'codex' })] };
  EM.applyAll(store, EM.snapshotEvents(snap));
  const before = { tasks: store.order.length, events: store.events.length };
  EM.applyEvent(store, { source: 'live', id: 'c1', type: 'connection.lost' });
  const again = EM.applyAll(store, EM.snapshotEvents(snap));
  EM.applyEvent(store, { source: 'live', id: 'c2', type: 'connection.restored' });
  assert.equal(again.applied, 0);
  assert.equal(store.order.length, before.tasks);
  assert.equal(store.events.length, before.events + 2);
  assert.equal(store.connection.state, 'connected');
});

test('a run seen first as done is completed, and late running events do not revive it', () => {
  const store = EM.createStore('live');
  const done = run({ state: 'done', terminal: true, exit: 0, commits: 2, finished: '2026-01-01T10:05:00+07:00' });
  EM.applyAll(store, EM.snapshotEvents({ runs: [done] }));
  assert.equal(EM.taskForAgent(store, 'pi').state, 'completed');
  EM.applyEvent(store, { source: 'live', id: done.id + ':late-start', type: 'agent.started', taskId: done.id });
  EM.applyEvent(store, { source: 'live', id: done.id + ':late-tool', type: 'tool.started', taskId: done.id, label: 'x' });
  const task = EM.taskForAgent(store, 'pi');
  assert.equal(task.state, 'completed');
  assert.equal(task.tool, null);
  assert.ok(store.stale >= 1);
});

test('the newest assigned run owns the agent panel', () => {
  const store = EM.createStore('live');
  const old = run({ id: 'proj/old@1', state: 'done', terminal: true, exit: 0 });
  const fresh = run({ id: 'proj/new@2', started: '2026-01-02T10:00:00+07:00' });
  EM.applyAll(store, EM.snapshotEvents({ runs: [old, fresh] }));
  assert.equal(EM.taskForAgent(store, 'pi').id, fresh.id);
  EM.applyAll(store, EM.snapshotEvents({ runs: [old, fresh] }));
  assert.equal(EM.taskForAgent(store, 'pi').id, fresh.id);
});

test('failed, timeout and setup-failed runs carry a readable reason', () => {
  const store = EM.createStore('live');
  EM.applyAll(store, EM.snapshotEvents({ runs: [
    run({ id: 'a', agent: 'a', state: 'failed', terminal: true, exit: 2 }),
    run({ id: 'b', agent: 'b', state: 'timeout', terminal: true, exit: 124 }),
    run({ id: 'c', agent: 'c', state: 'setup-failed', terminal: true })
  ] }));
  assert.match(store.tasks.a.reason, /code 2/);
  assert.match(store.tasks.b.reason, /timeout/);
  assert.match(store.tasks.c.reason, /setup failed/);
  for (const id of ['a', 'b', 'c']) assert.equal(store.tasks[id].state, 'failed');
});

test('output is appended in order, deduped by offset, and capped', () => {
  const store = EM.createStore('live');
  EM.applyAll(store, EM.snapshotEvents({ runs: [run()] }));
  const task = EM.taskForAgent(store, 'pi');
  EM.applyEvent(store, EM.outputEvent(task, 0, 'hello '));
  EM.applyEvent(store, EM.outputEvent(task, 0, 'hello '));
  EM.applyEvent(store, EM.outputEvent(task, 6, 'world'));
  assert.equal(task.output, 'hello world');
  EM.applyEvent(store, EM.outputEvent(task, 11, 'x'.repeat(EM.OUTPUT_CAP + 10)));
  assert.equal(task.output.length, EM.OUTPUT_CAP);
  assert.equal(task.truncated, true);
});

test('live and simulation stores are isolated by source', () => {
  const live = EM.createStore('live');
  const sim = EM.createStore('simulation');
  const s = EM.createSimulation('standard');
  assert.equal(EM.applyAll(live, s.events).applied, 0);
  assert.equal(live.order.length, 0);
  assert.equal(EM.applyAll(sim, EM.snapshotEvents({ runs: [run()] })).applied, 0);
  assert.equal(sim.order.length, 0);
  assert.equal(EM.applyEvent(live, { id: 'x', type: 'output', taskId: 't' }).reason, 'source mismatch');
});

function playToEnd(id, stepMs = 50) {
  const sim = EM.createSimulation(id);
  const store = EM.createStore('simulation');
  let clock = { ...EM.createClock(), playing: true };
  const ids = [];
  const effects = new Set();
  const states = { T3: new Set(), T4: new Set() };
  for (let i = 0; i < 2000 && clock.playing; i++) {
    const step = EM.stepClock(clock, sim, stepMs);
    clock = step.clock;
    for (const ev of step.events) {
      ids.push(ev.id);
      for (const fx of EM.applyEvent(store, ev).effects) effects.add(fx.kind);
      for (const t of ['T3', 'T4']) if (store.tasks[t]) states[t].add(store.tasks[t].state);
    }
  }
  return { store, ids, clock, effects, states };
}

test('simulation is deterministic and completes without any network', () => {
  const original = globalThis.fetch;
  globalThis.fetch = () => { throw new Error('simulation must not fetch'); };
  try {
    const a = playToEnd('standard');
    const b = playToEnd('standard');
    assert.deepEqual(a.ids, b.ids);
    assert.equal(a.store.run.state, 'completed');
    assert.equal(a.clock.playing, false);
    assert.ok(Object.values(a.store.tasks).every((t) => t.state === 'completed'));
    const r = playToEnd('recovery');
    assert.equal(r.store.tasks.T2.attempt, 2);
    assert.equal(r.store.tasks.T2.state, 'completed');
    assert.equal(r.store.tasks.T4.state, 'cancelled');
  } finally {
    globalThis.fetch = original;
  }
});

test('simulation covers waiting, handoff, collaboration, tools and cancelling', () => {
  const r = playToEnd('recovery', 100);
  for (const kind of ['objective', 'collab', 'assign', 'tool', 'output', 'handoff', 'return', 'complete', 'fail']) assert.ok(r.effects.has(kind), kind);
  assert.ok(r.states.T3.has('waiting'));
  assert.ok(r.states.T4.has('cancelling'));
});

test('a paused clock emits nothing, and speed scales virtual time', () => {
  const sim = EM.createSimulation('standard');
  assert.equal(EM.stepClock(EM.createClock(), sim, 5000).events.length, 0);
  const fast = EM.stepClock({ ...EM.createClock(), playing: true, speed: 4 }, sim, 1000);
  assert.equal(fast.clock.t, 4000);
  assert.ok(fast.events.length > 0 && fast.events.every((e) => e.at <= 4000));
});

const orcaSnap = (tasks, workers = [], gates = []) => ({ available: true, run: { id: 'R1', objective: 'Ship it' }, tasks, workers, gates });
const otask = (over = {}) => ({ id: 'T1', status: 'dispatched', title: 'Do the thing', deps: [], result: null, ...over });
const oworker = (over = {}) => ({ dispatch: 'D1', task: 'T1', agent: 'codex', liveness: 'live', agentWait: null, ...over });

test('orca snapshot maps the objective, assignment and live worker', () => {
  const store = EM.createStore('live');
  const memo = {};
  const fx = EM.applyAll(store, EM.orcaEvents(orcaSnap([otask()], [oworker()]), memo)).effects;
  assert.equal(store.run.objective, 'Ship it');
  const task = EM.taskForAgent(store, 'codex');
  assert.equal(task.state, 'running');
  assert.ok(fx.some((f) => f.kind === 'objective'));
  assert.equal(EM.orcaEvents(orcaSnap([otask()], [oworker()]), memo).filter((e) => e.type !== 'run.started').length, 0);
});

test('orca running -> human wait -> running emits real edges each time', () => {
  const store = EM.createStore('live');
  const memo = {};
  const poll = (w) => EM.applyAll(store, EM.orcaEvents(orcaSnap([otask()], [oworker(w)]), memo));
  poll({});
  poll({ agentWait: { evidence: 'hook' } });
  assert.equal(store.tasks['orca:R1:T1'].state, 'waiting');
  assert.match(store.tasks['orca:R1:T1'].reason, /human/);
  poll({ agentWait: null });
  assert.equal(store.tasks['orca:R1:T1'].state, 'running');
});

test('orca unverifiable liveness is not a failure', () => {
  assert.equal(EM.orcaLevel(otask(), oworker({ liveness: 'unverifiable' })).level, 'assigned');
  assert.notEqual(EM.orcaLevel(otask(), oworker({ liveness: 'unverifiable' })).level, 'failed');
});

test('orca statuses: blocked gate, deps, cancel, failure and retry reopen', () => {
  assert.match(EM.orcaLevel(otask({ status: 'blocked' }), null, { question: 'ship?' }).reason, /ship\?/);
  assert.equal(EM.orcaLevel(otask({ status: 'pending', deps: ['T0'] })).level, 'waiting');
  assert.equal(EM.orcaLevel(otask({ status: 'ready' })).level, 'queued');
  assert.equal(EM.orcaLevel(otask({ status: 'failed', result: 'cancelled' })).level, 'cancelled');
  const store = EM.createStore('live');
  const memo = {};
  EM.applyAll(store, EM.orcaEvents(orcaSnap([otask({ status: 'failed', result: 'tests red' })], [oworker()]), memo));
  assert.equal(store.tasks['orca:R1:T1'].state, 'failed');
  EM.applyAll(store, EM.orcaEvents(orcaSnap([otask()], [oworker({ dispatch: 'D2' })]), memo));
  assert.equal(store.tasks['orca:R1:T1'].state, 'running');
  assert.equal(store.tasks['orca:R1:T1'].attempt, 2);
});

test('an unavailable orca snapshot produces no events', () => {
  assert.deepEqual(EM.orcaEvents({ available: false, reason: 'not reachable' }, {}), []);
});

test('live adapters never invent a Hermes–JEV exchange; only simulation emits collab', () => {
  const live = EM.snapshotEvents({ runs: [run(), run({ id: 'x', state: 'done', terminal: true, exit: 0 })] })
    .concat(EM.orcaEvents(orcaSnap([otask()], [oworker()]), {}));
  assert.equal(live.filter((e) => e.type === 'collab').length, 0);
  assert.ok(EM.createSimulation('standard').events.some((e) => e.type === 'collab'));
});
