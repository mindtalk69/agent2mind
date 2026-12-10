# Event-loop stall profile — agent2mind dashboard (offline, research only)

Date: 2026-12-10. Branch under study: `agent/omp/ql-stall-profile`.
**Scope:** measurement and recommendations only. No server, supervisor, or `agent-dispatch`
process was started; no production code was changed.

## 1. Method

1. `cp -r ~/.config/agent2mind /tmp/a2m-stall-state` (read-only on the original). All measurements
   used `AGENT2MIND_STATE=/tmp/a2m-stall-state`, `AGENT2MIND_DISPATCH=/bin/false`, and coordination
   paths redirected into the copy (`AGENT2MIND_COORDINATION_LOG`, `AGENT2MIND_SHARED_COORDINATION_LOG`,
   `AGENT2MIND_COORDINATION_INBOX`). A second copy of `coordination.jsonl` was placed in the scratch
   dir as `shared-coordination.jsonl` because `readCoordination()` reads the private log **and** the
   shared mirror (`src/coordination.mjs:224`) — so each coordination read replays ~262 MB.
2. Throwaway scripts lived in `/tmp/a2m-stall/` (`profile.mjs`, `analyze.mjs`, `bytes-per-day.mjs`,
   `summarize-cpu.mjs`). They import the real modules from `src/` but never import `src/server.mjs`.
   `/api/live`'s collector (`collectDispatchLive`, `src/server.mjs:369-391`) is not exported, so the
   harness replicates it from the same exported helpers with a cached scan produced by one measured
   `scanAllAsync()` call; coordination derivation, run/session reads, normalization and snapshot are
   the same functions the server calls.
3. Every path ran in its own `node --cpu-prof` process; `perf_hooks.monitorEventLoopDelay({resolution:5})`
   was enabled with a baseline tick before the measured call and read after a 150 ms yield. Wall time
   is `hrtime.bigint()`; CPU is `process.cpuUsage()` (user+system); peak RSS is
   `process.resourceUsage().maxRSS`.

Caveats:

- `process.cpuUsage()` is **process-wide** (V8 GC/profiler threads), so it can exceed wall time
  (shown as >100%); it is not main-thread-only CPU. A second, unprofiled pass on the same copy ran
  later under heavier host load and measured 15,108 ms wall for the cold assessment load versus
  4,766 ms in the profiled pass — roughly 3× spread from shared-host contention. Treat absolute
  times as order-of-magnitude, not benchmarks. The profiled pass is used in every table below.
- `assessment-warm`'s CPU profile includes the unmeasured cold `list()` used to warm the cache; its
  wall/CPU/RSS columns measure only the second `list()`.
- `live-feed` runs three feed collections in one process; its stall is the sum of three synchronous
  ~7 s collections. Per collection: 22,408/3 ≈ 7.5 s wall and ~7.2 s of coordination work.
- Nothing was written to `~/.config/agent2mind/` by the harness; services continued their own
  appends untouched. The copied state froze slightly larger than the sizes in the task (112.9 MB
  assessments / 137.4 MB coordination), consistent with the services still appending.

## 2. How often the server calls each path

