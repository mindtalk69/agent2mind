# Where does 7317's CPU go with the Orca panel connected? (profile, no code change)

Date: 2026-12-12. Scratch host: same machine as 7317 (`mlk-server`, orca user).
Scope: measurement only. No change under `src/` (verify: `git diff --quiet HEAD~1 -- src/`).

## 1. Method

- Scratch tree: `git archive HEAD` (this worktree; `HEAD~1..HEAD` adds only the poller
  below, no `src/` change) extracted to `/tmp/a2m-panel-prof/code`.
- Data: read-only (`0444`) copies of `~/.config/agent2mind/*.jsonl` in
  `/tmp/a2m-panel-prof/state`, plus a read-only copy of the shared coordination
  journal `/home/orca/projects/agent2mind/data/coordination.jsonl` in
  `/tmp/a2m-panel-prof/data/`, with `AGENT2MIND_SHARED_COORDINATION_LOG` pointed at it.
  The shared-journal copy froze at 149,383,725 B; the private-log copy at 150,322,651 B.
- Server env per run: `PORT=7319 HOST=127.0.0.1 A2M_TOKEN=""`
  `AGENT2MIND_STATE=/tmp/a2m-panel-prof/state AGENT2MIND_DATA=/tmp/a2m-panel-prof/data`
  `AGENT2MIND_DISPATCH=/bin/false TMPDIR=/tmp/a2m-panel-prof/tmp`,
  started detached with a `--scratch-7319<run>` argv marker and stopped only with
  `kill -INT <saved pid>`. Production-like background work stayed on (coordination and
  assessment supervisor workers, fleet audit schedule, 60 s registry/capabilities tick);
  only dispatching was neutered (`/bin/false`) and tmp was isolated. Neither the original
  logs nor ports 7317/7417 were touched.
- Poller: `tasks/reports/ql-perf-7317-panel-poller.mjs` (committed). It reproduces the
  panel's read load: `GET /api/live/state?source=orca` with `since`/`boot` from the last
  answer, plus `/api/state`, `/api/capabilities/profiles`, `/api/notices` at fixed
  cadences (see §2). The poller, like the panel, schedules the next live read after the
  answer arrives, so a slow answer lengthens the cycle.
- Runs: A (no poller), B (live 1.5 s), C (live 4 s), each 5 minutes on a fresh
  server started with `node --cpu-prof --cpu-prof-dir=/tmp/a2m-panel-prof/profiles/<run>`.
  First pass (A/B/C) used plain `node src/server.mjs --scratch-7319<run>`. A plain
  `kill -INT` then flushes only exited worker threads, so the canonical rerun (A3/B3)
  loads the identical server code through a scratch-only CJS wrapper
  (`/tmp/a2m-panel-prof/main.cjs`: `require()` the server, `SIGINT → process.exit(0)`),
  verified functional (live snapshot 788,806 B, zero `require` errors) and flushing the
  main-thread `*.0.001` profile. A discarded intermediate rerun (A2/B2, 3.9%/9.9%) used
  a `node -e` wrapper whose module scope broke eval-workers and state refresh.
- CPU from `/proc/<pid>/stat` utime+stime deltas over wall time (`CLK_TCK=100`),
  1 decimal. Note: this counts the process and its threads, **not** child processes
  (`orca` CLI children per live poll, `git` scan children) — §4 attributes those by
  subtraction.
- Profiles analyzed with `/tmp/a2m-panel-prof/analyze.mjs` (kept out of the repo):
  V8 `--cpu-prof` samples (≈1/ms per JS thread) aggregated to self-time and total-time
  per function, grouped by `src/` file.

## 2. Panel poll cadences found (Orca plugin + vendored panel)

