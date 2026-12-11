# Live-feed CPU and heap profile — scratch dashboard with two SSE subscribers

Date: 2026-12-11 (continuation of `tasks/ql-perf-live-feed-profile.md`).
**Scope:** research only. No change under `src/` or `test/`, no new dependency, no capture longer
than the existing 120 s profiles. No process on port 7317 or 7417 was attached to or restarted.

## 1. Method and artifacts

The first attempt (opencode, killed by SIGTERM before writing its report) had already completed the
capture. Its artifacts under `/tmp/a2m-feed/` were reused as-is:

- `profiles/live-feed-120s-early.cpuprofile` — 170,525 samples over 120.3 s, inspector profile of
  the scratch server's main thread, started 11:57:37Z (18:57:37 local).
- `profiles/live-feed-120s-late.cpuprofile` — 206,912 samples over 120.3 s, started 12:13:20Z
  (19:13:20 local), i.e. ~16 min later with the same two subscribers.
- `profiles/Heap.20261211.185705.486360.0.001.heapsnapshot` (87 MB on disk, 1,142,945 nodes,
  84.0 MiB total node self size) and `profiles/Heap.20261211.191836.486360.0.002.heapsnapshot`
  (289 MB, 3,572,285 nodes, 250.7 MiB self size), taken 21 min 31 s apart.
- `threads.csv` (per-thread `utime+stime` every 10 s), `meta.csv` (RSS, thread count, process CPU
  ticks every 10 s), `server.log`, `state-dispatch.json` / `state-orca.json` (feed snapshots),
  `streams/dispatch.sse` and `streams/orca.sse` (captured SSE output).
- The scratch server listened on `PORT=7319` with `AGENT2MIND_STATE=/tmp/a2m-feed/state` and
  `AGENT2MIND_DATA=/tmp/a2m-feed/data`, copied read-only from `~/.config/agent2mind`; two SSE clients
  subscribed to `/api/live/stream?source=dispatch` and the Orca source. `server.log` confirms both
  sources and the debugger attach/end for each profile. The captured state contained 1,192
  assignment records, 141 MiB coordination logs and 217 MiB of assessments.

Analysis tools written under `/tmp/a2m-feed/tools/` (all dependency-free Node): `cpu-self.mjs`
(self time from the `samples` array, sample-weighted caller chain), `heap-diff.mjs` (constructor
count/self-size diff, container sizing), `heap-retain.mjs` / `heap-path.mjs` / `heap-patches.mjs`
(inbound edge maps, retainer paths, replay-buffer sizing). The scripts were executed from a normal
`/tmp/omp-analysis/` directory: Node's ESM loader hangs when the *script itself* lives under the
`/proc/<pid>/root/tmp` mount path used to reach this host's `/tmp` from this shell's private
`/tmp`; reading data through that path is fine. No profile or tool was added to the repository.

Caveats:

- The V8 profiler covers the main thread only. `(idle)` in a profile means the profiled thread was
  idle; `/proc` shows the *process* was using ~55–60% of a core. The two measurements are not
  contradictory.
- The heap snapshots contain no allocation traces (`trace_function_infos`, `samples` and
  `trace_tree` are empty), so retainer paths come from inbound edges, shortest path to a synthetic
  root; they are evidence of what holds an object, not proof of its allocation site. `file:line`
  references below come from the source, not from the snapshot.
- Shared-host load was high during the capture; treat CPU shares as relative, not as a benchmark.
  RSS is a sawtooth because of GC, so the heap snapshot self-size table is the more stable measure.

## 2. Per-thread CPU

`threads.csv` deltas over 130 s windows aligned with each profile (clock ticks are 100 Hz):

