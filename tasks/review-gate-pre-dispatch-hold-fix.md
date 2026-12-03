# Task: RG6b — no ungated resubmit for a pending gate review on a held parent

Type: core

## Goal
RG6 (`agent/codex/review-gate-pre-dispatch-hold`, a08c9c5) gate-accepted with one should-fix raised by **both** reviewers
(opencode S1, muse S1; reports on `agent/opencode/review-a475a46854729ee2-opencode` and
`agent/muse/review-a475a46854729ee2-muse`): once the parent is `awaiting-orchestrator` because a replacement
failed (limit reached / no eligible reviewer), a repeated `decide reassign|retry` on the still-pending review is
not caught by the gate guard (it checks only `gateWorkerFailure`), falls through to the legacy resubmit, and
creates an unregistered recovery job whose verdict the gate never reads.

Files:
- src/assessment.mjs
- test/review-gate-replacement.test.mjs

## Scope
1. In `decide`, for a gate review (`job.task.reviewOf`, id in `parent.steps.reviewGate.jobs`, same run) that is
   pending (`pendingReviewHold`) while the parent is `awaiting-orchestrator`: `reassign`/`retry` must not reach
   the legacy resubmit. Either route it through `replaceGateReview` with `resume: true` (and accept that path in
   `store.submit` for a pending hold when the hold reason is that slot), or refuse with
   `{ ok:false, error:'review slot replacement limit reached' | 'parent held for other reasons' }`.
   Prefer refusal when the limit is reached; resume when the hold was "no eligible replacement reviewer" and an
   eligible reviewer now exists. Say which in the commit message.
2. General guard: a gate review (id registered in the parent's gate) must never be resubmitted through the
   legacy path; any remaining fallthrough returns `{ ok:false, error:'gate review must be replaced through the gate' }`.
3. N1 (optional): a manual reassign of a review JEV objected to records `class: 'pre-dispatch-objects'`.

## Acceptance criteria (each a test)
- [ ] Parent held after a failed replacement + repeated reassign on the pending review → no unregistered job
      (either a registered replacement with the parent back in `verifying`, or the explicit error); the store holds
      no recovery job outside `reviewGate.jobs`.
- [ ] Same for `retry`.
- [ ] Legacy resubmit is unreachable for any registered gate review (test with each parent state).
- [ ] RG4/RG6 tests still pass; `npm test` green.

## How to verify
```bash
node --check src/assessment.mjs
node --test test/review-gate-replacement.test.mjs
npm test
```

## Constraints
- Base: `agent/codex/review-gate-pre-dispatch-hold`. No changes outside Files. No new dependencies.
