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

async function waitFor(check) {
  for (let i = 0; i < 400; i++) { if (await check()) return; await delay(25); }
  assert.fail('timed out waiting for server/scan');
}

test('server stays responsive during cold/refresh scans and shares one refresh', async () => {
  const marker = path.join(dir, 'calls.log');
  const preload = path.join(dir, 'runner.mjs');
  fs.writeFileSync(preload, `
import cp from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { promisify } from 'node:util';
const sync = cp.execFileSync;
const async = cp.execFile;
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
  setTimeout(() => callback(null, 'test-model\\n', ''), 2000);
};
cp.execFile[promisify.custom] = (command, args, options) => new Promise((resolve, reject) => {
  cp.execFile(command, args, options, (error, stdout, stderr) => error ? reject(error) : resolve({ stdout, stderr }));
});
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
  const get = (route) => fetch(`http://127.0.0.1:${port}${route}`, { headers: { authorization: 'Bearer async-test' } });
  const calls = () => fs.existsSync(marker) ? fs.readFileSync(marker, 'utf8').trim().split('\n') : [];
  try {
    await waitFor(() => calls().length > 0);
    const coldStart = performance.now();
    assert.equal((await get('/api/roles')).status, 200);
    assert.ok(performance.now() - coldStart < 200, 'cold cheap route waited for a child process');
    const initial = await (await get('/api/state')).json();
    assert.ok(initial.scan, JSON.stringify(initial));
    const before = calls().length;
    let completed = 0;
    const refreshing = Promise.all([get('/api/state?refresh=1'), get('/api/state?refresh=1')]
      .map(async (response) => { const snapshot = await (await response).json(); completed++; return snapshot; }));
    await waitFor(() => calls().length > before);
    const start = performance.now();
    assert.equal((await get('/api/roles')).status, 200);
    assert.ok(performance.now() - start < 200, 'cheap route waited for a refresh');
    const cachedStart = performance.now();
    assert.deepEqual(await (await get('/api/state')).json(), initial, 'ordinary reads keep the cached snapshot during refresh');
    assert.ok(performance.now() - cachedStart < 200, 'cached state waited for a refresh');
    assert.equal(completed, 0, 'explicit refresh must await the scan');
    const [first, second] = await refreshing;
    assert.notEqual(first.scan.generatedAt, initial.scan.generatedAt, 'refresh returns the fresh scan');
    assert.notEqual(first.capabilities.generatedAt, initial.capabilities.generatedAt, 'refresh returns fresh capabilities');
    assert.deepEqual(second, first, 'overlapping explicit refreshes share the fresh snapshot');
    assert.deepEqual(await (await get('/api/state')).json(), first, 'fresh snapshot replaces the cache');
    assert.equal(calls().length - before, 1, 'one orca command means one shared refresh (models are cached)');
  } finally {
    child.kill();
    await new Promise((resolve) => child.exitCode !== null ? resolve() : child.once('exit', resolve));
  }
});