|Path|Call sites and interval|
|---|---|
|`readCoordination({limit:1000})` + `deriveCoordination` (`collectCoordinationLive`)|`src/server.mjs:343-358`; called from `collectCoordinationWithClaude` at `:362-364`, from dispatch feed `:385` and Orca feed `:406`. Feed polls every **1 s** for dispatch and **2 s** for Orca (`:433-434`); `/api/live/state` forces one collect per client poll when there are no subscribers (`:618`). The 1 s cache at `:347` is checked **after** the full read, so it never avoids parsing.|
|`readCoordinationInbox({limit:200})`|`currentNotices` `src/server.mjs:331-333` → `/api/notices`; browser polls notices every **60 s** (`public/app.js:323-326`). Also `/api/coordination` (`:563-564`, limit 50) and `/api/coordination/inbox` (`:582-584`, limit ≤200).|
|`superviseCoordination` full replay (limit 2000)|`src/coordination.mjs:781-806`, **30 s** interval (`:798`, warm-up `:800`), inside the dashboard-supervisor worker started at `src/server.mjs:444-450`. It replays the whole log each tick. Off the HTTP loop, but still burns CPU.|
|Assessment store `readAll`/`list`|`src/assessment.mjs:438-495` (`readAll` incremental cache), `:520` (`list()` clones every job with `structuredClone`). Supervisor tick **30 s** (`:80`, `:2844`, worker at `src/server.mjs:452-457`); `store.list()` appears at five sites inside the assessor tick (`:2235,2394,2588,2613,2676`). `/api/assessments` (`src/server.mjs:567-569`) asks that worker for a 50-row summary.|
|`/api/live` snapshot|`createLiveFeed` (`src/live-state.mjs:627-655`, `:688-808`, `:834-849`) with `pollMs:1000` (`src/server.mjs:430-435`); `/api/live/state` at `:613-630`, SSE at `:632-673`. Browser poll fallback: **1.5 s active / 4 s idle / 10 s hidden** (`public/app.js:6037-6040`). `publicSnapshot` clones the full snapshot per request (`src/live-state.mjs:598-625`).|
|`scanAllAsync`|`src/scan.mjs:681-718`; called by `refreshState` (`src/server.mjs:170-182`), which `state()` refreshes when its cache is older than **15 s** (`:118`, `:183-190`); by the **60 s** registry tick (`:1923` → `:314-317`); and by the projects audit only on explicit Refresh (`:123-137`).|

## 3. Per-path measurements on the scratch copy

|Path (iterations)|Wall (ms)|CPU (ms, all threads)|Peak RSS (MB)|Event-loop stall mean / p99 / max (ms)|Work done|
|---|---:|---:|---:|---:|---|
|assessment cold `store.list()` (1)|4,766|5,368|363|108 / 4,542 / 4,542|1,822 journal lines → 1,042 jobs|
|assessment warm `store.list()` (1)|1,606|2,112|409|36 / 1,377 / 1,377|1,042 jobs cloned again|
|coordination `readCoordination(1000)` (1)|5,021|6,786|1,071|112 / 4,798 / 4,798|2 files × 53,290 lines → 1,000 events|
|coordination poll = read + fleet + 5 project derives (1)|4,901|6,719|1,071|109 / 4,677 / 4,677|179 handoffs|
|coordination inbox `readCoordinationInbox(50)` (1)|573|432|301|13 / 345 / 345|12,832 lines → 50 events|
|coordination supervisor read/derive, no writes (1)|7,503|8,899|1,040|170 / 7,277 / 7,277|414 handoffs, replayed full log|
|live-state feed: 3 × collect + snapshot (3)|22,408|26,565|1,469|509 / 22,196 / 22,196|13 tasks, 5 project summaries, 1.95 MB snapshot; 7,228 ms/collect coordination, 73 ms/collect other|
|`scanAllAsync` (1)|2,725|472|291|5 / 13 / 44|17 projects, 16 agents, 3 coordinators|

### Repeat pass without the profiler (later, higher host load)

|Path|Wall (ms)|Event-loop stall max (ms)|
|---|---:|---:|
|assessment cold|15,108|14,890|
|assessment warm|3,182|2,953|
|coordination read|9,706|9,479|
|coordination poll|7,858|7,634|
|coordination inbox|557|329|
|coordination supervisor read|7,550|7,323|
|live feed (3 collects)|21,747|21,525|
|`scanAllAsync`|6,412|47|

The unprofiled pass confirms the multi-second stalls are not a profiler artifact; only their exact
magnitude varies with host load.

Interpretation: the HTTP event loop is blocked for **seconds** by any coordination read and by an
assessment cold/warm load. `scanAllAsync` is child-process/IO bound (17% process CPU, 86% idle in its
CPU profile) and is not the stall source. The ~1 GB RSS on coordination paths is the parsed event
array plus dedupe map plus parse garbage; the live feed peaks at ~1.5 GB.

