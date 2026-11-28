import test from 'node:test';
import assert from 'node:assert/strict';
import { laneHealthCell, projectAuditEntry, projectAuditSummary, createProjectsAuditCache } from '../src/projects-audit.mjs';

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function report(overrides = {}) {
  return {
    project: 'agent2mind',
    generatedAt: '2026-11-28T12:00:00.000Z',
    lanes: [
      {
        agent: 'copilot', lane: 'core', verdict: 'ok',
        findings: [{ code: 'used-recently', severity: 'info', detail: 'used 2h ago' }]
      },
      {
        agent: 'pi', lane: 'tests', verdict: 'stale',
        findings: [
          { code: 'verification-old', severity: 'block', detail: 'last verified 20d ago' },
          { code: 'live-model', severity: 'info', detail: 'live model matches pin' }
        ]
      },
      {
        agent: 'grok', lane: 'perf', verdict: 'not-routable',
        findings: [{ code: 'not-ready', severity: 'block', detail: 'lane is not ready' }]
      }
    ],
    summary: { project: 'agent2mind', lanes: 3, ok: 1, stale: 1, notRoutable: 1 },
    ...overrides
  };
}

test('projectAuditSummary keeps the summary and drops info findings', () => {
  const out = projectAuditSummary(report());
  assert.deepEqual(out.summary, { project: 'agent2mind', lanes: 3, ok: 1, stale: 1, notRoutable: 1 });
  assert.deepEqual(out.lanes, [
    { agent: 'copilot', lane: 'core', verdict: 'ok', findings: [] },
    {
      agent: 'pi', lane: 'tests', verdict: 'stale',
      findings: [{ code: 'verification-old', severity: 'block', detail: 'last verified 20d ago' }]
    },
    {
      agent: 'grok', lane: 'perf', verdict: 'not-routable',
      findings: [{ code: 'not-ready', severity: 'block', detail: 'lane is not ready' }]
    }
  ]);
});

test('projectAuditSummary tolerates a missing report', () => {
  assert.deepEqual(projectAuditSummary(null), { summary: null, lanes: [] });
  assert.deepEqual(projectAuditSummary({}), { summary: null, lanes: [] });
});

test('projectAuditEntry maps a failed audit to { error }', () => {
  assert.deepEqual(projectAuditEntry({ ok: false, report: null, error: 'boom' }), { error: 'boom' });
  assert.deepEqual(projectAuditEntry({ ok: false, report: null, error: '' }), { error: 'audit failed' });
  const entry = projectAuditEntry({ ok: true, report: report(), error: null });
  assert.equal(entry.summary.notRoutable, 1);
  assert.equal(entry.lanes.length, 3);
});

test('laneHealthCell gives ok/warn/bad and omits zero counts', () => {
  assert.deepEqual(laneHealthCell({ ok: 6, stale: 1, notRoutable: 3 }), { text: '6 ok · 1 stale · 3 blocked', cls: 'bad' });
  assert.deepEqual(laneHealthCell({ ok: 6, stale: 1, notRoutable: 0 }), { text: '6 ok · 1 stale', cls: 'warn' });
  assert.deepEqual(laneHealthCell({ ok: 10, stale: 0, notRoutable: 0 }), { text: '10 ok', cls: 'ok' });
  assert.deepEqual(laneHealthCell({ ok: 0, stale: 2, notRoutable: 0 }), { text: '2 stale', cls: 'warn' });
  assert.deepEqual(laneHealthCell({ ok: 0, stale: 0, notRoutable: 4 }), { text: '4 blocked', cls: 'bad' });
  assert.deepEqual(laneHealthCell(null), { text: '—', cls: 'ok' });
});

test('createProjectsAuditCache shares one computation between concurrent get() calls', async () => {
  let calls = 0;
  const gate = deferred();
  const cache = createProjectsAuditCache({ compute: () => { calls++; return gate.promise; }, now: () => 1000 });
  const p1 = cache.get();
  const p2 = cache.get();
  gate.resolve('v1');
  assert.equal(await p1, 'v1');
  assert.equal(await p2, 'v1');
  assert.equal(calls, 1);
});

test('createProjectsAuditCache serves the TTL cache and recomputes after expiry', async () => {
  let calls = 0;
  let clock = 0;
  const cache = createProjectsAuditCache({ compute: async () => `v${++calls}`, ttlMs: 100, now: () => clock });
  assert.equal(await cache.get(), 'v1');
  assert.equal(await cache.get(), 'v1');
  assert.equal(calls, 1);
  clock += 99;
  assert.equal(await cache.get(), 'v1');
  assert.equal(calls, 1);
  clock += 1;
  assert.equal(await cache.get(), 'v2');
  assert.equal(calls, 2);
});

test('createProjectsAuditCache refresh bypasses a fresh cache', async () => {
  let calls = 0;
  const cache = createProjectsAuditCache({ compute: async () => `v${++calls}`, now: () => 1000 });
  assert.equal(await cache.get(), 'v1');
  assert.equal(await cache.get({ refresh: true }), 'v2');
  assert.equal(calls, 2);
});

test('createProjectsAuditCache queues exactly one more compute for a refresh during a running compute', async () => {
  let calls = 0;
  const first = deferred();
  const cache = createProjectsAuditCache({
    compute: () => (calls++ === 0 ? first.promise : Promise.resolve(`v${calls}`)),
    now: () => 1000
  });
  const p1 = cache.get();
  const pRefresh = cache.get({ refresh: true });
  first.resolve('v1');
  assert.equal(await p1, 'v1');
  assert.equal(await pRefresh, 'v2');
  assert.equal(calls, 2);
});

test('createProjectsAuditCache coalesces repeated refreshes into one queued run', async () => {
  let calls = 0;
  const first = deferred();
  const cache = createProjectsAuditCache({
    compute: () => (calls++ === 0 ? first.promise : Promise.resolve(`v${calls}`)),
    now: () => 1000
  });
  const p1 = cache.get();
  const r1 = cache.get({ refresh: true });
  const r2 = cache.get({ refresh: true });
  first.resolve('v1');
  assert.equal(await p1, 'v1');
  assert.equal(await r1, 'v2');
  assert.equal(await r2, 'v2');
  assert.equal(calls, 2);
});

test('createProjectsAuditCache does not poison the cache when compute throws', async () => {
  let calls = 0;
  const cache = createProjectsAuditCache({
    compute: () => (++calls === 1 ? Promise.reject(new Error('boom')) : Promise.resolve('recovered')),
    now: () => 1000
  });
  await assert.rejects(cache.get(), /boom/);
  assert.equal(await cache.get(), 'recovered');
  assert.equal(calls, 2);
});

test('createProjectsAuditCache recovers when compute throws synchronously', async () => {
  let calls = 0;
  const cache = createProjectsAuditCache({
    compute: () => {
      if (++calls === 1) throw new Error('sync boom');
      return Promise.resolve('recovered');
    },
    now: () => 1000
  });
  await assert.rejects(cache.get(), /sync boom/);
  assert.equal(await cache.get(), 'recovered');
  assert.equal(calls, 2);
});