|Thread|Early 11:57:35–11:59:45Z|Late 12:13:16–12:15:26Z|Role|
|---|---:|---:|---|
|tid 486360 (main)|+3,372 ticks = 25.9% core|+3,125 = 24.0% core|HTTP loop, collectors, V8 profiler target|
|tid 488069|+2,211 = 17.0% core|+1,602 = 12.3% core|second busy thread (worker/GC activity)|
|tid 486383|+400 = 3.1% core|+502 = 3.9% core|background thread|
|tid 486384|+380 = 2.9% core|+458 = 3.5% core|background thread|
|tid 486385|+385 = 3.0% core|+490 = 3.8% core|background thread|
|tid 486386|+371 = 2.9% core|+466 = 3.6% core|background thread|
|v8:ProfEvntProc|~3.4% core during its 110 s window|~3.4% core|profiler overhead only while attached|
|libuv workers (488407–488410)|0 ticks|0 ticks|idle|

Process-wide this is ~56–58% of one core at idle with two subscribers, matching the original report
of ~70% on the live 7417 dashboard. Over the full 24.7 min sample the main thread used 24.3% and
tid 488069 13.5% of a core.

## 3. Top self-time functions

Both profiles have the same shape: the top ten are dominated by idle, the assignment-log dedupe,
GC, child-process spawns and the live collectors. Shares are of *all* samples in that profile;
`inclusive` figures below are from a subtree sum over the profile's node tree.

|Function — file:line|Early samples / share|Late samples / share|Dominant caller chain (leaf ← caller)|
|---|---:|---:|---|
|`(idle)` (native)|118,404 / 69.43%|159,823 / 77.24%|`(root) ← (idle)`|
|`(anonymous)` — `src/delegation.mjs:633` (aggregated; two nodes early, one late)|27,594 / 16.18%|25,206 / 12.18%|`findIndex` callback ← `readAssignmentRecords` (`delegation.mjs:615`) ← `buildState` (`server.mjs:252`) ← state refresh; the second early node entered via `processTicksAndRejections`|
|`spawn` (native; all three nodes)|6,010 / 3.52%|4,427 / 2.14%|`(root) ← limited` (`scan.mjs:697`) ← `execText` (`scan.mjs:18`) ← `execFileAsync` (`exec-file.mjs:5`) ← `spawn` (`child_process:354`) — and a second chain `root ← orcaSnapshot` (`orca-monitor.mjs:104`) ← `orcaExec:28` ← `execFileAsync` ← `spawn`|
|`(garbage collector)` (native)|4,017 / 2.36%|2,162 / 1.04%|`(root) ← (garbage collector)`|
|`collectOnce` — `src/live-state.mjs:688` (self)|1,889 / 1.11%|2,380 / 1.15%|`(root) ← collectOnce` (timer-driven); a second node entered via `processTicksAndRejections`|
|`readCoordination` — `src/coordination.mjs:303`|2,351 / 1.38%|1,651 / 0.80%|`root ← collectDispatchLive` (`server.mjs:381`) ← `collectCoordinationWithClaude:374` ← `collectCoordinationLive:353` ← `readCoordination` (the Orca feed uses the same chain through `collectOrcaLive:404`)|
|`readlinkSync` — `node:fs:1789`|1,090 / 0.64%|1,161 / 0.56%|`root ← collectDispatchLive:381` ← `readProcesses` (`agent-sessions.mjs:47`) ← `readlinkSync`|
|`(anonymous)` — `src/coordination.mjs:338`|1,094 / 0.64%|964 / 0.47%|`root ← collectDispatchLive:381` ← `collectCoordinationWithClaude:374` ← `collectCoordinationLive:353` ← `readCoordination:303` ← callback `:338` (event parse)|
|`readFileSync` — `node:fs:433`|846 / 0.50%|1,168 / 0.56%|`root ← collectDispatchLive:381` ← `listRuns` (`runs.mjs:83`) ← `readSafe` (`runs.mjs:54`) ← `readFileSync`|
|`readlink` (native)|590 / 0.35%|565 / 0.27%|`root ← collectDispatchLive:381` ← `readProcesses:47` ← `readlinkSync` ← `readlink`|
|`send` — `src/server.mjs:656`|752 / 0.44%|822 / 0.40%|`root ← collectOnce` (`live-state.mjs:688`) ← `emit:657` ← SSE subscriber (`server.mjs:670`) ← `send:656`|
|`readFileUtf8` (native)|446 / 0.26%|375 / 0.18% (+296 in another node)|`root ← collectDispatchLive:381` ← `readProcesses:47` ← `read` (`agent-sessions.mjs:40`) ← `readFileSync` ← `readFileUtf8`|
|`readProcesses` — `src/agent-sessions.mjs:47` (self)|173 / 0.10%|144 / 0.07%|`root ← collectDispatchLive:381` ← `readProcesses`|
|`listRuns` — `src/runs.mjs:83` (self)|58 / 0.03%|69 / 0.03%|`root ← collectDispatchLive:381` ← `listRuns`|

