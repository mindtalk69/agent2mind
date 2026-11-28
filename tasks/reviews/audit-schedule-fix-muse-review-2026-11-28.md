# Review: audit-schedule-fix (`agent/codex/audit-schedule-fix`)

- reviewer: muse/muse-spark-1.3
- task: audit-schedule-fix
- base: efb3371, head: b003d3d
- brief: `tasks/agent-codex-audit-schedule-fix.md` (on main, commit efb3371)
- verdict: **accept**

## What was reviewed

`git diff efb3371 b003d3d` touches exactly the two files the brief allows:

- `src/audit-schedule.mjs` (+50/−6): `LOCK_STALE_MS`, `openScheduleLock`, `removeLock`,
  lock-first `scheduleTick` with `finally` release, state read moved into `runScheduledTick`.
- `test/audit-schedule.test.mjs` (+82): four new tests; the four pre-existing tests are untouched.

`startAuditSchedule`, intervals, notice text and server wiring are untouched, per the brief's
out-of-scope list. Against karpathy-guidelines rule 10: the change is surgical (only the
two listed files, no adjacent refactoring), minimal (one small lock helper pair, no new
abstraction or configurability), and goal-driven (each brief acceptance bullet has a test).

## Lead notes, checked one by one

1. **Lock taken before the state read: yes.** `scheduleTick` (`src/audit-schedule.mjs:137`)
   creates/takes `<stateFile>.lock` via `openScheduleLock` synchronously, writes `{ pid, at }`,
   and only then calls `runScheduledTick`, which is the sole reader of the state file
   (`src/audit-schedule.mjs:164`). The second process therefore sees the first one's
   `lastAuditAt`/`lastCreditsAt` and returns `{ skipped: 'locked' }` without doing anything.
   The ordering is also pinned by test: the "fresh lock respected" test points `stateFile`
   at a directory (EISDIR on read) and asserts the tick returns `skipped: 'locked'`, proving
   the state file is never touched on the locked path (`test/audit-schedule.test.mjs:184`).
2. **Fresh lock respected / stale taken over once: yes.**
   `openScheduleLock` (`src/audit-schedule.mjs:94`): first `openSync(lock, 'wx')` wins;
   on `EEXIST` it reads `at` (falling back to mtime for incomplete/unreadable content) and
   returns `null` when the lock is younger than 30 min; otherwise it removes the stale lock
   and retries exactly once, returning `null` on a second `EEXIST`. So a fresh winner is
   never disturbed and there is exactly one retry.
3. **Concurrent stale takeover cannot remove the winner: yes (inode check).**
   Both `removeLock` call sites pass the stat observed for *that* acquisition: the stale
   path passes the pre-removal `existing` stat (`src/audit-schedule.mjs:107`), and the
   `finally` release passes `fs.fstatSync(fd)` of the tick's own open fd
   (`src/audit-schedule.mjs:151`) compared against the live path stat inside `removeLock`
   (`src/audit-schedule.mjs:87`). Two racers that both judged the lock stale: the loser of
   the removal re-stats, sees the path gone (or a different inode), and removes nothing;
   the loser of the re-create gets `EEXIST` → `null`. Inode reuse between unlink and
   re-create is the only theoretical hole and is negligible on this host's filesystem.
4. **Lock released on throw: yes.** Release lives in `finally` (`src/audit-schedule.mjs:150`),
   and the throwing-tick test forces `readState` to throw (EISDIR via a directory as
   `stateFile`) and asserts the lock file is gone afterwards
   (`test/audit-schedule.test.mjs:224`). A throw in `writeFileSync(fd, …)` before the
   `try` body is also covered: the `finally` still runs with a valid fd.
5. **A tick longer than 30 min could be taken over: yes, acceptable (see F1).**
6. **Regression test really starts two ticks concurrently: yes.**
   `Promise.all([tick(), tick()])` with 10 ms async delays inside both `scanAll` and
   `refreshProviderCredits` (`test/audit-schedule.test.mjs:155`) forces overlap: the first
   tick's synchronous section (mkdir + `wx` create + write) completes before the second
   tick runs, so the second deterministically observes the fresh lock. Single-process
   concurrency is a faithful proxy here because the mechanism is file-based `O_EXCL` and
   the pid value is recorded but never compared (the "another pid" test uses `pid + 1` and
   is still respected). Result asserted exactly: one winner audits + posts 3 events
   (2 audits + 1 credit notice), the other returns `skipped: 'locked'`, inbox holds one
   event per project, and lock file is gone.

## Findings

### F1 (note) — `src/audit-schedule.mjs:14`: a tick running past `LOCK_STALE_MS` can be taken over
A tick that holds the lock for more than 30 minutes (e.g. a pathological 12-project audit
stall) would have its lock judged stale and taken over by the other dashboard process,
re-creating the duplicate-post scenario. Scenario: process A starts a tick at T, hangs in
`scanAll` for 31 min; process B's tick at T+31 min sees a stale lock, removes it, audits
and posts; A then resumes and posts a second set. This matches the brief (`LOCK_STALE_MS =
30 * 60e3`, one retry) and real ticks take seconds (local scans, one provider refresh), so
the window is unreachable in practice and the staleness rule is needed to survive a crashed
holder. No change requested.
### F2 (note) — `src/audit-schedule.mjs:145` vs `:233`: `skipped` key present only on the locked path
The locked path returns `{ credits, audits, posted, skipped: 'locked' }` while the normal
path returns `{ credits, audits, posted }` with no `skipped` key. Scenario: a future caller
checks `result.skipped === undefined` to mean "ran" — works today since the only caller,
`startAuditSchedule`, looks solely at `posted.length` (empty on skip, so no report), but the
asymmetry could confuse later callers. Cosmetic; no change requested for this fix.

## Checks performed

- `node --check src/audit-schedule.mjs` — pass.
- `node --test test/audit-schedule.test.mjs` — 8/8 pass (4 pre-existing + 4 new).
- `npm test` — 1289/1289 pass.
- Read full `git diff efb3371 b003d3d`; confirmed scope is the two brief-listed files,
  pre-existing tests unchanged, no interval/notice/server-wiring changes.
- Confirmed `startAuditSchedule` needs no change: `if (last.posted.length) onReport?.(last)`
  already suppresses the report on the skip path (`posted: []`).

## Not verified

- True two-OS-process overlap (two `node` processes sharing one state dir); covered by
  reasoning plus the single-process `O_EXCL` test, but not executed (no servers on
  7317/7417 were touched, per constraints; no external network used).
- A 12-project, >30-minute tick (takeover window in F1) was not exercised; ticks in tests
  complete in milliseconds and production ticks are seconds-scale.
