import test from 'node:test';
import assert from 'node:assert/strict';
import { coordinationSignature, createCoordinationWithClaudeMemo, createLiveFeed } from '../src/live-state.mjs';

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
