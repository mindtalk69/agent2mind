import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { removeStaleLock, withFileLock } from '../src/file-lock.mjs';

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-file-lock-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'journal.jsonl');
  return { dir, file, lock: `${file}.lock` };
}

function writeStaleLock(lock) {
  const old = new Date(Date.now() - 31_000);
  const holder = `12345 ${old.toISOString()} oldWriter`;
  fs.writeFileSync(lock, `${holder}\n`);
  fs.utimesSync(lock, old, old);
  return holder;
}

function setWaitEnv(t, value) {
  const original = process.env.A2M_STORE_LOCK_WAIT_MS;
  process.env.A2M_STORE_LOCK_WAIT_MS = value;
  t.after(() => {
    if (original === undefined) delete process.env.A2M_STORE_LOCK_WAIT_MS;
    else process.env.A2M_STORE_LOCK_WAIT_MS = original;
  });
}

test('stale removal restores a replacement with its inode and contents intact', (t) => {
  const { dir, lock } = fixture(t);
  writeStaleLock(lock);
  const seen = fs.statSync(lock);
  const fresh = path.join(dir, 'replacement');
  fs.writeFileSync(fresh, 'fresh holder\n');
  const replacement = fs.statSync(fresh);
  fs.renameSync(fresh, lock);

  assert.doesNotThrow(() => removeStaleLock(lock, seen));
  assert.equal(fs.statSync(lock).ino, replacement.ino);
  assert.equal(fs.readFileSync(lock, 'utf8'), 'fresh holder\n');
  assert.deepEqual(fs.readdirSync(dir), [path.basename(lock)]);
});

test('stale removal retries acquisition even with a zero wait budget', (t) => {
  const { dir, file, lock } = fixture(t);
  setWaitEnv(t, '0');
  const holder = writeStaleLock(lock);
  const stderr = t.mock.method(process.stderr, 'write', () => true);

  try {
    const result = withFileLock(file, { label: 'test store', method: 'write' }, () => {
      assert.match(fs.readFileSync(lock, 'utf8'), new RegExp(`^${process.pid} \\S+ write\\n$`));
      assert.equal(fs.statSync(lock).mode & 0o777, 0o600);
      return 'written';
    });
    assert.equal(result, 'written');
  } finally {
    stderr.mock.restore();
  }
  assert.deepEqual(stderr.mock.calls.map(({ arguments: args }) => args[0]), [
    `removed stale test store lock: ${lock} (holder: ${holder})\n`
  ]);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('release preserves a lock that replaced the holder during its callback', (t) => {
  const { file, lock } = fixture(t);
  const stderr = t.mock.method(process.stderr, 'write', () => true);

  try {
    withFileLock(file, { label: 'test store', method: 'write' }, () => {
      fs.unlinkSync(lock);
      fs.writeFileSync(lock, 'fresh holder\n', { flag: 'wx' });
    });
  } finally {
    stderr.mock.restore();
  }
  assert.equal(fs.readFileSync(lock, 'utf8'), 'fresh holder\n');
  assert.deepEqual(stderr.mock.calls.map(({ arguments: args }) => args[0]), [
    'lost test store lock during write\n'
  ]);
});

for (const value of ['', ' \t ', 'not a number', '-1']) {
  test(`invalid wait setting ${JSON.stringify(value)} uses a 15000 ms budget`, (t) => {
    const { file, lock } = fixture(t);
    fs.writeFileSync(lock, 'current holder\n');
    setWaitEnv(t, value);
    let elapsed = 0;
    t.mock.method(performance, 'now', () => elapsed);
    t.mock.method(Atomics, 'wait', (_sleeper, _index, _value, ms) => { elapsed += ms; });

    assert.throws(() => withFileLock(file, {}, () => assert.fail('lock is held')), {
      message: `store is locked: ${lock} after 15000 ms (holder: current holder)`
    });
  });
}

const writer = `
  import fs from 'node:fs';
  const [moduleUrl, createStore, file, id, waiting] = process.argv.slice(1);
  const { [createStore]: create } = await import(moduleUrl);
  const lock = file + '.lock';
  if (id === 'first') {
    const append = fs.appendFileSync;
    fs.appendFileSync = (target, ...args) => {
      if (target === file) {
        process.send({ holder: fs.readFileSync(lock, 'utf8') });
        const sleeper = new Int32Array(new SharedArrayBuffer(4));
        const deadline = Date.now() + 5000;
        while (!fs.existsSync(waiting)) {
          if (Date.now() >= deadline) throw new Error('second writer did not contend');
          Atomics.wait(sleeper, 0, 0, 10);
        }
      }
      return append(target, ...args);
    };
  } else {
    const open = fs.openSync;
    fs.openSync = (target, flags, ...args) => {
      try { return open(target, flags, ...args); }
      catch (error) {
        if (target === lock && flags === 'wx' && error.code === 'EEXIST') fs.writeFileSync(waiting, '');
        throw error;
      }
    };
  }
  create({ file }).put({ id });
  process.disconnect();
`;

for (const [store, createStore, method] of [
  ['plan', 'createPlanStore', 'unknown'],
  ['assessment', 'createAssessmentStore', 'put']
]) {
  test(`two child processes contend and each writes to the ${store} store`, async (t) => {
    const { file, lock, dir } = fixture(t);
    const moduleUrl = new URL(`../src/${store}.mjs`, import.meta.url).href;
    const waiting = path.join(dir, 'waiting');
    const start = (id) => {
      const child = spawn(process.execPath, ['--input-type=module', '-e', writer, moduleUrl, createStore, file, id, waiting], {
        env: { ...process.env, A2M_STORE_LOCK_WAIT_MS: '5000' },
        stdio: ['ignore', 'ignore', 'inherit', 'ipc']
      });
      const exited = once(child, 'exit');
      t.after(async () => { child.kill(); await exited; });
      return { child, exited };
    };

    const first = start('first');
    const [message] = await Promise.race([once(first.child, 'message'), first.exited]);
    assert.ok(message?.holder !== undefined, 'first writer must enter its critical section');
    const second = start('second');
    assert.deepEqual(await Promise.all([first.exited, second.exited]), [[0, null], [0, null]]);
    assert.match(message.holder, new RegExp(`^${first.child.pid} \\S+ ${method}\\n$`));
    assert.deepEqual(fs.readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line).id), ['first', 'second']);
    assert.equal(fs.existsSync(lock), false);
  });
}
