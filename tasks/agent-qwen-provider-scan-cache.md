# Task: Cache the machine scan for provider routes (root fix for the 60s test timeout)

Type: core
Compact task (no plan); orchestrator-authorized, with measured evidence.
Base: current main HEAD (after the test hardening merge; record your exact base).

## Measured root cause (lead, 2026-11-26, route trace on this machine)
Every `/api/providers*` route in src/server.mjs calls `scanAll()` directly (e.g. `compatible-agents` at ~line 1150, provider list/add/remove paths). On this machine `scanAll()` costs **~5–10s per call** (process scans + CLI model listings + probes). A single test makes ~10 provider calls: measured wall time — validate×4 fast, then `add` 10.7s, `GET providers` 10.7s, `test` 5.6s, `remove` 16s, `compatible-agents?jev` 5.3s ≈ **50s total**, so the 60s test budget is exceeded under normal full-suite load. `test/architecture-view.test.mjs:432` therefore times out; the earlier readiness-loop fix was defense only.

## Fix
Reuse the server's existing scan cache for the READ-ONLY providers routes instead of raw `scanAll()` every request:
- src/server.mjs already keeps `cache = { at, value }` for the main state (see ~line 177 and the providers GET route). Find how `/api/providers` GET already gets its data and route the other providers handlers (validate? no — validate uses the posted provider; add/remove/get/compatible-agents/key/test) through the SAME cached scan with the existing TTL/invalidations. Do not add a second cache.
- Any route that MUTATES provider state must invalidate the cache exactly as the existing write paths already do; do not serve stale data after add/remove/key changes.
- If a helper is needed, put it in src/server.mjs only. No new modules, no dependencies.
- Do NOT change route contracts, status codes, auth, or response shapes.

## Acceptance
- Provider routes share one scan within the cache window; repeated calls are fast (assert via a test or a measured trace recorded in the report).
- Mutations still invalidate (add → immediate GET shows the new provider; remove → gone).
- `test/architecture-view.test.mjs:432` completes (passes) standalone AND in the full suite, with no cancellation.
- Existing route tests keep passing unchanged.

## Files
- src/server.mjs
- test/roles-routes.test.mjs (only if a cache/invalidations assertion belongs there)
- test/architecture-view.test.mjs (only if the 432 test needs a stricter timing assertion; do not weaken assertions)

## How to verify
```bash
PATH=/usr/bin:/bin node --test test/architecture-view.test.mjs test/roles-routes.test.mjs
git diff --check
PATH=/usr/bin:/bin npm test
```
Record actual counts and the measured provider-sequence time before/after (the lead's trace took ~50s; target well under 20s).

## Delivery
Work only in your assigned worktree. No push, merge, restart. Report changed files, measured timings, test outputs, diff reference. No autonomous retry (budget 0).
Placement: this machine (local), this project's current execution host.
