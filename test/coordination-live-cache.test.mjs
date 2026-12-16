// Live coordination snapshot cache (stall fix 2): the dashboard must serve
// repeated polls from a stat-signature cache instead of replaying the
// coordination logs on every request.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as nodeModule from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { startServer } from './helpers/server.mjs';

import {
  coordinationSignature,
  defaultCoordinationLog,
  deriveCoordination,
  sharedCoordinationLog,
} from '../src/coordination.mjs';

const TOKEN = 'live-cache-test';

const coordEvent = (id, objective, project, at = new Date().toISOString()) => ({
  id, at, type: 'objective.submitted', project, objective,
  correlationId: `corr-${id}`, handoffId: `fleet/${project}/corr-${id}`,
});
const inboxEvent = (id, detail, at = new Date().toISOString()) => ({
  id, at, type: 'supervision.report', status: 'blocked', severity: 'high',
  detail, project: 'cache-probe', correlationId: `corr-${id}`,
});

describe('coordinationSignature', () => {
  it('uses the same default paths as readCoordination and stats, not reads', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-sig-'));
    const file = path.join(dir, 'coordination.jsonl');
    const shared = path.join(dir, 'shared.jsonl');
    process.env.AGENT2MIND_COORDINATION_LOG = file;
    process.env.AGENT2MIND_SHARED_COORDINATION_LOG = shared;
    try {
      assert.equal(defaultCoordinationLog(), file);
      assert.equal(sharedCoordinationLog(), shared);
      fs.writeFileSync(file, JSON.stringify(coordEvent('a', 'probe A', 'cache-probe')) + '\n');
      const sig = coordinationSignature();
      assert.equal(sig, coordinationSignature({ file, shared }));
      // The size segment matches the file on disk: the signature observes
      // metadata, never content.
      const size = fs.statSync(file).size;
      assert.ok(sig.includes(`:${size}:`), `signature carries size ${size}: ${sig}`);
      assert.equal(sig, coordinationSignature(), 'stable while the logs are untouched');
      fs.appendFileSync(file, JSON.stringify(coordEvent('b', 'probe B', 'cache-probe')) + '\n');
      assert.notEqual(coordinationSignature(), sig, 'an append changes the signature');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
      delete process.env.AGENT2MIND_COORDINATION_LOG;
      delete process.env.AGENT2MIND_SHARED_COORDINATION_LOG;
    }
  });

  it('reports a missing log as -', () => {
    const missing = path.join(os.tmpdir(), `a2m-missing-${process.pid}.jsonl`);
    assert.equal(coordinationSignature({ file: missing, shared: null }), '-|-');
  });
});

