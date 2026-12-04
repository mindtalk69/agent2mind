# Task: JE4b — update the two tests that still assert the old drift behaviour

Type: core

## Goal
JE4 (`agent/codex/model-identity-not-a-fault`) follows the brief, and its 57 focused tests pass. Codex reported
that `npm test` shows 2 failures in files my brief did not list:

- `test/assessment.test.mjs` ~891-910, "JEV receives the real values from the snapshot, and the request names it":
  it expects the raw `observedModel` (`gpt-5.6-sol`) in the JEV evidence.
- `test/registry-review-fixes.test.mjs` ~65, "M5: when the observed model differs, the configured model's
  benchmark earns no points": it expects drift to zero the benchmark.

Both describe the policy JE4 replaces on purpose (operator decision 2026-12-04: any model that runs and completes the
task is acceptable).

Files:
- test/assessment.test.mjs
- test/registry-review-fixes.test.mjs

## Scope
1. `assessment.test.mjs`: keep the test, and assert the JE4 shape instead: `modelMatch === 'not-required'`,
   `observedModel === null`, and `observedModelNote` naming the observed model when it differs (or the "configured
   model" note when it is the same). Keep every other assertion in that test.
2. `registry-review-fixes.test.mjs` M5: rename it to state the new rule, for example "M5: a different observed
   model does not change the configured model's benchmark points", and assert the benchmark earns the same
   points as an identical worker with no drift, with no drift uncertainty. Do not delete it.
3. No source changes.

## Acceptance criteria
- [ ] Both tests pass and state the JE4 behaviour; no test is deleted or skipped.
- [ ] `npm test` green (0 failures).

## How to verify
```bash
node --test test/assessment.test.mjs test/registry-review-fixes.test.mjs
npm test
```

## Constraints
- Base: `agent/codex/model-identity-not-a-fault`. No changes outside Files.

## Recovery
- Budget: maxAttempts 1.
