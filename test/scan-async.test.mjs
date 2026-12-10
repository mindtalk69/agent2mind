import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import cp from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-async-'));
const home = path.join(dir, 'home');
const projects = path.join(dir, 'projects');
const bin = path.join(dir, 'bin');
for (const p of [home, projects, bin]) fs.mkdirSync(p);
const definitions = Array.from({ length: 8 }, (_, i) => ({ id: `fake${i}`, bin: `a2m-fake${i}`, modelsCmd: ['models'] }));
for (const a of definitions) fs.writeFileSync(path.join(bin, a.bin), '');
fs.writeFileSync(path.join(dir, 'agents.json'), JSON.stringify({ agents: definitions }));
for (const name of ['good', 'bad']) fs.mkdirSync(path.join(projects, name, '.git'), { recursive: true });
Object.assign(process.env, {
  AGENT2MIND_AGENT_HOME: home, AGENT2MIND_DATA: dir, AGENT2MIND_STATE: dir,
  AGENT2MIND_PROJECT_ROOTS: projects, PATH: `${bin}${path.delimiter}${process.env.PATH}`
});
const scan = await import('../src/scan.mjs');
const capacity = await import('../src/capacity.mjs');
const activity = await import('../src/activity.mjs');
const withoutTime = ({ generatedAt, ...rest }) => rest;
const output = (command, args) => {
  if (command === 'orca') return 'orca-test';
  if (command === 'ps') return 'a2m-fake0 run\na2m-fake0 app-server\n';
  if (command === 'git') {
    if (args[1].endsWith('/bad')) throw Object.assign(new Error('git failed'), { stderr: 'not a repo' });
    if (args.includes('status')) return '?? new.txt\n M old.txt\n';
    if (args.includes('log')) return 'abc123\t2026-11-28T00:00:00Z\tsubject\n';
    return 'test-branch\n';
  }
  return 'vendor/model\nModel (model-id)\ninvalid model row!\n';
};

test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('async scan matches every synchronous field and bounds process concurrency', async () => {
  mock.method(cp, 'execFileSync', output);
  syncBuiltinESMExports();
  try {
    const expected = scan.scanAll();
    fs.rmSync(path.join(dir, 'cli-models.json'), { force: true });
    let active = 0;
    let peak = 0;
    const calls = [];
    const actual = await scan.scanAllAsync({ run: async (command, args, options) => {
      active++;
      peak = Math.max(peak, active);
      calls.push({ command, args, options });
      try { await delay(10); return output(command, args); } finally { active--; }
    } });
    assert.deepEqual(withoutTime(actual), withoutTime(expected));
    assert.ok(peak > 1 && peak <= 4, `active children: ${peak}`);
    assert.equal(calls.filter((c) => c.args[0] === 'models').length, 8);
    for (const c of calls) {
      assert.equal(c.options.shell, undefined);
      assert.equal(c.options.timeout, c.command === 'git' || c.command === 'orca' ? 4000 : 5000);
    }
    const cache = JSON.parse(fs.readFileSync(path.join(dir, 'cli-models.json')));
    assert.equal(Object.keys(cache).length, 8, 'parallel model listings preserve all cache entries');
  } finally { mock.restoreAll(); syncBuiltinESMExports(); }
});

test('async models use the cache and preserve last good models on failure or empty output', async () => {
  const file = path.join(dir, 'models-test.json');
  const def = definitions[0];
  const now = Date.now();
  assert.deepEqual(await scan.cliModelsAsync(def, { file, now, run: async () => 'a/b\n' }), ['a/b']);
  assert.deepEqual(await scan.cliModelsAsync(def, { file, now, run: () => assert.fail('cache miss') }), ['a/b']);
  for (const run of [async () => { throw new Error('timeout'); }, async () => '']) {
    assert.deepEqual(await scan.cliModelsAsync(def, { file, now: now + 7 * 3600e3, run }), ['a/b']);
  }
});

test('async models tolerate verbose stderr from a successful listing', async () => {
  const models = await scan.cliModelsAsync({ id: 'noisy', bin: process.execPath,
    modelsCmd: ['-e', "process.stderr.write('x'.repeat(2 * 1024 * 1024)); process.stdout.write('vendor/model\\n');"]
  }, { file: path.join(dir, 'noisy-models.json') });
  assert.deepEqual(models, ['vendor/model']);
});

