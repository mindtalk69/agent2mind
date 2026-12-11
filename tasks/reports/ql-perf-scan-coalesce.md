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
once the shorter interactive TTL expires, that trace output is not created when
tracing is disabled, and that two sequential forced refreshes succeed when the
trace file's parent directory does not exist.

## Scratch-dashboard measurement

Both runs used a scratch dashboard on `PORT=7319`, a temporary directory for
`AGENT2MIND_STATE`, `AGENT2MIND_DATA`, and `AGENT2MIND_PROJECT_ROOTS`, and one
`curl -N /api/live/stream?source=dispatch` subscriber held for 180 seconds. The
TTL environment variables were unset, so the 15-second interactive and
60-second background defaults applied. Progress was printed at 0, 60, 120, and
180 seconds; each scratch server was stopped after its run. Neither run read or
wrote `~/.config/agent2mind`.

CPU is `(utime + stime) / CLK_TCK / wall time * 100`, read from the dashboard
process's `/proc/<pid>/stat` at the start and end of each window (`CLK_TCK=100`
on this host). The after run counted `A2M_SCAN_TRACE` timestamps. The base
commit has no trace hook, so its scan count was measured with a counting shim
first on `PATH`; it logged invocations of representative scan probe binaries
(`node` and `git`). Each base scan produced one invocation of each binary, so
four paired probe cycles over the window are four scans.

| Run | Window | Scans | Scans/minute | Process CPU |
| --- | ---: | ---: | ---: | ---: |
| Before (`5b1fa14`) | 180.008 s | 4 | 1.333 | 20.344% |
| After (this branch) | 180.008 s | 3 | 1.000 | 5.878% |

The base shim logged eight probe invocations (four `node`, four `git`), yielding
four paired scan cycles. The after trace contained three timestamps. The lower
base scan rate than the usual 4–5 scans/minute reflects the empty temporary
project roots: individual base scans took long enough that the live-feed timer
could not begin a new scan until the prior one completed. The coalesced branch
still maintained the expected one scan per minute under the default
background TTL.

## Verification

```text
node --check src/server.mjs
node --test test/scan-coalesce.test.mjs
npm test
```