| Poll | Interval | Source |
|---|---|---|
| `GET /api/live/state?source=<dispatch\|orca>&since=<seq>&boot=<bootId>` (incremental; first read is a full snapshot; next read scheduled after the answer arrives) | 1.5 s active tasks, 4 s idle, 10 s hidden | `agent2mind-orca/vendor/agent2mind/app.js:5899-5901` (`LIVE_POLL_ACTIVE/IDLE/HIDDEN`), loop `:6181-6230` |
| `GET /api/capabilities/profiles` + `GET /api/notices` | 60 s (`setInterval`, notices skipped when hidden) | `app.js:323-326` |
| `GET /api/state` (worker federates primary + extra hosts) | **no timer** — once at frame init (`load()`, `app.js:547-567`) plus ~30 operator-action handlers (`await load(true)`) | `app.js:889, 8641, 8694, ...` (≈30 call sites); worker `src/worker.mjs:338` (`fleetState`) |
| Panel execution source default | `dispatch` (`EXEC = { source: 'dispatch', ... }`, `app.js:5307`; orca only when selected and `orca.execSource` says reachable) | `app.js:5307,5359`, `worker.mjs:395-408` |

The poller uses `--state-ms 60000` as a stand-in for "one panel-open fetch plus
occasional operator actions" and holds it constant across runs, so only the live
cadence differs between B and C. The poller polls `source=orca` (its default); the
panel defaults to `dispatch` — §6 notes the difference and what it changes.

## 3. Runs

| Run | Poller | CPU (`/proc` utime+stime) | RSS at end | Requests (poller log) |
|---|---|---|---|---|
| run A3 (canonical) | none (background only) | **32.2%** (156→9821 ticks / 300 s) | 672 MB | 0 |
| run B3 (canonical) | live 1.5 s | **46.6%** (142→14228 ticks / 302 s) | 720 MB | 99 (84 live, 5 state, 5 caps, 5 notices) |
| run C (first pass) | live 4 s | **44.0%** (130→13327 ticks / 300 s) | 1030 MB | 55 (40 live, 5 state, 5 caps, 5 notices) |

First-pass replication (plain `node` entry, worker profiles only): A 32.5%, B 43.9%,
C 44.0% — agrees with A3/B3 within host variance.

Panel-attributable delta: **B3 − A3 = 14.4 pts** — the idle cadence costs the same as
the active cadence (C − A = 11.5 pts first pass). Reason: each live poll costs
~2–3.5 s of server time (§5), so both loops are response-gated, not cadence-gated
(B3 averaged 1 poll per 3.6 s, C 1 per 7.5 s). Lowering the cadence cannot save CPU
while the per-poll collect dominates. Scratch B3 (46.6%) reproduces production's
47.7% panel-connected load within a point; scratch background (32.2%) is above
production's panel-less 21–29%, consistent with a frozen 300 MB journal pair (§6 R1).

## 4. CPU profiles — top 15 self-time and total-time, A3 vs B3

Samples ≈ ms (≈1 kHz per JS thread). Three thread kinds: main (`*.0.001`), the
dashboard-supervisor worker (`*.1.002`, coordination + assessment 30 s ticks), and one
transient `spendFromSessions` worker per `buildState` (`*.2+`, ~3 s each).

### Active-sample accounting (samples ≈ ms CPU on JS threads)

| Thread | A3 active | B3 active | Delta |
|---|---|---|---|
| main | 1,863 | 13,595 | **+11,732** |
| supervisor worker | 41,492 | 44,452 | +2,960 (tick timing noise) |
| spend workers (3 vs 5) | 9,526 | 14,464 | **+4,938** |
| profiled total | 52,981 | 72,511 | +19,530 (~6.5 pts) |
| `/proc` utime+stime | 96,650 ms | 140,860 ms | **+44,210 ms (14.4 pts)** |

The profiled delta (19.5 s) is 44% of the `/proc` delta (44.2 s). The rest is child
processes — B3 ran 84 live polls × up to 5 `orca` CLI children ≈ 420 node startups
(~22 s, §6 R4) — plus on-thread GC delta (~2.9 s) and background GC/runtime threads
that `--cpu-prof` cannot sample.

