# R2 live-poll coalescing: committed-code measurement

## Scope and method

This is a report-only comparison of committed trees: **before**
`27ea421aedbadffa38b5bbde241d9c4a62531972` and **after** `ee32853`
(the resolved merge commit is recorded in the evidence file). Each tree ran in
its own `/tmp` `git archive` extraction, with `AGENT2MIND_STATE` pointing to a
read-only copy of the server state files. Port **7331** was used for before and
**7332** for after; no live service on 7317, 7417, or the occupied retry port
7319 was contacted or signalled. `npm ci --ignore-scripts` was not applicable:
the committed trees have no lockfile; the existing worktree dependency tree was
reused through a read-only symlink (see the two `*-npm-ci.log` evidence files).

For each server, run A had no poller; run B ran the checked-in panel poller at
its default 1.5-second live cadence. CPU uses the full copied `/proc/<pid>/stat`
start/end lines: `((utime + stime) delta / 100 ticks/s) / wall seconds × 100`.
The actual wall times below are the timestamps captured around each run, rather
than nominal durations. The B poller and server are stopped at the recorded end,
so the B wall interval is shorter than its requested 300 seconds by its final
shutdown boundary.

## Results

| Commit | Run | Real wall time | CPU ticks / CPU time | CPU % | Successful live samples | Live-poll mean server time | Live-poll p95 server time | Empty patches |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| before `27ea421…` | A: no poller | 300.005 s | 6,225 / 62.25 s | 20.75% | — | — | — | — |
| before `27ea421…` | B: 1.5 s poller | 285.418 s | 7,207 / 72.07 s | 25.25% | 82 | 1,983.6 ms | 2,104.9 ms | 72 |
| after `ee32853` | A: no poller | 300.006 s | 5,653 / 56.53 s | 18.84% | — | — | — | — |
| after `ee32853` | B: 1.5 s poller | 279.379 s | 6,603 / 66.03 s | 23.63% | 81 | 1,953.7 ms | 2,084.0 ms | 72 |

The poller data counts only `ep: "live"` responses with HTTP 200 for latency;
empty patches are `kind: "patches"` rows where `messages` is zero. The raw
JSONL also contains status-zero rows after the controlled server shutdown (five
before, one after); they are retained as evidence but excluded from latency
statistics.

## Conclusion

Under this local 1.5-second panel-poll workload, the committed R2 tree used
less server CPU in both conditions: **18.84% vs 20.75%** without the poller and
**23.63% vs 25.25%** with it (a 1.62 percentage-point reduction in the poller
run). Successful live-poll mean latency fell by **29.9 ms** (1.5%) and p95 by
**20.9 ms** (1.0%). Both runs produced **72 empty patches** among successful
live responses, so this measurement demonstrates a modest CPU/latency
improvement while preserving the observed empty-patch response pattern; it does
not establish a change in empty-patch count.

## Evidence index

All measurements above are derived from files in
`tasks/reports/ql-perf-live-poll-coalesce-measure/`:

- `before-*` / `after-*` `A` and `B` `start/end.stat` — complete `/proc/<pid>/stat` lines.
- matching `start/end-wall.txt` files — real wall-time bounds.
- `before-B-poller.jsonl`, `after-B-poller.jsonl` — per-request timing and patch fields.
- `summary.json` — reproducible aggregation of those raw files; `clk-tck.txt` records 100 ticks/s.
- `*-server.log.tail`, `*-port.txt`, `*-commit.txt`, state/method logs — server startup, port,
  commit, state-copy, and dependency-install context.
