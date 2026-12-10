import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import cp from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';

// One agy lane is enough: its model listing is the only providerModels() branch
// that shells out, and it used to run through spawnSync on the async scan path.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-startup-'));
const home = path.join(dir, 'home');
const projects = path.join(dir, 'projects');
const bin = path.join(dir, 'bin');
for (const p of [home, projects, bin]) fs.mkdirSync(p, { recursive: true });
fs.writeFileSync(path.join(bin, 'agy'), '');
fs.writeFileSync(path.join(dir, 'agents.json'), JSON.stringify({ version: 1, agents: [
  { id: 'agy', bin: 'agy', lane: 'UI & frontend', catalog: 'antigravity', flag: '--model', flagVerified: true, openrouter: 'vendor', orNote: 'antigravity' }
] }));
// A session log the preload can make slow: spendFromSessions() reads it.
fs.mkdirSync(path.join(home, '.codex', 'sessions'), { recursive: true });
fs.writeFileSync(path.join(home, '.codex', 'sessions', 's.jsonl'),
  JSON.stringify({ timestamp: '2026-11-28T00:00:00Z', model: 'test-model', usage: { input_tokens: 1, output_tokens: 1 } }) + '\n');
Object.assign(process.env, {
  AGENT2MIND_AGENT_HOME: home, AGENT2MIND_DATA: dir, AGENT2MIND_STATE: dir,
  AGENT2MIND_PROJECT_ROOTS: projects, PATH: `${bin}${path.delimiter}${process.env.PATH}`,
  JEV_LOG: path.join(dir, 'gate.jsonl')
});
const scan = await import('../src/scan.mjs');
const capacity = await import('../src/capacity.mjs');

const AGY_OUTPUT = 'model-a\tModel A\nmodel-b\tModel B\n';
// Mirrors FALLBACK in src/agy.mjs, which is what the sync path returns when the
// account listing fails. The async path must return it without shelling out.
const AGY_FALLBACK = [
  'gemini-3.7-flash-high',
  'gemini-3.7-flash-medium',
  'gemini-3.7-flash-low',
  'gemini-3.6-flash-high',
  'gemini-3.6-flash-medium',
  'gemini-3.6-flash-low',
  'gemini-3.1-pro-high',
  'gemini-3.1-pro-low',
  'claude-sonnet-4-6',
  'claude-opus-4-6-thinking',
  'gpt-oss-120b-medium'
];
const withoutTime = ({ generatedAt, ...rest }) => rest;

test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

// Runs before the happy-path scan so the async listing cache is still cold.
test('a failed or empty async agy listing returns the fallback models without a sync child process', async () => {
  let agySyncCalls = 0;
  const isAgy = (command) => String(command).includes('agy');
  mock.method(cp, 'execFileSync', (command) => {
    if (isAgy(command)) { agySyncCalls++; return ''; }
    if (command === 'orca') return 'orca-test\n';
    if (command === 'git') return 'test-branch\n';
    return '';
  });
  mock.method(cp, 'spawnSync', (command) => {
    if (isAgy(command)) agySyncCalls++;
    return { status: 0, stdout: AGY_OUTPUT, stderr: '' };
  });
  syncBuiltinESMExports();
  try {
    for (const outcome of [new Error('agy models timed out'), '']) {
      const actual = await scan.scanAllAsync({ run: async (command, args, options) => {
        if (isAgy(command)) {
          assert.deepEqual(args, ['models']);
          assert.equal(options.timeout, 5000);
          await delay(20);
          if (outcome instanceof Error) throw outcome;
          return outcome;
        }
        if (command === 'orca') return 'orca-test\n';
        if (command === 'git') return 'test-branch\n';
        return '';
      } });
      const agy = actual.agents.find((a) => a.id === 'agy');
      assert.deepEqual(agy.models, AGY_FALLBACK);
      assert.equal(agySyncCalls, 0, 'the failed async listing fell back to a sync child process');
    }
  } finally { mock.restoreAll(); syncBuiltinESMExports(); }
});