### run A3 main thread — `...84143.0.001.cpuprofile` (247,964 samples, 99.2% idle)

Top 15 self time (non-idle ≈ 1.9 s over 300 s — the event loop is essentially idle):

| Samples | Share | Function |
|---|---|---|
| 246,101 | 99.2% | (idle) |
| 203 | 0.1% | `spawn` @ `node:internal/child_process:354` |
| 185 | 0.1% | (garbage collector) |
| 93 | 0.0% | `readFileSync` @ `node:fs:433` |
| 91 | 0.0% | `readIndex` @ `src/coordination.mjs:152` |
| 65 | 0.0% | `loadProviders` @ `src/provider-registry.mjs:18` |
| 54 | 0.0% | `compileSourceTextModule` @ loader |
| 48 | 0.0% | `readFileUtf8` @ native |
| 47 | 0.0% | `readdir` @ native |
| 42 | 0.0% | `slice` @ `node:buffer:640` |
| 30 | 0.0% | `parseRoutingLog` @ `src/health.mjs:36` |
| 29 | 0.0% | `statSync` @ `node:fs:1745` |
| 29 | 0.0% | `readAssignmentRecords` @ `src/delegation.mjs:615` |
| 26 | 0.0% | (program) |
| 25 | 0.0% | (anonymous) @ `src/openrouter.mjs:58` |

Top total-time (above idle): `(anonymous) @ src/server.mjs:258` 313 (registry tick →
`safeRefreshCapabilities`), event-loop frames, and the `main.cjs → require()`
startup chain (~196, one-off). Self time grouped by file: everything ≤0.1%
(`child_process`, `node:fs`, `src/coordination.mjs`, `src/provider-registry.mjs`).

### run B3 main thread — `...166353.0.001.cpuprofile` (280,835 samples, 95.2% idle)

Top 15 self time:

| Samples | Share | Function |
|---|---|---|
| 267,240 | 95.2% | (idle) |
| 1,819 | 0.6% | `readIndex` @ `src/coordination.mjs:152` |
| 1,773 | 0.6% | `readCoordination` @ `src/coordination.mjs:303` |
| 1,745 | 0.6% | `spawn` @ `node:internal/child_process:354` |
| 1,356 | 0.5% | (garbage collector) |
| 1,066 | 0.4% | `slice` @ `node:buffer:640` |
| 784 | 0.3% | `clone` @ `src/live-state.mjs:644` |
| 509 | 0.2% | (anonymous) @ `src/coordination.mjs:338` |
| 441 | 0.2% | `compare` @ `src/coordination.mjs:330` |
| 298 | 0.1% | `coordinationSignature` @ `src/live-state.mjs:58` |
| 214 | 0.1% | `normalizeSpawnArguments` @ `node:child_process:566` |
| 199 | 0.1% | (program) |
| 182 | 0.1% | `readFileSync` @ `node:fs:433` |
| 124 | 0.0% | `loadProviders` @ `src/provider-registry.mjs:18` |
| 123 | 0.0% | `read` @ native |

Top 15 total time:

| Samples | Share | Function |
|---|---|---|
| 280,835 | 100.0% | (root) |
| 267,240 | 95.2% | (idle) |
| 7,825 | 2.8% | `processTicksAndRejections` (event loop) |
| 7,656 | 2.7% | `runMicrotasks` |
| 5,144 | 1.8% | `collectOrcaLive` @ `src/server.mjs:418` |
| 5,142 | 1.8% | `collectCoordinationWithClaude` @ `src/server.mjs:388` |
| 5,142 | 1.8% | `collectCoordinationLive` @ `src/server.mjs:381` |
| 5,142 | 1.8% | `collectCoordinationEntry` @ `src/server.mjs:362` |
| 4,881 | 1.7% | `readCoordination` @ `src/coordination.mjs:303` |
| 2,786 | 1.0% | `readIndex` @ `src/coordination.mjs:152` |
| 1,356 | 0.5% | (garbage collector) |
| 1,110 | 0.4% | `orcaSnapshot` @ `src/orca-monitor.mjs:104` |
| 1,104 | 0.4% | `orcaExec` @ `src/orca-monitor.mjs:28` |
| 1,102 | 0.4% | `execFileAsync` @ `src/exec-file.mjs:5` |
| 1,101 | 0.4% | (anonymous) @ `src/exec-file.mjs:6` |

