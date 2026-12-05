import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { runFleetAudit, scheduleTick } from '../src/audit-schedule.mjs';
import { readCoordination, readCoordinationInbox } from '../src/coordination.mjs';

const HOUR = 3600e3;
const NOW = Date.parse('2026-11-28T12:00:00Z');

function lane(overrides = {}) {
  return { agent: 'copilot', model: 'mai-code-2', capabilities: ['core'], verifiedAt: new Date(NOW).toISOString(), ...overrides };
}

async function fixture(t, projects) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'audit-schedule-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const scan = { home: dir, projects: [] };
  for (const [name, lanes] of Object.entries(projects)) {
    const projectRoot = path.join(dir, 'projects', name);
    const fleet = lanes && { project: name, lanes };
    if (fleet) {
      const fleetDir = path.join(projectRoot, 'docs', 'agents');
      await fs.mkdir(fleetDir, { recursive: true });
      await fs.writeFile(path.join(fleetDir, 'fleet.json'), JSON.stringify(fleet));
    }
    scan.projects.push({ name, dir: projectRoot, fleet });
  }
  const caps = {
    agents: [
      { id: 'copilot', currentModel: 'mai-code-2' },
      { id: 'pi', currentModel: 'test-model', capacity: { provider: 'openrouter' } }
    ],
    generatedAt: new Date(NOW).toISOString()
  };
  const inboxFile = path.join(dir, 'inbox.jsonl');
  const logFile = path.join(dir, 'coordination.jsonl');
  const deps = {
    stateFile: path.join(dir, 'fleet-audit-state.json'),
    reportDir: path.join(dir, 'fleet-audit'),
    inboxFile,
    coordinationOptions: { file: logFile, shared: null },
    scanAll: async () => scan,
    readCapabilities: () => caps,
    registrySnapshot: () => null,
    dispatchRuns: async () => [],
    refreshProviderCredits: async () => ({ providers: {} }),
    readProviderCredits: () => null,
    readDryAgents: () => new Map()
  };
  return { deps, scan, inbox: () => readCoordinationInbox({ file: inboxFile }).events,
    log: () => readCoordination({ file: logFile, shared: null }).events };
}

test('persists independent credit and audit cadences and writes private reports', async (t) => {
  const { deps, inbox, log } = await fixture(t, { good: [lane()], unassigned: [], missing: null });
  let refreshes = 0;
  deps.refreshProviderCredits = async () => { refreshes++; return { providers: {} }; };
  const tick = (hours) => scheduleTick({ now: NOW + hours * HOUR, deps });
  assert.equal((await tick(0)).audits.length, 1);
  assert.equal(refreshes, 1);
  assert.equal((await tick(1)).audits.length, 0);
  assert.equal(refreshes, 1);
  assert.equal((await tick(7)).audits.length, 0);
  assert.equal(refreshes, 2);
  assert.equal((await tick(8 * 24)).audits.length, 1);
  assert.equal(refreshes, 3);

  const file = path.join(deps.reportDir, 'good-2026-11-28.md');
  assert.match(await fs.readFile(file, 'utf8'), /Summary: 1 lanes · 1 ok · 0 stale · 0 not routable/);
  for (const target of [file, deps.stateFile, deps.inboxFile]) {
    assert.equal((await fs.stat(target)).mode & 0o777, 0o600);
  }
  assert.equal((await fs.stat(deps.reportDir)).mode & 0o777, 0o700);
  assert.deepEqual(inbox().map((e) => [e.type, e.actor, e.to, e.project, e.severity]), [
    ['supervision.report', 'hermes', 'claude', 'good', 'info'],
    ['supervision.report', 'hermes', 'claude', 'good', 'info']
  ]);
  assert.ok(inbox().some((event) => event.detail.includes(file)));
  assert.deepEqual(inbox().map((event) => event.id).sort(), log().map((event) => event.id).sort());
});

