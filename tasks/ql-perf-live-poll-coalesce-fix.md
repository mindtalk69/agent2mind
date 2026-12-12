# Fix round: ql-perf-live-poll-coalesce (R2), same worker (goose)

Base: `agent/goose/ql-perf-live-poll-coalesce-r2-run-2` (fc4021c). The code approach is accepted. The
review (codebuddy reject, pi reject, 2026-12-13) plus the orchestrator's review found:

## B1 (blocking, both reviewers): the measurement is missing
The brief's measurement is part of acceptance. Your report says it could not run without a commit.
Do it in this order:
1. Commit the code and test changes first.
2. Run the measurement against **that commit**: a `git archive` of the commit into a temp dir,
   served on `127.0.0.1:7319`, with read-only copies of the journals in a temp
   `AGENT2MIND_STATE`. Do the same for the base (a4632b2).
3. Commit the report and the raw logs.

For both base and head, run 5 min with no poller and 5 min with
`tasks/reports/ql-perf-7317-panel-poller.mjs` at 1.5 s. Report:
- CPU from the `/proc/<pid>/stat` ticks, with the raw start and end lines;
- the poll mean and p95 server time;
- the empty-patch count.

Keep the raw poller output and the tick lines under `tasks/reports/ql-perf-live-poll-coalesce/`.
Every number in the report must be traceable to a raw file (the orchestrator checks this).
**AGENTS.md rule 15:** stop the scratch server only by the PID you started it with.

## B2 (blocking, pi, reproduced)
`src/live-state.mjs` `refresh`: a failed collect keeps the earlier `lastCollectAt`, so a refresh
within `maxAgeMs` of a success that happened **before** the failure returns
`{ ok: true, cached: true }`, and the feed stays `reconnecting`.
- Set `feed.lastCollectAt = null` on every failed collect.
- Set it only after a collect has been processed successfully.
- Regression test: a success at t=0, a forced refresh that throws at t=100, then
  `refresh({ maxAgeMs: 1000 })` at t=101 with the collector restored → it collects again
  (the count rises) and the connection recovers.

## S1 (should-fix, pi): `test/live-poll-coalesce.test.mjs` around line 98
Assert that the instrumentation recorded the first snapshot response **before** clearing the trace.
If `registerHooks` is unavailable, skip the test with a reason. Do not let it pass vacuously.

## O1 (orchestrator): the test suite got 30 s slower
`test/coordination-live-cache.test.mjs` now waits `delay(30500)`. Instead, start that test's server
with `A2M_COORDINATION_TTL_MS` set to a small value (for example 2000), and keep the original
short delay just past it. The `test/live-feed-payload.test.mjs` 1.1 s wait is fine, or set
`A2M_LIVE_POLL_FRESH_MS=0` for that server.

Files: src/live-state.mjs, src/server.mjs, test/live-poll-coalesce.test.mjs, test/coordination-live-cache.test.mjs, test/live-feed-payload.test.mjs, tasks/reports/ql-perf-live-poll-coalesce.md, tasks/reports/ql-perf-live-poll-coalesce/

## How to verify
```bash
node --check src/live-state.mjs && node --check src/server.mjs && node --test test/live-poll-coalesce.test.mjs test/live-feed-payload.test.mjs test/live-state.test.mjs test/coordination-live-cache.test.mjs && ls tasks/reports/ql-perf-live-poll-coalesce/ | grep . && npm test
```