describe('live coordination cache (server)', () => {
  let root; let server; let base; let coord; let shared; let inbox; let clock; let scans; let now;
  const advance = (ms) => fs.writeFileSync(clock, String(now += ms));
  const headers = { authorization: `Bearer ${TOKEN}` };
  const getCoordination = async () => {
    const response = await fetch(`${base}/api/coordination`, { headers });
    assert.equal(response.status, 200);
    return response.json();
  };
  const getNotices = async () => {
    const response = await fetch(`${base}/api/notices`, { headers });
    assert.equal(response.status, 200);
    return response.json();
  };

  before(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-live-cache-'));
    coord = path.join(root, 'coordination.jsonl');
    shared = path.join(root, 'shared.jsonl');
    inbox = path.join(root, 'inbox.jsonl');
    clock = path.join(root, 'clock');
    scans = path.join(root, 'scans');
    now = Date.now();
    advance(0);
    fs.writeFileSync(coord, JSON.stringify(coordEvent('a', 'probe A', 'cache-probe')) + '\n');
    fs.writeFileSync(shared, '');
    fs.writeFileSync(inbox, JSON.stringify(inboxEvent('i1', 'Worker failed on probe')) + '\n');

    const preload = path.join(root, 'no-network.mjs');
    fs.writeFileSync(preload, `
      import fs from 'node:fs';
      import * as nodeModule from 'node:module';
      Date.now = () => Number(fs.readFileSync(${JSON.stringify(clock)}, 'utf8'));
      globalThis.fetch = async () => { throw Error("Unexpected external request"); };
      nodeModule.registerHooks?.({
        load(url, context, nextLoad) {
          const result = nextLoad(url, context);
          if (!url.endsWith('/src/coordination.mjs')) return result;
          const source = Buffer.from(result.source).toString('utf8').replace('function readIndex(', \`
            function readIndex(file, warnings) {
              const entries = untrackedReadIndex(file, warnings);
              const iterate = entries[Symbol.iterator];
              return new Proxy(entries, {
                get(target, key, receiver) {
                  if (key !== Symbol.iterator) return Reflect.get(target, key, receiver);
                  return function* () {
                    fs.appendFileSync(${JSON.stringify(scans)}, file + '\\\\n');
                    yield* iterate.call(entries);
                  };
                }
              });
            }
            function untrackedReadIndex(
          \`);
          return { ...result, source };
        }
      });
    `);
    server = await startServer({
      args: ['--import', preload],
      env: {
        A2M_TOKEN: TOKEN, A2M_ASSESSMENTS: 'off', A2M_FLEET_AUDIT: 'off', A2M_GEO_REFRESH: 'off',
        A2M_CAPABILITY_REGISTRY: 'off', A2M_COORDINATION_TTL_MS: '2000',
        A2M_COORDINATION_PROJECT_TTL_MS: '1500',
        AGENT2MIND_DATA: root, AGENT2MIND_STATE: root,
        AGENT2MIND_AGENT_HOME: root, AGENT2MIND_PROJECT_ROOTS: root,
        AGENT2MIND_COORDINATION_LOG: coord,
        AGENT2MIND_SHARED_COORDINATION_LOG: shared,
        AGENT2MIND_COORDINATION_INBOX: inbox,
        OPENROUTER_API_KEY: '',
      },
    });
    base = server.base;
    assert.ok(server.port > 0, 'dashboard server started');
  });

  after(async () => {
    await server?.stop();
    try {
      for (const file of [coord, shared, inbox]) fs.chmodSync(file, 0o600);
    } catch {}
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('serves repeats from cache, sees appends, and re-derives after the TTL', async () => {
    const first = await getCoordination();
    assert.equal(first.ok, true);
    assert.ok(Array.isArray(first.handoffs));
    assert.equal(first.handoffs.length, 1);
    assert.equal(first.handoffs[0].objective, 'probe A');

    // Unreadable logs, unchanged signature: a cache hit must not re-read,
    // so the snapshot still carries event A instead of read warnings/empties.
    fs.chmodSync(coord, 0o000);
    fs.chmodSync(shared, 0o000);
    const cached = await getCoordination();
    assert.equal(cached.handoffs.length, 1);
    assert.equal(cached.handoffs[0].objective, 'probe A');
    assert.deepEqual(cached.warnings, first.warnings);

    // An append changes the signature, so the next poll sees the new event.
    fs.chmodSync(coord, 0o600);
    fs.chmodSync(shared, 0o600);
    fs.appendFileSync(coord, JSON.stringify(coordEvent('b', 'probe B', 'cache-probe-2')) + '\n');
    const grown = await getCoordination();
    assert.equal(grown.handoffs.length, 2);
    assert.deepEqual(
      new Set(grown.handoffs.map((h) => h.objective)),
      new Set(['probe A', 'probe B']),
    );

    // After the TTL the value is re-derived even when the signature is
    // unchanged: with the logs unreadable the re-read yields no handoffs.
    fs.chmodSync(coord, 0o000);
    fs.chmodSync(shared, 0o000);
    advance(2000);
    const expired = await getCoordination();
    assert.equal(expired.handoffs.length, 0);
    fs.chmodSync(coord, 0o600);
    fs.chmodSync(shared, 0o600);
  });

  it('caches the inbox read but derives notices fresh per request', async () => {
    const first = await getNotices();
    assert.equal(first.ok, true);
    assert.equal(first.notices.length, 1);

    // Unreadable inbox, unchanged signature: the cached events still produce
    // the same notice (only the per-request `at` timestamp moves).
    fs.chmodSync(inbox, 0o000);
    const cached = await getNotices();
    assert.deepEqual(cached.notices, first.notices);
    fs.chmodSync(inbox, 0o600);

    // An append changes the inbox signature, so the next poll sees it,
    // derived with the request's own now/dismissed options.
    fs.appendFileSync(inbox, JSON.stringify(inboxEvent('i2', 'Another worker failed')) + '\n');
    const grown = await getNotices();
    assert.equal(grown.notices.length, 2);
  });

  it('keeps older project handoffs when another project fills the fleet window', async () => {
    advance(2000);
    const at = (offset) => new Date(Date.UTC(2026, 0, 1) + offset * 1000).toISOString();
    const busyHandoff = coordEvent('a', 'Busy objective', 'A');
    const busy = Array.from({ length: 1200 }, (_, i) => ({
      ...busyHandoff, id: `a-${i}`, at: at(i + 5), type: 'jev.check.requested',
    }));
    const objective = coordEvent('b-0', 'Quiet objective', 'B', at(0));
    const quiet = ['hermes.acknowledged', 'assignment.authorized', 'dispatch.requested', 'dispatch.acknowledged']
      .map((type, i) => ({ ...objective, id: `b-${i + 1}`, at: at(i + 1), type }));
    const common = coordEvent('common', 'Fleet objective', undefined, at(1205));
    fs.writeFileSync(shared, [objective, ...quiet].map(JSON.stringify).join('\n') + '\n');
    fs.writeFileSync(coord, [...busy, common].map(JSON.stringify).join('\n') + '\n');
    fs.writeFileSync(scans, '');

    const { ok, source, inbox: reports, warnings, projects, ...fleet } = await getCoordination();
    const fleetWindow = [...busy.slice(-999), common];
    const now = Date.parse(fleet.generatedAt);
    const jsonValue = (value) => JSON.parse(JSON.stringify(value));
    assert.deepEqual(fleet, jsonValue(deriveCoordination(fleetWindow, { now })));
    const { recent, ...expectedBusy } = deriveCoordination(fleetWindow, { now: Date.parse(projects.A.generatedAt), project: 'A' });
    assert.deepEqual(projects.A, jsonValue(expectedBusy));
    assert.deepEqual(Object.keys(projects).sort(), ['A', 'B']);
    assert.deepEqual(projects.B.handoffs.map(({ id, objective }) => ({ id, objective })), [
      { id: common.handoffId, objective: common.objective },
      { id: objective.handoffId, objective: objective.objective },
    ]);
    assert.equal(projects.B.handoffs[1].events.length, 5);
    if (nodeModule.registerHooks) {
      assert.deepEqual(fs.readFileSync(scans, 'utf8').trim().split('\n'), [shared, coord],
        'one index traversal per log for the fleet and both project summaries');
    }
  });

  it('refreshes projects on their own TTL even when only an earlier poll saw the append', async () => {
    advance(2000);
    fs.writeFileSync(shared, '');
    fs.writeFileSync(coord, JSON.stringify(coordEvent('first', 'First', 'A')) + '\n');
    const first = await getCoordination();
    advance(100);
    fs.appendFileSync(coord, [
      coordEvent('second', 'Second', 'A'),
      coordEvent('third', 'Third', 'B'),
    ].map(JSON.stringify).join('\n') + '\n');
    const grown = await getCoordination();
    assert.equal(grown.handoffs.length, 3);
    assert.notEqual(grown.generatedAt, first.generatedAt);
    assert.deepEqual(grown.projects, first.projects);

    advance(1399);
    assert.deepEqual((await getCoordination()).projects, first.projects);
    advance(1);
    const refreshed = await getCoordination();
    assert.equal(refreshed.generatedAt, grown.generatedAt, 'the fleet TTL has yet to expire');
    assert.equal(refreshed.projects.A.handoffs.length, 2);
    assert.equal(refreshed.projects.B.handoffs.length, 1);
  });
});