test('async scan lists provider models without a synchronous child process', async () => {
  let agySyncCalls = 0;
  const block = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
  const isAgy = (command) => String(command).includes('agy');
  mock.method(cp, 'execFileSync', (command) => {
    if (!isAgy(command)) {
      if (command === 'orca') return 'orca-test\n';
      if (command === 'git') return 'test-branch\n';
      return '';
    }
    agySyncCalls++;
    block();
    return AGY_OUTPUT;
  });
  mock.method(cp, 'spawnSync', (command) => {
    if (!isAgy(command)) return { status: 0, stdout: '', stderr: '' };
    agySyncCalls++;
    block();
    return { status: 0, stdout: AGY_OUTPUT, stderr: '' };
  });
  syncBuiltinESMExports();
  try {
    const gaps = [];
    let last = performance.now();
    const timer = setInterval(() => {
      const now = performance.now();
      gaps.push(now - last);
      last = now;
    }, 20);
    let agyCalls = 0;
    let actual;
    try {
      // Run the async scan first so the sync discovery cache is still cold: a
      // regression to providerModels() must actually shell out here.
      actual = await scan.scanAllAsync({ run: async (command, args, options) => {
        if (String(command).includes('agy')) {
          agyCalls++;
          assert.deepEqual(args, ['models']);
          assert.equal(options.timeout, 5000);
          await delay(250);
          return AGY_OUTPUT;
        }
        if (command === 'orca') return 'orca-test\n';
        if (command === 'git') return 'test-branch\n';
        return '';
      } });
    } finally { clearInterval(timer); }

    assert.equal(agySyncCalls, 0, 'the async scan called a synchronous child-process API');
    assert.equal(agyCalls, 1, 'the agy listing ran once, asynchronously');
    const maxGap = Math.max(...gaps);
    assert.ok(maxGap < 350, `the event loop stalled for ${Math.round(maxGap)}ms during the scan`);

    // The synchronous scan is the reference result (same fields, same models).
    const expected = scan.scanAll();
    assert.deepEqual(withoutTime(actual), withoutTime(expected), 'async and sync scans return the same fields and models');
    const agy = actual.agents.find((a) => a.id === 'agy');
    assert.ok(agy.models.includes('model-a') && agy.models.includes('model-b'));
  } finally { mock.restoreAll(); syncBuiltinESMExports(); }
});

test('the async process sample survives the awaits inside buildState', async () => {
  let syncCalls = 0;
  mock.method(cp, 'spawnSync', () => { syncCalls++; return { status: 0, stdout: '', stderr: '' }; });
  syncBuiltinESMExports();
  try {
    const options = {
      agents: [{ id: 'agy', model: { value: 'test-model' }, openrouter: 'vendor', flagVerified: true, ready: true, dispatchable: true }],
      strategy: [], health: {}, openrouter: {}, projects: [], codex: null, goose: null, overrides: {}, codexRate: null
    };
    const expected = capacity.buildCapacity({ ...options, processLines: ['agy app-server'] });
    const actual = await capacity.withProcessSnapshotAsync(async () => {
      await delay(20);
      return capacity.buildCapacity(options);
    }, { run: async (command) => {
      assert.equal(command, 'ps');
      return 'agy app-server\n';
    } });
    assert.deepEqual(actual, expected);
    assert.equal(syncCalls, 0, 'buildCapacity fell back to the synchronous ps sample');
  } finally { mock.restoreAll(); syncBuiltinESMExports(); }
});

async function waitFor(check, label) {
  for (let i = 0; i < 400; i++) { if (await check()) return; await delay(25); }
  assert.fail('timed out waiting for ' + label);
}

