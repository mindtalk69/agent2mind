# Fix 4: T6b core — finish the failure transition on replay, and keep a pending terminal event across reassess

Type: core · Impact: high · Base: `agent/agy/t6b-core-lease-terminal-atomic-fix3-rdff65747b97480d2`

Files: src/assessment.mjs, src/coordination.mjs, test/assessment-terminal-emit.test.mjs, tasks/reports/t6b-core.md

## State
Round 3 passes the full suite (2755/2755) and closes the original B1/B2/S1 at the event level. The independent review
(pi, `tasks/reviews/t6b-core-lease-terminal-atomic-fix3-pi-review-2026-12-14.verdict.json`) REJECTED it on two blocking
findings. Keep everything that works; fix only these.

## R1 (blocking, src/assessment.mjs ~2232 and ~2082, ~2605, ~2848)
`persistFailureTerminal` writes state `awaiting-orchestrator` (or `awaiting-retry`) with the dispatched job's inherited
`summary`/`requires`, then the real hold or recovery (`block()` / `api.decide()`) runs only after `emitPendingTerminal`.
If the process stops after the append, or the recorder throws, restart only emits and acknowledges the event: `failure()`
returns early when `terminalEmit` exists and ingestion no longer calls `block` because the job is no longer `dispatched`.
pi's probes:
- manual hold interrupted after the append: stays `awaiting-orchestrator` with `requires: []`, no failure
  `supervision.report`/inbox notice, and a summary that can still describe the successful dispatch;
- immediate automatic recovery (timeout, exit 124, one commit, maxAttempts 2) interrupted the same way: stays
  `awaiting-orchestrator` with `recommendation.auto: true`, `scheduled.done: false` and no replacement job, because the
  scheduled-recovery loop only resumes `awaiting-retry` (~line 2848). (Delayed network recovery does resume.)

Required: the transition must be complete or completable on replay. Either (a) compute the full outcome (state,
summary, `requires`, failure hold metadata, any recovery schedule) before the locked append and persist all of it in
that one write, or (b) persist a restart-consumable continuation and make replay run the same `block()` / `decide()`
completion exactly once. In both cases replay must not duplicate `result.reported`, and the failure owner report/inbox
notice must still be delivered once.

## R2 (blocking, src/assessment.mjs ~772 and ~632-638)
The outbox lives only in the current run's `steps.completion`. `decide({decision:'reassess'})` calls `submit` for the same
assessment id with `run+1` and `steps: {}`; `tick` replays only the latest `store.view()`, so a previous run's unacknowledged
`terminalEmit` becomes unreachable. pi reproduced it with the real recorder disabled (`AGENT2MIND_COORDINATION=off`): run 1
had `pending: true`, reassess made run 2 with no marker, and after recording was re-enabled and two restart ticks there were
zero `result.reported` events.

Required: a pending terminal event must survive any supported transition that replaces `steps` (reassess, retry,
reassign, supersede). Carry it forward keyed by its deterministic event id (for example a top-level outbox on the job that
`submit()` preserves), or drain it before replacing the run, or refuse the transition while an event is pending. State
which you chose and why. Cover reassess while recording is disabled and while the recorder returns `ok: false`.

## Tests (event-count-only assertions are not enough)
- manual hold interrupted after the append and after terminal recording: final state, `requires`, summary and failure
  report are the same as the uninterrupted run;
- immediate automatic recovery interrupted both before and after recording: the replacement job is created exactly once;
- reassess with a pending event under a disabled recorder: after enabling it and two ticks, exactly one `result.reported`;
- every new test fails on the round-3 source (say how you checked).

## Rules
- The 9 tests fixed in round 3 and the 4 earlier ones keep passing unchanged. No existing assertion edited, no skips, no new
  job states or event types, no test-mode flags.
- The report states only what you ran, the design you chose for R1 and R2, and the remaining limits.

## How to verify
```
node --check src/assessment.mjs && node --check src/coordination.mjs
node --test test/assessment-terminal-emit.test.mjs test/completion.test.mjs test/assessment-orphaned-run.test.mjs
bash -lc 'npm test'
```
Full suite: 0 failures under a login shell (2755 tests on the round-3 head).
