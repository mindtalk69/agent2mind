# Task: RG1 — review gate: two reviewers for impactLevel high; accept a SHA prefix in verdicts

Type: core

## Goal
Two follow-ups from 2026-12-05:

1. **Reviewer count.** RC5 and RD1 were submitted with `impactLevel: "high"` (and no `impact: "high"`).
   `normalizeTaskPackage` (src/assessment.mjs ~182) keeps `task.impact = 'routine'` and `task.impactLevel = 'high'`.
   `pickReviewers` (src/review-policy.mjs ~98) only checks `task.impact === 'high'`, so both gates got one
   reviewer instead of two. Count `task.impactLevel === 'high'` as high impact there too.
2. **SHA prefix.** `readVerdicts` (src/review-gate.mjs ~219-221) requires the verdict `base`/`head` to equal the
   full 40-character expected SHA. AF1's reviewer wrote short SHAs and the gate held with
   "verdict base does not match reviewed implementation". Accept a verdict value that is 7–40 hex characters and
   a case-insensitive prefix of the expected full SHA. Anything else (non-hex, shorter than 7, not a prefix,
   expected missing) still fails with the same message.

Files:
- src/review-policy.mjs
- src/review-gate.mjs
- test/review-policy.test.mjs
- test/review-gate.test.mjs

## Classification and review
- Incorrect-result impact: high. It changes the merge gate. Two reviewers.
- Base: main.

## Scope
- Only the `needed` condition in `pickReviewers` and the base/head comparison in `readVerdicts`.
- Do not change `normalizeTaskPackage`, `src/plan.mjs`, or any other use of `impact === 'high'`.

## Acceptance criteria (each a test)
- [ ] `pickReviewers` with `task: { impact: 'routine', impactLevel: 'high' }` and three eligible lanes → 2 reviewers.
- [ ] `task: { impact: 'routine', impactLevel: 'moderate' }` → 1 reviewer (regression).
- [ ] `task: { impact: 'high' }` → 2 reviewers (regression).
- [ ] `readVerdicts`: verdict `base`/`head` given as the first 7 characters of the expected SHAs → ok.
- [ ] Same with uppercase hex → ok.
- [ ] 6-character prefix → error "verdict base does not match reviewed implementation".
- [ ] 7+ hex characters that are not a prefix → same error.
- [ ] Full 40-character SHA → ok (regression).
- [ ] Existing tests keep their assertions; `npm test` green.

## How to verify
```bash
node --check src/review-policy.mjs && node --check src/review-gate.mjs
node --test test/review-policy.test.mjs test/review-gate.test.mjs
npm test
```

## Out of scope
- `consistent()`, the verdict schema (`src/review-verdict.mjs`), reviewer selection order, plan gates.

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files.
