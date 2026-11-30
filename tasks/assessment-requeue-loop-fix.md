# Task: RQ1 fix round: conflict-queued requeue loop, cancel during dispatch, report ordering (RQ1-fix)

Type: core

## Goal
Branch `agent/codex/assessment-requeue-loop` (head fd5e253) was reviewed by codebuddy/hy3 (accept, S1 should-fix) and
by muse (reject, B1 blocking). Both reviewers found the same loop. Reports:
`tasks/reviews/*3d5099f64ddbd698-codebuddy*` on `agent/codebuddy/review-3d5099f64ddbd698-codebuddy`, and
`tasks/reviews/assessment-requeue-loop-second-review-2026-12-01.*` on `agent/muse/review-rq1-second-r6fbe2c0cd63f458c`.
Continue on top of fd5e253. The original brief, `tasks/assessment-requeue-loop.md`, still applies.

Files:
- src/assessment.mjs
- test/assessment-supervisor.test.mjs
- test/assessment-decide-guards.test.mjs

## Spec
1. **B1 (blocking): requeue only when the queue cause has cleared, whatever the cause.** Today supervisor step 2
   (~1394) checks only lane busyness. A job queued for a workspace file conflict ("conflicts with ..." in
   `local.queued`), with idle lanes and a free project slot, is reassessed every tick (+5 records per tick, unbounded).
   Replace the hand-built `laneBusy` shortlist check with the owner of the queue decision: call `localEligibility`
   with the current `task`, caps, fleet and `activeWork()`, using the same arguments `runJob` passes, and reassess with
   `capacity freed` only when its `status !== 'queue'`. Keep `laneBusy` only if `localEligibility` itself still uses
   it. Do not duplicate any queue rule in the tick.
2. **S1: a cancel during `await deps.dispatch` (~960) still launches the worker,** and the branch is never ingested.
   After dispatch returns `ok`, if the stored job is now `cancelled`/`superseded`, record the launched branch on that
   terminal job without changing its state: `steps.dispatch` with `status: 'acknowledged-after-cancel'`, plus the
   branch. Emit one `assessment.blocked`-style supervision report to the Orchestrator, with
   `requires: ['orchestrator-decision']` and a detail naming the branch, so the orphan is visible for cleanup. This
   one write is the only write allowed on a terminal job, so make the exception explicit, not a general bypass.
   Completion ingestion must not treat that branch as live work.
3. **N1: in run-scoped writers (`jobWriters` with `duringRun`), persist first and emit the report/inbox event only after
   the persist succeeds.** A dropped write must leave no `supervision.report` event. The non-run writers stay unchanged.

## Acceptance criteria
- [ ] Test (fails on fd5e253): a qualified job queued for a file conflict, with idle lanes, a free slot and the
      conflicting work still active, gets no reassessment across 3 ticks (record count unchanged). After the
      conflicting work ends, it is reassessed exactly once.
- [ ] Test (fails on fd5e253): a cancel recorded while `deps.dispatch` is pending leaves the job `cancelled`, with
      `steps.dispatch.status === 'acknowledged-after-cancel'` and the branch, one Orchestrator report, and no ingestion
      as live work.
- [ ] Test: a run-scoped write dropped by the terminal guard emits no `supervision.report`.
- [ ] Tests (N2): a job `superseded` mid-run stays superseded; a cancel landing after JEV accepts but before dispatch
      prevents the dispatch call entirely.
- [ ] All earlier RQ1 tests still pass; `node --check src/assessment.mjs`; `npm test` green.

## How to verify
```bash
node --test test/assessment-supervisor.test.mjs test/assessment-decide-guards.test.mjs && npm test
```

## Constraints
- Only the files above. No new dependency. Do not edit `~/.config/agent2mind/assessments.jsonl`.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
