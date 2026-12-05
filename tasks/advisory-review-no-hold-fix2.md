# Task: AR6-fix2 — one advisory predicate, channel-gated everywhere

Type: core

## Goal
AR6-fix gate (opencode S1 + N1, muse S1 + N1, 2026-12-05): AR6-fix added `t.channel === 'local'` to
`isAdvisory` in `run` only. Other places still key on the bare `advisoryReview(job)` (`src/assessment.mjs`
~line 82), most importantly `failure()` (~line 1784). An advisory-flagged job from an untrusted channel that
JEV accepted and whose worker then fails is cancelled as "advisory review unavailable" with
`requires: []`, instead of going to `awaiting-orchestrator` like any other review.

Change:
1. Make `advisoryReview(job)` itself the single trusted predicate:
   `job?.task?.reviewOf?.advisory === true && job.task.channel === 'local' && job.task.taskType === 'review'
   && !job.task.planId`.
2. In `run`, set `isAdvisory = advisoryReview(job)` (drop the duplicated conditions).
3. All other existing uses (`advisoryReviewPending`, `cancelAdvisory`, the gate loop, the run-queue split,
   `decide` no-replace, `failure()`) then follow automatically. Do not add a second predicate.
4. If any existing test builds an advisory job outside the gate path, give it `channel: 'local'` and
   taskType `review` only where the test's intent is a gate-created advisory review.

Files:
- src/assessment.mjs
- test/review-gate-advisory.test.mjs

## Classification and review
- Incorrect-result impact: high (trust boundary for skipping JEV and the Orchestrator). Two reviewers.
- Base: agent/codex/advisory-review-no-hold-fix.

## Acceptance criteria (tests in test/review-gate-advisory.test.mjs)
- [ ] An `mcp`-channel package with `reviewOf.advisory: true` and taskType `review` whose worker fails (stopped)
      goes to `awaiting-orchestrator` with `orchestrator-decision`, not `cancelled`/`advisoryUnavailable`.
- [ ] The same external job is not cancelled by `cancelAdvisory` when a parent gate decides, and `decide`
      retry/reassign is not refused with "advisory reviews are never replaced".
- [ ] Gate-created advisory reviews keep every AR4/AR6/AR6-fix behavior (all existing advisory tests pass).
- [ ] `npm test` green.

## How to verify
```bash
node --check src/assessment.mjs
node --test test/review-gate-advisory.test.mjs
npm test
```

## Out of scope
- Boundary stripping of `reviewOf`, channel defaults in `submit` (opencode N2, pre-existing trust model).

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files. Temp state only in tests; no network.
