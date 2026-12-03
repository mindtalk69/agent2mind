import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const defaultWaitMs = 15_000;

function configuredWaitMs() {
  const waitMs = Number(process.env.A2M_STORE_LOCK_WAIT_MS?.trim() || defaultWaitMs);
  return Number.isFinite(waitMs) && waitMs >= 0 ? waitMs : defaultWaitMs;
}

function readHolder(lock) {
  try { return fs.readFileSync(lock, 'utf8').trim() || 'unknown'; }
  catch { return 'unknown'; }
}

const sameInode = (first, second) => first.ino === second.ino && first.dev === second.dev;

export function removeStaleLock(lock, seen, label = 'store') {
  try {
    const tomb = `${lock}.stale.${process.pid}.${randomUUID()}`;
    fs.renameSync(lock, tomb);

    let stale = false;
    try {
      const moved = fs.statSync(tomb);
      // The inode may have been recycled since we observed the stale lock.
      stale = sameInode(moved, seen) && moved.mtimeMs === seen.mtimeMs;
    } catch {}
    if (stale) {
      const holder = readHolder(tomb);
      fs.unlinkSync(tomb);
      process.stderr.write(`removed stale ${label} lock: ${lock} (holder: ${holder})\n`);
      return true;
    }

    // The name changed since we observed it. Restore the moved lock without replacing a new one.
    try { fs.linkSync(tomb, lock); }
    catch { process.stderr.write(`stale-lock takeover collided: ${lock}\n`); }
    finally { fs.unlinkSync(tomb); }
  } catch {} // Another waiter may already have removed the lock.
  return false;
}

export function withFileLock(file, { method = 'unknown', label = 'store', waitMs = configuredWaitMs(), staleMs = 30_000 } = {}, fn) {
  const lock = `${file}.lock`;
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const started = performance.now();
  const sleeper = new Int32Array(new SharedArrayBuffer(4));
  let finalAttempt = false;

  for (let delay = 20; ; delay = Math.min(delay * 2, 250)) {
    let fd;
    try { fd = fs.openSync(lock, 'wx', 0o600); }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (!finalAttempt) {
        let seen;
        try { seen = fs.statSync(lock); } catch {} // The holder may have just released the lock.
        if (seen && Date.now() - seen.mtimeMs > staleMs && removeStaleLock(lock, seen, label)) {
          finalAttempt = performance.now() - started >= waitMs;
          continue;
        }
      }
      const elapsed = performance.now() - started;
      if (finalAttempt || elapsed >= waitMs) {
        throw new Error(`${label} is locked: ${lock} after ${Math.round(elapsed)} ms (holder: ${readHolder(lock)})`);
      }
      Atomics.wait(sleeper, 0, 0, Math.min(delay, waitMs - elapsed));
      continue;
    }

    let owner;
    try {
      owner = fs.fstatSync(fd);
      fs.writeFileSync(fd, `${process.pid} ${new Date().toISOString()} ${method}\n`);
      return fn();
    } finally {
      let released = false;
      try {
        if (owner && sameInode(owner, fs.statSync(lock))) {
          fs.unlinkSync(lock);
          released = true;
        }
      } catch {}
      // Keep the descriptor open until after checking ownership to prevent inode reuse.
      try { fs.closeSync(fd); } catch {}
      if (!released) process.stderr.write(`lost ${label} lock during ${method}\n`);
    }
  }
}