Self time grouped by file: `src/coordination.mjs` 1.8% (4,983), `child_process`
spawn 0.6%, `src/live-state.mjs` 0.4% (1,210, incl. `clone`), `node:buffer` 0.4%,
`src/server.mjs` 0.1%.

Reading: nearly every live poll runs a **full** `collectOrcaLive` →
`readCoordination({limit:1000})` (total ≈ collect total, i.e. no cache hit). Two
compounding causes: (a) the 5 s `COORDINATION_CACHE` TTL (`server.mjs:362-369`) vs a
~5 s effective poll cycle (2–3.5 s collect + 1.5 s wait), so the TTL has usually
expired by the next poll; (b) even the stat-gated `readIndex` fast path only caches
*offsets* — every call still dedupes ~100 k index entries across both journals
(`compare` localeCompare), then preads + `JSON.parse`s all 1,000 selected event
bodies and re-derives fleet + per-project views.

### Supervisor worker (A3 ≈ B3) — `*.1.002.cpuprofile` (B3: 281,304 samples, 84.2% idle)

| Samples | Share | Function (self, B3; A3 same shape) |
|---|---|---|
| 26,936 | 9.6% | `structuredClone` @ `js_transferable:112` (from `list` @ `src/assessment.mjs:526`) |
| 7,141 | 2.5% | (garbage collector) |
| 1,849 | 0.7% | `slice` @ `node:buffer` |
| 1,841 | 0.7% | `readIndex` @ `src/coordination.mjs:152` |
| 1,702 | 0.6% | `parseRecord` @ `src/assessment.mjs:375` |
| 984 | 0.3% | `deepFreeze` @ `src/assessment.mjs:370` |
| 935 | 0.3% | `readCoordination` @ `src/coordination.mjs:303` |

Total time: `tick @ src/assessment.mjs:2271` 15,511 (5.5%), `submitReadyPlanTasks @
src/plan-intake.mjs:98` 14,270 (5.1%), `list @ src/assessment.mjs:526` 14,060 (5.0%),
`tick @ src/coordination.mjs:889` → `superviseCoordination` 4,488 (1.6%). The
coordination supervisor replay is already cheap (incremental `readIndex`); the
assessment tick's per-30 s full-`list()` clone is not.

### What share of B3 − A3 each explains

B3 − A3 = 14.4 pts ≈ 44.2 s CPU over ~300 s:

| Contributor | CPU | Share of +14.4 pts | Basis |
|---|---|---|---|
| Main-thread per-poll collect + serialize + clone | +11.7 s | ~27% (~3.9 pts) | measured (main profile delta) |
| ├─ `readCoordination` subtree (100 k-entry dedupe + 1,000 pread/parse + derive) | ~4.9 s | ~11% | measured |
| ├─ `orcaSnapshot` main-thread spawn overhead (5 CLI/poll) | ~1.1 s | ~3% | measured |
| ├─ `publicSnapshot` full clone discarded on empty patches | ~0.8 s | ~2% | measured |
| └─ stringify/normalize/listRuns/readProcesses/sessions | ~4.9 s | ~11% | measured (residual) |
| Extra `buildState` spend workers (5 vs 3) | +4.8 s | ~11% (~1.6 pts) | measured (worker files) |
| Child processes, mostly ~420 `orca` CLI startups (84 polls × 5) | ~22 s | ~50% (~7.2 pts) | by subtraction |
| On-thread GC delta + background GC/runtime threads | ~5 s | ~11% (~1.6 pts) | by subtraction |

