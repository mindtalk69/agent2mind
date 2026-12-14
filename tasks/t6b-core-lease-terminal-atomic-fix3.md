# Fix 3: T6b core — find the real cause of the 9 double-report regressions and fix it

Type: core · Impact: high · Base: `agent/goose/t6b-core-lease-terminal-atomic-fix2`

Files: src/assessment.mjs, src/coordination.mjs, test/assessment-terminal-emit.test.mjs, tasks/reports/t6b-core.md

## History (read first)
- Round 1 (goose) implemented B1/B2/S1 from `tasks/t6b-core-lease-terminal-atomic-fix.md`; the 4 new tests in
  `test/assessment-terminal-emit.test.mjs` are right and fail on the old source. Keep them.
- But `bash -lc 'npm test'` has 9 failures that main does not have (main: 2747/2747). A stopped failure is ingested or
  reported twice (`assert.equal(failures.length, 1)` gets 2 around test/completion.test.mjs:166):
  - test/completion.test.mjs: the five "reports a stopped failure with log and exit evidence once" cases (failed exit=7,
    done exit=0 commits=0, done exit=9 commits=2, setup-failed codex, timeout exit=124), "done with no commits passes a
    429 log to failure and records rate_limit", "restart recovers an unfinished completion claim after its lease:
    state=failed exit=1 commits=0", "overlapping ticks ingest a failure once while recovery awaits a decision".
  - test/assessment-orphaned-run.test.mjs: "a dispatcher absent for 60 seconds after grace reports a killed run once".
- Round 2 (goose) tried a `failureTerminal` flag plus early returns in the failure path. It changed nothing: the same 9
  tests fail, the worker's own log says it could not complete the fix, and its report still claims "fixed". Treat the
  round-2 `failureTerminal` code as unproven; keep it only if you can show it is needed.

## Change
1. Reproduce one failing case first (`node --test test/completion.test.mjs`) and find the actual cause by tracing which
   call path runs the failure ingestion a second time (supervisor tick recovery loop over pending markers, the
   `markTerminalEmitPending` state check, the re-entry guards, or `emitPendingTerminal`). State the cause in the report.
2. Fix it so a failure ingests once and emits exactly one deterministic `result.reported`, with recovery only re-emitting
   a pending event. Keep all existing assertions unchanged; no state, event type or job-state additions.
3. Report: the cause, which interruption boundaries are tested, what is lost if the process dies between the pending
   marker and the owner `emitReport` on the success path, real test counts. Do not claim anything you did not run.

## Acceptance
- The 9 tests above pass unchanged; the 4 new tests pass and still fail on the pre-fix source (state how you checked).
- `bash -lc 'npm test'`: 0 failures. No `.skip`/`.only`, no weakened or edited existing assertions.

## How to verify
```
node --check src/assessment.mjs && node --check src/coordination.mjs
node --test test/assessment-terminal-emit.test.mjs test/completion.test.mjs test/assessment-orphaned-run.test.mjs
bash -lc 'npm test'
```
