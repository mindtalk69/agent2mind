# Task: live polls stop re-collecting and re-cloning when nothing changed (profile R2)

Type: core · Impact: high (every panel poll on 7317)

## Evidence
`tasks/reports/ql-perf-7317-panel-profile.md` §4–§6 (merge 3870a1f):
- Each `GET /api/live/state` takes 2–3.5 s of server time. With panel polling, CPU went from 32% to
  47% (run A vs run B3).
- Polling every 1.5 s or every 4 s costs the same: the poll loop is gated by the response time.
- 74 of 84 polls answered with an **empty** patch, but every one paid for a full collect plus a
  full snapshot clone.

Code (main):
- `src/server.mjs` `/api/live/state`: `if (!feed.subscribers) await feed.refresh();` and then
  `const snap = feed.snapshot();` run **before** the patch branch, so even an empty patch answer
  clones the whole snapshot.
- `src/live-state.mjs` `refresh()` is `collectOnce({ force: true })`. `force` bypasses the
  `inflight` guard, so concurrent polls each run their own full collect.
- `src/server.mjs` `COORDINATION_CACHE` expires after `LIVE_TTL_MS` (5000). The poll cycle is about
  5 s, so it almost never hits. The live feed has ignored `generatedAt`/`*AgeMs` since stall fix 7
  and re-sends coordination at most every `coordinationRefreshMs` (30 s).

## Change
1. **`src/live-state.mjs`:** `refresh({ maxAgeMs = 0 } = {})`.
   - If a collect is in flight, **await that same collect**: keep its promise on the feed. Never
     start a second one.
   - If the last **successful** collect finished less than `maxAgeMs` ago, skip collecting and
     return `{ ok: true, cached: true }`.
   - `maxAgeMs = 0` keeps today's forced behavior, for existing callers.
   - Record `lastCollectAt` from the injected clock (`now()`), so tests are deterministic.
2. **`src/server.mjs` `/api/live/state`:**
   - Call `await feed.refresh({ maxAgeMs: LIVE_POLL_FRESH_MS })`.
     `LIVE_POLL_FRESH_MS = Number(process.env.A2M_LIVE_POLL_FRESH_MS) || 1000`, read once at module
     load.
   - Move `feed.snapshot()` **after** the patches branch, so it is built only when a snapshot is
     returned.
3. **`src/server.mjs` coordination cache:** a separate
   `COORDINATION_TTL_MS = Number(process.env.A2M_COORDINATION_TTL_MS) || 30000` for
   `COORDINATION_CACHE`. The journal signature check (`coordinationSignature()`) still invalidates
   it on any write.
   - `LIVE_TTL_MS` keeps 5000 for notices.
   - `/api/coordination` and the live view share the entry. Note in the report that `ageMs` fields
     in `/api/coordination` can be up to 30 s old.

Out of scope: R1 (supervisor cloning, `src/assessment.mjs`) is another task. Do not touch
`src/assessment.mjs`.

Files: src/live-state.mjs, src/server.mjs, test/live-poll-coalesce.test.mjs, tasks/reports/ql-perf-live-poll-coalesce.md

## Tests (`test/live-poll-coalesce.test.mjs`, injected clock and collect)
- Two concurrent `refresh({ maxAgeMs: 1000 })` calls run **one** collect.
- A refresh within `maxAgeMs` of a successful collect runs none. After `maxAgeMs` it runs one.
- A failed collect does not count as fresh: the next refresh collects.
- `refresh()` with no argument still forces a collect.
- Over HTTP, on a scratch server: a `since=` poll that gets a `patches` answer does not call
  `snapshot()`. Expose a counter only if needed, and keep it out of the response.

## Measurement (report)
Reuse `tasks/reports/ql-perf-7317-panel-poller.mjs` on a scratch server (`127.0.0.1:7319`, from a
`git archive` of your **committed** head, with read-only journal copies in a temp dir). Run A
(no poller) and run B (1.5 s) for 5 minutes each, on base and on head. Report:
- CPU from `/proc` ticks, with the raw start and end tick lines;
- the live-poll mean and p95 server time;
- the count of empty patches.

Keep the raw poller logs under `tasks/reports/ql-perf-live-poll-coalesce/`. Do not leave them in
`/tmp` only.

**AGENTS.md rule 15:** stop the scratch server only by the PID you started it with.

## How to verify
```bash
node --check src/live-state.mjs && node --check src/server.mjs && node --test test/live-poll-coalesce.test.mjs test/live-feed-payload.test.mjs test/live-state.test.mjs && npm test
```
