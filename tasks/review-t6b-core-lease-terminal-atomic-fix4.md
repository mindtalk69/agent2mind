# Review: T6b core — final revision after round 4 (outbox, failure continuation)

Independent review only. Do not edit implementation files.

## Objective
Re-review the T6b core change after round 4. The previous independent review
(`tasks/reviews/t6b-core-lease-terminal-atomic-fix3-pi-review-2026-12-14.verdict.json`) REJECTED round 3 on:
- **R1:** an interrupted failure never completed its transition (manual hold with empty `requires` and no failure report;
  an authorized immediate retry that never created its replacement job).
- **R2:** `reassess` rewrote the same id with `run+1` and empty `steps`, erasing an unacknowledged terminal event.
Round 4 added a job-level `terminalOutbox` (carried by `submit()` across runs, merged on save), a persisted
`failureContinuation` replayed by `completeFailureTransition`, deterministic ids for the failure report/blocked/auto-recovered
events, and a guard so the scheduled-recovery loop skips jobs with a pending continuation or terminal emit.
This brief is committed on the branch because the automatic gate reviews are held by the brief-committed guard (generated briefs
live outside the project root).

## Exact range
- base: `15cbfbc` (merge base with main)
- head: `014b3e3` (branch `agent/agy/t6b-core-lease-terminal-atomic-fix4-ra434b224c2f1f590`; later commits only add task briefs)
Review `git diff base...head` for `src/assessment.mjs`, `src/coordination.mjs`, `test/assessment-terminal-emit.test.mjs`,
`tasks/reports/t6b-core.md`. Ignore `tasks/*.md` brief commits. This is the whole T6b change, not only round 4.

## Check
1. R1 closed: for a manual hold, a delayed retry (`awaiting-retry`) and an immediate automatic recovery, interrupt after the locked
   append and after terminal recording; the final state, `requires`, summary, failure report and replacement job match the
   uninterrupted run, with exactly one of each event and exactly one replacement job. Try crashes inside
   `completeFailureTransition` itself (between `decide()` and `acknowledgeFailureContinuation`, and after a replacement job exists).
2. R2 closed: a pending event survives reassess, retry, reassign and supersede with the recorder disabled
   (`AGENT2MIND_COORDINATION=off`) and returning `ok: false`. Does the outbox grow without bound? Is it compacted or
   ignored once acknowledged? Does `submit()` carry it only when pending?
3. New risks introduced by round 4: the changed `save()` merge (`mergeTerminalOutbox`, the `current.run === job.run` condition,
   removal of the run/stopped check when neither `duringRun` nor `ifCurrent`), legacy jobs that only have
   `steps.completion.terminalEmit`, the superseded branch that looks up an existing replacement by
   `task.recovery.failedAttempt`, and the scheduled-recovery skip condition (can a pending continuation stall a retry forever?).
4. B1/B2/S1 from the first review still hold: the failure and success paths use deterministic ids, the success path still
   delivers the owner `supervision.report` and inbox notice, idempotency covers all indexed history.
5. The 9 tests regressed in round 2 plus the earlier ones pass unchanged; no assertion edited, no `.skip`/`.only`; the new tests
   (manual hold, immediate recovery, reassess with disabled and `ok: false` recorder) fail on the round-3 source.

## Verify (run, report exact output)
`node --check src/assessment.mjs && node --check src/coordination.mjs && node --test test/assessment-terminal-emit.test.mjs test/completion.test.mjs test/assessment-orphaned-run.test.mjs && bash -lc 'npm test'`
Run `npm test` in the background and poll; do not hold one shell call past 50 s. Expected total: 2759 passing.

## Deliverable
`tasks/reviews/t6b-core-lease-terminal-atomic-fix4-<reviewer>-review-<date>.verdict.json` with verdict accept|reject,
findings (id, severity blocking|should-fix|nit, file, line, summary, details), checks performed, unverified areas.

Files: tasks/reviews/
