# Task: analyze the captured live-feed profile and write the report (continuation)

Type: research

## Goal
Continues `tasks/ql-perf-live-feed-profile.md`; read that brief for the background and the report
format. The first attempt (opencode, 2026-12-11) captured all the data it needed. It was killed by
SIGTERM before it wrote the report. Its artifacts are on this host under `/tmp/a2m-feed/`:

- `profiles/live-feed-120s-early.cpuprofile` and `profiles/live-feed-120s-late.cpuprofile`: CPU
  profiles of a scratch dashboard with two SSE subscribers.
- `profiles/Heap.20261211.185705.486360.0.001.heapsnapshot` (87 MB) and
  `…191836…0.002.heapsnapshot` (288 MB), taken 21 minutes apart.
- `threads.csv`: per-thread CPU samples.
- `meta.csv`: periodic RSS and heap samples.
- `server.log` and `state-dispatch.json` / `state-orca.json`: what the feeds served.
- `tools/heap.mjs`: a heapsnapshot analyzer it started. It may be unfinished.

Its partial finding: the CPU distribution is the same early and late, and the hot path includes
`collectDispatchLive` (`src/server.mjs:381`) → `readProcesses` (`src/agent-sessions.mjs:47`) →
`readFileSync`. The heap grew from 87 to 288 MB in 21 minutes.

## Do
1. **Analyze the existing files. Do not start a new long capture.** If one profile is unreadable,
   you may take one new 120 s CPU profile on a scratch port (method as in the original brief), but
   no capture longer than 5 minutes.
2. CPU: the top 10 self-time functions, with their caller chain, and the share of each from the
   two `.cpuprofile` files. A `.cpuprofile` is JSON: `nodes`, `samples` and `timeDeltas`. Write a
   small analyzer under `/tmp/a2m-feed/tools/`, using no dependency.
3. Heap: compare the two snapshots by constructor name, count and self size. Name what grows,
   follow its retainer path back to a module-level object (a Map, a cache, an array, listeners),
   and give the `file:line` where entries are added and never removed.
4. Write `tasks/reports/ql-perf-live-feed-profile.md` in the format the original brief describes,
   with ranked recommendations. Each recommendation gives the `file:line`, the expected saving, and
   an executable acceptance check.

## Constraints
- Research only: no change under `src/` or `test/`. Commit only the report. Do **not** commit
  `orca.sse` or any other stray file.
- Never write to `~/.config/agent2mind`. Never attach to the live 7317 or 7417 processes.
- Print progress at least every 60 s. Do not run a silent `sleep` longer than 60 s.
- No new dependency.

Files: tasks/reports/ql-perf-live-feed-profile.md

## How to verify
```bash
test -s tasks/reports/ql-perf-live-feed-profile.md && grep -q -i recommend tasks/reports/ql-perf-live-feed-profile.md
```
