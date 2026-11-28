# Fix: startup-blocking reviews S1 (muse) + S1 (agy) / N1 (muse) — T29 rule: send back before merge

Type: core
Base: branch `agent/dsh/startup-blocking` (your branch). Commit on top of it.
Reviews (both accept with should-fix): `tasks/reviews/startup-blocking-muse-review-2026-11-28.md` on `agent/muse/review-startup-blocking`,
`tasks/reviews/startup-blocking-agy-review-2026-11-28.md` on `agent/agy/review-startup-blocking`.

Files:
- src/scan.mjs
- src/server.mjs
- test/startup-responsive.test.mjs

## muse S1: async failure must not fall back into the blocking call
`agyModelsAsync` returns `null` on failure/timeout and `collectAgents` (via `providerModelsFor`, src/scan.mjs ~586-588) then calls the
sync `providerModels('agy')` → `spawnSync` with another 5 s timeout on the event loop — worse than before when `agy models` hangs.
On async failure or an empty listing, return the known fallback list directly; never reach the sync shell-out from the async path.

## agy S1 + muse N1: the spend worker can hang forever
`spendFromSessionsAsync` (src/server.mjs ~163-182) rejects on exit only when `exitCode !== 0`, and has no timeout; a worker that exits
0 without posting, or never answers, leaves `refreshInFlight` pending and wedges every later `state()`. Reject on any exit before a
result, add a timeout (e.g. 30 s) that calls `terminate()` and rejects, and make sure `refreshInFlight` clears on rejection.

## Tests
Add: hanging/failing async agy listing → no sync child-process call, fallback models returned; worker that exits 0 without a message
→ rejects; worker that never answers → rejects after the (injectable, short in tests) timeout and state refresh recovers.

## How to verify
```bash
node --check src/scan.mjs && node --check src/server.mjs
node --test test/startup-responsive.test.mjs
npm test
```

## Constraints
No other changes; no new dependencies. Follow `.agents/skills/karpathy-guidelines/SKILL.md`. Budget: project default.

<!-- agent2mind: agent=dsh branch=agent/dsh/startup-blocking-fix base=agent/dsh/startup-blocking -->
