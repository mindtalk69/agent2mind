# T6b core findings — assessment-store closure

Reviewed against the current branch on 2026-12-14.

## F1 — lease-owner check and save

**Fixed.** `createAssessmentStore().claim()` performs the owner/expiry check and the journal append inside `withStoreLock('claim', …)` at `src/assessment.mjs:688-696` (current pre-change location; now approximately `:706-714`). The lock implementation delegates to `withFileLock()` at `src/assessment.mjs:502-506`, and `test/assessment-store-lock.test.mjs` proves a cancellation appended between the initial read and lock acquisition is observed under the lock.

The locking form of `claim()` was introduced by commit `f0865bda3d196ee6b54c6a0475677909a21e9770` (`agent(codex): agent/codex/assessment-store-lock-wait-run-2`, 2026-12-03). The original 2026-11-28 review finding therefore no longer holds.

## F2 — terminal state and coordination emit

**Was present; fixed here.** Previously the successful completion path wrote the terminal `verifying` job at `src/assessment.mjs:2497-2498` and then emitted `worker.done` at `:2498-2499`; the failure path likewise saved before emitting `result.reported` at `:2180-2181`. A process crash in either gap left a terminal state without its coordination event.

This change uses the **pending-on-job** recovery option. Before terminalizing, the same assessment-store locked append writes `steps.completion.terminalEmit = { event, pending: true }` via `markTerminalEmitPending()` (`src/assessment.mjs`, store API). The event id is deterministic: `<assessment-id>:<run>:<event-type>`. The supervisor checks for a pending terminal emission before attempting completion work, re-emits it, then records the acknowledgment under the same store lock. `recordCoordination()` now treats a pre-existing event id as a successful duplicate, so replaying after an emit that succeeded just before a crash remains exactly-once in the derived coordination log.

`test/assessment-terminal-emit.test.mjs` simulates a throwing terminal emitter after the durable terminal write, restarts with a fresh assessment store, and verifies the pending event appears exactly once. It also verifies two direct replays of the deterministic id yield one coordination record.

No job states or coordination event types were changed.
