import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAssessmentStore } from '../src/assessment.mjs';

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-store-lock-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'assessments.jsonl');
  return { file, lock: `${file}.lock`, store: createAssessmentStore({ file }) };
}

async function holdLock(t, lock, holdMs) {
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
    import fs from 'node:fs';
    const [lock, holdMs] = process.argv.slice(1);
    fs.writeFileSync(lock, process.pid + ' ' + new Date().toISOString() + ' holdForTest', { flag: 'wx' });
    process.once('message', () => {
      process.disconnect();
      setTimeout(() => fs.rmSync(lock, { force: true }), Number(holdMs));
    });
    process.send('ready');
  `, lock, String(holdMs)], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
  const exited = once(child, 'exit');
  t.after(async () => { child.kill(); await exited; });
  const ready = await Promise.race([
    once(child, 'message').then(([message]) => message),
    exited.then(([code, signal]) => `lock holder exited before ready (${code ?? signal})`)
  ]);
  assert.equal(ready, 'ready');
  const holder = fs.readFileSync(lock, 'utf8');
  child.send('start');
  return { holder, pid: child.pid };
}

const line = (job) => `${JSON.stringify(job)}\n`;

test('put waits for a child holding the lock for three seconds', async (t) => {
  const { lock, store } = fixture(t);
  const originalWait = process.env.A2M_STORE_LOCK_WAIT_MS;
  delete process.env.A2M_STORE_LOCK_WAIT_MS;
  t.after(() => {
    if (originalWait !== undefined) process.env.A2M_STORE_LOCK_WAIT_MS = originalWait;
  });

  await holdLock(t, lock, 3_000);
  assert.equal(store.put({ id: 'job' }).id, 'job');
  assert.equal(store.get('job').id, 'job');
});

test('a 200 ms wait budget reports the child holding the lock', async (t) => {
  const { lock, store } = fixture(t);
  const originalWait = process.env.A2M_STORE_LOCK_WAIT_MS;
  process.env.A2M_STORE_LOCK_WAIT_MS = '200';
  t.after(() => {
    if (originalWait === undefined) delete process.env.A2M_STORE_LOCK_WAIT_MS;
    else process.env.A2M_STORE_LOCK_WAIT_MS = originalWait;
  });

  const { holder, pid } = await holdLock(t, lock, 1_000);
  assert.throws(() => store.put({ id: 'job' }), (error) => {
    assert.match(error.message, /assessment store is locked/);
    assert.match(error.message, /after \d+ ms/);
    assert.ok(error.message.includes(lock));
    assert.ok(error.message.includes(holder));
    assert.match(holder, new RegExp(`^${pid} \\S+ holdForTest$`));
    return true;
  });
});

test('a stale lock is removed and its holder is reported once', (t) => {
  const { lock, store } = fixture(t);
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import fs from 'node:fs';
    fs.writeFileSync(process.argv[1], process.pid + ' ' + new Date().toISOString() + ' submit');
  `, lock], { encoding: 'utf8', timeout: 5000 });
  assert.equal(child.status, 0, child.stderr || String(child.error));
  const holder = fs.readFileSync(lock, 'utf8');
  assert.match(holder, new RegExp(`^${child.pid} \\S+ submit$`));
  const stderr = t.mock.method(process.stderr, 'write', () => true);

  try {
    assert.equal(store.put({ id: 'job' }).id, 'job');
  } finally {
    stderr.mock.restore();
  }
  assert.equal(fs.existsSync(lock), false);
  assert.equal(stderr.mock.callCount(), 1);
  assert.ok(stderr.mock.calls[0].arguments[0].includes(holder));
});

test('a cold claim parses before locking and sees a cancellation appended in between', (t) => {
  const { file, lock, store } = fixture(t);
  fs.writeFileSync(file, line({ id: 'job', state: 'queued' }));
  const parses = [];
  const parse = JSON.parse;
  t.mock.method(JSON, 'parse', (input, ...args) => {
    const job = parse(input, ...args);
    if (job?.id === 'job') parses.push({
      state: job.state, holder: fs.existsSync(lock) ? fs.readFileSync(lock, 'utf8').trim() : null
    });
    return job;
  });
  const open = fs.openSync;
  t.mock.method(fs, 'openSync', (filename, flags, ...args) => {
    if (filename === lock && flags === 'wx') fs.appendFileSync(file, line({ id: 'job', state: 'cancelled' }));
    return open(filename, flags, ...args);
  });

  assert.equal(store.claim('job', 'owner'), null);
  assert.equal(store.get('job').state, 'cancelled');
  assert.deepEqual(parses.map(({ state }) => state), ['queued', 'cancelled']);
  assert.equal(parses[0].holder, null);
  assert.match(parses[1].holder, new RegExp(`^${process.pid} \\S+ claim$`));
});
