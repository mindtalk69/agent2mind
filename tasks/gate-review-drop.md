# Task: a gate review whose implementation attempt moved on is dropped, not held for the Orchestrator (RG3)

Type: core

## Goal
On 2026-12-02 the lead cancelled about 20 leftover Hermes gate reviews by hand. Each one belonged to an implementation
attempt that had already moved on (a fix round superseded it, or the Orchestrator merged/cancelled it after standalone
reviews). Today such a review is either still `queued`/`qualified` and dispatches later for nothing, or it reaches
`runJob`'s eligibility check (`src/assessment.mjs` ~963, "review implementation attempt is no longer eligible") and is
put in `awaiting-orchestrator`, which needs a manual decision that can only ever be "cancel".

Files:
- src/assessment.mjs
- test/review-gate.test.mjs

## Spec
1. In `runJob`, when a review fails the `reviewOf` eligibility check, set it to `cancelled` (not
   `awaiting-orchestrator`) with summary "gate review dropped: implementation attempt <id> run <n> is no longer
   verifying (<state>)" and emit one informational event to the Orchestrator (no `requires`).
2. In the supervisor tick, for every gate review in `queued`, `qualified` or `awaiting-orchestrator` that was never
   dispatched (`steps.dispatch` absent), cancel it the same way when its parent is no longer `verifying`, or is
   `verifying` with a different `run` than `reviewOf.run`.
3. Unchanged: a review held before dispatch while its parent is still `verifying` on the same run stays pending (RG2);
   a review that already dispatched or finished is never cancelled by this rule; standalone review tasks (no `reviewOf`)
   are not touched.

## Acceptance criteria
- [ ] Test (fails on main): parent accepted while its gate review is `qualified` → next tick the review is `cancelled`
      with the "dropped" summary; no dispatch happens.
- [ ] Test (fails on main): a review reaching `runJob` with a superseded parent ends `cancelled`, not `awaiting-orchestrator`.
- [ ] Test: parent still `verifying` on the same run + review held at JEV → stays held (RG2 behaviour); a dispatched
      review of a parent that moved on is not cancelled.
- [ ] Existing review-gate and reviewer-gate tests pass; `node --check src/assessment.mjs`; `npm test` green.

## How to verify
```bash
node --test test/review-gate.test.mjs test/reviewer-gate.test.mjs && npm test
```

## Constraints
- Only the files above. No new dependency. Do not edit `~/.config/agent2mind/`.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