## 4. CPU profiles — top 15 self-time functions per path

Values are profile samples; `(idle)`, `(garbage collector)` and `(program)` are runtime, not
application work. `js_transferable:112` is the V8 implementation behind `structuredClone`.

### assessment-cold.cpuprofile (4,182 samples, 4,953 ms profile)

|Function — file:line|Samples|Share|
|---|---:|---:|
|parseRecord — assessment.mjs:370|1,434|34.3%|
|structuredClone — js_transferable:112|1,374|32.9%|
|(garbage collector)|499|11.9%|
|slice — node:buffer:640|484|11.6%|
|(idle)|205|4.9%|
|compileSourceTextModule — utils:344|47|1.1%|
|compileForInternalLoader — realm:385|15|0.4%|
|structuredClone — native:0|14|0.3%|
|(anonymous) — native:0|10|0.2%|
|decode — encoding:442|6|0.1%|
|readRecords — assessment.mjs:377|6|0.1%|
|indexOf — node:buffer:1023|5|0.1%|
|resolve — node:path:1260|4|0.1%|
|read — native:0|3|0.1%|
|finalizeResolution — resolve:229|3|0.1%|

### assessment-warm.cpuprofile (4,747 samples, 5,257 ms profile; includes the warm-up cold load)

|Function — file:line|Samples|Share|
|---|---:|---:|
|structuredClone — js_transferable:112|2,296|48.4%|
|parseRecord — assessment.mjs:370|1,092|23.0%|
|(garbage collector)|535|11.3%|
|slice — node:buffer:640|437|9.2%|
|(idle)|215|4.5%|
|compileSourceTextModule — utils:344|36|0.8%|
|structuredClone — native:0|22|0.5%|
|(anonymous) — native:0|17|0.4%|
|compileForInternalLoader — realm:385|14|0.3%|
|(program)|5|0.1%|
|readRecords — assessment.mjs:377|5|0.1%|
|list — assessment.mjs:520|4|0.1%|
|defaultResolve — resolve:944|3|0.1%|
|(anonymous) — profile.mjs:1|3|0.1%|
|decode — encoding:442|3|0.1%|

### coord-read.cpuprofile (4,751 samples, 5,128 ms profile)

|Function — file:line|Samples|Share|
|---|---:|---:|
|readLines — coordination.mjs:121|2,052|43.2%|
|readFileSync — node:fs:433|1,109|23.3%|
|readFileUtf8 — native:0|578|12.2%|
|(garbage collector)|561|11.8%|
|(idle)|202|4.3%|
|readCoordination — coordination.mjs:214|86|1.8%|
|(anonymous) — coordination.mjs:235|47|1.0%|
|compileSourceTextModule — utils:344|22|0.5%|
|run — profile.mjs:46|21|0.4%|
|(program)|15|0.3%|
|compileForInternalLoader — realm:385|13|0.3%|
|URL — url:802|3|0.1%|
|moduleResolve — resolve:831|2|0.0%|
|ModuleJob — module_job:133|2|0.0%|
|decode — encoding:442|2|0.0%|

### coord-poll.cpuprofile (4,557 samples, 4,936 ms profile)

|Function — file:line|Samples|Share|
|---|---:|---:|
|readLines — coordination.mjs:121|1,816|39.9%|
|readFileSync — node:fs:433|1,145|25.1%|
|readFileUtf8 — native:0|615|13.5%|
|(garbage collector)|555|12.2%|
|(idle)|213|4.7%|
|readCoordination — coordination.mjs:214|67|1.5%|
|(anonymous) — coordination.mjs:235|26|0.6%|
|coordinationLive — profile.mjs:20|25|0.5%|
|compileSourceTextModule — utils:344|24|0.5%|
|compileForInternalLoader — realm:385|12|0.3%|
|(program)|6|0.1%|
|deriveCoordination — coordination.mjs:452|4|0.1%|
|decode — encoding:442|3|0.1%|
|deriveAssessments — coordination.mjs:633|3|0.1%|
|normalizeString — node:path:93|2|0.0%|

