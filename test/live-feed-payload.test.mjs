import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { coordinationSignature, createCoordinationWithClaudeMemo, createLiveFeed, liveCoordinationView } from '../src/live-state.mjs';
import { startServer } from './helpers/server.mjs';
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

test('liveCoordinationView strips handoff events without mutating input and preserves summary fields', () => {
  const handoffA = {
    id: 'proj-a/obj/corr-1',
    project: 'proj-a',
    correlationId: 'corr-1',
    objective: 'Keep live feed under 1 MiB',
    status: 'acknowledged',
    eventCount: 2,
    lastType: 'hermes.acknowledged',
    lastDetail: 'ack',
    lastAt: '2026-12-12T00:01:00.000Z',
    events: [
      { id: 'e1', type: 'objective.submitted', at: '2026-12-12T00:00:00.000Z' },
      { id: 'e2', type: 'hermes.acknowledged', at: '2026-12-12T00:01:00.000Z' }
    ]
  };
  const handoffB = {
    id: 'proj-b/obj/corr-2',
    project: 'proj-b',
    correlationId: 'corr-2',
    objective: 'Second project',
    status: 'result-reported',
    eventCount: 1,
    lastType: 'result.reported',
    lastDetail: 'done',
    lastAt: '2026-12-12T00:02:00.000Z',
    events: [{ id: 'e3', type: 'result.reported', at: '2026-12-12T00:02:00.000Z' }]
  };
  const coordination = {
    observed: true,
    handoffs: [handoffA, handoffB],
    projects: {
      'proj-a': { observed: true, handoffs: [structuredClone(handoffA)], counts: { handoffs: 1 } },
      'proj-b': { observed: true, handoffs: [structuredClone(handoffB)], counts: { handoffs: 1 } }
    },
    warnings: []
  };
  const snapshotBefore = structuredClone(coordination);

  const view = liveCoordinationView(coordination);
  assert.deepEqual(coordination, snapshotBefore);
  assert.notStrictEqual(view, coordination);
  assert.equal(view.handoffs.length, 2);
  for (const h of view.handoffs) {
    assert.equal(Object.hasOwn(h, 'events'), false);
    assert.ok(h.eventCount >= 1);
    assert.ok(h.lastType);
    assert.ok(h.lastAt);
  }
  assert.equal(view.handoffs[0].eventCount, 2);
  assert.equal(view.handoffs[0].lastType, 'hermes.acknowledged');
  assert.equal(view.handoffs[0].lastAt, '2026-12-12T00:01:00.000Z');
  for (const project of Object.values(view.projects)) {
    for (const h of project.handoffs) {
      assert.equal(Object.hasOwn(h, 'events'), false);
      assert.ok(h.eventCount >= 1);
      assert.ok(h.lastType);
      assert.ok(h.lastAt);
    }
  }

  const repeat = liveCoordinationView(coordination);
  assert.deepEqual(repeat, view);
  assert.deepEqual(coordination, snapshotBefore);
});

async function withScratchServer({ initialCoord, preloadLines, extraEnv = {} }, run) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-live-view-server-'));
  const coord = path.join(root, 'coordination.jsonl');
  const shared = path.join(root, 'shared.jsonl');
  const inbox = path.join(root, 'inbox.jsonl');
  const preload = path.join(root, 'preload.mjs');
  const token = 'live-view-cache-test';
  const headers = { authorization: `Bearer ${token}` };

  fs.writeFileSync(coord, initialCoord);
  fs.writeFileSync(shared, '');
  fs.writeFileSync(inbox, '');
  fs.writeFileSync(preload, preloadLines.join('\n'));

  let server;
  try {
    server = await startServer({
      args: ['--import', preload],
      env: {
        A2M_TOKEN: token, A2M_ASSESSMENTS: 'off', A2M_FLEET_AUDIT: 'off', A2M_GEO_REFRESH: 'off',
        A2M_CAPABILITY_REGISTRY: 'off',
        AGENT2MIND_DATA: root, AGENT2MIND_STATE: root,
        AGENT2MIND_AGENT_HOME: root, AGENT2MIND_PROJECT_ROOTS: root,
        AGENT2MIND_COORDINATION_LOG: coord,
        AGENT2MIND_SHARED_COORDINATION_LOG: shared,
        AGENT2MIND_COORDINATION_INBOX: inbox,
        OPENROUTER_API_KEY: '',
        ...extraEnv
      }
    });
    const fetchJson = async (urlPath) => {
      const response = await fetch(`${server.base}${urlPath}`, { headers });
      assert.equal(response.status, 200);
      return response.json();
    };
    await run({ root, coord, fetchJson });
  } finally {
    await server?.stop();
    fs.rmSync(root, { recursive: true, force: true });
  }
}

const coordEvent = (id, project, at, { type = 'objective.submitted', corr = id } = {}) => JSON.stringify({
  id, at, type, project,
  objective: `objective ${id}`, correlationId: `corr-${corr}`, handoffId: `${project}/obj/corr-${corr}`
});

