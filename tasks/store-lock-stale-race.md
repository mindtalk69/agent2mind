# Task: SL2 — one file lock for both stores; stale-lock takeover and release cannot delete a live lock

Type: core

## Goal
SL1 (merged f1ea484) fixed the lock *wait*. Both SL1 reviewers (agy N1, dsh N1) noted the remaining race in
stale-lock removal, and `src/plan.mjs` still has an older copy of the same lock (2 s budget, same race).

The races, all in `withLock` (`src/assessment.mjs` ~233) and `withLock` (`src/plan.mjs` ~1298):
1. **Takeover race.** Waiters A and B both find the lock older than 30 s. A unlinks it and C creates a fresh
   lock. B's `statSync` → `unlinkSync` is not atomic, so B unlinks C's live lock. Two writers then append to
   the journal at once.
2. **Release race.** A holder whose `fn` runs past 30 s can have its lock taken over; its `finally`
   then unlinks `lock` by name, deleting the new holder's lock.
3. **Expiry edge (agy N2, dsh N2).** A stale lock removed on the iteration where the wait budget runs out
   still throws "locked (holder: unknown)" instead of trying once more.

Files:
- src/file-lock.mjs (new)
- src/assessment.mjs
- src/plan.mjs
- test/file-lock.test.mjs (new)
- test/assessment-store-lock.test.mjs

## Classification and review
- Incorrect-result impact: high (both journals). Two independent reviewers.
- Base: main.

## Scope
1. New `src/file-lock.mjs` exporting
   `withFileLock(file, { method = 'unknown', label = 'store', waitMs, staleMs = 30_000 } = {}, fn)` and, for
   tests, `removeStaleLock(lock, seen)`. Move SL1's logic here unchanged where it is correct: `wx` create
   (mode 0600), holder line `<pid> <iso> <method>`, backoff 20 ms → 250 ms, `A2M_STORE_LOCK_WAIT_MS`
   (default 15000, invalid or negative → default), timeout error
   `<label> is locked: <lock> after <n> ms (holder: <line>)`.
2. **Takeover without the race.** On `EEXIST`, `fs.statSync(lock)` gives `seen` (`ino`, `dev`, `mtimeMs`).
   Only if `seen` is older than `staleMs`, call `removeStaleLock(lock, seen)`:
   - `fs.renameSync(lock, tomb)` with a unique tomb `${lock}.stale.<pid>.<random>` in the same directory.
     Rename is atomic, so at most one waiter moves any given file.
   - `fs.statSync(tomb)`: same `ino`/`dev` as `seen` → it was the stale lock; unlink the tomb and log
     `removed stale <label> lock: <lock> (holder: <line>)` to stderr.
   - Different inode → we moved a live lock. Put it back with `fs.linkSync(tomb, lock)` (atomic; fails with
     `EEXIST` if a lock already exists), then unlink the tomb either way. If the link fails, log
     `stale-lock takeover collided: <lock>` to stderr. Never throw out of `removeStaleLock`.
   - `ENOENT` on the rename means another waiter already removed it; that is fine.
3. **Release only our own lock.** After acquiring, keep `fs.fstatSync(fd)` (`ino`, `dev`). In `finally`,
   unlink `lock` only if `fs.statSync(lock)` still has that inode; otherwise leave it and log
   `lost <label> lock during <method>` to stderr.
4. **Expiry edge.** When a stale lock was removed in the iteration where the budget ran out, try `openSync`
   once more before throwing.
5. `src/assessment.mjs`: replace its `withLock` with `withFileLock(file, { method, label: 'assessment store' }, fn)`.
   Keep the SL1 warm-before-lock (`withStoreLock`) as is.
   `src/plan.mjs`: replace its `withLock` with `withFileLock(file, { label: 'plan store' }, fn)`. It gains the
   15 s wait; the error text stays `plan store is locked: …` (the message now adds `after … ms (holder: …)`).

## Acceptance criteria (each a test)
- [ ] Takeover race: `removeStaleLock(lock, seen)` where `seen` is an old lock that was meanwhile replaced by
      a fresh lock (new inode) leaves the fresh lock in place, with its content unchanged, and no tomb remains.
- [ ] Stale lock (mtime > staleMs) is removed and the waiter acquires it; the stderr line names the holder.
- [ ] Release: a holder whose lock was replaced during `fn` does not delete the replacement.
- [ ] Expiry edge: `A2M_STORE_LOCK_WAIT_MS=0` with only a stale lock present → acquires (no throw).
- [ ] `A2M_STORE_LOCK_WAIT_MS` empty, whitespace, non-numeric and negative → 15000 default (dsh N3).
- [ ] Two child processes contending on a plan store and on an assessment store both succeed (`node:child_process`).
- [ ] Existing SL1 tests in `test/assessment-store-lock.test.mjs` still pass (update only their import or
      error-text expectations if the move requires it; do not weaken them).
- [ ] `npm test` green.

## How to verify
```bash
node --check src/file-lock.mjs && node --check src/assessment.mjs && node --check src/plan.mjs
node --test test/file-lock.test.mjs test/assessment-store-lock.test.mjs
npm test
```

## Out of scope
- Journal compaction, lock wait budget, the 30 s stale threshold.
- Any caller other than the two stores.

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files. Do not change the order of reads and checks inside
  locked store methods.