The literal top ten by self samples are: early — `(idle)`, the two `delegation.mjs:633` nodes,
`(garbage collector)`, three `spawn` nodes, `readCoordination`, `collectOnce`, `coordination.mjs:338`;
late — `(idle)`, `delegation.mjs:633`, `(garbage collector)`, `collectOnce`, two `spawn` nodes,
`readCoordination`, `readlinkSync`, `coordination.mjs:338`, `readFileSync`, `readlink`. The table
includes every member of both top tens plus the SSE `send` node for context.

**Dominant finding.** `readAssignmentRecords` (`src/delegation.mjs:615-634`) is O(n²): line 633
runs `rows.filter((row, i) => rows.findIndex(other => JSON.stringify(other) === JSON.stringify(row)) === i)`
over 1,192 records whenever both the private and shared logs are present. A measured warm call on
this scratch copy takes **2,425.8 / 2,342.0 / 2,313.5 ms** (three consecutive calls). With `buildState`
calling it at `src/server.mjs:276` on each state rebuild, this one function is ~16.2% of early
samples and ~12.2% of late samples (inclusive 32.3% / 24.4% when its callback is counted), about
half of all non-idle main-thread CPU. It is not new to live feeds, but it is the largest remaining
CPU cost under them.

**Scan time, reported separately.** Inclusive `scanAllAsync` (`src/scan.mjs:692`) samples are
914 / 170,525 = 0.54% early and 702 / 206,912 = 0.34% late (~0.65 s and ~0.41 s of main-thread
time in each 120 s profile); the child processes it spawns are not sampled by this profiler.
The live-feed collector itself (`collectDispatchLive`, `server.mjs:381`) is 5.02% / 4.03%
inclusive; `collectOrcaLive` (`server.mjs:404`) 0.69% / 0.35% inclusive; `readProcesses`
(`agent-sessions.mjs:47`) 1.67% / 1.33% inclusive; `orcaSnapshot` (`orca-monitor.mjs:104`)
1.57% / 1.24% inclusive. So the scan-coalesce change cannot explain the CPU level seen here, and
the partial finding that `collectDispatchLive → readProcesses → readFileSync` is hot is confirmed
only at the ~1% level, not as the dominant path.

## 4. RSS, heap growth and retainers

`meta.csv`, 10 s samples (UTC), selected points; RSS in MiB:

|Elapsed|Time|RSS|Threads|
|---:|---|---:|---:|
|0 min|11:56:35Z|949|13|
|3 min|12:00:25Z|1,517|13|
|6 min|12:03:26Z|1,702|13|
|9 min|12:06:26Z|955|13|
|12 min|12:09:26Z|1,056|13|
|15 min|12:12:26Z|1,231|14|
|18 min|12:15:26Z|1,155|13|
|21 min|12:18:26Z|1,148|14|
|24 min|12:21:17Z|2,170 (peak 2,221)|13|

RSS oscillates by several hundred MiB across GC cycles but ends ~1.3 GiB above its start; the
snapshot self-size comparison is the stable signal.

Constructor comparison (count; self size of all nodes with that constructor):