### coord-inbox.cpuprofile (604 samples, 673 ms profile)

|Function — file:line|Samples|Share|
|---|---:|---:|
|(idle)|214|35.4%|
|readLines — coordination.mjs:121|119|19.7%|
|readFileSync — node:fs:433|77|12.7%|
|(garbage collector)|69|11.4%|
|readFileUtf8 — native:0|39|6.5%|
|compileSourceTextModule — utils:344|21|3.5%|
|compileForInternalLoader — realm:385|12|2.0%|
|readCoordinationInbox — coordination.mjs:808|11|1.8%|
|decode — encoding:442|2|0.3%|
|realpathSync — node:fs:2715|2|0.3%|
|resolve — node:path:1260|2|0.3%|
|open — native:0|2|0.3%|
|defaultResolve — resolve:944|2|0.3%|
|(anonymous) — coordination.mjs:812|2|0.3%|
|(program)|1|0.2%|

### coord-supervise-read.cpuprofile (6,656 samples, 7,647 ms profile)

|Function — file:line|Samples|Share|
|---|---:|---:|
|readLines — coordination.mjs:121|3,151|47.3%|
|readFileSync — node:fs:433|1,462|22.0%|
|(garbage collector)|809|12.2%|
|readFileUtf8 — native:0|730|11.0%|
|(idle)|206|3.1%|
|readCoordination — coordination.mjs:214|106|1.6%|
|(anonymous) — coordination.mjs:235|42|0.6%|
|compileSourceTextModule — utils:344|27|0.4%|
|superviseCoordination — coordination.mjs:729|26|0.4%|
|compileForInternalLoader — realm:385|13|0.2%|
|deriveCoordination — coordination.mjs:452|7|0.1%|
|(program)|6|0.1%|
|_link — module_job:161|5|0.1%|
|deriveAssessments — coordination.mjs:633|4|0.1%|
|normalizeString — node:path:93|3|0.0%|

### live-feed.cpuprofile (19,712 samples, 22,563 ms profile; 3 collections)

|Function — file:line|Samples|Share|
|---|---:|---:|
|readLines — coordination.mjs:121|9,412|47.7%|
|readFileSync — node:fs:433|4,211|21.4%|
|(garbage collector)|2,687|13.6%|
|readFileUtf8 — native:0|2,261|11.5%|
|readCoordination — coordination.mjs:214|299|1.5%|
|(idle)|208|1.1%|
|clone — live-state.mjs:587|108|0.5%|
|(anonymous) — coordination.mjs:235|74|0.4%|
|collectOnce — live-state.mjs:688|74|0.4%|
|collectCoordinationLive — profile.mjs:67|67|0.3%|
|run — profile.mjs:108|54|0.3%|
|compileSourceTextModule — utils:344|33|0.2%|
|readlinkSync — node:fs:1789|20|0.1%|
|deriveCoordination — coordination.mjs:452|16|0.1%|
|deriveAssessments — coordination.mjs:633|11|0.1%|

### scan-all.cpuprofile (2,600 samples, 2,862 ms profile)

|Function — file:line|Samples|Share|
|---|---:|---:|
|(idle)|2,244|86.3%|
|readdir — native:0|45|1.7%|
|spawn — child_process:354|36|1.4%|
|compileSourceTextModule — utils:344|26|1.0%|
|walk — project-icon.mjs:37|17|0.7%|
|compileForInternalLoader — realm:385|13|0.5%|
|(garbage collector)|13|0.5%|
|readFileSync — node:fs:433|12|0.5%|
|normalizeSpawnArguments — node:child_process:566|10|0.4%|
|projectEntries — scan.mjs:462|8|0.3%|
|(program)|7|0.3%|
|(anonymous) — health.mjs:22|6|0.2%|
|parseRoutingLog — health.mjs:36|6|0.2%|
|readFileUtf8 — native:0|5|0.2%|
|readJson — providers.mjs:7|5|0.2%|

