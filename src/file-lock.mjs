import fs from 'node:fs';
import path from 'node:path';

const defaultWaitMs = 15_000;
const defaultStaleMs = 30_000;

function configuredWaitMs() {
  const waitMs = Number(process.env.A2M_STORE_LOCK_WAIT_MS?.trim() || defaultWaitMs);
  return Number.isFinite(waitMs) && waitMs >= 0 ? waitMs : defaultWaitMs;
}

function readHolder(lock) {
  try { return fs.readFileSync(lock, 'utf8').trim(); }
  catch { return null; }
}

function isStale(holder, seen, staleMs) {
  if (holder === null) return false;
  const match = /^([1-9]\d*)[ \t]+((?:\d{4}|[+-]\d{6})-\d{2}-\d{2}T\S+)[ \t]+[^\r\n]+$/.exec(holder);
  const pid = Number(match?.[1]);
  if (!match || pid > 0x7fffffff || !Number.isFinite(Date.parse(match[2]))) {
    return Date.now() - seen.mtimeMs > staleMs;
  }
  // No heartbeat: a long callback blocks waiters for as long as its holder is alive.
  try { process.kill(pid, 0); }
  catch (error) { return error.code === 'ESRCH'; }
  return false;
}

const sameInode = (first, second) => first.ino === second.ino && first.dev === second.dev;

export function removeStaleLock(lock, seen, label = 'store', staleMs = defaultStaleMs) {
  let takeover, takeoverFd, candidateFd;
  let removed = false;
  try {
    takeover = `${lock}.takeover`;
    try {
      takeoverFd = fs.openSync(takeover, 'wx', 0o600);
    } catch (error) {
      if (error.code === 'EEXIST') {
        const takeoverSeen = fs.statSync(takeover);
        // Recover an abandoned takeover with the same serialized check.
        if (isStale(readHolder(takeover), takeoverSeen, staleMs)) {
          removeStaleLock(takeover, takeoverSeen, label, staleMs);
        }
      }
      return false;
    }
    fs.writeFileSync(takeoverFd, `${process.pid} ${new Date().toISOString()} takeover\n`);

    // Read the holder and mtime from the same inode, even if the path changes.
    candidateFd = fs.openSync(lock, 'r');
    const current = fs.fstatSync(candidateFd);
    if (!sameInode(current, seen)) return false;
    const holder = readHolder(candidateFd);
    if (!isStale(holder, current, staleMs)) return false;
    const named = fs.statSync(lock);
    if (!sameInode(current, named) || current.mtimeMs !== named.mtimeMs) return false;
    fs.unlinkSync(lock);
    removed = true;
    process.stderr.write(`removed stale ${label} lock: ${lock} (holder: ${holder || 'unknown'})\n`);
  } catch {} // The candidate may already be gone.
  finally {
    if (candidateFd !== undefined) {
      try { fs.closeSync(candidateFd); } catch {}
    }
    if (takeoverFd !== undefined) {
      try { fs.unlinkSync(takeover); } catch {}
      try { fs.closeSync(takeoverFd); } catch {}
    }
  }
  return removed;
}

export function withFileLock(file, { method = 'unknown', label = 'store', waitMs = configuredWaitMs(), staleMs = defaultStaleMs } = {}, fn) {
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
        if (seen && isStale(readHolder(lock), seen, staleMs) && removeStaleLock(lock, seen, label, staleMs)) {
          finalAttempt = performance.now() - started >= waitMs;
          continue;
        }
      }
    }

    if (fd !== undefined) {
      let owner;
      let lostBeforeStart = false;
      try {
        owner = fs.fstatSync(fd);
        fs.writeFileSync(fd, `${process.pid} ${new Date().toISOString()} ${method}\n`);
        try { lostBeforeStart = !sameInode(owner, fs.statSync(lock)); }
        catch { lostBeforeStart = true; }
        // The verified lock holds a live pid, which prevents a new stale takeover.
        if (!lostBeforeStart) return fn();
      } finally {
        let released = false;
        try {
          if (!lostBeforeStart && owner && sameInode(owner, fs.statSync(lock))) {
            fs.unlinkSync(lock);
            released = true;
          }
        } catch {}
        // Keep the descriptor open until after checking ownership to prevent inode reuse.
        try { fs.closeSync(fd); } catch {}
        if (lostBeforeStart) process.stderr.write(`lost ${label} lock before ${method} started; retrying\n`);
        else if (!released) process.stderr.write(`lost ${label} lock during ${method}\n`);
      }
    }

    const elapsed = performance.now() - started;
    if (finalAttempt || elapsed >= waitMs) {
      throw new Error(`${label} is locked: ${lock} after ${Math.round(elapsed)} ms (holder: ${readHolder(lock) || 'unknown'})`);
    }
    Atomics.wait(sleeper, 0, 0, Math.min(delay, waitMs - elapsed));
  }
}
