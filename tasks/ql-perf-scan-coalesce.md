# Task: coalesce background scans (stall fix 5)

Type: core

## Goal
Stall fixes 1–4 are merged. `tasks/reports/ql-stall-profile.md` §6 item 5 is still open:
`scanAllAsync` (`src/scan.mjs`) takes ~2.7 s of wall time and spawns up to four child processes,
and the server runs it more often than any reader needs.

The source is `src/server.mjs`:

- `state()` (~line 183) rescans when `cache.at` is older than **15 s**.
- `collectDispatchLive()` (~line 381) calls `state()` on **every 1 s live-feed poll** while a client is
  subscribed to the dispatch feed. The Orca plugin on 7417 keeps that subscription open, so the
  feed alone triggers ~4 scans per minute.
- The 60 s registry tick (~line 1935, `safeRefreshCapabilities()` ~line 314) calls
  `refreshState()` directly, which always scans.

Background readers (the live feed and the registry tick) can accept a snapshot up to **60 s** old.
Interactive `/api/state` keeps its **15 s** freshness.

## Change (all in `src/server.mjs`)
1. `state({ refresh = false, updateClaudeMd = false, maxAgeMs = STATE_TTL_MS } = {})`, where
   `STATE_TTL_MS = Number(process.env.A2M_STATE_TTL_MS) || 15000` replaces the literal `15000`.
   Behaviour for existing callers is unchanged: they still get the 15 s TTL. Keep the existing
   "return the stale cache and refresh in the background" behaviour for the non-forced path.
2. `BACKGROUND_STATE_TTL_MS = Number(process.env.A2M_BACKGROUND_STATE_TTL_MS) || 60000`.
   - `collectDispatchLive()` calls `state({ maxAgeMs: BACKGROUND_STATE_TTL_MS })`.
   - `safeRefreshCapabilities()` returns `cache.value.capabilities` when `cache.value` exists and is
     younger than `BACKGROUND_STATE_TTL_MS`. Otherwise it calls `refreshState()` as it does today.
     The explicit callers after a config write (~lines 769, 804, 1199) clear `cache` first, so they
     still get a fresh scan. Check that each of them does; if one does not, make it pass a fresh
     path, not a stale one.
3. Test-only trace: when `process.env.A2M_SCAN_TRACE` names a file, `refreshState()` appends one line
   (`<ISO time>\n`) to it each time it actually starts a `scanAllAsync()`. Nothing is written when the
   variable is unset. No other new surface: no endpoint, no new log line.

## Acceptance
- New `test/scan-coalesce.test.mjs`, using `test/helpers/server.mjs` `startServer` (copy the env
  isolation from `test/coordination-live-cache.test.mjs`: temp `AGENT2MIND_DATA/STATE/AGENT_HOME/
  PROJECT_ROOTS`, `A2M_ASSESSMENTS=off`, `A2M_FLEET_AUDIT=off`, `A2M_GEO_REFRESH=off`,
  `A2M_CAPABILITY_REGISTRY=off`, no-network preload). Set `A2M_STATE_TTL_MS=500`,
  `A2M_BACKGROUND_STATE_TTL_MS=4000` and `A2M_SCAN_TRACE=<tmp file>`.
  - (a) Open one `/api/live/stream?source=dispatch` SSE subscriber (read the route at ~line 644 for
    the exact query) and hold it for 3 s. The trace gains at most 2 lines in that window, where
    the old code gave about 6.
  - (b) After that, wait 600 ms and `GET /api/state`. Within 5 s the trace gains a line, which shows
    the interactive TTL still applies.
  - (c) With the variable unset, no trace file is created.
- `node --check src/server.mjs` passes, and `npm test` is green.
- Report `tasks/reports/ql-perf-scan-coalesce.md`. Measure scans per minute before and after on a
  scratch dashboard (`PORT=7319`) with one dispatch SSE subscriber for 3 minutes, counted from
  `A2M_SCAN_TRACE`. Use a temp `AGENT2MIND_STATE`; **never** point it at `~/.config/agent2mind`.
  Also give the process CPU over the same window.

## Constraints
- Never read or write `~/.config/agent2mind`. No new dependency.
- Do not change `scanAllAsync` or `buildState`, and do not change any explicit `refresh: true` path.

Files: src/server.mjs, test/scan-coalesce.test.mjs, tasks/reports/ql-perf-scan-coalesce.md

## How to verify
```bash
node --check src/server.mjs && node --test test/scan-coalesce.test.mjs && test -s tasks/reports/ql-perf-scan-coalesce.md && npm test
```
