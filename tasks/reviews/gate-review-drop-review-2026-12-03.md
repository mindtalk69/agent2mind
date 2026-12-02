# RG3 independent review — drop stale gate reviews

- task: `gate-review-drop`
- reviewer: `kimi/kimi-code/k3.1-pro`
- base: `6bbd1ee`
- head: `19efed7` (branch `agent/codex/gate-review-drop`)
- verdict: **reject**

## Spec

### B1 — Local eligibility can hold a stale review before the new drop (blocking)

`src/assessment.mjs:1040-1042` returns a local-eligibility `blocked` result before the `reviewOf`
check and its new cancellation at `src/assessment.mjs:1045-1052`. A valid, never-dispatched gate review
whose parent is superseded therefore does not always end `cancelled` when it reaches `runJob`, contrary
to `tasks/gate-review-drop.md:30` and the goal of removing holds that can only be cancelled manually.

Concrete scenario: the parent has moved on and the reviewer lane was removed, is unavailable, or the
project fleet cannot be read. I reproduced the minimal no-lane case against the exact head with a queued
review and a superseded parent. `assessor.run(review.id)` returned `ok: true`, but the persisted result was:

```json
{
  "state": "blocked",
  "summary": "Hermes held review-T: no lane is assigned in this project (fleet.json lanes is empty)",
  "requires": ["orchestrator-decision"],
  "eventSeverity": "high",
  "eventRequires": ["orchestrator-decision"]
}
```

Tick step 2 deliberately does not reconsider `blocked` reviews, so this stale review remains held for an
Orchestrator decision. The stale-parent cancellation for a never-dispatched review needs to happen before
the local-eligibility early return (while retaining the dispatched-review guard), with a regression test
for this ordering.

The other requested behavior is implemented as specified:

- `pendingGateReviewOf` limits tick drops to `reviewOf` jobs in `queued`, `qualified`, or
  `awaiting-orchestrator` with no `steps.dispatch`; standalone, dispatched, and finished reviews are excluded.
- `verifyingReviewAttempt` preserves RG2's pre-dispatch hold only while the parent is `verifying` on the
  same run. A different run is dropped with the required summary.
- `dropStaleGateReview` rechecks the review and parent under the same `withLock` used by `claim()`, so a
  drop cannot overwrite a claim and concurrent ticks emit only one drop event.
- Both drop paths clear `requires`; `supervision.report` for `cancelled` is informational and needs no
  Orchestrator decision.
- The new tick `continue` skips only qualified-job reassessment after a stale-review decision. Fresh
  same-run reviews still take the original qualified path; queued and held jobs would have been skipped
  by that path anyway.

## Standards

No standards findings. The change is limited to the two files named in the brief, adds no dependency,
uses the existing store-lock and reporting idioms, and adds focused regression coverage. The implementation
is surgical; B1 is an ordering/spec-coverage defect, not a style concern.

## Checks performed

- Inspected `git diff 6bbd1ee 19efed7`: only `src/assessment.mjs` and `test/review-gate.test.mjs`,
  +119/−3. `git diff --check 6bbd1ee 19efed7` passed.
- Reviewed the head versions of the helpers, store lock/`claim()`/`dropStaleGateReview`, `runJob`, report
  emission, supervisor review-gate processing and tick steps 2–3, and review task identity generation.
- Ran all checks in an isolated `git archive 19efed7` extraction because this worktree contains the base
  source; no implementation or test file was edited.
- `node --check src/assessment.mjs` → passed.
- `node --test test/review-gate.test.mjs test/reviewer-gate.test.mjs` → **94/94 passed**.
- `npm test` → **1706/1706 passed**, 0 failed, 0 skipped.
- Inline head-source probe for a superseded parent plus no assigned reviewer lane → reproduced B1:
  `blocked`, high-severity report, `requires: ['orchestrator-decision']` instead of `cancelled` with
  `requires: []`.

## Unverified

- No live multi-process supervisor or real dispatcher was run. Claim/drop serialization was checked from
  the lock implementation and the concurrent-tick regression test; dispatch and external services in the
  focused tests are test doubles.

Summary: Standards — 0 findings; Spec — 1 blocking finding (B1, stale review held before `reviewOf`).