|Constructor|Early count|Late count|Δ count|Early self|Late self|Δ self|
|---|---:|---:|---:|---:|---:|---:|
|`string`|794,021|2,188,273|+1,394,252|52.9 MiB|150.9 MiB|+98.0 MiB|
|`object Object`|190,015|740,292|+550,277|16.4 MiB|67.3 MiB|+50.9 MiB|
|`object Array`|33,054|249,658|+216,604|1.0 MiB|7.6 MiB|+6.6 MiB|
|`array (object elements)`|16,722|127,567|+110,845|2.3 MiB|9.1 MiB|+6.8 MiB|
|`number heap number`|4,921|134,458|+129,537|0.1 MiB|2.1 MiB|+2.0 MiB|
|`hidden system / PropertyArray`|5,680|29,924|+24,244|0.3 MiB|1.7 MiB|+1.3 MiB|

Total node self size: 84.0 MiB → 250.7 MiB (+166.7 MiB, +2.43M nodes) in 21.5 min.

**What retains it.** The late snapshot has a `LIVE_FEEDS` module-context edge to a `Map` (node id
4673475). Each feed object in that map has a `patches` property pointing at an `Array` of retained
messages; the two arrays (ids 6247847 and 6358129) have **203 edges = 200 messages each** at the
late snapshot, versus 50 and 21 messages in the early snapshot. The captured streams show why each
message is large: `dispatch.sse` has 396 patch events totalling 304.4 MiB (avg 787 KiB per patch)
plus one 1.2 MiB snapshot; `orca.sse` has 236 patches totalling 273.6 MiB (avg 1,187 KiB) plus one
1.2 MiB snapshot. Two hundred retained messages per feed, each carrying cloned `agents`, `counts`,
`review` and sometimes `coordination`, is the right order of magnitude for +167 MiB of heap,
allowing for shared subtrees.

A sample retainer chain for one 2.31 MiB retained snapshot string (id 6358115), recovered by
walking inbound edges backwards from the string (target → root direction):

```
string {schemaVersion:1,generatedAt:2026-12-11T12:18:32.553Z,...}   [2.31 MiB]
  <- [property coordinationSig] object Object         (the feed object)
  <- [context feed]             system / Context      (SSE request closure)
  <- [context previous]         system / Context
  <- [context]                  closure
  <- [context]                  closure close
  <- [property aborted]         object Object
  <- [_events]                  IncomingMessage
  <- [incoming]                 HTTPParser
  <- [28]                       synthetic (Global handles)
```

The same feed object's `patches` edge leads to the 200-message array. A separate inbound edge named
`LIVE_FEEDS` on a module `system / Context` points to the `Map` that keeps the feed alive after the
request ends.

Where entries are added and not removed:

