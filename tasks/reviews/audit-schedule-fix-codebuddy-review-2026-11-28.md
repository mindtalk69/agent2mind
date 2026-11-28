# Independent review — audit-schedule-fix (codebuddy/hy3)

- **task**: `audit-schedule-fix`
- **brief**: `tasks/agent-codex-audit-schedule-fix.md`
- **base**: `efb3371` — **head**: `b003d3d` (branch `agent/codex/audit-schedule-fix`)
- **files changed**: `src/audit-schedule.mjs`, `test/audit-schedule.test.mjs` (only these two)
- **verdict**: **accept**

## Summary

The fix meets the brief. `scheduleTick` now acquires an exclusive cross-process lock
(`<stateFile>.lock`, `wx`, `0o600`, holding `{ pid, at }`) *before* the state file is read, skips
cleanly when a fresh lock exists, takes over a stale lock with one retry, and always releases in
`finally` with an inode guard so a takeover winner is not removed by a late loser. `startAuditSchedule`
is unchanged and emits no report on a skipped tick. All acceptance criteria are covered by four new
tests, the pre-existing tests are byte-for-byte unchanged, and every verification command passes.

Two residual risks are recorded below as notes. Neither is blocking: both stem from the mechanism
the brief explicitly prescribes, and neither reproduces in the tests or in the normal (non-stale)
restart race that caused the 20-instead-of-12 reports.

## Findings

### B1 (note) — stale-takeover inode check is non-atomic (`src/audit-schedule.mjs:87`)

`removeLock()` does `statSync(lock)` to compare `{dev, ino}` with the owner, then `unlinkSync(lock)` in
a separate step. The check and the unlink are not one atomic operation, so the "concurrent stale
takeover cannot remove the winner" guarantee is weaker than it looks.

Concrete interleaving with two processes (B, C) taking over the same stale inode X:

1. B: `statSync` → X (matches owner); C: `statSync` → X (matches owner).
2. B: `unlinkSync(X)` succeeds; B: `openSync('wx')` creates its lock as inode A and starts a tick.
3. C: `unlinkSync(lock)` now removes inode **A** (the path was swapped between C's stat and unlink).
4. C: `openSync('wx')` creates inode C; C starts a tick too.

Both B and C now run full ticks against the same still-unadvanced state and can post every project
twice — the original failure mode. B's own release at step 3's end is safe (its `fstatSync(fd)` inode
A no longer matches the path, so it skips unlink), but that does not undo the duplicate work.

Not blocking: the window is a couple of syscalls wide and only reachable in the stale-lock path
(lock older than 30 min), which the tests do not exercise concurrently. The brief mandates this
`wx` + inode-check approach, so closing it robustly (e.g. an atomic directory/link-based lock) would
be a scope change, not a defect in this diff.

### B2 (note) — staleness is measured from lock creation, so a >30 min tick can be taken over (`src/audit-schedule.mjs:106`)

The lock stores a single `at` timestamp written when the lock is created (`src/audit-schedule.mjs:141`);
it is not refreshed while the tick works. A tick that lasts longer than `LOCK_STALE_MS = 30 * 60e3`
becomes stale *while still active*. With 12 project audits in a slow run, if the second dashboard
process's timer fires a little after the 30-minute mark, `stamp - lockedAt > LOCK_STALE_MS`, it removes
the live lock, reads the not-yet-updated `state` (`lastAuditAt` still null) and posts all 12 audits
again. The original tick later releases safely via the inode guard but cannot retract its reports.

This is the known tradeoff the lead flagged and is exactly the threshold the brief fixes at 30 min;
the implementation follows the brief, so it is not grounds for rejection. Whether the real fleet
audit can actually exceed 30 minutes was not verified here (see *Unverified*).

## Checks performed

- `node --check src/audit-schedule.mjs` → exit 0 (`NODE_CHECK_OK`).
- `node --test test/audit-schedule.test.mjs` → **8 tests, 8 pass, 0 fail**, 0 skipped (293 ms). Includes
  the four new tests: overlapping ticks post each audit/credit once, fresh lock from another pid
  respected before state read, stale lock taken over via `at` or mtime, throwing tick releases lock.
- `npm test` → **1289 tests, 1289 pass, 0 fail**, 0 skipped (45 478 ms).
- `git diff --name-only efb3371 b003d3d` → only the two allowed files; no removed lines in the test
  file (existing tests unchanged).
- Manual trace of `openScheduleLock` / `removeLock` against each lead note:
  - lock before state read: `openScheduleLock` at `:144`; `readState` only inside `runScheduledTick`
    at `:164`. The fresh-pid test makes `stateFile` a directory so an early read would throw EISDIR —
    it passes, confirming ordering.
  - fresh lock respected: `stamp - lockedAt <= LOCK_STALE_MS → null` at `:106`; test leaves the lock
    content and mtime untouched and the inbox empty.
  - stale takeover, one retry: stale branch removes then a single `openSync('wx')` at `:110`; EEXIST
    on the retry returns `null`. Test covers both `at`-based and mtime-based staleness plus `0o600`.
  - release on throw: `finally` at `:150-153`; EISDIR test confirms the lock file is gone.
  - concurrency regression test really starts two ticks: `Promise.all([tick(), tick()])` at
    `test/audit-schedule.test.mjs:170` with `delay(10)` in both `refresh` and `scanAll`; asserts
    `refreshes === 1`, `scans === 1`, one winner with 2 audits + 3 posts, one `skipped: 'locked'`,
    one inbox event per project, and a sequential tick that then does nothing. Because the lock is
    acquired synchronously before the first `await`, the winner is deterministic.
  - `startAuditSchedule` passes `skipped` through in `last` and posts only when `last.posted.length`
    (`:244-245`); no report when skipped.
- Karpathy guidelines: change is surgical, no new dependency, no new abstraction beyond the two small
  lock helpers, success criteria are executable tests. The relocated `fs.mkdirSync` (previously inside
  the credit-due branch) is required to create the lock file and does not widen scope.

## Unverified

- Real-world duration of a full 12-project audit tick; cannot confirm from this checkout whether it
  can exceed 30 minutes and trigger B2. No servers were started on 7317/7417.
- Cross-*process* (as opposed to concurrent in-process promise) behavior was not run live; the
  regression tests use fake deps in one process as the brief specifies. The `wx` + inode logic is the
  argument for cross-process correctness, not an observed two-process run.
- Whether the inode-check TOCTOU in B1 is reachable under the host's filesystem timing; no stress or
  fault-injection run was performed.
- No external network or provider was contacted; no provider key was read or printed.