test('credit alerts track transitions without including balances', async (t) => {
  const { deps, inbox } = await fixture(t, {});
  let status = 'ok';
  let openrouter = 'unknown';
  deps.refreshProviderCredits = async () => ({ providers: {
    deepseek: { status, balances: [{ total: 0, currency: 'USD' }] },
    openrouter: { status: openrouter, balances: [{ total: 1, currency: 'USD' }] }
  } });
  const tick = (hours) => scheduleTick({ now: NOW + hours * HOUR, deps });
  assert.equal((await tick(0)).posted.length, 0);

  status = 'empty';
  openrouter = 'low';
  assert.equal((await tick(7)).posted.length, 2);
  assert.equal((await tick(14)).posted.length, 0);
  status = 'unknown';
  openrouter = 'ok';
  assert.equal((await tick(21)).posted.length, 1);
  status = 'ok';
  assert.equal((await tick(28)).posted.length, 1);

  assert.deepEqual(inbox().map((event) => [event.severity, event.detail]), [
    ['info', 'DeepSeek account topped up - lanes back: dsh'],
    ['info', 'OpenRouter account topped up - lanes back: pi'],
    ['medium', 'OpenRouter account is running low - top up soon. Lanes: pi'],
    ['high', 'DeepSeek account is empty - needs a top-up. Paused lanes: dsh']
  ]);
  assert.ok(inbox().every((event) => event.status === 'provider-credit' && !/\d|USD/.test(event.detail)));
});

test('failed credit refresh and project audit leave the remaining audits running', async (t) => {
  const { deps, inbox } = await fixture(t, {
    failing: [lane({ agent: 'broken' })],
    blocked: [lane({ verifiedAt: null }), lane({ ready: false })],
    stale: [lane({ verifiedAt: null })],
    good: [lane()]
  });
  deps.refreshProviderCredits = async () => { throw new Error('provider unavailable'); };
  deps.dispatchRuns = async ({ agent }) => {
    if (agent === 'broken') throw new Error('history unavailable');
    return [];
  };
  const result = await scheduleTick({ now: NOW, deps });
  assert.equal(result.credits.ok, false);
  assert.equal(result.audits.find((audit) => audit.project === 'failing').error, 'history unavailable');
  assert.deepEqual(inbox().map((event) => [event.project, event.severity]), [
    ['good', 'info'], ['stale', 'medium'], ['blocked', 'high']
  ]);
});

test('manual audit forwards the scan home and since window and refreshes only when requested', async (t) => {
  const { deps, scan } = await fixture(t, { manual: [lane()] });
  const projectRoot = scan.projects[0].dir;
  const calls = [];
  deps.now = () => NOW;
  deps.dispatchRuns = async (options) => { calls.push(options); return []; };
  deps.readProviderCredits = () => assert.fail('the requested refresh should supply credit data');
  deps.refreshProviderCredits = async () => ({ at: '2026-11-28T12:00:00.000Z', providers: {} });
  const result = await runFleetAudit({ projectRoot, scan, since: 7, refreshCredits: true, deps });

  assert.equal(result.ok, true);
  assert.equal(result.report.summary.creditsAt, '2026-11-28T12:00:00.000Z');
  assert.deepEqual(calls, [{
    agent: 'copilot', home: scan.home, worktreeRoot: path.join(path.dirname(projectRoot), '.worktrees', 'manual'),
    since: 7, now: NOW
  }]);
  const missing = await runFleetAudit({ projectRoot: path.join(scan.home, 'missing'), scan, deps });
  assert.equal(missing.ok, false);
  assert.match(missing.error, /^no fleet\.json at /);
});

test('a scheduled tick shares one assessment mark read across two projects', async (t) => {
  const { deps } = await fixture(t, { first: [lane()], second: [lane()] });
  let reads = 0;
  deps.readDryAgents = () => {
    reads++;
    return new Map([['copilot', { at: new Date(NOW).toISOString() }]]);
  };

  const { audits } = await scheduleTick({ now: NOW, deps });

  assert.equal(reads, 1);
  assert.deepEqual(audits.map(({ project, report }) => [project, report?.summary.notRoutable]), [
    ['first', 1], ['second', 1]
  ]);
});

