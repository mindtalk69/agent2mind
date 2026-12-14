# T6b core findings — assessment-store closure

Reviewed and corrected on 2026-12-14.

## F1 — lease-owner check and save

**Fixed.** `createAssessmentStore().claim()` performs the owner/expiry check and journal append under `withStoreLock()`.

## F2 — terminal state and coordination emit

**Fixed for both terminal outcomes.** Success writes `verifying` with a durable pending `worker.done` record; failure writes its failure metadata and a durable pending `result.reported` record. Both terminal event ids are deterministic: `<assessment-id>:<run>:<event-type>`. The supervisor replays pending terminal emissions at startup and on subsequent ticks, then acknowledges them only after recording succeeds.

The two tested failure interruption boundaries are:

1. `result.reported` records successfully, but execution is interrupted before acknowledgement. A restart replays the same deterministic id, and the coordination journal keeps one event.
2. `result.reported` throws before recording. The durable pending marker remains; restart ticks retry until one event is recorded and acknowledged.

Success also retains its existing `supervision.report` owner notification and `deps.inbox` delivery while emitting recoverable `worker.done`.

`recordCoordination()` now checks all indexed history for the correlation while holding its append lock, so replaying an event id older than 2000 newer records does not append another JSONL line.

No job states or coordination event types changed.

## Remaining limits

This coverage does not make a real process kill atomic across an arbitrary filesystem write boundary. Concurrent writers in separate processes are also not exercised by these tests.