The application self-time is concentrated in three functions: `readLines` (full-file `readFileSync` +
`String.split('\n')` + `JSON.parse` per line), `parseRecord`/`readRecords` (assessment journal replay),
and `structuredClone` (assessment job cloning). Everything else is <2% each.

## 5. Journal growth and composition (from the scratch copy)

### Lines per day, by record timestamp

|File|Size (MiB)|Lines|Active days|Mean lines/day|Last-7 mean|Peak day (lines)|Timestamp field|
|---|---:|---:|---:|---:|---:|---|---|
|`assessments.jsonl`|107.63|1,822|22|83|201|2026-12-10: 683|`updatedAt`|
|`coordination.jsonl`|131.01|53,290|27|1,974|1,436|2026-11-30: 18,225|`at`|
|`coordination-inbox.jsonl`|12.82|12,832|25|513|231|2026-11-30: 6,006|`at`|
|`assignments.jsonl`|0.48|1,099|22|50|67|2026-11-28: 166|`at`|
|`plans.jsonl`|1.13|138|5|28|28|2026-11-25: 86|`at`|
|`assessment-deliveries.jsonl`|0.02|79|4|20|20|2026-12-02: 31|`at`|
|`admin-actions.jsonl`|<0.01|9|6|2|2|2026-11-12: 2|`at`|
|`model-usage.jsonl`|<0.01|2|1|2|2|2026-11-24: 2|`at`|
|`jev-payloads.jsonl`|3.84|468|—|—|—|—|`ts` (epoch, not ISO; excluded from day counts)|

Bytes/day for the large journals (MiB by record timestamp):

|File|12-04|12-05|12-06|12-07|12-08|12-09|12-10 (partial)|
|---|---:|---:|---:|---:|---:|---:|---:|
|assessments|5.06|5.03|9.46|3.58|4.25|13.49|48.30|
|coordination|6.74|7.04|12.84|4.63|5.28|3.24|4.01|
|coordination-inbox|0.28|0.31|0.57|0.19|0.23|0.15|0.14|

`assessments.jsonl` grew from ~68.9 MB after the 2026-12-09 compaction to 107.63 MiB in the copy;
683 records dated 2026-12-10 add 48.3 MB — about 71 KB per record. This is why the cold load and
`structuredClone` cost keep rising even though there are only 1,042 distinct job ids for 1,822 lines.

### What dominates `assessments.jsonl` by bytes

|Category|MiB|Share|
|---|---:|---:|
|`steps.evidence` (all 1,822 records)|91.76|85.3%|
|`steps.local`|4.93|4.6%|
|`steps.interpretation`|2.75|2.6%|
|`steps.reviewGate`|2.32|2.2%|
|other steps (`qualityGate`, `jev`, `dispatch`, `completion`, `ack`)|1.90|1.8%|
|remainder of records (ids, task, metadata)|4.37|4.1%|

All records are job records (no `credit-clear` records); 1,822 lines hold 1,042 unique ids, i.e. the
journal is dominated by rewrites of the same jobs, each rewrite carrying the full evidence payload.

### What dominates `coordination.jsonl` by bytes

|Event type|MiB|Share|
|---|---:|---:|
|`evidence.received`|55.77|42.6%|
|`assessment.local.checked`|32.46|24.8%|
|`supervision.report`|12.45|9.5%|
|`hermes.acknowledged`|9.84|7.5%|
|`jev.check.requested`|4.98|3.8%|
|`jev.check.completed`|2.83|2.2%|
|`evidence.requested`|2.15|1.6%|
|`dispatch.acknowledged`|1.75|1.3%|

`coordination-inbox.jsonl` is 97% `supervision.report` (12.45 of 12.82 MiB).

## 6. Ranked recommendations (do not implement here)