test('cold /api/roles stays responsive while the first scan waits on a slow provider listing', async () => {
  const listingDelayMs = 1500;
  // Leave room for host load while keeping the limit below the 1500 ms listing delay.
  const maxRolesLatencyMs = 1000;
  const marker = path.join(dir, 'calls.log');
  const preload = path.join(dir, 'runner.mjs');
  fs.writeFileSync(preload, `
import cp from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { PassThrough } from 'node:stream';
import { promisify } from 'node:util';
const sync = cp.execFileSync;
const syncSpawn = cp.spawnSync;
const async = cp.execFile;
const spawn = cp.spawn;
const isAgy = (command) => String(command).includes('agy');
const mark = (line) => fs.appendFileSync(${JSON.stringify(marker)}, line + '\\n');
const block = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000);
cp.execFileSync = (command, args, options) => {
  if (!isAgy(command)) return sync(command, args, options);
  mark('sync-exec:' + command);
  block();
  return ${JSON.stringify(AGY_OUTPUT)};
};
cp.spawnSync = (command, args, options) => {
  if (!isAgy(command)) return syncSpawn(command, args, options);
  mark('sync-spawn:' + command);
  block();
  return { status: 0, stdout: ${JSON.stringify(AGY_OUTPUT)}, stderr: '' };
};
cp.execFile = (command, args, options, callback) => {
  if (!isAgy(command)) return async(command, args, options, callback);
  mark('async:' + command);
  setTimeout(() => callback(null, ${JSON.stringify(AGY_OUTPUT)}, ''), ${listingDelayMs});
};
cp.execFile[promisify.custom] = (command, args, options) => new Promise((resolve, reject) => {
  cp.execFile(command, args, options, (error, stdout, stderr) => error ? reject(error) : resolve({ stdout, stderr }));
});
cp.spawn = (command, args, options) => {
  if (!isAgy(command)) return spawn(command, args, options);
  const child = Object.assign(new EventEmitter(), {
    stdout: new PassThrough(), stderr: new PassThrough(), pid: process.pid, killed: false, kill: () => false
  });
  cp.execFile(command, args, options, (error, stdout, stderr) => {
    if (error) child.emit('error', error);
    child.stdout.end(stdout);
    child.stderr.end(stderr);
    child.emit('close', error ? 1 : 0, null);
  });
  return child;
};
// A slow session parse must not reach the main thread; only the spend worker
// (or the read itself, if someone puts it back on the event loop) should block.
const readFileSync = fs.readFileSync;
fs.readFileSync = (file, ...args) => {
  if (String(file).includes('/sessions/') && String(file).endsWith('.jsonl')) block();
  return readFileSync(file, ...args);
};
syncBuiltinESMExports();
`);

  const listener = net.createServer();
  await new Promise((resolve) => listener.listen(0, '127.0.0.1', resolve));
  const port = listener.address().port;
  await new Promise((resolve) => listener.close(resolve));
  const child = cp.spawn(process.execPath, ['--import', preload, 'src/server.mjs'], {
    cwd: path.resolve(import.meta.dirname, '..'),
    env: { ...process.env,
      HOST: '127.0.0.1', PORT: String(port), A2M_TOKEN: 'startup-test',
      A2M_ASSESSMENTS: 'off', A2M_FLEET_AUDIT: 'off', A2M_GEO_REFRESH: 'off', A2M_CAPABILITY_REGISTRY: 'off',
      NODE_ENV: 'test', OPENROUTER_API_KEY: '' },
    stdio: 'ignore'
  });
  const get = (route) => fetch(`http://127.0.0.1:${port}${route}`, { headers: { authorization: 'Bearer startup-test' } });
  const calls = () => (fs.existsSync(marker) ? fs.readFileSync(marker, 'utf8') : '');
  try {
    await waitFor(async () => {
      try { await get('/api/roles'); return true; } catch { return false; }
    }, 'the server to listen');
    await waitFor(() => calls().includes('agy'), 'the first scan to reach agy');

    // Probe for the whole cold build, including the spend phase after the scan.
    const latencies = [];
    let built = false;
    const probe = (async () => {
      while (!built) {
        const started = performance.now();
        try {
          const response = await get('/api/roles');
          await response.text();
          latencies.push(performance.now() - started);
        } catch { /* the listener can drop the first connect during boot */ }
        await delay(75);
      }
    })();
    try {
      // The state build is only complete once collectAgents() has consumed the
      // listing and spendFromSessions() has returned; a synchronous fallback for
      // either one shows up in the probe above and in the marker below.
      await waitFor(async () => {
        const state = await (await get('/api/state')).json();
        return !!(state.scan && state.capabilities);
      }, 'the first state build');
    } finally {
      built = true;
    }
    await probe;
    assert.ok(latencies.length > 0, 'the probe never reached the server');
    const max = Math.max(...latencies);
    assert.ok(max < maxRolesLatencyMs, `cold /api/roles waited ${Math.round(max)}ms behind the first build`);
    assert.match(calls(), /async:/, 'the agy listing did not run asynchronously');
    assert.doesNotMatch(calls(), /sync-(exec|spawn):/, 'the agy listing fell back to a synchronous child process');
  } finally {
    child.kill();
    await new Promise((resolve) => child.exitCode !== null ? resolve() : child.once('exit', resolve));
  }
});

