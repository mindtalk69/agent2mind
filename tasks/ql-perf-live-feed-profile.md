# Task: profile the dashboard under live-feed subscribers (research, no code change)

Type: research

## Goal
Stall fixes 1–4 are merged. The 7417 dashboard (Orca plugin) still uses about 70% CPU at idle.
On 2026-12-11, one hour after a restart, it held 2 live connections. Over 30 s its main thread
used 30% CPU, one worker thread 10%, and GC threads about 10% in total. RSS grew from 541 MB at
3 minutes after start to 913 MB at 59 minutes.

The earlier profile (`tasks/reports/ql-stall-profile.md`) and the fix 2 measurement
(`tasks/reports/ql-perf-live-snapshot.md`) polled `/api/coordination` only. Neither measured the
**SSE live feeds with subscribers**: `liveFeed()` / `createLiveFeed` (`src/server.mjs` ~line 428,
`src/live-state.mjs`), `collectDispatchLive()` (~line 381: `listRuns`, `readProcesses`,
`SESSIONS.sample`, `dirHasProcess`), `collectOrcaLive()` / `orcaSnapshot`, `publicSnapshot`
cloning, and patch diffing.

Item 2 of the follow-ups, the `/api/coordination` inbox parse, is already solved by the fix 1
index: a warm `readCoordinationInbox({limit:50})` now takes 1.5 ms. Do not re-investigate it.

A separate task, `ql-perf-scan-coalesce`, may land at the same time and changes how often
`state()` rescans. Measure on the current main. Report scan time separately, so the two changes
can be told apart.

## Method (copy the approach in `tasks/reports/ql-stall-profile.md` §1)
1. Copy `~/.config/agent2mind/*.jsonl` read-only into a temp dir, as the earlier profile did under
   `/tmp/a2m-stall`. Start a scratch dashboard on `PORT=7319` with `AGENT2MIND_STATE` and
   `AGENT2MIND_DATA` pointing at the copy, and `A2M_ASSESSMENTS=on` as on 7417.
2. Open two SSE subscribers like the Orca plugin's: `/api/live/stream?source=dispatch`, plus the
   Orca source if it is available.
3. Capture a `--cpu-prof` profile (or `--inspect` on the scratch process only) over 120 s.
   Record per-thread CPU from `/proc/<pid>/task/*/stat`, and the RSS and heap trend over at
   least 20 minutes with `--heapsnapshot-signal` or periodic `process.memoryUsage`.
   **Never attach to the live 7317 or 7417 processes.**
4. Name the top 10 self-time functions with their call path, and say what retains the growing
   heap (or that it plateaus).

## Deliverable
`tasks/reports/ql-perf-live-feed-profile.md`, containing:
- the method;
- per-thread CPU;
- the top functions;
- the RSS and heap trend with its retainers;
- **ranked recommendations**, each with `file:line`, the expected saving, and an executable
  acceptance check, in the same format as §6 of `ql-stall-profile.md`.

Profiles stay out of the repository.

## Constraints
- Research only: no change under `src/` or `test/`. Never write to `~/.config/agent2mind`, and
  copy it read-only. No new dependency. Stop the scratch server when done.

Files: tasks/reports/ql-perf-live-feed-profile.md

## How to verify
```bash
test -s tasks/reports/ql-perf-live-feed-profile.md && grep -q -i recommend tasks/reports/ql-perf-live-feed-profile.md
```
