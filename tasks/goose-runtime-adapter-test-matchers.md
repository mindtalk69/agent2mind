# Task: G1 — runtime-adapter tests assert the exact error (goose first task)

Type: core

## Goal
muse's review of A2 (note N1, `tasks/reviews/` on branch `agent/muse/review-129042fdad8edcf7-muse`)
found that `test/runtime-adapter.test.mjs` passes a string as the second argument of `assert.throws`.
In `node:assert` a string there is the failure *message*, not a matcher, so those cases only prove
that something threw. Make each case assert the specific error.

Files:
- test/runtime-adapter.test.mjs

## Classification and review
- Incorrect-result impact: low (tests only).
- Review depth: routine; first task for the new goose lane, so the reviewer also checks scope discipline.
- Base: main.

## Scope
- Every `assert.throws` must check the error: today line 24 passes a string variable (`key`) as the
  message argument and line 27 passes no matcher at all. Replace both with a matcher that checks the message:
  a RegExp (e.g. `/^unknown_runtime:nope$/`) or `{ message: '...' }`, using the exact messages thrown by
  `src/runtime-adapter.mjs` (`runtime adapter requires an id`, `runtime adapter <id> requires <method>()`,
  `duplicate_runtime:<id>`, `unknown_runtime:<id>`).
- Do not change `src/` or any other test file. Do not add or remove test cases.

## Acceptance criteria
- [ ] Every `assert.throws` in the file has a RegExp or `{ message }` matcher (lines 24 and 27 fixed; line 57 already correct).
- [ ] Changing a thrown message in `src/runtime-adapter.mjs` would now fail the matching test (check by reasoning, do not commit such a change).
- [ ] `npm test` green.

## How to verify
```bash
grep -n "assert.throws" test/runtime-adapter.test.mjs   # each line shows a /regex/ or { message }
node --test test/runtime-adapter.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1; goose lane by operator choice (other agents excluded).

## Constraints
- Tests only. No new dependencies. Match existing style.
