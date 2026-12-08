# Task: the quality gate's commit lookup survives a transient empty git output

Type: core

## Goal
Twice on 2026-12-08, the live quality gate held a finished task with this error:
`setup: cannot resolve reviewed implementation commit: git rev-parse exited 0: no commit hash in git output`

- The tasks were scan-kilocode-model at 12:31 and rp-r3-followup at 13:16.
- Each time, the branch existed, and running the same lookup by hand, with the service's environment,
  returned the hash.
- Each time, `regate` passed.
- The failing run took about 50 s before setup failed, and the host was busy.

The lookup is `reviewedRefsFor` (`src/review-gate.mjs` lines 13–36), which calls promisified
`execFile` with `git -C <root> rev-parse --verify refs/heads/<branch>^{commit}`.

Change, in `reviewedRefsFor`'s inner `git(args)` only:
1. When a call **resolves** but its output is not a hash (empty or non-hex), wait 250 ms and retry
   once. A rejected call (git error or timeout) is not retried and fails as today.
2. When the retry also gives no hash, the error message keeps today's prefix,
   `cannot resolve reviewed implementation commit: git <cmd> exited <code>:`. Then it adds what was
   received: `stdout <n> bytes, stderr <n> bytes`, and the first 80 characters of each when non-empty,
   so the next occurrence shows what git returned.
3. Allow the retry delay to be injected for tests, for example `{ exec, delayMs = 250 }`.

Tests (add to the existing review-gate test file that covers `reviewedRefsFor`; never edit existing
assertions):
- an `exec` stub that returns `{stdout:''}` once, then a hash, resolves to the hash and is called
  three times in total (head ×2, merge-base ×1);
- empty output twice → rejects with "stdout 0 bytes";
- a rejected exec is called once only.

Files:
- src/review-gate.mjs
- test/review-gate.test.mjs

## Context
- Skills to load: none.
- If the tests for `reviewedRefsFor` live in a different file, use that file instead, and say which in
  your report.
- Run `npm test` before reporting.

## Classification and review
- Required capabilities: core; Node ≥20. Complexity: low. Impact: moderate (gate setup).
- Review: an independent reviewer through Hermes.
- Base: main.

## Acceptance criteria
- [ ] The three tests pass. `git diff main -- test/` has no removed lines.
- [ ] `npm test` gives 0 fail.

## How to verify
```bash
node --check src/review-gate.mjs
grep -ln reviewedRefsFor test/*.mjs | xargs node --test
npm test
```

## Recovery
- Budget: maxAttempts 1.
