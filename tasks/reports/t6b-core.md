# T6b core findings — assessment-store closure

Reviewed and corrected on 2026-12-14.

## F1 — lease-owner check and save

**Fixed.** `createAssessmentStore().claim()` performs the owner/expiry check and journal append under `withStoreLock()`.

## F2 — terminal state and coordination emit

**Fixed for both terminal outcomes.** Success writes `verifying` with a durable pending `worker.done` record; failure writes its failure metadata, transitions out of `dispatched`, and writes a durable pending `result.reported` record atomically under `withStoreLock()` (via `markTerminalEmitPending()`, which rejects re-entry once `terminalEmit` is recorded for the run; `claimCompletion()` likewise refuses a run that already has `terminalEmit`). Both terminal event ids are deterministic: `<assessment-id>:<run>:<event-type>`. The supervisor replays pending terminal emissions at startup and on subsequent ticks, then acknowledges them only after recording succeeds (`rec?.ok !== false`).

### Cause of the 9 double-report regressions

1. `api.failure()` called `emitPendingTerminal(next)` without assigning its return value (`next = emitPendingTerminal(next)`), while `persistFailureTerminal()` kept `state: job.state` (`'dispatched'`) and `claim`. Calling `block(next, ...)` then persisted the stale `next` (with `terminalEmit.pending: true`), overwriting `acknowledgeTerminalEmit()`'s `pending: false`. Subsequent ticks (in `tick()`'s pending-terminal recovery loop) and overlapping ticks (in `ingestCompletion()`'s `store.get(pending.id)` pending-terminal branch) re-emitted `result.reported` a second time. Because `recordCoordination()` returns `{ ok: true, duplicate: true }` on duplicates and `test/completion.test.mjs` records every event with `result.ok`, the 8 completion failure tests saw `result.reported` twice.
2. `emitPendingTerminal()` required `rec?.ok` to be truthy before calling `acknowledgeTerminalEmit()`. Mock recorders that return `undefined` (such as `test/assessment-orphaned-run.test.mjs`) never acknowledged `terminalEmit`, leaving `pending: true` so the following tick re-emitted `result.reported`.
3. Round 2's `failureTerminal` flag in `api.failure()` had no effect because the second emit ran through `tick()`'s `emitPendingTerminal()` recovery loop and `ingestCompletion()`'s `pendingTerminal` branch without re-entering `api.failure()`. `failureTerminal` has been removed.

### Tested interruption boundaries

1. **Success (`worker.done`):** `deps.record` throws before recording `worker.done`; restart ticks emit and acknowledge one `worker.done` with deterministic id `<jobId>:<run>:worker.done`.
2. **Failure boundary (a):** `result.reported` records successfully, then `deps.record` throws before `acknowledgeTerminalEmit()`. Restart `tick()` replays the same deterministic id `<jobId>:<run>:result.reported`, `recordCoordination()` deduplicates it, and the coordination journal keeps one event.
3. **Failure boundary (b):** `deps.record` throws before recording `result.reported`. The durable pending marker remains; restart ticks retry until one event is recorded and acknowledged.

### Success-path loss window (`markTerminalEmitPending` -> `emitReport`)

On the success path in `ingestCompletion()`, `store.markTerminalEmitPending()` persists `state: 'verifying'` and the pending `worker.done` record, and then `emitReport(job, 'verifying', job.summary, [])` emits the owner `supervision.report` and calls `deps.inbox(rec.event)` before `emitPendingTerminal(job)`. Because `emitReport` is not part of `terminalEmit`, if the process dies between `markTerminalEmitPending()` and `emitReport()`, restart recovery re-emits and acknowledges `worker.done` only — the owner `supervision.report` coordination event and `deps.inbox` verifying notice are lost.

### Coordination idempotency (`S1`)

`recordCoordination()` checks all indexed history for `(event.id, event.correlationId)` via `readIndex()` rather than a bounded `MAX_EVENTS` slice, so replaying an event id older than 2000 newer records does not append another JSONL line.

No job states or coordination event types changed.

## Remaining limits

This coverage does not make a real process kill atomic across an arbitrary filesystem write boundary. Concurrent writers in separate processes to `coordination.jsonl` are also not serialized by a file lock in `recordCoordination()` and are not exercised by these tests.