- `src/live-state.mjs:664` — `feed.patches.push(message)` (called by `remember()` from
  `collectOnce`'s patch/snapshot/connection paths at `:749`, `:775`, `:801`).
- `src/live-state.mjs:665` — `while (feed.patches.length > feed.replayLimit) feed.patches.shift()`.
  This bounds the array by **message count only** (`replayLimit` defaults to 200 at `:636`); there is
  no byte budget, age expiry or stripping of large unchanged fields. While subscribers remain, the
  messages stay.
- `src/server.mjs:349,449` — `LIVE_FEEDS` map and `LIVE_FEEDS.set(key, feed)`. The only delete is
  the idle eviction branch at `src/server.mjs:431-438`, which triggers only when the map already has
  ≥8 feeds and the candidate has zero subscribers; active feeds are never removed.
- `src/live-state.mjs:725-727` — `JSON.stringify(nextCoordination)` on every poll stores a fresh
  ~2.3 MiB string in `feed.coordinationSig` for change detection. It is replaced (not accumulated),
  but it explains part of the string count and GC churn.

The heap therefore does not leak without bound: it plateaus at the 200-message replay limit. It
does, however, settle at a very high plateau (~251 MiB of node self size, ~2.2 GiB RSS) because each
retained message is ~0.8–1.2 MiB of cloned state.

## 5. Ranked recommendations (research only; do not implement here)

1. **Make `readAssignmentRecords` linear.** `src/delegation.mjs:633` (function starts at `:615`);
   build a `Set` of serialized rows once, or deduplicate only the mirrored log while reading, and
   keep just the last 20 rows for the banner at `src/server.mjs:276`. Expected saving: the measured
   2.3–2.4 s per call disappears; ~12–16% of all profile samples (~14–15 s of main-thread CPU per
   120 s), roughly half of non-idle CPU. **Acceptance:** with the 1,192-row scratch log, five warm
   calls each <50 ms; a test asserts the deduped rows (ids, order, fields) equal today's output for
   duplicated and single-log cases.
2. **Bound live-feed replay by bytes/age, not just 200 messages.** `src/live-state.mjs:664-665`
   (`replayLimit` default at `:636`), `src/server.mjs:349,449`. Keep a byte budget (e.g. 4 MiB)
   and/or drop unchanged `agents`/`counts`/`review` from patches, while preserving contiguous
   `seq` for `patchesAfter` (`:812-824`). Expected saving: most of the +167 MiB heap growth;
   plateau well below 100 MiB of node self size with two subscribers. **Acceptance:** after 30 min
   with two SSE subscribers, heap self size <120 MiB and replay bytes <4 MiB per feed (snapshot
   then `heap-diff.mjs`); a test checks `patchesAfter(lastSeq-1)` stays contiguous and applies
   identically to a client.
3. **Stop `JSON.stringify`-ing the whole coordination snapshot for change detection.**
   `src/live-state.mjs:725-727` (`nextCoordinationSig`), with the string retained at `:645` and
   observed as a 2.31 MiB heap string. Derive a revision/hash from the collector instead, and only
   build a payload when a change is actually emitted. Expected saving: ~2.3 MiB × 2 feeds per poll
   (~2.3 MB/s) of string allocation and retention, with less GC (GC is 1.04–2.36% of samples).
   **Acceptance:** instrument `coordinationSig` construction to <100 KB per `collectOnce`; a test
   proves `coordinationChanged` still becomes true for a one-field coordination change and false
   for unchanged input.
4. **Send deltas, not full cloned state, in every patch.** `src/live-state.mjs:760-773` includes
   `agents`, `review` and `counts` in every patch; `send` at `src/server.mjs:656-661` serializes
   each message. Move unchanged sections to the initial snapshot and a periodic small refresh, and
   strip `coordination` from patches when its signature did not change. Expected saving: patch
   payloads from 787/1,187 KiB average to <64 KiB typical, cutting the 578 MiB of SSE data written
   in 25 min and the corresponding heap/GC load. **Acceptance:** p95 `data:` line for `event: patch`
   <64 KiB over a 10 min two-subscriber run; a protocol test proves snapshot + patch sequence is
   byte-equivalent to today's applied client state.
5. **Cache the `/proc` sweep and run-file reads in `collectDispatchLive`.**
   `src/server.mjs:381-389` → `readProcesses` (`src/agent-sessions.mjs:47`, `readlinkSync` at
   `node:fs:1789`) and `listRuns` (`src/runs.mjs:83`, `readFileSync` at `node:fs:433`). Read once
   per 1 s poll and share the result between dispatch and Orca collections; stat before reading
   unchanged run files. Expected saving: `readProcesses` 1.67%/1.33% inclusive and
   `listRuns`/`readFileSync` ~0.6% inclusive, about 2–3 s of main-thread CPU per 2 min, plus lower
   I/O. **Acceptance:** with `/proc` and run files unchanged for 60 s, a counter shows ≤1
   `readProcesses` sweep and zero re-reads of unchanged run files; a test compares normalized tasks
   from cached and uncached paths.
6. **Coalesce scans (separate change, low impact here).** `src/server.mjs:174-190` (state refresh
   TTL), `:1923` (registry tick), `src/scan.mjs:681-718`. In these profiles `scanAllAsync` is only
   0.54%/0.34% of main-thread samples (~0.65/0.41 s per 120 s), so scan coalescing alone will not
   explain the observed CPU. Expected saving: <0.5 s CPU/min and fewer child-process bursts.
   **Acceptance:** with `A2M_SCAN_TRACE` enabled, ≤5 scans in 5 idle minutes and `/api/state`
   freshness still within the UI's 15 s expectation on active use.

No profile, snapshot or stray `orca.sse` file was added to the repository; all artifacts remain
outside it under `/tmp/a2m-feed/`.
