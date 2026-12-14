# Fix 5 (narrowed scope): T6b core — keep the solid parts, put the failure path back to main

Type: core · Impact: high · Base: `agent/agy/t6b-core-lease-terminal-atomic-fix3-rdff65747b97480d2` (the round-3 head)

Files: src/assessment.mjs, src/coordination.mjs, test/assessment-terminal-emit.test.mjs, tasks/reports/t6b-core.md

## Decision (operator, 2026-12-14)
T6b was rejected twice by independent review (round 3: R1/R2; round 4: R1/R3/S2). Each round closed one crash window and
the review found the next, because the failure path spans several durable writes (save failed job, supersede, submit
replacement, record reports). The operator narrowed the scope: **do not make the failure transition crash-recoverable.**
Merge only what is solid and write the remaining failure-path windows into the report as known limits.

## Keep (already on this branch, reviewed as sound by pi)
1. **S1:** `recordCoordination` finds a duplicate through the index over all history (`readIndex`), not a bounded window.
2. **Success path:** the successful completion writes `verifying` with a durable pending `worker.done` (deterministic id
   `<jobId>:<run>:worker.done`) in one locked append, replays it on restart, and still delivers the owner
   `supervision.report` and `deps.inbox` notice (B2 fix).
3. The `rec?.ok !== false` acknowledgement is **not** safe for a disabled or failing recorder (pi, round 3 and 4): make the
   acknowledgement require `rec?.ok === true` unless a test double returns `undefined` and the production recorder always
   returns an object (check `recordCoordination`'s return values; if it always returns `ok`, require `ok === true` and
   fix the mock recorders in tests that return `undefined` instead of weakening the rule).

## Change
1. **Failure path back to main.** Restore `api.failure()` to its behavior on `main` (state, `block()`, `decide()`,
   scheduled recovery, the plain `emit(result.reported)` call order). Remove `persistFailureTerminal`, any
   `failureContinuation`, `failureTerminal`, and every failure-path marker. The only failure-path difference allowed is the
   deterministic id `<jobId>:<run>:result.reported` on that emitted event, so a replay of the same failure after a crash
   is deduplicated by `recordCoordination`.
2. Nothing from round 4 (`terminalOutbox`, `completeFailureTransition`, `resumeFailureTerminal`, event-id plumbing through
   `emitReport`/`notifyAutoRecovery`, scheduled-recovery guard changes) comes in. Start from the round-3 head, not from the
   round-4 branch.
3. The 9 tests that failed in round 2 (`test/completion.test.mjs`, `test/assessment-orphaned-run.test.mjs`) must pass unchanged.
   With the failure path back to main they should; if one does not, say which and why instead of editing it.
4. Tests in `test/assessment-terminal-emit.test.mjs`: keep the success-path replay, the success owner-notice, the old-id
   (older than 2000 newer records) replay, and add: a second `result.reported` for the same failed run records no new JSONL line;
   acknowledgement does not happen when the recorder returns `{ ok: false }` or `{ disabled: true }`. Delete the
   failure-outbox tests that no longer apply, and list them in the report.
5. Report `tasks/reports/t6b-core.md` must say plainly what is covered (success-path terminal event and owner notice,
   deterministic ids, idempotency over all history, failure `result.reported` dedupe) and list the **known limits**:
   a crash inside the failure transition can leave the job in an intermediate state or lose a failure report; a pending
   terminal event is not carried across `reassess`; a crash between the pending marker and the owner `emitReport` loses the
   owner notice; no cross-process lock in `recordCoordination`. Do not claim more than you ran.

## Acceptance
- `bash -lc 'npm test'` has 0 failures. No existing assertion edited, no `.skip`/`.only`, no new job states or event types.
- The new/kept tests fail on `main`'s source (state how you checked), except the test that already passes on main by design.

## How to verify
```
node --check src/assessment.mjs && node --check src/coordination.mjs
node --test test/assessment-terminal-emit.test.mjs test/completion.test.mjs test/assessment-orphaned-run.test.mjs
bash -lc 'npm test'
```
