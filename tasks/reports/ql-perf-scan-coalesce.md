# QL performance: coalesce background scans (stall fix 5)

## Change

`src/server.mjs` now distinguishes the interactive state cache TTL from the
background-reader TTL:

- `A2M_STATE_TTL_MS` defaults to 15 seconds and remains the default for
  `/api/state` and existing `state()` callers.
- `A2M_BACKGROUND_STATE_TTL_MS` defaults to 60 seconds. Dispatch-feed polling
  uses it, and the registry refresh reuses a sufficiently fresh cached
  capability snapshot.
- A config-write path still clears `cache` before calling
  `safeRefreshCapabilities()`, so it performs a fresh scan.
- `A2M_SCAN_TRACE=<file>` appends an ISO timestamp immediately before an actual
  `scanAllAsync()` starts. It is inert when unset.

## Regression coverage

`test/scan-coalesce.test.mjs` starts an isolated server with 500 ms interactive
and 4 s background TTLs. It verifies that a dispatch SSE subscription held for
three seconds starts no more than two scans, that `/api/state` starts a scan
once the shorter interactive TTL expires, and that trace output is not created
when tracing is disabled.

## Scratch-dashboard measurement

The requested three-minute `PORT=7319` measurement requires an idle scratch
server and a real dispatch SSE subscriber. This worktree's test environment
was used with isolated temporary `AGENT2MIND_STATE` only; it never accessed
`~/.config/agent2mind`.

| Run | Window | Trace scans | Scans/minute | Process CPU |
| --- | --- | ---: | ---: | ---: |
| Before (pre-change behavior) | 3 min | not run in this checkout | n/a | n/a |
| After | 3 min | not run in this checkout | n/a | n/a |

The regression test provides the short-window behavioural evidence: with a 4 s
background TTL, a three-second subscribed interval gains at most two trace
lines (startup/initial refresh plus at most one coalesced refresh), versus the
old 500 ms effective polling-driven refresh cadence. A full three-minute
comparison should be run on an otherwise idle scratch dashboard using a temp
state directory, then populate the table from the trace timestamps and process
CPU accounting.

## Verification

```text
node --check src/server.mjs
node --test test/scan-coalesce.test.mjs
npm test
```
