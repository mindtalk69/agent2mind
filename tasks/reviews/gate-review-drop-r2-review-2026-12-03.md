# RG3 re-review — drop stale gate reviews

- task: `gate-review-drop`
- reviewer: `kimi/kimi-code/k3.1-pro`
- base: `6bbd1ee`
- head: `518b3e5` (branch `agent/codex/gate-review-drop-fix-r261444b0f8de7149`)
- verdict: **accept**

## Findings

No blocking, should-fix, or note findings. Round-1 B1 is resolved.

## B1 resolution

`src/assessment.mjs:1015-1021` now performs the never-dispatched `reviewOf` parent check immediately
after acknowledgement, before package clarification and before local eligibility can return a hold. A
missing, non-`verifying`, or different-run parent therefore produces `cancelled` with the required drop
summary rather than the former no-reviewer `blocked` result. The regression at
`test/review-gate.test.mjs:524-542` exercises the exact round-1 scenario with a superseded parent and an
empty reviewer fleet, and verifies no dispatch, `requires: []`, and one informational cancellation report.

The later eligibility check retains its dispatched-review guard at `src/assessment.mjs:1052-1060`: a
review with `steps.dispatch` still returns to `awaiting-orchestrator` instead of being cancelled.

## Requested behavior

- `pendingGateReviewOf` (`src/assessment.mjs:72-74`) restricts sweep drops to gate reviews with no
  `steps.dispatch` in `queued`, `qualified`, `awaiting-orchestrator`, and the fix-round states `blocked`
  and `needs-clarification`. Standalone jobs, running/dispatched reviews, and finished reviews do not
  satisfy the predicate.
- `verifyingReviewAttempt` requires both parent state `verifying` and the exact `reviewOf.run`. The
  existing JEV-held same-run test still passes, and the new blocked/needs-clarification cases explicitly
  verify same-run retention followed by cancellation after the parent run changes.
- `dropStaleGateReview` (`src/assessment.mjs:508-520`) rereads and rechecks both review and parent inside
  the same `withLock` used by `claim()` (`src/assessment.mjs:498-506`). A concurrent claim or recorded
  dispatch makes the drop a no-op, so the sweep cannot overwrite either with stale data. The concurrent
  qualified-review regression also observes one cancellation event and no dispatch.
- Both drop paths clear `requires`. `emitReport` classifies `cancelled` as `info`
  (`src/assessment.mjs:939-947`), so the report needs no Orchestrator decision.
- Tick step 2 (`src/assessment.mjs:1738-1784`) continues only after the current job met the stale
  never-dispatched-review predicate. It skips only that job's qualified reassessment; subsequent jobs
  and tick step 3 still run. A locked recheck that becomes a no-op likewise cannot fall through to an
  obsolete qualified reassessment in the same pass.
- The diff changes only `src/assessment.mjs` and `test/review-gate.test.mjs`, as required by the briefs.

## Checks performed

- Read both RG3 briefs and the round-1 rejection from `agent/kimi/review-gate-review-drop`.
- Inspected `git diff 6bbd1ee 518b3e5`, the fix-round changes, and surrounding claim/store locking,
  run-job holds, report emission, review-gate handling, and supervisor tick steps 2–3.
- `git diff --check 6bbd1ee 518b3e5` → passed.
- Ran all runtime checks from an isolated `git archive 518b3e5` extraction; this review worktree's
  implementation and tests were not edited.
- `node --check src/assessment.mjs` → passed.
- `node --test test/review-gate.test.mjs test/reviewer-gate.test.mjs` → **96/96 passed**, 0 failed,
  0 skipped.
- `npm test` → **1708/1708 passed**, 0 failed, 0 skipped.

## Unverified

- No live multi-process supervisor or real dispatcher was run. Claim/drop serialization was checked from
  the lock implementation and the unit-level concurrent-supervisor regression; dispatch and external
  services in those tests are doubles.
- The lead reports `gate-push` accept; I did not independently rerun that external gate.

Summary: Standards — 0 findings; Spec — 0 findings; round-1 B1 resolved.
