# Task: SL2b — take over only a dead holder's lock, one taker at a time

Type: core

## Goal
SL2 (`agent/codex/store-lock-stale-race`, e29c3b0) followed my brief, and my brief's design was wrong.
Reviews: opencode F1 (should-fix), dsh B1 (blocking), B2, S1 (report on branch
`agent/dsh/review-store-lock-stale-race-b`, `tasks/reviews/store-lock-stale-race-review-b-2026-12-04.md`).

- **Rename-first takeover (F1/B2):** renaming the lock leaves the path empty during the identity check; a
  third waiter can acquire there; if the moved file was live, the link-back fails and two writers run `fn`.
- **Release (B1):** `statSync` ownership check then `unlinkSync` by name is two steps; a takeover between
  them makes the old holder delete the new holder's lock. dsh reproduced it with two real processes.

POSIX has no "unlink only if this inode", so no ordering of rename/link/unlink makes removing a *live* lock
safe. The fix is to never remove a live lock, and to let only one waiter remove a dead one.

Files:
- src/file-lock.mjs
- test/file-lock.test.mjs
- test/assessment-store-lock.test.mjs

## Design (implement this)
1. **Stale = holder process is dead.** Parse the holder line `<pid> <iso> <method>`. The lock is stale when
   `process.kill(pid, 0)` throws `ESRCH`. `EPERM` means alive. If the line is empty or does not parse,
   treat it as stale only when the lock's mtime is older than `staleMs` (a writer that died between `open`
   and writing the line). A live holder is **never** taken over, however long `fn` runs. Waiters then time out
   with the holder named, which fails safe.
2. **One taker at a time.** Before removing a stale lock, take `${lock}.takeover` with `openSync(…, 'wx')`.
   If that fails with `EEXIST`, do not remove anything; just wait and retry. The takeover lock goes stale by
   the same rule (dead pid; it holds `<pid> <iso> takeover`). While holding it, re-`stat` the main lock: remove
   it with `unlinkSync` only if `ino`/`dev` still equal `seen` and it is still stale by rule 1. Then release
   the takeover lock in `finally`.
3. **Remove the rename-to-tomb and link-back code.** `removeStaleLock(lock, seen, label)` keeps its name and
   export and implements step 2. It returns `true` only when it removed the lock, and never throws.
4. **Release** stays as now (inode check, then unlink). It is safe because only a dead holder can be taken
   over. Keep the `lost <label> lock during <method>` log.
5. Keep everything else from SL2: shared module, both stores, wait/backoff, env fallbacks, final attempt
   at expiry, error texts.

## Acceptance criteria (each a test)
- [ ] A lock held by a **live** pid with an old mtime (older than staleMs) is not removed; the waiter times out
      naming that holder.
- [ ] A lock whose holder pid is dead is removed and the waiter acquires it. Use a child process that exited;
      the stderr line names the holder.
- [ ] Empty holder line: removed only when older than staleMs.
- [ ] Two waiters on one dead lock: only one removes it (takeover lock held); the lock the winner then creates
      is never removed by the other. Inject the interleaving deterministically; do not use sleeps alone.
- [ ] Release after a dead-holder takeover cannot delete a new holder's lock (dsh S1: a real takeover case,
      not a replacement inside `fn`).
- [ ] Plan store: timeout text `plan store is locked: … after … ms (holder: …)` and the
      `A2M_STORE_LOCK_WAIT_MS` override (dsh N2).
- [ ] Existing SL1/SL2 tests still pass (update only those that asserted rename-to-tomb behaviour).
- [ ] `npm test` green.

## How to verify
```bash
node --check src/file-lock.mjs
node --test test/file-lock.test.mjs test/assessment-store-lock.test.mjs
npm test
```

## Constraints
- Base: `agent/codex/store-lock-stale-race`. No changes outside Files. No new dependencies.
- Document the "no heartbeat" property in a one-line comment (opencode N1, dsh N1): a long `fn` blocks waiters,
  which is the intended trade.
