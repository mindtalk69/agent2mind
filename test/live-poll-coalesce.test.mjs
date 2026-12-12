import test from 'node:test';
import assert from 'node:assert/strict';
import { createLiveFeed } from '../src/live-state.mjs';
import { startServer } from './helpers/server.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const task = { id: 't1', lifecycle: 'queued', state: 'queued', agent: 'goose', attemptId: 'a1', attempt: 1 };
const availability = [{ id: 'goose', availability: 'ready', readiness: 'ready' }];

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

test('concurrent refreshes share one collection', async () => {
  const pending = deferred();
  let calls = 0;
  const feed = createLiveFeed({
    collect: async () => { calls += 1; await pending.promise; return { tasks: [task], availability }; }
  });
  const first = feed.refresh({ maxAgeMs: 1000 });
  const second = feed.refresh({ maxAgeMs: 1000 });
  assert.equal(calls, 1);
  pending.resolve();
  await Promise.all([first, second]);
  assert.equal(calls, 1);
});

test('refresh respects successful collection freshness but retries failed collection', async () => {
  let time = 0;
  let calls = 0;
  let fail = false;
  const feed = createLiveFeed({
    now: () => new Date(time),
    collect: async () => {
      calls += 1;
      if (fail) throw new Error('failed');
      return { tasks: [task], availability };
    }
  });

  await feed.refresh({ maxAgeMs: 1000 });
  time = 999;
  assert.deepEqual(await feed.refresh({ maxAgeMs: 1000 }), { ok: true, cached: true });
  assert.equal(calls, 1);
  time = 1000;
  await feed.refresh({ maxAgeMs: 1000 });
  assert.equal(calls, 2);

  time = 2000;
  fail = true;
  assert.equal((await feed.refresh({ maxAgeMs: 1000 })).ok, false);
  fail = false;
  await feed.refresh({ maxAgeMs: 1000 });
  assert.equal(calls, 4);
});

test('refresh without arguments still forces a collection', async () => {
  let calls = 0;
  const feed = createLiveFeed({ collect: async () => ({ tasks: [task], availability: (++calls, availability) }) });
  await feed.refresh();
  await feed.refresh();
  assert.equal(calls, 2);
});

test('HTTP patch response does not build a snapshot', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-live-poll-'));
  const preload = path.join(root, 'preload.mjs');
  const trace = path.join(root, 'snapshot-trace');
  const { registerHooks } = await import('node:module');
  if (typeof registerHooks !== 'function') {
    t.skip('node:module registerHooks is unavailable');
    return;
  }
  fs.writeFileSync(preload, `
    import { appendFileSync } from 'node:fs';
    import { registerHooks } from 'node:module';
    registerHooks({
      load(url, context, nextLoad) {
        const result = nextLoad(url, context);
        if (!url.endsWith('/src/live-state.mjs')) return result;
        const source = typeof result.source === 'string' ? result.source : Buffer.from(result.source).toString('utf8');
        return { ...result, source: source.replace('function publicSnapshot(feed, extra = {}) {', 'function publicSnapshot(feed, extra = {}) { globalThis.__liveSnapshot?.();') };
      }
    });
    globalThis.__liveSnapshot = () => appendFileSync(process.env.A2M_SNAPSHOT_TRACE, 'snapshot\\n');
  `);
  let server;
  try {
    server = await startServer({
      args: ['--import', preload],
      env: {
        A2M_SNAPSHOT_TRACE: trace, A2M_TOKEN: 'test', A2M_ASSESSMENTS: 'off', A2M_FLEET_AUDIT: 'off', A2M_GEO_REFRESH: 'off', A2M_CAPABILITY_REGISTRY: 'off',
        AGENT2MIND_DATA: root, AGENT2MIND_STATE: root, AGENT2MIND_AGENT_HOME: root, AGENT2MIND_PROJECT_ROOTS: root
      }
    });
    const headers = { authorization: 'Bearer test' };
    const first = await (await fetch(`${server.base}/api/live/state?source=dispatch`, { headers })).json();
    fs.writeFileSync(trace, '');
    const second = await (await fetch(`${server.base}/api/live/state?source=dispatch&since=${first.snapshot.seq}&boot=${first.snapshot.bootId}`, { headers })).json();
    assert.equal(second.kind, 'patches');
    assert.equal(fs.readFileSync(trace, 'utf8'), '');
  } finally {
    await server?.stop();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
