# Task: RG2 fix round: only a review held before dispatch is pending (RG2-fix)

Type: core

## Goal
The RG2 worker (branch `agent/codex/review-gate-held-review`) exited mid-run. Its partial change is preserved as
6e9246e: it removed `awaiting-orchestrator` from the gate's `failed` list (`src/assessment.mjs` ~1359) and added tests in
`test/reviewer-gate.test.mjs`. Continue on top of 6e9246e. The original brief `tasks/review-gate-held-review.md` still
applies, with one correction from the Orchestrator:

My original spec treated **every** review in `awaiting-orchestrator` as pending. That also covers a review whose worker
**failed** (it sits in `awaiting-orchestrator` with `job.failure` set), and two existing tests rightly expect a failed
review to return the parent to the Orchestrator:
`test/review-gate.test.mjs:293` "review worker failure returns implementation to the orchestrator without automatic
recovery" and `test/review-gate.test.mjs:402` "reviewer routing still requires JEV acceptance".

Files:
- src/assessment.mjs
- test/reviewer-gate.test.mjs
- test/review-gate.test.mjs

## Spec
1. A gate review is **pending** only when it is `awaiting-orchestrator` **and** was never dispatched **and** has no
   `failure` (held at assessment, e.g. JEV escalation or unavailability: `steps.dispatch` absent and `job.failure`
   absent). Any other `awaiting-orchestrator` review (worker failure, dispatch-unknown follow-up) still fails the gate as
   before 6e9246e. Keep the rest of the `failed` list unchanged.
2. `test/review-gate.test.mjs:293` must pass **unchanged**. For `:402`, read what it asserts: if it holds a review at
   JEV before dispatch and expects the parent to move to `awaiting-orchestrator`, that expectation is the behavior RG2
   deliberately changes. Update only that expectation (the parent stays `verifying`, and the held review is reported),
   keep every other assertion, and explain the change in the commit message. If it covers something else, leave it
   unchanged and make the code satisfy it.
3. The RG2 acceptance tests (held review keeps the parent verifying; authorizing it dispatches and its accept verdict
   accepts the parent; a cancelled review still blocks the parent) must pass.

## Acceptance criteria
- [ ] Test: a gate review whose worker failed (`awaiting-orchestrator` with `failure`) still moves the parent to
      `awaiting-orchestrator`.
- [ ] RG2 acceptance tests pass; `test/review-gate.test.mjs:293` passes unchanged.
- [ ] `node --check src/assessment.mjs`; `npm test` green.

## How to verify
```bash
node --test test/reviewer-gate.test.mjs test/review-gate.test.mjs && npm test
```

## Constraints
- Only the files above. No new dependency. Do not edit `~/.config/agent2mind/assessments.jsonl`.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