test('overlapping ticks post each audit and credit notice only once', async (t) => {
  const { deps, scan, inbox } = await fixture(t, { first: [lane()], second: [lane()] });
  let refreshes = 0;
  let scans = 0;
  deps.refreshProviderCredits = async () => {
    refreshes++;
    await delay(10);
    return { providers: { deepseek: { status: 'low' } } };
  };
  deps.scanAll = async () => {
    scans++;
    await delay(10);
    return scan;
  };
  const tick = () => scheduleTick({ now: NOW, deps });
  const [winner, skipped] = await Promise.all([tick(), tick()]);

  assert.deepEqual(skipped, { credits: null, audits: [], posted: [], skipped: 'locked' });
  assert.deepEqual(winner.audits.map(({ project, ok }) => [project, ok]), [['first', true], ['second', true]]);
  assert.equal(winner.posted.length, 3);
  await assert.rejects(fs.stat(`${deps.stateFile}.lock`), { code: 'ENOENT' });
  assert.deepEqual(await tick(), { credits: null, audits: [], posted: [] });
  assert.equal(refreshes, 1);
  assert.equal(scans, 1);
  assert.deepEqual(inbox().map(({ status, project }) => `${status}:${project}`).sort(), [
    'fleet-audit:first', 'fleet-audit:second', 'provider-credit:fleet'
  ]);
});

test('a fresh lock from another pid is respected before reading state', async (t) => {
  const { deps, inbox } = await fixture(t, { project: [lane()] });
  const lock = `${deps.stateFile}.lock`;
  const content = JSON.stringify({ pid: process.pid + 1, at: new Date(NOW).toISOString() });
  // Reading this state path before checking the lock would throw EISDIR.
  await fs.mkdir(deps.stateFile);
  await fs.writeFile(lock, content);
  const old = new Date(NOW - HOUR);
  await fs.utimes(lock, old, old);

  assert.deepEqual(await scheduleTick({ now: NOW, deps }), { credits: null, audits: [], posted: [], skipped: 'locked' });
  assert.equal(await fs.readFile(lock, 'utf8'), content);
  assert.deepEqual(inbox(), []);
});

test('a stale lock is taken over using its timestamp or mtime when unreadable', async (t) => {
  const old = new Date(NOW - HOUR);
  const current = new Date(NOW);
  for (const [content, modified] of [
    [JSON.stringify({ pid: process.pid + 1, at: old.toISOString() }), current],
    ['incomplete JSON', old]
  ]) {
    const { deps } = await fixture(t, { project: [lane()] });
    const lock = `${deps.stateFile}.lock`;
    await fs.writeFile(lock, content);
    await fs.utimes(lock, modified, modified);
    const refresh = deps.refreshProviderCredits;
    deps.refreshProviderCredits = async (options) => {
      assert.deepEqual(JSON.parse(await fs.readFile(lock, 'utf8')), { pid: process.pid, at: current.toISOString() });
      assert.equal((await fs.stat(lock)).mode & 0o777, 0o600);
      return refresh(options);
    };

    const result = await scheduleTick({ now: NOW, deps });
    assert.deepEqual(result.credits, { providers: {} });
    assert.equal(result.audits[0].ok, true);
    await assert.rejects(fs.stat(lock), { code: 'ENOENT' });
  }
});

test('a throwing tick releases its lock', async (t) => {
  const { deps } = await fixture(t, {});
  const lock = `${deps.stateFile}.lock`;
  deps.refreshProviderCredits = async () => {
    await fs.stat(lock);
    await fs.mkdir(deps.stateFile);
    return { providers: {} };
  };
  await assert.rejects(scheduleTick({ now: NOW, deps }), { code: 'EISDIR' });
  await assert.rejects(fs.stat(lock), { code: 'ENOENT' });
});