1. **Incremental tail reader for coordination events** — `src/coordination.mjs:121-137` (`readLines`)
   and `:214-238` (`readCoordination`); reuse the pattern from `src/assessment.mjs:438-495` (4 KB
   fingerprint, byte-offset cache, trailing-line buffer). Parse only new bytes and keep a bounded
   in-memory ring of the last ≤2,000 events; apply event-type/project filters before JSON parsing
   where possible. Apply the same helper to `readCoordinationInbox` (`:808-817`). Expected saving:
   ~5-7 s of main-thread/worker CPU and ~1 GB RSS per full replay; removes the 4.8 s stall from the
   1 s live poll. **Acceptance:** on this 131 MiB copy, cold read ≤500 ms and warm/no-growth read
   ≤50 ms for `limit=1000`; event-loop stall <100 ms per poll; RSS <150 MB; a test compares the last
   1,000 events against a full replay byte-for-byte (ids, order, fields).
2. **Take coordination collection off the HTTP loop and cache before reading** —
   `src/server.mjs:343-358` (`collectCoordinationLive`) and `:428-435` (`liveFeed`). Publish one
   derived snapshot from the supervisor worker (already running at `:444-457`), or at minimum move
   the `:347` cache check ahead of `readCoordination` using `{size, mtimeMs}`/tail id, and derive all
   projects in one pass instead of one `deriveCoordination` call per project. Expected saving: the
   remaining 1 Hz × 7.2 s event-loop block on the dashboard itself. **Acceptance:** with an unchanged
   log for 60 s, zero `readCoordination` calls from the HTTP thread (assert via a counter/test), feed
   snapshots still change when the log grows, and `/api/live/state` stall <100 ms under the same load.
3. **Stop cloning every assessment job for read-only consumers** — `src/assessment.mjs:520` (`list`)
   clones 1,042 jobs (~103 KB each) with `structuredClone`; it is called from five sites in
   `assessor.tick()` (`:2235,2394,2588,2613,2676`) every 30 s and by `/api/assessments`. Add a
   `summarize()`/`forPoll()` projection returning only the fields actually read (`id`, `taskId`,
   `project`, `revision`, `state`, `updatedAt`, `requires`, `summary`, step names — see
   `src/server.mjs:462-463`) without cloning nested steps; keep `list()` for mutation paths. Expected
   saving: ~1.4 s stall and ~50% of warm assessment CPU per load/tick. **Acceptance:** with this copy,
   `/api/assessments` summary build <100 ms and <10 MB additional RSS; a test asserts the summary
   fields match `list()` for every job.
4. **Cap evidence payloads at write time** — `src/assessment.mjs:1456` `runJob`, evidence stage
   `:1554-1571`, stores full `gathered.records/catalog/rankings` (91.76 MiB of 107.63 MiB), and
   `src/coordination.mjs:172` (`normalizeCoordinationEvent` `data`) stores full `evidence.received`
   blobs (55.77 MiB of 131 MiB). Persist a compact digest (per-source status/metric subset, hash of
   the full payload, candidate ids) plus a pointer to the existing `jev-payloads.jsonl` artifact.
   Expected saving: removes the growth driver behind recommendations 1 and 3; 12-10's 48.3 MB/day
   assessment append rate should fall below 5 MB/day. **Acceptance:** new assessment records average
   <10 KB, coordination `evidence.received` events average <2 KB, and the lane-selection decision is
   unchanged (test the same task with full vs digested evidence).
5. **Coalesce scans** — `src/server.mjs:174-190` (15 s `state()` TTL), `:1923` (60 s registry tick),
   `:123-137` (projects audit). `scanAllAsync` is only 17% process CPU but takes 2.7 s wall per run
   and spawns up to four children (`src/scan.mjs:681-718`). Reuse the same scan for the registry tick
   and state refresh, and raise the idle TTL to 60 s. Expected saving: ~3 scans/min → ~1 scan/min,
   ~0.5 s CPU/min and fewer child-process bursts. **Acceptance:** instrument scan count over 5 idle
   minutes (≤5), and verify `/api/state` freshness still meets the UI's 15 s expectation on active use.

No profile files were added to the repository; they remain under `/tmp/a2m-stall/profiles/`.
