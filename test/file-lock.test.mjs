import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { removeStaleLock, withFileLock } from '../src/file-lock.mjs';
import { createPlanStore } from '../src/plan.mjs';

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-file-lock-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'journal.jsonl');
  return { dir, file, lock: `${file}.lock` };
}

function ageLock(lock) {
  const old = new Date(Date.now() - 31_000);
  fs.utimesSync(lock, old, old);
}

function replaceLockBeforeWrite(t, lock) {
  const holder = `${process.ppid} ${new Date().toISOString()} foreignWriter`;
  const writeFile = fs.writeFileSync;
  const write = t.mock.method(fs, 'writeFileSync', (target, ...args) => {
    if (typeof target === 'number') {
      write.mock.restore();
      fs.unlinkSync(lock);
      writeFile(lock, `${holder}\n`, { flag: 'wx' });
    }
    return writeFile(target, ...args);
  });
  return holder;
}

function leaveDeadLock(file, method = 'oldWriter') {
  const moduleUrl = new URL('../src/file-lock.mjs', import.meta.url).href;
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
    const [moduleUrl, file, method] = process.argv.slice(1);
    const { withFileLock } = await import(moduleUrl);
    withFileLock(file, { method }, () => process.exit(0));
  `, moduleUrl, file, method], { encoding: 'utf8', timeout: 5000 });
  assert.equal(child.status, 0, child.stderr || String(child.error));
  const holder = fs.readFileSync(`${file}.lock`, 'utf8').trim();
  assert.match(holder, new RegExp(`^${child.pid} \\S+ ${method}$`));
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

test('stale removal preserves a replacement even if its holder is also dead', (t) => {
  const { dir, file, lock } = fixture(t);
  const holder = leaveDeadLock(file);
  const seen = fs.statSync(lock);
  const fresh = path.join(dir, 'replacement');
  fs.writeFileSync(fresh, `${holder}\n`);
  const replacement = fs.statSync(fresh);
  fs.renameSync(fresh, lock);

  assert.equal(removeStaleLock(lock, seen), false);
  assert.equal(fs.statSync(lock).ino, replacement.ino);
  assert.equal(fs.readFileSync(lock, 'utf8'), `${holder}\n`);
  assert.deepEqual(fs.readdirSync(dir), [path.basename(lock)]);
});

test('dead holder is reported and removed even with a fresh mtime and zero wait budget', (t) => {
  const { dir, file, lock } = fixture(t);
  setWaitEnv(t, '0');
  const holder = leaveDeadLock(file);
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

test('an old lock held by a live pid times out naming its holder', (t) => {
  const { file, lock } = fixture(t);
  const holder = `${process.pid} ${new Date().toISOString()} longWriter`;
  fs.writeFileSync(lock, holder);
  ageLock(lock);

  assert.throws(() => withFileLock(file, { waitMs: 0 }, () => assert.fail('lock is held')), (error) => {
    assert.match(error.message, /after \d+ ms/);
    assert.ok(error.message.endsWith(`(holder: ${holder})`));
    return true;
  });
  assert.equal(fs.readFileSync(lock, 'utf8'), holder);
});

test('EPERM from a pid probe preserves an old lock', (t) => {
  const { file, lock } = fixture(t);
  const holder = `${process.pid} ${new Date().toISOString()} restrictedWriter`;
  fs.writeFileSync(lock, holder);
  ageLock(lock);
  t.mock.method(process, 'kill', () => { throw Object.assign(new Error('denied'), { code: 'EPERM' }); });

  assert.throws(() => withFileLock(file, { waitMs: 0 }, () => assert.fail('lock is held')), /store is locked/);
  assert.equal(fs.readFileSync(lock, 'utf8'), holder);
});

for (const holder of ['', `${process.pid} invalid-timestamp writer`]) {
  test(`${holder ? 'malformed' : 'empty'} holder is removed only after staleMs`, (t) => {
    const { file, lock } = fixture(t);
    fs.writeFileSync(lock, holder);
    const opts = { waitMs: 0, staleMs: 30_000 };
    assert.throws(() => withFileLock(file, opts, () => assert.fail('lock is too fresh')), /store is locked/);
    assert.equal(fs.readFileSync(lock, 'utf8'), holder);

    ageLock(lock);
    assert.equal(withFileLock(file, opts, () => 'acquired'), 'acquired');
    assert.equal(fs.existsSync(lock), false);
  });
}

test('stale removal preserves a holder that finished writing to the observed inode', (t) => {
  const { lock } = fixture(t);
  fs.writeFileSync(lock, '');
  ageLock(lock);
  const seen = fs.statSync(lock);
  const holder = `${process.pid} ${new Date().toISOString()} initializedWriter`;
  fs.writeFileSync(lock, holder);
  fs.utimesSync(lock, seen.atime, seen.mtime);

  assert.equal(removeStaleLock(lock, seen), false);
  assert.equal(fs.readFileSync(lock, 'utf8'), holder);
});

test('only the waiter holding the takeover lock can remove the dead lock', (t) => {
  const { dir, file, lock } = fixture(t);
  const holder = leaveDeadLock(file);
  const seen = fs.statSync(lock);
  const unlink = fs.unlinkSync;
  let contender;
  t.mock.method(fs, 'unlinkSync', (target) => {
    if (target === lock && !contender) {
      contender = { guard: fs.readFileSync(`${lock}.takeover`, 'utf8') };
      contender.removed = removeStaleLock(lock, seen);
      contender.holder = fs.readFileSync(lock, 'utf8').trim();
    }
    return unlink(target);
  });

  withFileLock(file, { waitMs: 0, method: 'winner' }, () => {
    assert.equal(removeStaleLock(lock, seen), false);
    assert.match(fs.readFileSync(lock, 'utf8'), new RegExp(`^${process.pid} \\S+ winner\n$`));
  });
  assert.match(contender.guard, new RegExp(`^${process.pid} \\S+ takeover\n$`));
  assert.equal(contender.removed, false);
  assert.equal(contender.holder, holder);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('a dead takeover holder is recovered by one waiter on retry', (t) => {
  const { dir, file, lock } = fixture(t);
  const holder = leaveDeadLock(file, 'takeover');
  const takeover = `${lock}.takeover`;
  fs.writeFileSync(takeover, holder);
  const seen = fs.statSync(lock);
  const unlink = fs.unlinkSync;
  let contender;
  t.mock.method(fs, 'unlinkSync', (target) => {
    if (target === takeover && !contender) {
      contender = {};
      contender.removed = removeStaleLock(lock, seen);
      contender.holder = fs.existsSync(takeover) ? fs.readFileSync(takeover, 'utf8') : null;
    }
    return unlink(target);
  });

  assert.equal(withFileLock(file, { waitMs: 5000 }, () => 'acquired'), 'acquired');
  assert.deepEqual(contender, { removed: false, holder });
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('release after a real takeover preserves the winner until it unlinks its own lock', (t) => {
  const { file, lock } = fixture(t);
  const dead = leaveDeadLock(file);
  ageLock(lock);
  const unlink = fs.unlinkSync;
  let release;
  t.mock.method(fs, 'unlinkSync', (target) => {
    if (target === lock && !release && fs.readFileSync(lock, 'utf8').trim() !== dead) {
      release = { holder: fs.readFileSync(lock, 'utf8') };
      // The winner has passed its release stat and is paused just before unlink.
      try { release.result = withFileLock(file, { waitMs: 0 }, () => 'contender acquired'); }
      catch (error) { release.error = error; }
      release.after = fs.existsSync(lock) ? fs.readFileSync(lock, 'utf8') : null;
    }
    return unlink(target);
  });

  withFileLock(file, { method: 'winner', waitMs: 0 }, () => ageLock(lock));
  assert.match(release.holder, new RegExp(`^${process.pid} \\S+ winner\n$`));
  assert.equal(release.result, undefined);
  assert.match(release.error?.message, /store is locked/);
  assert.equal(release.after, release.holder);
  assert.equal(fs.existsSync(lock), false);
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

test('lock replaced before the holder write times out naming the foreign holder', (t) => {
  const { file, lock } = fixture(t);
  const holder = replaceLockBeforeWrite(t, lock);
  const fn = t.mock.fn();
  const stderr = t.mock.method(process.stderr, 'write', () => true);

  try {
    assert.throws(() => withFileLock(file, { label: 'test store', method: 'write', waitMs: 5 }, fn), (error) => {
      assert.match(error.message, /^test store is locked: .* after \d+ ms /);
      assert.ok(error.message.endsWith(`(holder: ${holder})`));
      return true;
    });
  } finally {
    stderr.mock.restore();
  }
  assert.equal(fn.mock.callCount(), 0);
  assert.equal(fs.readFileSync(lock, 'utf8'), `${holder}\n`);
  assert.deepEqual(stderr.mock.calls.map(({ arguments: args }) => args[0]), [
    'lost test store lock before write started; retrying\n'
  ]);
});

test('lock replaced before the holder write is reacquired after the foreign holder releases it', (t) => {
  const { file, lock } = fixture(t);
  const holder = replaceLockBeforeWrite(t, lock);
  const wait = t.mock.method(Atomics, 'wait', () => {
    assert.equal(fs.readFileSync(lock, 'utf8'), `${holder}\n`);
    fs.unlinkSync(lock);
  });
  const fn = t.mock.fn(() => {
    assert.match(fs.readFileSync(lock, 'utf8'), new RegExp(`^${process.pid} \\S+ write\\n$`));
    return 'written';
  });
  const stderr = t.mock.method(process.stderr, 'write', () => true);

  try {
    assert.equal(withFileLock(file, { label: 'test store', method: 'write', waitMs: 5000 }, fn), 'written');
  } finally {
    stderr.mock.restore();
  }
  assert.equal(wait.mock.callCount(), 1);
  assert.equal(fn.mock.callCount(), 1);
  assert.equal(fs.existsSync(lock), false);
  assert.deepEqual(stderr.mock.calls.map(({ arguments: args }) => args[0]), [
    'lost test store lock before write started; retrying\n'
  ]);
});

test('uncontended lock runs the callback once and releases quietly', (t) => {
  const { file, lock } = fixture(t);
  const fn = t.mock.fn(() => 'written');
  const stderr = t.mock.method(process.stderr, 'write', () => true);

  try {
    assert.equal(withFileLock(file, {}, fn), 'written');
  } finally {
    stderr.mock.restore();
  }
  assert.equal(fn.mock.callCount(), 1);
  assert.equal(fs.existsSync(lock), false);
  assert.equal(stderr.mock.callCount(), 0);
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

test('plan store uses the configured wait budget and names the holder on timeout', (t) => {
  const { file, lock } = fixture(t);
  const holder = `${process.pid} ${new Date().toISOString()} existingWriter`;
  fs.writeFileSync(lock, holder);
  setWaitEnv(t, '75');
  let elapsed = 0;
  t.mock.method(performance, 'now', () => elapsed);
  t.mock.method(Atomics, 'wait', (_sleeper, _index, _value, ms) => { elapsed += ms; });

  assert.throws(() => createPlanStore({ file }).put({ id: 'plan' }), {
    message: `plan store is locked: ${lock} after 75 ms (holder: ${holder})`
  });
  assert.equal(fs.existsSync(file), false);
});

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
