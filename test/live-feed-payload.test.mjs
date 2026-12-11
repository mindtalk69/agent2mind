import test from 'node:test';
import assert from 'node:assert/strict';
import { coordinationSignature, createCoordinationWithClaudeMemo, createLiveFeed } from '../src/live-state.mjs';
import '../public/live-store.js';

const LS = globalThis.LIVE_STATE;
const task = (state = 'queued', extra = {}) => ({ id: 't1', lifecycle: state, state, agent: 'goose', attemptId: 'a1', attempt: 1, ...extra });
const availability = [{ id: 'goose', availability: 'ready', readiness: 'ready' }];

test('memoized coordination snapshots keep their identity for unchanged inputs', () => {
  const memo = createCoordinationWithClaudeMemo();
  const coordination = { projects: {} };
  const first = memo(coordination, { sessions: [] });
  assert.strictEqual(memo(coordination, { sessions: [] }), first);
  assert.notStrictEqual(memo({ projects: {} }, { sessions: [] }), first);
  const unchangedCoordination = { projects: {} };
  const unchangedClaude = memo(unchangedCoordination, { sessions: [] });
  assert.notStrictEqual(memo(unchangedCoordination, { sessions: [{ id: 'changed' }] }), unchangedClaude);
});

test('coordination signatures use the WeakMap cache for memoized snapshots', () => {
  const memo = createCoordinationWithClaudeMemo();
  const snapshot = memo({ projects: {} }, { sessions: [] });
  assert.strictEqual(coordinationSignature(snapshot), coordinationSignature(snapshot));
});

test('coordination signature preserves non-age values ending in Ms', () => {
  const signature = coordinationSignature({ generatedAt: '2026-12-11T00:00:00.000Z', ageMs: 1, evidenceAgeMs: 2, storageMs: 3 });
  assert.match(signature, /storageMs/);
  assert.doesNotMatch(signature, /"generatedAt"|"ageMs"|"evidenceAgeMs"/);
});

test('coordination ignores time-derived fields until refresh and sends semantic changes immediately', async () => {
  let t = Date.parse('2026-12-11T00:00:00.000Z');
  let coordination = {
    generatedAt: new Date(t).toISOString(),
    projects: { x: { generatedAt: new Date(t).toISOString(), assessments: [{ id: 'one', evidenceAgeMs: 1 }] } },
    assessments: [{ id: 'one', evidenceAgeMs: 1 }]
  };
  const feed = createLiveFeed({
    collect: async () => ({ tasks: [task()], availability, coordination }),
    coordinationRefreshMs: 200,
    pollMs: 60_000,
    now: () => new Date(t)
  });
  const messages = [];
  feed.subscribe((message) => messages.push(message));
  await feed.ready();
  messages.length = 0;
  t += 199;
  coordination = {
    generatedAt: new Date(t).toISOString(),
    projects: { x: { generatedAt: new Date(t).toISOString(), assessments: [{ id: 'one', evidenceAgeMs: 2 }] } },
    assessments: [{ id: 'one', evidenceAgeMs: 2 }]
  };
  await feed.refresh();
  assert.equal(messages.filter((m) => m.type === 'patch' && 'coordination' in m).length, 0);
  t += 1;
  await feed.refresh();
  let patch = messages.filter((m) => m.type === 'patch').pop();
  assert.ok(patch.coordination);
  coordination = { ...coordination, active: false };
  await feed.refresh();
  patch = messages.filter((m) => m.type === 'patch').pop();
  assert.equal(patch.coordination.active, false);
  feed.stop();
});

test('coordination refresh interval is read when the feed is created', async () => {
  const previous = process.env.A2M_LIVE_COORDINATION_REFRESH_MS;
  let t = Date.parse('2026-12-11T00:00:00.000Z');
  let coordination = { generatedAt: new Date(t).toISOString() };
  process.env.A2M_LIVE_COORDINATION_REFRESH_MS = '200';
  try {
    const feed = createLiveFeed({
      collect: async () => ({ tasks: [task()], availability, coordination }),
      pollMs: 60_000,
      now: () => new Date(t)
    });
    const messages = [];
    feed.subscribe((message) => messages.push(message));
    await feed.ready();
    messages.length = 0;
    t += 200;
    coordination = { generatedAt: new Date(t).toISOString() };
    await feed.refresh();
    assert.equal(messages.filter((m) => m.type === 'patch' && 'coordination' in m).length, 1);
    feed.stop();
  } finally {
    if (previous === undefined) delete process.env.A2M_LIVE_COORDINATION_REFRESH_MS;
    else process.env.A2M_LIVE_COORDINATION_REFRESH_MS = previous;
  }
});