test('server /api/live/state?source=orca strips handoff events and keeps eventCount while /api/coordination keeps events', async () => {
  const initialCoord = [
    coordEvent('1', 'payload-probe', '2026-12-12T00:00:00.000Z', { corr: '1' }),
    coordEvent('2', 'payload-probe', '2026-12-12T00:01:00.000Z', { type: 'hermes.acknowledged', corr: '1' })
  ].join('\n') + '\n';

  // Stub Orca CLI so source=orca is deterministic without a running Orca daemon.
  const orcaDir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-fake-orca-'));
  const fakeOrca = path.join(orcaDir, 'orca');
  fs.writeFileSync(
    fakeOrca,
    '#!/bin/sh\ncase "$1" in\n  status) printf \'{"ok":true,"result":{"runtime":{"reachable":true}}}\\n\' ;;\n  *) printf \'{"ok":true,"result":{"runs":[]}}\\n\' ;;\nesac\n',
    { mode: 0o755 }
  );

  try {
    await withScratchServer({
      initialCoord,
      preloadLines: ["globalThis.fetch = async () => { throw Error('Unexpected external request'); };"],
      extraEnv: { ORCA_CLI_COMMAND: fakeOrca }
    }, async ({ fetchJson }) => {
      const live = await fetchJson('/api/live/state?source=orca');
      const fullCoord = await fetchJson('/api/coordination');

      const liveHandoffs = live.snapshot.coordination.handoffs;
      assert.equal(liveHandoffs.length, 1);
      assert.equal(Object.hasOwn(liveHandoffs[0], 'events'), false);
      assert.equal(liveHandoffs[0].eventCount, 2);
      assert.equal(liveHandoffs[0].lastType, 'hermes.acknowledged');
      assert.equal(liveHandoffs[0].lastAt, '2026-12-12T00:01:00.000Z');

      const liveProjectHandoffs = live.snapshot.coordination.projects['payload-probe'].handoffs;
      assert.equal(liveProjectHandoffs.length, 1);
      assert.equal(Object.hasOwn(liveProjectHandoffs[0], 'events'), false);
      assert.equal(liveProjectHandoffs[0].eventCount, 2);

      assert.equal(Array.isArray(fullCoord.handoffs[0].events), true);
      assert.equal(fullCoord.handoffs[0].events.length, 2);
      assert.equal(Array.isArray(fullCoord.projects['payload-probe'].handoffs[0].events), true);
      assert.equal(fullCoord.projects['payload-probe'].handoffs[0].events.length, 2);
    });
  } finally {
    fs.rmSync(orcaDir, { recursive: true, force: true });
  }
});

test('server live feed strips handoff events once per cache fill while /api/coordination keeps events', {
  skip: typeof (await import('node:module')).registerHooks !== 'function' && 'registerHooks needs Node >= 22.15'
}, async () => {
  const traceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-live-trace-'));
  const trace = path.join(traceDir, 'live-view-trace.log');
  const traceCount = () => {
    try { return fs.readFileSync(trace, 'utf8').trim().split('\n').filter(Boolean).length; } catch { return 0; }
  };

  try {
    await withScratchServer({
      initialCoord: `${coordEvent('1', 'payload-probe', '2026-12-12T00:00:00.000Z')}\n`,
      preloadLines: [
        "import { appendFileSync } from 'node:fs';",
        "import * as nodeModule from 'node:module';",
        "const { registerHooks } = nodeModule;",
        "globalThis.fetch = async () => { throw Error('Unexpected external request'); };",
        "globalThis.__a2mRecordLiveViewCall = () => {",
        "  if (process.env.A2M_LIVE_VIEW_TRACE) appendFileSync(process.env.A2M_LIVE_VIEW_TRACE, 'call\\n');",
        "};",
        "if (typeof registerHooks === 'function') {",
        "  registerHooks({",
        "    load(url, context, nextLoad) {",
        "      const result = nextLoad(url, context);",
        "      if (!url.endsWith('/src/live-state.mjs')) return result;",
        "      const src = typeof result.source === 'string' ? result.source : Buffer.from(result.source).toString('utf8');",
        "      const needle = 'export function liveCoordinationView(';",
        "      if (!src.includes(needle)) throw new Error('liveCoordinationView signature missing');",
        "      return {",
        "        ...result,",
        "        source: src.replace(",
        "          needle,",
        "          'export function liveCoordinationView(coordination) { globalThis.__a2mRecordLiveViewCall?.(); return __origLiveCoordinationView(coordination); } function __origLiveCoordinationView('",
        "        )",
        "      };",
        "    }",
        "  });",
        "}"
      ],
      extraEnv: { A2M_LIVE_VIEW_TRACE: trace }
    }, async ({ coord, fetchJson }) => {
      // Poll back to back without sleeps so all three requests stay within
      // the 5 s LIVE_TTL_MS cache window and share the initial fill.
      const firstLive = await fetchJson('/api/live/state?source=dispatch');
      const secondLive = await fetchJson('/api/live/state?source=dispatch');
      const fullCoord = await fetchJson('/api/coordination');

      assert.equal(traceCount(), 1, 'cached polls reuse liveCoordinationView once per fill');
      const firstHandoff = firstLive.snapshot.coordination.handoffs[0];
      assert.equal(Object.hasOwn(firstHandoff, 'events'), false);
      assert.equal(firstHandoff.eventCount, 1);
      assert.equal(Object.hasOwn(secondLive.snapshot.coordination.handoffs[0], 'events'), false);
      assert.equal(Array.isArray(fullCoord.handoffs[0].events), true);
      assert.equal(fullCoord.handoffs[0].events.length, 1);

      fs.appendFileSync(coord, `${coordEvent('2', 'payload-probe', '2026-12-12T00:01:00.000Z')}\n`);
      // A journal write invalidates the coordination cache immediately. The live
      // poll freshness window can defer the next collection briefly, so wait for
      // it before asserting the refreshed shared cache.
      await new Promise((resolve) => setTimeout(resolve, 1100));
      const grownLive = await fetchJson('/api/live/state?source=dispatch');
      await fetchJson('/api/live/state?source=dispatch');
      assert.equal(grownLive.snapshot.coordination.handoffs.length, 2);
      for (const h of grownLive.snapshot.coordination.handoffs) assert.equal(Object.hasOwn(h, 'events'), false);
      assert.equal(traceCount(), 2, 'new cache fill invokes liveCoordinationView once more');
    });
  } finally {
    fs.rmSync(traceDir, { recursive: true, force: true });
  }
});
