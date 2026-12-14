# Fix: T6b core — close failure-path F2, restore the success report, make replay idempotent over all history

Type: core · Impact: high · Base: `agent/goose/t6b-core-lease-terminal-atomic` (commit a92a2c6)

Files: src/assessment.mjs, src/coordination.mjs, test/assessment-terminal-emit.test.mjs, test/coordination.test.mjs (only if it exists; otherwise add the replay test to the first test file), tasks/reports/t6b-core.md

## What the independent review found (pi: reject; opencode: accept with should-fix)
- **B1 (blocking, src/assessment.mjs ~2217):** only `worker.done` uses the durable pending-emit and a
  deterministic id. `failure()` still saves failure metadata and then calls the plain
  `emit(result.reported)` with a random id. Two interruption boundaries are wrong today:
  (a) the journal is preserved as it stood at the `result.reported` append (state `dispatched`), the
  completion lease expires, a fresh store restarts: a second `result.reported` is emitted with a
  different id; (b) `result.reported` throws: the job ends `awaiting-orchestrator` with the failure saved,
  no pending marker and zero `result.reported` events, even after two restart ticks.
  The report `tasks/reports/t6b-core.md` wrongly says the failure path is fixed too.
- **B2 (blocking, src/assessment.mjs ~2552):** replacing `report(job, 'verifying', …)` with
  `markTerminalEmitPending` removed the owner `supervision.report` and the `deps.inbox` delivery
  (`emitReport`, ~1393-1407 and ~1430-1436). A normal successful worker now produces
  `[objective.submitted, worker.done]` and zero inbox calls.
- **S1 (should-fix, src/coordination.mjs ~289):** the duplicate check uses
  `readCoordination(... limit: MAX_EVENTS)`, which only sees the newest 2000 events for the correlation.
  Recording `old-terminal`, appending 2000 newer records, then replaying `old-terminal` appends it again.

## Change
1. **B1.** Give the failure outcome the same recoverability as success: a durable pending marker written in
   the same locked append as the failure metadata, a deterministic id (same `terminalEvent` form,
   `<jobId>:<run>:result.reported`), re-emit on supervisor start and on the next tick, acknowledge after the
   record succeeds. Do not change failure state or recovery semantics, and do not add job states or event types.
2. **B2.** Keep the existing success-path owner `supervision.report` and inbox delivery exactly as before,
   alongside the recoverable `worker.done`. If `report()` cannot be called without a second save, call the
   emit-report part only. The notice must also be deterministic or safely repeatable on recovery (no
   duplicate inbox delivery after a replay).
3. **S1.** Make the idempotency lookup cover all history for the correlation (use the existing id index if
   there is one; do not materialize a bounded view). Keep the lookup and the append inside the same lock.
4. Update `tasks/reports/t6b-core.md` so it states exactly which paths are covered, the two failure
   interruption boundaries, and the remaining limits (real process kill, concurrent writers in separate
   processes not exercised).

## Acceptance
- New tests in `test/assessment-terminal-emit.test.mjs`:
  - failure path, boundary (a): exactly one `result.reported` after restart, same id as the first emit;
  - failure path, boundary (b): after the throw and two restart ticks the event exists exactly once;
  - success path: state `verifying`, coordination types include `worker.done`, and the owner receives the
    verifying completion notice (assert the `deps.inbox` call and the `supervision.report`);
  - replay of an id older than 2000 newer records appends nothing; assert raw JSONL line counts, not the
    deduplicated `readCoordination` result.
- Every new test must fail against the base commit a92a2c6 (state which ones you checked).
- No weakened assertions, no `.skip`/`.only`, no new job states or event types, no test-mode flags.

## How to verify
```
node --check src/assessment.mjs && node --check src/coordination.mjs
node --test test/assessment-terminal-emit.test.mjs
bash -lc 'npm test'
```
The full suite must pass under a login shell (it currently has 2747 tests on main).
