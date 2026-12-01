# Task: JEV-R2 fix round: the no-evidence skip must cover the routing check (JEV-R2-fix)

Type: core

## Goal
Branch `agent/grok/jev-empty-evidence` (head bf7b0f5, base 5d0355f) adds `capabilityEvidenceGap` in `src/assessor.mjs`,
but it returns `null` (call JEV) whenever `evidence` also has `lanes` or `taskType`. The real routing check
(`src/assessment.mjs` ~886) always sends exactly that shape: `{ ...jevEvidence(...), projectRoot, taskType,
capabilities, lanes, agents, historyLimit }`. So the skip never fires for the call it exists for, and the test
"lane evidence with a null snapshot still calls JEV" pins the wrong behavior.

The lead's brief caused this: spec item 2 said the failure-advice call (~1105) has a different shape. It does not;
both calls spread `jevEvidence(...)` with the same lane facts. Corrected rule: **any** `evidence` object that has a
`capabilitySnapshot` key is judged by the snapshot/candidates rule, whatever other keys it carries. That includes the
failure-advice call; an evidence-free JEV verdict is no more useful there, and the MS fallback (or `unavailable`)
is the honest answer.

Files:
- src/assessor.mjs
- test/assessor-fallback.test.mjs

## Spec
1. In `capabilityEvidenceGap`, remove the `'lanes' in evidence || 'taskType' in evidence` early return and update the
   comment above the function to match. Everything else in the function and in `assess` stays as it is.
2. Replace the test "lane evidence with a null snapshot still calls JEV" with its opposite: evidence shaped like the
   routing call (`capabilitySnapshot: null`, `candidates: []`, `note`, plus `projectRoot`, `taskType: 'core'`,
   `capabilities`, `lanes`, `agents`, `historyLimit`) → `checkDecision` not called, MS Decision called,
   `decidedBy: 'ms-decision'`, `primary.error === 'no_evidence'`.
3. Adjust "inputs without jevEvidence still call JEV" only as needed so it still proves: no `evidence`, or an
   `evidence` object without a `capabilitySnapshot` key (lane facts alone are fine) → `checkDecision` is called.
4. Add one test: routing-shaped evidence with a snapshot id and one `registered: true` candidate → `checkDecision`
   called (the normal path is untouched).

## Acceptance criteria
- [ ] The routing-shaped null-snapshot test fails on bf7b0f5 and passes after the change.
- [ ] All other tests in `test/assessor-fallback.test.mjs` pass, including the disabled-fallback and shadow tests.
- [ ] `node --check src/assessor.mjs`; `npm test` green.

## How to verify
```bash
node --test test/assessor-fallback.test.mjs test/assessor.test.mjs test/jev.test.mjs test/jev-evidence.test.mjs test/mai-decision.test.mjs && npm test
```

## Constraints
- Only the files above. No change to `src/assessment.mjs`, `src/jev.mjs`, `src/mai-decision.mjs` or thresholds.
  No new dependency. No live JEV/MS calls in tests.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