test('task-only patches omit unchanged sections and changed agents are included', async () => {
  let tasks = [task('unknown', { sourceNote: 'before', agent: null })];
  let agents = [];
  const feed = createLiveFeed({ collect: async () => ({ tasks, availability: agents }), pollMs: 60_000 });
  const messages = [];
  feed.subscribe((message) => messages.push(message));
  await feed.ready();
  messages.length = 0;
  tasks = [task('unknown', { sourceNote: 'after', agent: null })];
  await feed.refresh();
  let patch = messages.filter((m) => m.type === 'patch' && m.tasks).pop();
  assert.ok(patch.tasks);
  assert.equal('agents' in patch, false);
  assert.equal('review' in patch, false);
  assert.equal('counts' in patch, false);
  tasks = [task('running', { agent: null })];
  await feed.refresh();
  patch = messages.filter((m) => m.type === 'patch' && m.tasks).pop();
  assert.ok(patch.counts);
  agents = [{ id: 'goose', availability: 'ready', readiness: 'ready' }];
  await feed.refresh();
  patch = messages.filter((m) => m.type === 'patch').pop();
  assert.ok(patch.agents);
  feed.stop();
});

test('omitted live-feed patch sections produce the same final client state as an authoritative snapshot', async () => {
  let nowMs = Date.parse('2026-12-11T00:00:00.000Z');
  let poll = 0;
  const coordination = (event = 'one', age = 0) => ({
    generatedAt: new Date(nowMs).toISOString(),
    recent: [{ id: event, type: 'objective.submitted', at: new Date(nowMs).toISOString() }],
    assessments: [{ id: event, evidenceAgeMs: age }]
  });
  const scriptedCollect = async () => {
    poll += 1;
    if (poll === 15) throw new Error('scripted source outage');
    const phase = poll <= 5 ? poll : poll - 1;
    const first = task(phase >= 2 ? 'running' : 'queued', { id: 't1', title: phase === 3 ? 'retitled' : 'original' });
    const tasks = phase >= 4 ? [task('queued', { id: 't2', title: 'replacement' })] : [first];
    const availability = [{ id: 'goose', availability: phase >= 6 ? 'busy' : 'ready', readiness: phase >= 6 ? 'busy' : 'ready' }];
    const event = phase >= 7 ? 'two' : 'one';
    return { tasks, availability, coordination: coordination(event, phase), context: { kind: 'scripted' } };
  };
  const feed = createLiveFeed({
    collect: scriptedCollect,
    pollMs: 60_000,
    coordinationRefreshMs: 100,
    now: () => new Date(nowMs)
  });
  const messages = [];
  feed.subscribe((message) => messages.push(message));
  const initial = await feed.ready();
  const a = LS.createStore('live');
  LS.applySnapshot(a, initial);
  for (let i = 1; i < 30; i += 1) {
    nowMs += 25;
    await feed.refresh();
  }
  for (const message of messages) LS.applyServerMessage(a, message);
  assert.equal(a.connection.state, 'connected');
  const b = LS.createStore('live');
  LS.applySnapshot(b, feed.snapshot());
  const taskSet = (store) => Object.values(store.tasks)
    .map(({ id, lifecycle, state, title }) => ({ id, lifecycle, state, title }))
    .sort((left, right) => left.id.localeCompare(right.id));
  const stableCoordination = (value) => coordinationSignature(value);
  assert.deepEqual(taskSet(a), taskSet(b));
  assert.deepEqual(Object.fromEntries(Object.entries(a.agentRecords).map(([id, record]) => [id, {
    ...record, connection: a.connection.state, execution: record.lastKnownExecution, executionKnown: true
  }])), b.agentRecords);
  assert.deepEqual(a.meta.counts, b.meta.counts);
  assert.deepEqual(a.meta.review, b.meta.review);
  assert.equal(stableCoordination(a.coordination), stableCoordination(b.coordination));
  // `at`, `since`, and `detail` are stamped by the client when it applies a
  // snapshot, so connection metadata is client-local.
  assert.equal(a.connection.state, b.connection.state);
  // `events` and attempt history are client-local: replayed transitions append
  // history, while an authoritative snapshot intentionally starts without it.
  feed.stop();
});

test('replay byte budget evicts oldest messages and retains a contiguous tail', async () => {
  let n = 0;
  const feed = createLiveFeed({
    collect: async () => ({ tasks: [{ ...task('running'), id: `t${n++}`, title: 'x'.repeat(64 * 1024) }], availability }),
    replayLimit: 200,
    replayBytes: 1024 * 1024,
    pollMs: 60_000
  });
  await feed.ready();
  for (let i = 0; i < 25; i += 1) await feed.refresh();
  const tail = feed.patchesAfter(feed.seq - 1, feed.bootId);
  assert.equal(tail.length, 1);
  assert.equal(feed.patchesAfter(1, feed.bootId), null);
  feed.stop();
});
