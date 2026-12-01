# Task: a gate review held for an Orchestrator decision must not strand its parent (RG2)

Type: core

## Goal
Three times on 2026-12-01 (RQ1 round 1, RQ1 fix round, RQ1 follow-up) the review gate's second review was held by
JEV (`awaiting-orchestrator`, "JEV escalated the routing decision; assignment is unverified and held"). The gate
then counts that review as failed and moves the parent implementation job from `verifying` to `awaiting-orchestrator`
(`src/assessment.mjs` review-gate loop, ~1359 `failed` list). Authorizing the held review is now impossible: `runJob`
refuses it because its parent is no longer `verifying` (~817-822, "review implementation attempt is no longer
eligible"), and `reassign` cannot change the pinned reviewer. The only way out was a standalone review task outside
the gate. Evidence: `tasks/ROUTING-LOG.md` 2026-12-01 RQ1 lines; jobs `asm-review-3d5099f64ddbd698-muse-*`,
`asm-review-04e1b72ed7cfe785-muse-*`, `asm-review-a6b34df57d206026-muse-*`.

Files:
- src/assessment.mjs
- test/reviewer-gate.test.mjs

## Spec
1. In the review-gate loop, a review job in `awaiting-orchestrator` is **pending**, not failed: it waits for the
   Orchestrator's decision on that review (authorize, reassign, cancel), which the review's own hold already reports.
   The parent stays `verifying`, and the gate does not add a parent-level block for it. `blocked`,
   `needs-clarification`, `dispatch-unknown`, `cancelled` and `superseded` reviews still fail the gate as today.
2. `finished` stays "every review is `verifying`", so the gate decides only when all reviews have produced a result.
   A held review therefore delays acceptance; it never auto-accepts the parent.
3. After the Orchestrator authorizes the held review, it runs against the still-`verifying` parent (the existing
   `reviewOf` check passes unchanged) and its verdict flows through the gate as usual.
4. No other change: review selection, `reviewOf` eligibility, verdict parsing, the RG1 `decide accept` path and the
   non-gated (`advisory`) policy stay as they are. Do not add a second state or a timeout.

## Acceptance criteria
- [ ] Test (fails on main 01d3b59): a gated implementation in `verifying` with two gate reviews, one `verifying` with
      a clean accept verdict and one `awaiting-orchestrator` (JEV hold): after a supervisor tick the parent is still
      `verifying` with no new parent `assessment.blocked` report.
- [ ] Test (fails on main): authorizing that held review then dispatches it (no "no longer eligible" block); when its
      clean accept verdict arrives, the gate accepts the parent.
- [ ] Test: a `cancelled` gate review still moves the parent to `awaiting-orchestrator` (unchanged behavior).
- [ ] Existing `test/reviewer-gate.test.mjs` and `test/review-gate.test.mjs` pass; `node --check src/assessment.mjs`;
      `npm test` green.

## How to verify
```bash
node --test test/reviewer-gate.test.mjs test/review-gate.test.mjs && npm test
```

## Constraints
- Only the files above. No new dependency. Do not edit `~/.config/agent2mind/assessments.jsonl`.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
