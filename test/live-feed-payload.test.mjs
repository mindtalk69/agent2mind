import test from 'node:test';
import assert from 'node:assert/strict';
import { createLiveFeed } from '../src/live-state.mjs';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const task = (state = 'queued', extra = {}) => ({ id: 't1', lifecycle: state, state, agent: 'goose', attemptId: 'a1', attempt: 1, ...extra });
const availability = [{ id: 'goose', availability: 'ready', readiness: 'ready' }];

test('coordination ignores ageMs until refresh and sends semantic changes immediately', async () => {
  let coordination = { active: true, recent: [{ id: 'one', ageMs: 1 }] };
  const feed = createLiveFeed({
    collect: async () => ({ tasks: [task()], availability, coordination }),
    coordinationRefreshMs: 200,
    pollMs: 60_000
  });
  const messages = [];
  feed.subscribe((message) => messages.push(message));
  await feed.ready();
  messages.length = 0;
  coordination = { active: true, recent: [{ id: 'one', ageMs: 2 }] };
  await feed.refresh();
  assert.equal(messages.filter((m) => m.type === 'patch' && 'coordination' in m).length, 0);
  await wait(230);
  await feed.refresh();
  let patch = messages.filter((m) => m.type === 'patch').pop();
  assert.ok(patch.coordination);
  coordination = { active: false, recent: [{ id: 'one', ageMs: 3 }] };
  await feed.refresh();
  patch = messages.filter((m) => m.type === 'patch').pop();
  assert.equal(patch.coordination.active, false);
  feed.stop();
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