// The spend worker lives in server.mjs, which cannot be imported without starting
// the dashboard. Mock node:worker_threads in a preload and drive the real state
// path over HTTP instead.
const SPEND_RESULT = { byAgent: {}, scanned: 0, total: { input: 0, output: 0, cache: 0, total: 0 } };

function workerPreload(control, marker) {
  const file = path.join(dir, `worker-preload-${path.basename(marker)}.mjs`);
  fs.writeFileSync(file, `
import fs from 'node:fs';
import wt from 'node:worker_threads';
import { EventEmitter } from 'node:events';
import { syncBuiltinESMExports } from 'node:module';
const control = ${JSON.stringify(control)};
const marker = ${JSON.stringify(marker)};
const spend = ${JSON.stringify(SPEND_RESULT)};
class FakeWorker extends EventEmitter {
  constructor() {
    super();
    let mode = 'ok';
    try { mode = fs.readFileSync(control, 'utf8').trim() || 'ok'; } catch {}
    fs.appendFileSync(marker, 'create:' + mode + '\\n');
    setTimeout(() => {
      if (mode === 'exit0') this.emit('exit', 0);
      else if (mode !== 'hang') this.emit('message', spend);
    }, 10);
  }
  terminate() {
    fs.appendFileSync(marker, 'terminate\\n');
    return Promise.resolve(0);
  }
}
wt.Worker = FakeWorker;
syncBuiltinESMExports();
`);
  return file;
}

async function freePort() {
  const listener = net.createServer();
  await new Promise((resolve) => listener.listen(0, '127.0.0.1', resolve));
  const port = listener.address().port;
  await new Promise((resolve) => listener.close(resolve));
  return port;
}

async function startWorkerServer(preload, port, timeoutMs) {
  const child = cp.spawn(process.execPath, ['--import', preload, 'src/server.mjs'], {
    cwd: path.resolve(import.meta.dirname, '..'),
    env: { ...process.env,
      HOST: '127.0.0.1', PORT: String(port), A2M_TOKEN: 'worker-test',
      A2M_ASSESSMENTS: 'off', A2M_FLEET_AUDIT: 'off', A2M_GEO_REFRESH: 'off', A2M_CAPABILITY_REGISTRY: 'off',
      A2M_SPEND_TIMEOUT_MS: String(timeoutMs), NODE_ENV: 'test', OPENROUTER_API_KEY: '' },
    stdio: ['ignore', 'ignore', 'pipe']
  });
  // refreshState() logs a failed build; the log line appears after refreshInFlight
  // has cleared, so it is the barrier that tells us the startup warm build really
  // settled (the worker's terminate marker fires earlier).
  let stderr = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  const get = (route, options) => fetch(`http://127.0.0.1:${port}${route}`, {
    headers: { authorization: 'Bearer worker-test' }, ...options
  });
  try {
    await waitFor(async () => {
      try { await get('/api/roles'); return true; } catch { return false; }
    }, 'the server to listen');
  } catch (error) {
    child.kill();
    await new Promise((resolve) => child.exitCode !== null ? resolve() : child.once('exit', resolve));
    throw error;
  }
  return {
    child, get,
    waitForRefreshFailure: () => waitFor(() => stderr.includes('state refresh failed:'), 'the startup state refresh to settle')
  };
}