test('async capacity process snapshot matches sync results without leaking into later sync calls', async () => {
  let syncCalls = 0;
  mock.method(cp, 'spawnSync', (command, args, options) => {
    syncCalls++;
    return { status: 0, stdout: output(command, args), stderr: '' };
  });
  syncBuiltinESMExports();
  try {
    const options = { agents: definitions, projects: [], codex: null, goose: null, overrides: {}, codexRate: null };
    const expected = capacity.buildCapacity(options);
    const actual = await capacity.withProcessSnapshotAsync(() => capacity.buildCapacity(options), {
      run: async (command, args, options) => {
        assert.equal(command, 'ps');
        assert.deepEqual(args, ['-eo', 'args=']);
        assert.equal(options.timeout, 3000);
        return output(command, args);
      }
    });
    assert.deepEqual(actual, expected);
    assert.equal(syncCalls, 1);
    capacity.buildCapacity(options);
    assert.equal(syncCalls, 2);
    const failed = await capacity.withProcessSnapshotAsync(() => capacity.buildCapacity(options), { run: async () => { throw new Error('timeout'); } });
    assert.equal(failed.fake0.activeRuns, 0);
    assert.equal(syncCalls, 2, 'failed ps does not fall back to blocking ps');
  } finally { mock.restoreAll(); syncBuiltinESMExports(); }
});

test('async activity preserves git fields, argv, timeout and failure reporting', async () => {
  mock.method(cp, 'spawnSync', (command, args) => {
    try { return { status: 0, stdout: output(command, args), stderr: '' }; }
    catch (e) { return { status: 1, stdout: '', stderr: e.stderr }; }
  });
  syncBuiltinESMExports();
  try {
    for (const name of ['good', 'bad']) {
      const project = { name, dir: path.join(projects, name), failures: { timeout: 1 } };
      const expected = activity.projectActivity(project);
      const actual = await activity.projectActivityAsync(project, { run: async (command, args, options) => {
        assert.equal(options.timeout, 5000);
        assert.equal(options.shell, undefined);
        return output(command, args);
      } });
      assert.deepEqual(withoutTime(actual), withoutTime(expected));
    }
  } finally { mock.restoreAll(); syncBuiltinESMExports(); }
});

async function waitFor(check, label) {
  for (let i = 0; i < 400; i++) { if (await check()) return; await delay(25); }
  assert.fail('timed out waiting for ' + label);
}

async function expectResponsive(request, verify, label) {
  // Allow one scheduling outlier (including client startup) on a busy host.
  // The caller also checks that the slow work was still pending.
  const timings = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    const start = performance.now();
    await verify(await request());
    timings.push(performance.now() - start);
    if (timings.at(-1) < 200) return;
  }
  assert.fail(`${label} took ${timings.map(Math.round).join(' and ')} ms (budget 200 ms)`);
}

