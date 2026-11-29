# Task: T4 plan intake - review fixes (round 2)

Type: core

## Goal
Round 1 of `agent/codex/t4-plan-intake` (head 5d3224b) was accepted by codebuddy and muse, with one should-fix and one
cross-revision risk both reviewers raised:
- muse N1 / codebuddy N2: dedupe is scoped to `planRevision`, so after a plan amendment (new revision) intake submits a
  task again while the previous revision's job for it is still dispatched/verifying/awaiting-retry. Whether
  `submit()` then supersedes the running job (codebuddy) or leaves it alive (muse), nobody stops the running worker:
  two attempts of one task can run at once.
- codebuddy S1: the dedupe test does not lock in that a failure held for the orchestrator (`blocked`,
  `needs-clarification`, `awaiting-orchestrator`, `dispatch-unknown`) is never resubmitted.

Files:
- src/plan-intake.mjs
- test/plan-intake.test.mjs

## Scope
- In scope:
  1. Dedupe across revisions: a task is not submitted while ANY job with the same `planId` + `planTaskId` (any
     `planRevision`) is in a non-final state. Final = `accepted`, `cancelled`, `superseded` (as today). Report it in
     `skipped` with reason `previous attempt still active (<jobId>, <state>, r<rev>)` so the orchestrator sees why.
     `readyPlanTasks` applies the same rule.
  2. Tests: each of `blocked`, `needs-clarification`, `awaiting-orchestrator`, `dispatch-unknown`, `dispatched`,
     `verifying` for the same task blocks resubmission; a r1 job still `dispatched` blocks the r2 submission with the
     skipped reason; once that r1 job is `cancelled`/`superseded`/`accepted`, r2 is submitted.
- Out of scope - do NOT touch: src/assessment.mjs, src/plan.mjs, every other file. The ESM-cycle note (codebuddy N1)
  is handled by the orchestrator in the wiring step.

## Acceptance criteria
- [ ] Tests above pass; the 10 existing tests pass (update only the revision-scoped dedupe assertion, and say so).
- [ ] `npm test` green; `node --check src/plan-intake.mjs`.

## How to verify
```bash
node --check src/plan-intake.mjs
node --test test/plan-intake.test.mjs
npm test
```

## Constraints
No new dependencies. Follow `.agents/skills/karpathy-guidelines/SKILL.md`. Reviewers: codebuddy + muse.
