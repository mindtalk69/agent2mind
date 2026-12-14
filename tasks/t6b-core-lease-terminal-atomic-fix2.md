# Fix 2: T6b core fix breaks 9 existing tests (stopped failures are reported twice)

Type: core · Impact: high · Base: `agent/goose/t6b-core-lease-terminal-atomic-fix-run-2` (commit 4796e66 after rebase on main)

Files: src/assessment.mjs, src/coordination.mjs, test/assessment-terminal-emit.test.mjs, tasks/reports/t6b-core.md

## State
Round 1 is right in intent: B1 (failure path recoverable, deterministic id), B2 (success owner report and inbox
restored) and S1 (idempotency over all history) are implemented, and the 4 new tests in
`test/assessment-terminal-emit.test.mjs` pass on the fix and fail on the old source (I checked). Keep all of that.

## What is wrong
`bash -lc 'npm test'` gives 2744 pass, 9 fail (main has 2747 tests, all passing). The failures:
- `test/completion.test.mjs`: "state=failed exit=7 commits=1", "state=done exit=0 commits=0", "state=done exit=9 commits=2",
  "state=setup-failed agent=codex", "state=timeout exit=124 commits=1" (all "reports a stopped failure with log and exit
  evidence once"), "done with no commits passes a 429 log to failure and records rate_limit", "restart recovers an
  unfinished completion claim after its lease: state=failed exit=1 commits=0", "overlapping ticks ingest a failure once
  while recovery awaits a decision".
- `test/assessment-orphaned-run.test.mjs`: "a dispatcher absent for 60 seconds after grace reports a killed run once".
Typical failure (completion.test.mjs ~line 166): `assert.equal(failures.length, 1)` gets 2. A stopped failure is now
ingested/reported twice. Likely cause: `persistFailureTerminal` leaves the job in `dispatched` with a pending marker, so
the next tick (or the same tick's recovery loop) sees a dispatched job whose worker status is still failed and runs the
failure ingestion again. Find the real cause; do not guess.

## Change
1. Make a failure that already has its durable pending marker (or is already ingested) skip re-ingestion; the only thing
   recovery may do for it is re-emit the pending `result.reported` and acknowledge it. Keep the state and recovery
   semantics the existing tests assert (`awaiting-orchestrator`, one `assessment_failure` ingestion, one `result.reported`).
2. Do not edit any existing assertion to match the new behaviour. If an existing test genuinely cannot hold, stop and say
   which one and why in the report instead of changing it.
3. Success notice (B2): the owner `supervision.report` and inbox delivery are called once on the happy path. State in the
   report what happens if the process dies after the pending marker is saved but before `emitReport` runs (the notice is
   lost today; either make it recoverable or say so as a remaining limit).
4. Update `tasks/reports/t6b-core.md` with the above and the real test counts.

## Acceptance
- The 9 tests above pass unchanged. The 4 new tests still pass and still fail against the pre-fix source.
- No `.skip`/`.only`, no test-mode flag, no new job states or event types.

## How to verify
```
node --check src/assessment.mjs && node --check src/coordination.mjs
node --test test/assessment-terminal-emit.test.mjs test/completion.test.mjs test/assessment-orphaned-run.test.mjs
bash -lc 'npm test'
```
The full suite must be 0 failures under a login shell.