async function waitForMarker(marker, text) {
  await waitFor(() => (fs.existsSync(marker) ? fs.readFileSync(marker, 'utf8') : '').includes(text),
    `the spend worker marker ${JSON.stringify(text)}`);
}

async function stopServer(child) {
  child.kill();
  await new Promise((resolve) => child.exitCode !== null ? resolve() : child.once('exit', resolve));
}

test('a spend worker that exits 0 without a result rejects the state refresh', async () => {
  const control = path.join(dir, 'worker-exit0.mode');
  const marker = path.join(dir, 'worker-exit0.log');
  fs.writeFileSync(control, 'exit0');
  fs.writeFileSync(marker, '');
  const preload = workerPreload(control, marker);
  const port = await freePort();
  // Long timeout: a rejection well below it proves the exit path settled the
  // promise rather than the timeout doing it.
  const { child, get, waitForRefreshFailure } = await startWorkerServer(preload, port, 10_000);
  try {
    // Let the startup warm build consume its exit first, then truncate the log so
    // the assertions below only describe the explicit request. The refresh only
    // settles after its ps sample and the spend await, so wait for the failure
    // log as well: a request that arrives earlier joins the doomed in-flight
    // refresh and is rejected without creating a worker of its own.
    await waitForMarker(marker, 'terminate');
    await waitForRefreshFailure();
    fs.writeFileSync(marker, '');
    const started = performance.now();
    const response = await get('/api/state', { signal: AbortSignal.timeout(8000) });
    const elapsed = performance.now() - started;
    assert.equal(response.status, 500);
    assert.ok(elapsed < 5000, `worker exit rejected the refresh in ${Math.round(elapsed)}ms`);
    const log = fs.readFileSync(marker, 'utf8');
    assert.match(log, /create:exit0/);
    assert.match(log, /terminate/);
  } finally { await stopServer(child); }
});

test('a spend worker that never answers rejects after the timeout and the refresh recovers', async () => {
  const control = path.join(dir, 'worker-hang.mode');
  const marker = path.join(dir, 'worker-hang.log');
  fs.writeFileSync(control, 'hang');
  fs.writeFileSync(marker, '');
  const preload = workerPreload(control, marker);
  const port = await freePort();
  const { child, get, waitForRefreshFailure } = await startWorkerServer(preload, port, 150);
  try {
    await waitForMarker(marker, 'terminate');
    await waitForRefreshFailure();
    fs.writeFileSync(marker, '');
    const started = performance.now();
    const response = await get('/api/state', { signal: AbortSignal.timeout(8000) });
    const elapsed = performance.now() - started;
    assert.equal(response.status, 500);
    assert.ok(elapsed >= 140, `the worker timeout fired after ${Math.round(elapsed)}ms`);
    const log = fs.readFileSync(marker, 'utf8');
    assert.match(log, /create:hang/);
    assert.match(log, /terminate/, 'the timed-out worker was not terminated');

    // refreshInFlight cleared on rejection, so the next request retries and the
    // successful worker result is cached again.
    fs.writeFileSync(control, 'ok');
    const recovered = await get('/api/state', { signal: AbortSignal.timeout(8000) });
    assert.equal(recovered.status, 200);
    const state = await recovered.json();
    assert.ok(state.scan && state.capabilities, 'a later state refresh did not recover');
  } finally { await stopServer(child); }
});
