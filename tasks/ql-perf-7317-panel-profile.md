# Task: where does 7317's CPU go with the Orca panel connected? (profile, no code change)

Type: research · Impact: moderate · Deliverable: a report, no change under `src/`

## Context
- On 2026-12-12, 7317 (`agent2mind.service`) measured **47.7% CPU over 60 s** (662 MB RSS) with one
  Orca panel connected. Without the panel it measured 21–29% before today's merges.
- The panel cannot use SSE. It polls through the plugin worker:
  - `GET /api/live/state?source=<dispatch|orca>&since=<seq>&boot=<bootId>` every **1.5 s** while
    tasks are active, **4 s** when idle and **10 s** when hidden
    (`agent2mind-orca/vendor/agent2mind/app.js` ~5899–6230);
  - `GET /api/capabilities/profiles` and `GET /api/notices` every 60 s (~line 323);
  - `GET /api/state`, which the worker federates (`agent2mind-orca/src/worker.mjs` ~338), at the
    panel's own cadence. Find it, and record the interval you find.
- Payload sizes after today's merge 01ae006: live state is ~692 KB; `/api/state` is ~710 KB.

## Hard rule: process control (incident 2026-12-12 19:12)
The previous attempt ran `pkill -INT -f 'node src/server.mjs'` to stop its scratch server. That
pattern also matched the **live 7317 service** (its command line is `node src/server.mjs`) and
killed it, and with it the worker, which runs inside that service's cgroup.
- Start the scratch server in the background and save its PID (`$!`). Stop it **only** with
  `kill -INT <that PID>`.
- **Never** use `pkill`, `killall`, `pgrep -f … | xargs kill`, or any name- or pattern-based kill.
  Never signal a process you did not start.
- To tell scratch servers apart, start them from the archive directory with an extra argument, for
  example `node src/server.mjs --scratch-7319`.

## What to do
1. Build a scratch server from `git archive HEAD` (main) in a temp dir, with **read-only copies** of
   `~/.config/agent2mind/*.jsonl` and the shared coordination journal, also in a temp dir. Run it on
   `127.0.0.1:7319`. Never write the originals, and never contact 7317 or 7417.
2. Write a poller script (kept in the report or `tasks/reports/`) that reproduces the panel: active
   cadence 1.5 s with `since`/`boot` from the last answer, plus the `/api/state`, capabilities and
   notices polls at the cadence you found.
3. Take three 5-minute runs. Start each with `node --cpu-prof --cpu-prof-dir=<tmp>` and record CPU
   with `/proc/<pid>/stat` (utime+stime) at 1 decimal:
   - **A:** no poller (background work only);
   - **B:** poller at the active cadence (1.5 s);
   - **C:** poller at the idle cadence (4 s).
4. From the `.cpuprofile` files, report the **top 15 self-time and total-time functions** for A and B,
   grouped by `src/` file. Say what share of B − A each one explains.
5. Per endpoint, report the request count, mean response bytes, and mean and p95 server time. Record
   whether `since=` answers were patches or full snapshots, and how many of each.
6. End with **ranked recommendations**. Give each the expected CPU saving, measured or estimated (say
   which), and the files it would touch. Do not implement them.

Files: tasks/reports/ql-perf-7317-panel-profile.md, tasks/reports/ql-perf-7317-panel-poller.mjs

## Progress
Print a progress line at least every 60 s. If a run cannot finish within budget, commit what you
have, with the report saying what is missing.

## How to verify
```bash
test -s tasks/reports/ql-perf-7317-panel-profile.md && grep -q -E 'run A' tasks/reports/ql-perf-7317-panel-profile.md && grep -q -E 'run B' tasks/reports/ql-perf-7317-panel-profile.md && node --check tasks/reports/ql-perf-7317-panel-poller.mjs && git diff --quiet HEAD~1 -- src/
```
