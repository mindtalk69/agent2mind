# Task: cheap live coordination snapshot (stall fix 2)

Type: perf

## Goal
After stall fixes 1 and 3 (merged b24f0c0, f62d5cf), 7317 averages 26% CPU but 7417 (Orca plugin,
more polling) still averages ~133%. Report: `tasks/reports/ql-stall-profile.md`. The remaining hot
path is `collectCoordinationLive()` in `src/server.mjs` (~line 343), called from the live feeds
(~385, ~406) and `/api/...` (~563):

- It calls `readCoordination({ limit: 1000 })` **before** checking `COORDINATION_CACHE`, so every
  call parses up to 1000 events (~100 ms warm on the real 145 MB log) even when nothing changed.
- The cache expires after 1 s, then it re-derives the fleet view plus one `deriveCoordination` pass
  per project.

Change:
1. Add `coordinationSignature({ shared, file } = {})` to `src/coordination.mjs`, using the same
   default paths as `readCoordination`: a string of `dev:ino:size:mtimeMs` for each log, from
   `fs.statSync` (missing file → `-`). No file content is read.
2. In `collectCoordinationLive()`, compute the signature first and return the cached value when the
   signature is unchanged and the value is younger than `LIVE_TTL_MS = 5000` (staleness in
   `deriveCoordination` depends on `now`, so a TTL stays). Only on a miss call `readCoordination`
   and derive.
3. Apply the same signature check to `currentNotices()` (~line 331) for the inbox read, with the
   same TTL, unless `options` change the result (pass-through when `options.now` or `dismissed`
   differ: cache only the `readCoordinationInbox` result, not `collectNotices`).
4. Tests (`test/coordination-live-cache.test.mjs`): with a temp log, repeated calls within the TTL
   and an unchanged signature do not call `readCoordination` (count via an exported test hook or by
   asserting the bytes read stay 0, choose the smaller change); an append changes the signature and
   the next call sees the new event; after the TTL the value is re-derived.
5. Measurements in a **report file** (`tasks/reports/ql-perf-live-snapshot.md`, not the commit
   message, which the dispatcher writes): average CPU of a scratch dashboard (`PORT=7319`, state
   dir pointing at a copy of the logs, never `~/.config/agent2mind`) polled by
   `curl` every 200 ms for 60 s, before and after.

Files:
- src/server.mjs
- src/coordination.mjs
- test/coordination-live-cache.test.mjs
- tasks/reports/ql-perf-live-snapshot.md

## Classification and review
- Capabilities: perf (core acceptable). Complexity: moderate. Incorrect-result impact: moderate
  (stale dashboard data for at most the TTL).
- Review: independent reviewer through Hermes; orchestrator review.

## Acceptance criteria
- [ ] Items 1–5 done; API response shapes unchanged.
- [ ] `npm test` green; `node --check` on changed files; no file outside `Files:`.

## How to verify
```bash
node --check src/server.mjs && node --check src/coordination.mjs
node --test test/coordination-live-cache.test.mjs
test -s tasks/reports/ql-perf-live-snapshot.md
npm test
```

## Recovery
- Budget: maxAttempts 2.

## Constraints
- Never write to `~/.config/agent2mind`. No new dependency.