Background (A3 32.2% ≈ 96.6 s) decomposes to: assessment supervisor tick ~41.5 s
(43%: `list()` clone 25.9 s ≈ 27%, `submitReadyPlanTasks` 13.8 s ≈ 14%,
coordination supervise 4.5 s ≈ 5%), spend workers ~9.6 s (10%), main thread ~1.9 s
(2%), remainder GC background threads + runtime (~33 s, unsampled by `--cpu-prof`).

## 5. Per-endpoint measurements (poller logs; client-measured, loopback RTT negligible)

### run B3 (live 1.5 s, canonical)

| Endpoint | n | status | Mean bytes | Max bytes | Mean ms | p50 ms | p95 ms | Max ms |
|---|---|---|---|---|---|---|---|---|
| live | 84 | 200×84 | 93,893 | 788,935 | 2106 | 1981 | 3210 | 5658 |
| state | 5 | 200×5 | 551,118 | 551,119 | 1171 | 34 | 5714 | 5714 |
| caps | 5 | 200×5 | 556,274 | 556,274 | 42 | 40 | 53 | 53 |
| notices | 5 | 200×5 | 17,016 | 17,016 | 44 | 43 | 55 | 55 |

First-pass run B matches within noise (live n=81, mean 2229 ms; state/caps/notices
identical shape).

### run C (live 4 s, first pass)

| Endpoint | n | status | Mean bytes | Max bytes | Mean ms | p50 ms | p95 ms | Max ms |
|---|---|---|---|---|---|---|---|---|
| live | 40 | 200×40 | 177,291 | 788,792 | 3498 | 2223 | 9072 | 9198 |
| state | 5 | 200×5 | 551,471 | 551,471 | 1220 | 77 | 5783 | 5783 |
| caps | 5 | 200×5 | 559,988 | 559,988 | 62 | 47 | 117 | 117 |
| notices | 5 | 200×5 | 16,690 | 16,690 | 27 | 13 | 66 | 66 |

### `since=` answers: patches vs full snapshots

- run B3 live: **1 snapshot + 83 patches** — 74 empty patches (157–159 B,
  `messages: []`), **9 full-coordination patches (~787 KB, 1 message)**. First poll
  (no `since`) is the 788,935 B snapshot (`tasks: 0`, orca CLI reachable in scratch).
- run C live: **1 snapshot + 39 patches** — 31 empty, **8 full (~787 KB)**.
- Seq advanced only ~10× in 300 s (B3: 7 polls at seq 1, 9 each at seq 2–9, 4 at
  seq 10): with a frozen journal the only changes are the forced 30 s coordination
  refresh (`coordinationRefreshMs`, `src/live-state.mjs:687`) plus connection
  bookkeeping. A live server with real task activity would advance seq more often;
  the fixed per-poll collect cost measured here does not depend on that.
- `/api/state` is bimodal: one 5.7 s rebuild (cold scan + `buildState`) per run, the
  rest ~34–77 ms warm-cache JSON stringify of 551 KB — the 60 s-interval live polls
  keep the 60 s scan cache warm, so action-triggered `/api/state` usually hits cache.

## 6. Ranked recommendations (no implementation here)

Basis tags: **measured** = this task's runs/profiles/logs; **by subtraction** =
`/proc` delta minus profiled threads (child processes + unsampled GC/runtime).

1. **Stop cloning every assessment job in the supervisor tick** — `src/assessment.mjs`
   `list()` (`:526`, `structuredClone` per job) from `tick` (`:2271`, `:2853`), plus
   `submitReadyPlanTasks` (`src/plan-intake.mjs:98`). Measured **~41.5 s/300 s ≈
   13.8 pts of background** (§4 supervisor worker: clone self 25.9 k ≈ 8.6 pts,
   plan-intake total 14.3 k ≈ 4.6 pts, on-thread GC 7.1 k). Serve the 50-row
   `/api/assessments` summary from a projection without cloning nested steps (the
   2026-12-10 stall rec, still open). Files: `src/assessment.mjs`, `src/plan-intake.mjs`.
   Acceptance: supervisor worker active <10 s/300 s on this data; summary fields match
   `list()` for every job.
