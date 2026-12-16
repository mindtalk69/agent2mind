# Task: assessment-strategy test must not read the live data/roles.json

Type: tests (tail). Low impact. Files: test/assessment-strategy.test.mjs

## Problem
`bound project resolves its strategy decision profile through the assessor roles (opencode F1)` (test/assessment-strategy.test.mjs:74) fails at line 105
(`assert.equal(freeProfile.implicit, true)`) whenever the operator's real `data/roles.json` carries an explicit `defaultDecisionProfile` (it does since the SumoPod
profile was written). The "unbound project" half reads `assessor.deps.readRoles({ project: 'no-such-decision-binding' })` with no `readRoles` override, so it resolves the live global roles.
Reproduced on the pre-merge code (f3cd541): 5/5 pass with the committed data, 4/5 with the operator's data/roles.json. CI uses a clean checkout and passes.

## Change
Make the unbound-project half independent of the live data directory: for the `freeProfile` assertion, resolve against an injected roles object that has no `decisionProfiles` / `defaultDecisionProfile`
(or point the test at a temporary data directory the way the other tests in this file already isolate state). Keep the bound-project half exactly as is (it already uses a saved strategy revision).
Do not change src/, do not loosen the assertion (`implicit` must still be asserted true for a roles object without a default profile), and do not touch other tests.

## Acceptance
1. With the operator's current data/roles.json in place: `node --test test/assessment-strategy.test.mjs` passes 5/5.
2. With the committed data/roles.json: still 5/5.
3. Mutation: temporarily make `resolveDecisionProfile` return `implicit: false` for an empty roles object; the test must fail.
4. `bash -lc 'npm test'` 0 failures.

## How to verify
`node --check test/assessment-strategy.test.mjs && node --test test/assessment-strategy.test.mjs && bash -lc 'npm test'`
