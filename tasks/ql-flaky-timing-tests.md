# Task: make two timing tests robust under machine load

Type: tests

## Goal
Four "unreproducible" failures on 2026-12-10 (gates of rp-r5-6b, rp-r5-8b, rp-r6-docs, and one
`npm test` on main) were caught by full-output runs: two tests with tight timing budgets fail when
the host is loaded (load average 76 on 24 cores, both dashboard services at ~210% CPU):

1. `test/exec-file.test.mjs:25` "bounds the wait when a descendant holds the output pipes open":
   the parent script must exit (code 7, writing `parent-output`) before `timeout = 200` ms. Under
   load node starts in more than 200 ms, the timeout fires first, and the result is
   `{code:null, signal:'SIGTERM', stdout:''}`. Fix: give the parent room to start
   (timeout 2000 ms), make the descendant hold the pipes clearly longer than
   `timeout + GRACE_MS` (e.g. 8000 ms), and assert the bound as
   `elapsed < timeout + GRACE_MS + 1500` **and** `elapsed < descendant hold` so the test still
   proves the wait is bounded and not waiting for the descendant. Keep the exact
   `{code:7, killed:true, signal:null, stdout:/parent-output/}` expectation.
   Apply the same reasoning to any other test in that file with a 200 ms child timeout whose
   expectation needs the child to finish first; tests that expect the timeout to fire
   (e.g. "reports the signal when the child outlives its timeout") stay as they are.
2. `test/startup-responsive.test.mjs:178` "cold /api/roles stays responsive while the first scan
   waits on a slow provider listing": the fake listing delays 1500 ms (line ~210) and the test
   asserts `max < 500` ms (line ~286); it failed at 537 ms. A blocked server would wait ~1500 ms.
   Raise the bound to 1000 ms with a named constant and a comment tying it to the 1500 ms delay, so a
   regression (synchronous wait) still fails.

Do not touch production code.

Files:
- test/exec-file.test.mjs
- test/startup-responsive.test.mjs

## Classification and review
- Capabilities: tests. Complexity: routine. Incorrect-result impact: moderate (a weakened test
  would hide the stall regression these tests guard).
- Review: independent reviewer through Hermes checks that each test still fails for the regression
  it guards. Base: main.

## Acceptance criteria
- [ ] Both tests keep their semantic assertions; only timing budgets and durations change.
- [ ] Run each changed file 5 times in a row under the full suite's concurrency: all pass
      (`for i in 1 2 3 4 5; do node --test test/exec-file.test.mjs test/startup-responsive.test.mjs || exit 1; done`).
- [ ] `npm test` green; no file outside `Files:`.

## How to verify
```bash
for i in 1 2 3 4 5; do node --test test/exec-file.test.mjs test/startup-responsive.test.mjs || exit 1; done
npm test
```

## Recovery
- Budget: maxAttempts 2.

## Constraints
- Tests only. No new dependency. Do not delete or skip tests.
