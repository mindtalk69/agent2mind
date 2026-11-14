import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/exec-model.js';

const EM = globalThis.EXEC_MODEL;

function playToEnd(id, stepMs = 50) {
  const sim = EM.createSimulation(id);
  const store = EM.createStore('simulation');
  let clock = { ...EM.createClock(), playing: true };
  const maxRunning = { n: 0 };
  const seen = new Set();
  for (let i = 0; i < 3000 && clock.playing; i++) {
    const step = EM.stepClock(clock, sim, stepMs);
    clock = step.clock;
    EM.applyAll(store, step.events);
    for (const ev of step.events) seen.add(ev.type);
    const running = Object.values(store.tasks).filter((t) => t.state === 'running').length;
    if (running > maxRunning.n) maxRunning.n = running;
  }
  return { sim, store, clock, seen, maxRunning: maxRunning.n };
}

test('simulation opens with orchestrator dispatch to Hermes and JEV', () => {
  for (const id of ['standard', 'recovery']) {
    const { sim, store } = playToEnd(id);
    const dispatches = sim.events.filter((e) => e.type === 'orchestrator.dispatch');
    assert.equal(dispatches.length, 2, `${id}: two dispatch events`);
    assert.deepEqual(dispatches.map((e) => e.to).sort(), ['hermes', 'jev']);
    // Dispatch is communication, not execution: it creates no task.
    assert.equal(store.tasks.hermes, undefined);
    assert.equal(store.tasks.jev, undefined);
    // Effects carry the recipient for the motion layer.
    const probe = EM.createStore('simulation');
    const fx = [];
    for (const ev of sim.events.filter((e) => e.type === 'orchestrator.dispatch')) {
      fx.push(...EM.applyEvent(probe, ev).effects);
    }
    assert.deepEqual(fx.map((f) => f.kind), ['orchestrator-dispatch', 'orchestrator-dispatch']);
    assert.deepEqual(fx.map((f) => f.to).sort(), ['hermes', 'jev']);
  }
});

test('simulation exchanges run both Hermes→JEV and JEV→Hermes', () => {
  for (const id of ['standard', 'recovery']) {
    const { sim } = playToEnd(id);
    const collabs = sim.events.filter((e) => e.type === 'collab');
    assert.ok(collabs.some((e) => e.from === 'hermes'), `${id}: hermes→jev`);
    assert.ok(collabs.some((e) => e.from === 'jev'), `${id}: jev→hermes`);
  }
});

test('several agents work concurrently beside one idle panel', () => {
  for (const id of ['standard', 'recovery']) {
    const { sim, store, maxRunning } = playToEnd(id);
    assert.ok(maxRunning >= 2, `${id}: max concurrent running=${maxRunning}`);
    const idle = sim.agents.filter((a) => !store.agents[a.id]);
    assert.equal(idle.length, 1, `${id}: exactly one idle agent`);
    assert.equal(idle[0].id, 'sim-e');
  }
});

test('simulation covers waiting, handoff, result delivery and completion', () => {
  const { store, seen } = playToEnd('standard');
  assert.ok(seen.has('task.waiting'));
  assert.ok(seen.has('handoff'));
  assert.ok(seen.has('task.completed'));
  assert.ok(Object.values(store.tasks).every((t) => t.state === 'completed'));
  assert.equal(store.run.state, 'completed');
});

test('recovery scenario covers failure, retry and cancellation', () => {
  const { store } = playToEnd('recovery');
  assert.equal(store.tasks.T2.attempt, 2);
  assert.equal(store.tasks.T2.state, 'completed');
  assert.equal(store.tasks.T4.state, 'cancelled');
  assert.equal(store.run.state, 'completed');
});

test('live adapters never invent orchestrator dispatch or collab', () => {
  const run = (over = {}) => ({
    id: 'p/a@1', project: 'p', worktree: 'a', agent: 'pi', state: 'running',
    base: 'main', started: '2026-01-01T10:00:00+07:00', finished: null,
    exit: null, commits: null, terminal: false, log: { phase: 'agent', at: null, bytes: 1 }, ...over
  });
  const live = EM.snapshotEvents({ runs: [run()] });
  assert.equal(live.filter((e) => e.type === 'collab').length, 0);
  assert.equal(live.filter((e) => e.type === 'orchestrator.dispatch').length, 0);
});

test('characters scenario demonstrates idle, implementation completion, waiting+failed testing, running research, and live rejection', () => {
  const { sim, store, seen } = playToEnd('characters');
  assert.equal(sim.title, 'Character demo');
  assert.ok(sim.agents.length >= 4);
  assert.ok(sim.events.every((e) => e.source === 'simulation'));

  const tasks = Object.values(store.tasks);
  assert.ok(tasks.some((t) => t.state === 'completed' && t.category === 'implementation'));
  assert.ok(tasks.some((t) => t.state === 'failed' && t.category === 'testing'));
  assert.ok(tasks.some((t) => t.state === 'running' && t.category === 'research'));
  assert.ok(seen.has('task.waiting'));

  const categories = new Set(tasks.map((t) => t.category).filter(Boolean));
  assert.ok(categories.size >= 3);

  const idle = sim.agents.filter((a) => !store.agents[a.id]);
  assert.ok(idle.length >= 1);

  const liveStore = EM.createStore('live');
  const res = EM.applyAll(liveStore, sim.events);
  assert.equal(res.applied, 0);
  assert.equal(Object.keys(liveStore.tasks).length, 0);

  const fleet60 = EM.syntheticCharacterFleet(60);
  assert.equal(fleet60.agents.length, 60);
  assert.ok(fleet60.events.every((e) => e.source === 'simulation'));
});

