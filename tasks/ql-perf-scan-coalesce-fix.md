# Task: scan coalesce — review fixes (B1, S1)

Type: core

## Goal
Branch `agent/goose/ql-perf-scan-coalesce` (head 9478c2d) implements `tasks/ql-perf-scan-coalesce.md`.
The review (codebuddy, reject) found two problems. Fix both on top of that branch.

1. **S1, `src/server.mjs` ~line 176:** `fs.appendFileSync(A2M_SCAN_TRACE, …)` runs before the
   `try/finally` that clears `refreshInFlight`. An unwritable trace path therefore leaves a
   permanently rejected promise, and every later refresh returns 500 without retrying. Move the
   append **inside** the `try`, or wrap it in its own `try { … } catch {}`, so a trace failure never
   breaks or blocks a refresh. Preferred: a trace failure is ignored and the scan still runs.
   Add a case to `test/scan-coalesce.test.mjs`. Set `A2M_SCAN_TRACE` to a path whose parent
   directory does not exist. Two sequential `GET /api/state?refresh=1` both return 200.
2. **B1, `tasks/reports/ql-perf-scan-coalesce.md`:** the brief requires a measurement, and the
   report has `n/a` everywhere. Run it:
   - Start a scratch dashboard with `PORT=7319`. Set `AGENT2MIND_STATE`, `AGENT2MIND_DATA` and
     `AGENT2MIND_PROJECT_ROOTS` to a temp dir, or to a read-only copy of the real project roots
     list. **Never** use `~/.config/agent2mind`. Set `A2M_SCAN_TRACE=<tmp>/scans.txt`. Leave the
     TTL env vars unset, so the real defaults of 15 s and 60 s apply.
   - Open one SSE subscriber with `curl -N .../api/live/stream?source=dispatch`. Hold it for
     **3 minutes**.
   - Record scans per minute (trace lines ÷ 3) and process CPU over the window, taken as utime+stime
     from `/proc/<pid>/stat` divided by wall time and `CLK_TCK`.
   - Do this twice: once at the base commit `5b1fa14`, using `git stash` or a second worktree
     **under /tmp**, and once at this branch.
   - The base has no `A2M_SCAN_TRACE`. Count its scans from child processes instead. For example,
     sample `pgrep -P <pid> -c` every 200 ms, or wrap the probe binaries by putting a counting shim
     first on `PATH`. Report which method you used.
   - Expected: the base is about 4–5 scans per minute and this branch about 1.
   - Print progress at least every 60 s. Never run a silent `sleep` longer than 60 s. Stop every
     scratch server when done.

## Acceptance
- The new test case passes, and the existing scan-coalesce tests still pass.
- The report has real numbers for both runs (scans per minute, CPU %, window length) and the
  method. No `n/a`.
- `npm test` is green.

## Constraints
- Never read or write `~/.config/agent2mind`. No new dependency. Do not change behaviour beyond
  S1.

Files: src/server.mjs, test/scan-coalesce.test.mjs, tasks/reports/ql-perf-scan-coalesce.md

## How to verify
```bash
node --check src/server.mjs && node --test test/scan-coalesce.test.mjs && ! grep -q 'n/a' tasks/reports/ql-perf-scan-coalesce.md && npm test
```