2. **Don't run a full collect + full snapshot clone when a live poll is in sync** —
   `/api/live/state` calls `feed.refresh()` (full `collectOrcaLive`) then
   `feed.snapshot()` (full `publicSnapshot` clone, `live-state.mjs:644`) on every
   request, even when the answer is an empty `messages: []` patch. Two compounding
   defects (§4): the 5 s `COORDINATION_CACHE` TTL (`server.mjs:362-369`) is shorter
   than the ~5 s effective poll cycle, so it almost never hits; and `readIndex` only
   caches offsets, so each call still dedupes ~100 k index entries, preads + parses
   1,000 event bodies, and re-derives fleet + per-project views. Fix: keep the feed
   warm on its 1–2 s timer while polls are recent (the feed already supports this for
   subscribers — extend it to recent pollers), and skip `snapshot()` when the patches
   path is taken. Measured cost of the status quo: main-thread +11.7 s (**~3.9 pts**)
   plus the child processes below. Files: `src/server.mjs`, `src/live-state.mjs`,
   `src/coordination.mjs`.
3. **Cache `orcaSnapshot` (or default the panel to `dispatch`)** — `collectOrcaLive`
   spawns up to 5 `orca` CLI children (`status`, `run-list`, `task-list`,
   `worker-list`, `gate-list`, `src/orca-monitor.mjs:120`) per poll with no cache:
   84 polls × 5 ≈ 420 node startups ≈ **~22 s (~7.2 pts, by subtraction — half the
   entire 14.4 pt panel delta)**; the panel default source is `dispatch` (§2), which
   avoids orca subprocesses entirely. Confirm which source the 47.7% panel used: if
   `dispatch`, this item is ~0 and R2's dispatch-collect costs (`listRuns` 16 KB tails
   × worktrees, `/proc` walk, session sampling per poll) need their own look.
   Files: `src/orca-monitor.mjs`, `src/server.mjs` (`collectOrcaLive :418`).
4. **Cache spend; don't spawn a 250-file parse worker per `buildState`** —
   `src/server.mjs:210-231` + `src/health.mjs:129`. Measured **~3 s CPU per build**;
   the panel's live polls raise the build rate via the 60 s scan TTL (5 vs 3 builds:
   **+4.8 s ≈ 1.6 pts of the panel delta**, plus ~10% of background). Token totals
   change slowly: refresh in background every few minutes, serve cached.
   Acceptance: `/api/state` rebuild p95 <1 s on this data.
5. **Send the 30 s forced coordination patch only on change** (or stretch to 60–120 s)
   — `src/live-state.mjs:687` (`coordinationRefreshMs`). 9 of 84 B3 polls carried
   ~787 KB with zero changes (§5). Saving ~1 pt CPU plus panel bandwidth; also removes
   the periodic latency spike.
6. **Serve `/api/state` stale-while-revalidate** — rebuild runs synchronously on the
   HTTP loop (`refreshState`, `src/server.mjs:173-190`); measured max 5.7 s blocks
   *every* endpoint including live polls (`orca.health` already documents this
   queueing, `worker.mjs:411`). The win is tail latency, not average CPU.

Explicit non-recommendations: lowering the live cadence (1.5 s → 4 s) saved nothing
(B3 ≈ C, §3) — do R2 first. The 2026-12-10 stall rec for incremental coordination
supervision is effectively implemented (`readIndex` fingerprint/offset cache):
supervisor-side coordination is now 4.5 s/300 s (≈1.5%, §4), not the bottleneck.
