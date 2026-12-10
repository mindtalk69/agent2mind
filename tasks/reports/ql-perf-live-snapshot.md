# Cheap live coordination snapshot — CPU measurement

Date: 2026-12-11. Branch under study: `agent/omp/ql-perf-live-snapshot-rbc9ca908c427a3ff`.
Companion to `tasks/reports/ql-stall-profile.md` (research) and `tasks/reports/ql-perf-assess-readonly-sites.md`.

## Change under test

`collectCoordinationLive()` (`src/server.mjs`) used to call `readCoordination({ limit: 1000 })`
**before** checking its 1 s cache, so every live-feed/API poll replayed up to 1000 events from the
145 MB coordination log. It now stats both logs first with `coordinationSignature()`
(`dev:ino:size:mtimeMs`, no content read) and returns the cached derived snapshot while the
signature is unchanged and younger than `LIVE_TTL_MS = 5000`. `currentNotices()` caches only its
`readCoordinationInbox()` result behind the same signature/TTL; notices are still derived per
request with that request's `now`/`dismissed` options. API response shapes are unchanged.

## Method

1. Scratch state under `/tmp/a2m-live-perf/` only: `state/coordination.jsonl` (145,810,835 B),
   `data/coordination.jsonl` (second copy acting as the shared mirror) and
   `state/coordination-inbox.jsonl` (13,747,715 B) were **copied** from `~/.config/agent2mind`;
   the real state directory was never written. Small state/data files were copied too; agent home,
   project roots and dispatcher were redirected into the scratch directory (`/bin/false`).
2. Baseline code was exported from the parent commit `bd97cb7` with `git archive`; the "after"
   run used this worktree's `HEAD` (`a1e2991`). Both ran on `PORT=7319`, `HOST=127.0.0.1`,
   `A2M_TOKEN=` (empty), with assessments, fleet audit, geo refresh, capability registry and the
   dashboard supervisor worker disabled (`NODE_TEST_CONTEXT=1`) so no writes or unrelated polling
   could perturb the trace.
3. Each run was warmed with 20 `/api/coordination` requests before sampling. The 60 s measurement
   window then polled `curl -s http://127.0.0.1:7319/api/coordination` every 200 ms (a new request
   started 200 ms after the previous one returned). CPU is the change in fields 14+15 of
   `/proc/<pid>/stat` (utime+stime of the dashboard process) divided by the measured wall time and
   `CLK_TCK`, so it is process-wide CPU, not main-thread-only.

## Results — 60 s, `/api/coordination` every 200 ms

|Run|Code|Wall (s)|Average CPU|Requests|Actual rate|Mean latency|P50 / P95|Max latency|
|---|---|---:|---:|---:|---:|---:|---:|---:|
|Before|`bd97cb7`|59.59|**50.8 %**|163|2.74/s|151.2 ms|135.8 / 165.5 ms|2334 ms|
|After|`a1e2991`|59.86|**19.9 %**|228|3.81/s|48.2 ms|33.2 / 45.3 ms|2455 ms|

Average CPU fell 61 % (50.8 % → 19.9 %) and mean response time fell 68 % (151.2 ms → 48.2 ms).
Because the faster server allowed more polls in the same window, CPU per request is the fairer
comparison: 18.5 %-s/request before versus 5.2 %-s/request after, a 72 % reduction.

The residual ~20 % is consistent with work this change deliberately leaves in place:
`/api/coordination` still calls `readCoordinationInbox({ limit: 50 })` on every request
(`src/server.mjs`, the `inbox` field of the response), which parses the 13.7 MB inbox (~33 ms per
poll), and the 5 s TTL still permits about 12 full coordination re-derivations per minute, as
required because derived staleness depends on `now`.

## Correctness evidence

`node --test test/coordination-live-cache.test.mjs` (4/4 pass) starts a scratch dashboard with
temporary logs: a repeat poll with unchanged signature serves the cached snapshot (verified by
making the logs unreadable — a real read would produce warnings/empties), an append changes the
signature and is visible on the next poll, and after a 5.5 s delay the value is re-derived. A
second case covers the inbox cache while asserting notices are still derived with fresh
`now`/`dismissed`. `node --check` passes on both changed modules.

## Caveats

- One run per revision; shared-host contention can move absolute numbers. The two runs used the
  same log copies, but faster responses changed the achieved poll rate (2.74/s → 3.81/s).
- Polling `/api/coordination` isolates this hot path. The production 7417 Orca plugin also polls
  both live feeds; they call the same `collectCoordinationLive()` and share the signature cache,
  but their other work (`orcaSnapshot`, session/process scans) is outside this measurement.
- The supervisor worker and other background ticks were disabled to keep the trace attributable;
  the report's CPU figure is for the dashboard process only.
- No new dependency was added and nothing was written to `~/.config/agent2mind`.