test('server stays responsive during cold/refresh scans and shares one refresh', async () => {
  const marker = path.join(dir, 'calls.log');
  const releaseModels = path.join(dir, 'release-openrouter');
  const releaseProbe = path.join(dir, 'release-orca-');
  const preload = path.join(dir, 'runner.mjs');
  fs.writeFileSync(preload, `
import cp from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import { syncBuiltinESMExports } from 'node:module';
import { PassThrough } from 'node:stream';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
globalThis.fetch = async (url) => {
  if (url !== 'https://openrouter.ai/api/v1/models') throw new Error('unexpected network request');
  fs.appendFileSync(${JSON.stringify(marker)}, 'openrouter:pending\\n');
  while (!fs.existsSync(${JSON.stringify(releaseModels)})) await delay(25);
  return { ok: true, json: async () => ({ data: [] }) };
};
const sync = cp.execFileSync;
const async = cp.execFile;
const spawn = cp.spawn;
let orcaRuns = 0;
const fake = (command) => command === 'orca' || command.includes('a2m-fake');
cp.execFileSync = (command, args, options) => {
  if (!fake(command)) return sync(command, args, options);
  fs.appendFileSync(${JSON.stringify(marker)}, 'sync:' + command + '\\n');
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000);
  return 'test-model\\n';
};
cp.execFile = (command, args, options, callback) => {
  if (!fake(command)) return async(command, args, options, callback);
  fs.appendFileSync(${JSON.stringify(marker)}, 'async:' + command + '\\n');
  if (command !== 'orca') return setImmediate(callback, null, 'test-model\\n', '');
  const release = ${JSON.stringify(releaseProbe)} + ++orcaRuns;
  const wait = async () => {
    while (!fs.existsSync(release)) await delay(25);
  };
  wait().then(() => callback(null, 'test-model\\n', ''), callback);
};
cp.execFile[promisify.custom] = (command, args, options) => new Promise((resolve, reject) => {
  cp.execFile(command, args, options, (error, stdout, stderr) => error ? reject(error) : resolve({ stdout, stderr }));
});
cp.spawn = (command, args, options) => {
  if (!fake(command)) return spawn(command, args, options);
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
const createServer = http.createServer;
http.createServer = (...args) => {
  const server = createServer(...args);
  server.prependListener('request', (request) => {
    if (request.url === '/api/state?refresh=1') fs.appendFileSync(${JSON.stringify(marker)}, 'request:refresh\\n');
  });
  return server;
};
syncBuiltinESMExports();
`);
  const listener = net.createServer();
  await new Promise((resolve) => listener.listen(0, '127.0.0.1', resolve));
  const port = listener.address().port;
  await new Promise((resolve) => listener.close(resolve));
  const child = cp.spawn(process.execPath, ['--import', preload, 'src/server.mjs'], {
    cwd: path.resolve(import.meta.dirname, '..'), env: { ...process.env,
      HOST: '127.0.0.1', PORT: String(port), A2M_TOKEN: 'async-test',
      A2M_ASSESSMENTS: 'off', A2M_FLEET_AUDIT: 'off', A2M_GEO_REFRESH: 'off', A2M_CAPABILITY_REGISTRY: 'off', NODE_ENV: 'test',
      OPENROUTER_API_KEY: '' }, stdio: 'ignore'
  });
  const get = (route) => fetch(`http://127.0.0.1:${port}${route}`, {
    headers: { authorization: 'Bearer async-test' },
    signal: AbortSignal.timeout(15000)
  });
  const calls = () => fs.existsSync(marker) ? fs.readFileSync(marker, 'utf8').trim().split('\n') : [];
  const verifyRoles = async (response) => {
    assert.equal(response.status, 200);
    assert.equal((await response.json()).ok, true);
  };
  try {
    await waitFor(() => calls().includes('openrouter:pending') && calls().includes('async:orca'), 'the cold scan and OpenRouter refresh');
    await expectResponsive(() => get('/api/roles'), verifyRoles, 'cold cheap route');
    fs.writeFileSync(releaseModels, '');
    fs.writeFileSync(releaseProbe + '1', '');
    const initial = await (await get('/api/state')).json();
    assert.ok(initial.scan, JSON.stringify(initial));
    const before = calls().length;
    let completed = 0;
    const refreshing = Promise.all([get('/api/state?refresh=1'), get('/api/state?refresh=1')]
      .map(async (response) => { const snapshot = await (await response).json(); completed++; return snapshot; }));
    refreshing.catch(() => {}); // The requests may still be pending if a probe fails.
    await waitFor(() => {
      const during = calls().slice(before);
      return during.includes('async:orca') && during.filter((call) => call === 'request:refresh').length === 2;
    }, 'both explicit refresh requests and their scan');
    await expectResponsive(() => get('/api/roles'), verifyRoles, 'cheap route during refresh');
    await expectResponsive(() => get('/api/state'), async (response) => {
      assert.deepEqual(await response.json(), initial, 'ordinary reads keep the cached snapshot during refresh');
    }, 'cached state during refresh');
    assert.equal(completed, 0, 'explicit refresh must await the scan');
    fs.writeFileSync(releaseProbe + '2', '');
    const [first, second] = await refreshing;
    assert.notEqual(first.scan.generatedAt, initial.scan.generatedAt, 'refresh returns the fresh scan');
    assert.notEqual(first.capabilities.generatedAt, initial.capabilities.generatedAt, 'refresh returns fresh capabilities');
    assert.deepEqual(second, first, 'overlapping explicit refreshes share the fresh snapshot');
    assert.deepEqual(await (await get('/api/state')).json(), first, 'fresh snapshot replaces the cache');
    assert.equal(calls().slice(before).filter((call) => call.startsWith('async:')).length, 1, 'one orca command means one shared refresh (models are cached)');
    assert.ok(calls().every((call) => !call.startsWith('sync:')), 'scans never run the mocked probes synchronously');
  } finally {
    child.kill();
    await new Promise((resolve) => child.exitCode !== null ? resolve() : child.once('exit', resolve));
  }
});
