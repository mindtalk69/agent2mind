# Review (round 3, tests): real gate-review producer regression for the brief guard exemption

Independent review only. Do not edit implementation files. Your previous verdict (reject, S1 only; source accepted):
`tasks/reviews/review-brief-guard-fix-fix3-pi-review-2026-12-14.verdict.json`.

## Range
- base: `a5dbb9f` (goose fix3 head you reviewed), head: `d5f9bf2` (branch `agent/codex/review-brief-guard-fix-fix4`; later commits only add task briefs).
- `git diff a5dbb9f..d5f9bf2 -- src` must be empty. Changes are in `test/brief-committed.test.mjs` and `tasks/reports/brief-guard-fix.md`.

## Check
1. **S1 closed.** The new lifecycle test (`the gate-review lifecycle dispatches producer-written briefs with the real guard`) must go through the real
   producer (`submitGateReview` via the review-gate flow) with the **real** `briefCommitted`, assert the producer-written brief is outside the project root at mode 0600,
   the stored review has `generatedBrief === true` and a real `reviewOf`, and cover reassess, the genuine gate retry/reassign branch and fleet-change reassessment.
   Re-run your mutation (drop only `generatedBrief: true` from the `submitGateReview` -> `api.submit` call in a temp copy): the lifecycle test must fail. The orchestrator did this and saw exactly 1 failing test of 15; confirm independently.
2. **Not circular.** Look for ways the lifecycle test could pass for the wrong reason (stubbed guard, test-written brief, marker set by the test). Anything found is blocking.
3. The previous negative/forged-route tests, decide-path forged test and tick forged test are intact; synthetic positive tests are named as synthetic; no deleted assertions, no `.skip`/`.only`.
4. Nothing in `src` changed since the version you accepted.

## Verify (run, report exact output; run npm test in the background and poll, never hold one shell call past 50 s)
`node --check src/assessment.mjs && node --check src/brief-precheck.mjs && node --test test/brief-committed.test.mjs && bash -lc 'npm test'`. Expected: 15 targeted, 2764 total, 0 fail.

## Deliverable
`tasks/reviews/review-brief-guard-fix-fix4-<reviewer>-review-<date>.verdict.json` (verdict accept|reject, findings with id/severity/file/line/summary/details, checks, unverified).

Files: tasks/reviews/
