# Task: CR1b fix round: update a bare '402' fixture the stricter classifier no longer treats as credits (CR1b-fix)

Type: core

## Goal
Branch `agent/codex/credit-classifier-precise` (head d76b65e). `npm test` has one failure: `test/assessment.test.mjs`
"credits wait without pre-authorization and reassign with it at high impact; high-impact task failures wait" (~1043)
feeds `log: '402'`, which CR1b deliberately no longer classifies as `credits` (a bare 402 is not a provider signal).
The lead's brief left this test file out of `Files:`.

Files:
- test/assessment.test.mjs

## Spec
1. In that test, change the bare `log: '402'` fixture to a provider-shaped message, e.g.
   `'API error (status 402 Payment Required): usage balance exhausted'`. No other change.

## Acceptance criteria
- [ ] `node --test test/assessment.test.mjs` passes; `npm test` shows `# fail 0`.

## How to verify
```bash
node --test test/assessment.test.mjs test/delegation.test.mjs && npm test
```

## Constraints
- Only the file above. No source change.
