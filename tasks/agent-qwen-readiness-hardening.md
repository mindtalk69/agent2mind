# Task: Harden the flaky readiness loop in test/architecture-view.test.mjs

Type: tests
Compact task (no plan); orchestrator-authorized.
Base: current main HEAD (record your exact base before editing).

## Diagnosis (lead, measured 2026-11-26)
The test 'provider setup and apply share authorization and reject unconfirmed writes' (test/architecture-view.test.mjs:432) spawns src/server.mjs and polls `fetch(base)` until ready. Measured isolated startup: port accepts connections after ~0.5s but the server does not answer for ~7s (boot-time scans), then responds. Under a full parallel suite the first `fetch` can hang longer than the test's whole 60s budget because the loop's `await fetch` has NO per-request timeout — one hung request consumes everything and node reports `testTimeoutFailure` at 60002ms. This reproduces at the base commit; it is a test-robustness flake, not a product regression. (The ~8s server boot itself is a separate UX issue — do NOT touch server startup in this task.)

## Fix (test-only)
In that test's readiness loop only: pass `{ signal: AbortSignal.timeout(1000) }` to each readiness `fetch`, catch AbortError/TimeoutError like ECONNREFUSED (same retry), and keep the loop's 100 × 100ms shape. With a 1s cap per attempt the loop's worst case (~110s of wall time is wrong — attempts are 100; bound them so the total stays under the test timeout: e.g. 40 attempts is not needed — keep 100 attempts; each aborted at 1s; the test timeout stays 60000ms and the assert.ok(ready) still fails honestly if the server never responds). Do not change the test's assertions, the spawned env, or any other test. If you find OTHER server-spawning tests with the same untimeouted pattern (test/roles-routes.test.mjs), apply the same loop hardening there and say so in the report.

Files:
- test/architecture-view.test.mjs
- test/roles-routes.test.mjs (only if it shares the pattern)

## Acceptance
- The readiness loop cannot hang longer than ~1s per attempt on a stalled server.
- All existing assertions unchanged; the test still fails honestly when the server never becomes ready.
- Focused run of test/architecture-view.test.mjs and test/roles-routes.test.mjs passes; the 432 test completes (no cancellation) in isolation.

## How to verify
```bash
PATH=/usr/bin:/bin node --test test/architecture-view.test.mjs test/roles-routes.test.mjs
git diff --check
PATH=/usr/bin:/bin npm test
```
Record actual counts. Expected: 0 fail; the 432 test should now complete (pass) instead of cancelling. Report honestly either way.

## Delivery
Work only in your assigned worktree. No push, merge, restart. Report changed files, actual test outputs, diff reference. No autonomous retry (budget 0).
Placement: this machine (local), this project's current execution host.
