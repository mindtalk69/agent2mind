# Task: RG3 fix round: drop a stale gate review before the eligibility hold (RG3-fix)

Type: core

## Goal
Branch `agent/codex/gate-review-drop` (head 19efed7). Review (kimi, `agent/kimi/review-gate-review-drop`, read with
`git show`) **rejects**: **B1** in `runJob` (`src/assessment.mjs` ~1040) the local-eligibility hold runs before the
`reviewOf` parent check, so a never-dispatched gate review whose parent moved on, and which also has no eligible
reviewer, is left `blocked` with `orchestrator-decision` instead of being dropped.

Files:
- src/assessment.mjs
- test/review-gate.test.mjs

## Spec
1. In `runJob`, check a never-dispatched gate review's parent (the same `verifyingReviewAttempt` test) **before** local
   eligibility and any other hold; if the parent moved on, cancel it with the existing "gate review dropped" summary.
2. The supervisor sweep also covers gate reviews in `blocked` and `needs-clarification` (never dispatched), with the
   same parent test.
3. No other change.

## Acceptance criteria
- [ ] Test (fails on 19efed7): a never-dispatched gate review with a superseded parent and no eligible reviewer lane ends
      `cancelled` with the "dropped" summary, not `blocked`.
- [ ] Test: a `blocked` never-dispatched gate review whose parent moved on is cancelled by the next tick; one whose
      parent is still verifying on the same run stays `blocked`.
- [ ] Existing tests pass; `node --check src/assessment.mjs`; `npm test` green.

## How to verify
```bash
node --test test/review-gate.test.mjs test/reviewer-gate.test.mjs && npm test
```

## Constraints
- Only the files above. No new dependency. Do not edit `~/.config/agent2mind/`.
