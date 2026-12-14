# T6b core findings — assessment-store closure (narrowed scope)

Updated on 2026-12-14 (Fix 5).

## Scope and what is covered

1. **Success-path terminal event (`worker.done`) and owner notice:** In `ingestCompletion()`, `store.markTerminalEmitPending()` atomically records `state: 'verifying'` and a durable pending `worker.done` record under `withStoreLock()` using the deterministic id `<jobId>:<run>:worker.done`. It then emits the owner `supervision.report` and `deps.inbox` notice (`emitReport()`), and calls `emitPendingTerminal()` to record `worker.done`. On restart or subsequent ticks, `tick()` replays any unacknowledged `terminalEmit.pending` record and acknowledges it (`acknowledgeTerminalEmit()`) only when `deps.record()` returns `rec?.ok === true` (so `{ ok: false }`, `{ disabled: true }`, or thrown errors leave `pending: true`). `claimCompletion()` also rejects re-entry when `terminalEmit` is already present for the run.
2. **Failure-path `result.reported` deduplication:** `api.failure()` is restored to its `main` state transitions, `block()`, `decide()`, scheduled recovery, and plain `emit(next, 'result.reported', ...)` call order (with `persistFailureTerminal` and all failure-side `terminalEmit` markers removed). The `result.reported` event carries the deterministic id `<jobId>:<run>:result.reported`, so replaying `result.reported` for the same failed run after a crash is deduplicated by `recordCoordination()` without appending another JSONL line.
3. **Coordination idempotency over all history (`S1`):** `recordCoordination()` checks all indexed history via `readIndex()` for `(event.id, event.correlationId)` rather than a bounded `MAX_EVENTS` slice, so replaying an id older than 2000 newer records appends no raw JSONL line. `readCoordination()` also accepts `limit: Infinity` for unbounded reads.
4. **No new job states or coordination event types:** All existing job states and coordination event types are unchanged.

## Deleted failure-outbox tests (`test/assessment-terminal-emit.test.mjs`)

The following failure-outbox tests from round 3 no longer apply after restoring `api.failure()` to `main` and requiring `rec?.ok === true`, and were removed:

1. `failure replay after a first emit and restart keeps one deterministic result.reported`
2. `failure replay after an emit throw reaches one result.reported after restart ticks`
3. `failure acknowledges terminalEmit after block so subsequent ticks do not re-emit result.reported`
4. `failure acknowledges terminalEmit when record returns undefined`

## Known limits

1. **Failure transition is not crash-recoverable:** `api.failure()` spans multiple writes (`save`, `emit`, `block()` / `decide()` / scheduled recovery). A crash inside the failure transition can leave the job in an intermediate state or lose a failure report (`result.reported`, `assessment.blocked`, or `supervision.report`).
2. **Reassessment (`reassess`) does not carry pending terminal events:** `terminalEmit` lives inside `steps.completion` for the current `run`. Authorizing `decide({ decision: 'reassess' })` increments `run` and resets `steps: {}`, so an unacknowledged `terminalEmit` from the prior run is not carried across `reassess`.
3. **Success-path owner notice loss window:** `store.markTerminalEmitPending()` commits `state: 'verifying'` and the pending `worker.done` record before `emitReport()` runs. A crash between `markTerminalEmitPending()` and `emitReport()` replays `worker.done` on restart, but loses the owner `supervision.report` coordination event and `deps.inbox` verifying notice.
4. **No cross-process lock in `recordCoordination()`:** `recordCoordination()` performs its `readIndex()` duplicate check and file append without an inter-process lock, so concurrent writers in separate processes to `coordination.jsonl` are not serialized.
5. **Simulated boundaries only:** Crash and interruption tests inject recorder exceptions or return values and reconstruct `createAssessmentStore` / `createAssessor` in-process; no real OS process kill (`SIGKILL`), power-loss, or torn-append filesystem test was run.
