# Task: measure R2 (live-poll coalescing) before and after, from committed code

Type: perf · Impact: low · Report only, no code changes.

R2 is merged (`ee32853`). Compare **before** = `27ea421aedbadffa38b5bbde241d9c4a62531972` (main just before the R2 merge) with
**after** = `ee32853`.

## Retry notes (read first)
The first attempt stopped because port 7319 was held by a leftover server from that attempt. Do not use,
stop or signal anything on 7319 (AGENTS.md rule 15: it is not yours). Use port **7331** for the *before* run
and **7332** for the *after* run, one server at a time. Check each is free first with `ss -ltn | grep :<port>`;
if it is taken, pick the next free port above 7332 and say so in the report. Do not commit `server.pid` or
any file outside `Files:`; keep pid files and scratch under the temp dir. Stop each server you start, by its
PID, before starting the next. Every number in the report must come from a file copied into
`tasks/reports/ql-perf-live-poll-coalesce-measure/`, and the report states the real wall time of each run.

## Method
For each of before and after:
1. Make a scratch tree in a temp dir:
   `git archive <commit> | tar -x -C <tmp>/src-<label>`, then `npm ci --ignore-scripts` there if
   `node_modules` is needed. Use a temp `AGENT2MIND_STATE` holding **read-only copies** of the files
   in `~/.config/agent2mind` that the server reads (copy them; never write the original).
2. Start the server **in the background**:
   `(cd <tmp>/src-<label> && PORT=7331 HOST=127.0.0.1 AGENT2MIND_STATE=<tmp>/state A2M_TOKEN=<random> nohup node src/server.mjs > server.log 2>&1 & echo $! > server.pid)`.
   Wait until it answers on `127.0.0.1:7331`.
3. Record `/proc/<pid>/stat` (the whole line) as **start**.
4. Run A: 300 s with no poller. Run B: 300 s with
   `node tasks/reports/ql-perf-7317-panel-poller.mjs` against 7331 at 1.5 s (read its header for the
   arguments), started in the background with its output in a file.
   **No single shell command may run longer than 50 s:** start long runs in the background and poll
   them with short commands.
5. Record `/proc/<pid>/stat` at the end of each run. Stop the server with
   `kill $(cat server.pid)`. **AGENTS.md rule 15:** stop only by that PID, never by pattern.

Never contact the live 7317 or 7417.

## Report
`tasks/reports/ql-perf-live-poll-coalesce-measure.md` includes:
- CPU % for each run, computed from the (utime + stime) ticks between the recorded lines and the
  wall time;
- the live-poll mean and p95 server time;
- the count of empty patches;
- a before/after table and one-paragraph conclusion.

Copy every raw file (stat lines, poller output, `server.log` tails) to
`tasks/reports/ql-perf-live-poll-coalesce-measure/`. Every number in the report must come from a
file there.

Files: tasks/reports/ql-perf-live-poll-coalesce-measure.md, tasks/reports/ql-perf-live-poll-coalesce-measure/

## How to verify
```bash
test -s tasks/reports/ql-perf-live-poll-coalesce-measure.md && ls tasks/reports/ql-perf-live-poll-coalesce-measure/ | grep -c . && grep -c -E "before|after" tasks/reports/ql-perf-live-poll-coalesce-measure.md
```
