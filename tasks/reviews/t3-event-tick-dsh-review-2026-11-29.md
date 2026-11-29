# Independent review: T3 event-driven assessment supervisor (codex `8303f60` vs base `c481399`)

- **Reviewer:** `dsh/deepseek-flash`
- **Task:** `t3-event-tick` — brief `tasks/agent-codex-t3-event-tick.md` (committed on `main` at base `c481399`)
- **Base:** `c481399` (`tasks: briefs for T3 (event tick), T4 (plan intake), T2/T8/T11b follow-ups - all codex (JEV escalated dsh/copilot)`)
- **Head:** `8303f60` (`agent(codex): agent/codex/t3-event-tick`, one commit on top of base)
- **Verdict:** **ACCEPT** — no blocking findings. The brief's six items are implemented, the fallback interval is preserved, `stop()` closes every watcher, and all tests pass (new file `9/9`; all assessment tests `103/103`; full `npm test` `1405/1405`). One should-fix records a residual lost-wake-up race (S1), and two notes record the null-filename platform gap (N1) and the re-derived worktree lookup that bypasses the assessor's injected `exec` (N2). None of these loses data or breaks a test; the 30 s interval still picks up a missed event.
- Read-only review. Only the two report files were written; no implementation file was modified, no server was started on 7317/7417, and no external network was used. All probes used the local checkout and throw-away temp directories that were removed.

## Context

`startAssessmentSupervisor` previously ticked only on `setInterval(intervalMs)` (30 s) plus a 4 s warm-up, with a `running`/`pending` queued re-tick. The brief asks for event triggers — the assessment store directory and each dispatched job's worktree — while keeping the interval as the fallback. The feature is the R6 latency fix: a new submission or a finished worker should be seen in roughly the 250 ms debounce, not up to 30 s later.

## Diff and scope

- `git diff --stat c481399 8303f60` = **2 files, +303/−4**: `src/assessment.mjs` (+117/−4) and `test/assessment-supervisor-events.test.mjs` (+186/−0). `git diff --name-status` returns exactly those two; both are in the brief's `Files:` allowlist.
- No `package.json`/lockfile change, no new dependency, no secret, no `src/server.mjs` change, no change to the assessor's `tick()` itself. `git diff --check` is clean.
- The diff adds two private helpers next to the supervisor — `dispatchedWorktreeDirs` (`src/assessment.mjs:1336-1361`) and `watchedFileVersion` (`:1363-1369`) — and rewrites `startAssessmentSupervisor` (`:1371-1471`). That matches the brief's scope: "only inside `startAssessmentSupervisor` plus small private helpers next to it".
- One commit (`8303f60`) sits on `c481399`; no other commit or file is involved.

## Brief item verification

| Brief item | Result | Evidence |
|---|---|---|
| 1. Store-directory `fs.watch`, kick on the store file name | **pass** | `refreshStoreWatcher` watches `path.dirname(storeFile)` and filters `path.basename(storeFile)` (`src/assessment.mjs:1402-1415`); the `jobs.jsonl.lock` name is ignored (`test/assessment-supervisor-events.test.mjs:48`). A real-`fs.watch` temp-store append ticked at **+354 ms** (append at +101 ms), well under 30 s. |
| 2. Per-worktree `fs.watch` for dispatched jobs; close when the job leaves | **pass, with N2** | `dispatchedWorktreeDirs` resolves each job's worktree through `git worktree list --porcelain -z` (so the usual `<root>/../.worktrees/...` layout and custom locations both work, matching `readRunStatus`'s lookup at `src/completion.mjs:32-43`); `refreshWorktreeWatchers` creates one watcher per directory and closes directories no longer present (`src/assessment.mjs:1416-1429`). The test creates a real git worktree at a path containing a space, observes `.agent-status`, and asserts the watcher is gone after the job enters `verifying` (`test/assessment-supervisor-events.test.mjs:136-156`). |
| 3. 250 ms debounce; one follow-up; no self-trigger loop | **pass** | `requestTick` is a trailing debounce (`src/assessment.mjs:1386-1392`); five events in a burst yield one tick (`test/...:60-71`); events during a tick yield one follow-up (`test/...:73-87`); a `storeFollowUpQueued` guard plus `storeVersionAfterTick` bounds self-writes (`:1405-1413`, `:1443`). Real-`fs.watch` probe: a tick that writes and waits for its own event ran exactly **2** ticks in 1.5 s and then stopped; no endless loop. |
| 4. Watcher errors swallowed; interval fallback; `stop()` closes; `status().watching`; `persistent:false` | **pass** | Sync `watch` throw returns `null` (`:1393-1401`); async `error` closes the watcher and calls `onError` (`:1398`); tests cover EMFILE setup (`test/...:158-164`) and async error (`:166-173`). `stop()` clears both timers and every store/worktree watcher (`:1457-1467`; test `:175-186`). `status()` adds `{ store, worktrees }` (`:1468`). `persistent:false` is passed at `:1395`. |
| 5. `watch` and `debounceMs` test options | **pass** | Destructured at `src/assessment.mjs:1371-1372`; the tests inject a fake `watch` and control the debounce. |
| 6. Tests for the six listed behaviours | **pass** | `node --test test/assessment-supervisor-events.test.mjs` = **9 tests, 9 pass, 0 fail**; on base with the same test file = **0 pass, 9 fail** (red check). |
| Acceptance "report a temp-store append under 30 s with timestamps" | **pass (reproduced by reviewer)** | The branch commit contains no written transcript, so I ran it myself: append at +101 ms, tick at **+354 ms**, `watching: {store:true, worktrees:0}`. |
| `node --check src/assessment.mjs`; `npm test` | **pass** | Syntax OK; `npm test` = **1..1405, tests 1405, pass 1405, fail 0, cancelled 0, skipped 0, todo 0** (~19.1 s, Node v22.23.3). All `test/assessment*.test.mjs` = **103 pass, 0 fail**. |

## Findings

### S1 (should-fix) — external store appends can still be lost for up to the 30 s interval

**File:** `src/assessment.mjs:1407` (version check), `:1410` (follow-up guard), `:1435` (guard reset), `:1443` (post-tick snapshot)

The implementation bounds self-writes by resetting `storeFollowUpQueued` only once per `tick()` invocation (`:1435`), not once per loop iteration. Once a tick's own store write has set the flag (`:1411`), the follow-up tick runs with the flag still `true`, so an external store event that arrives during that follow-up is discarded at `:1410`. A second, independent path can also lose the event: if an external append lands during a tick and its watcher event is delivered after the tick, `:1407` compares the current file version with `storeVersionAfterTick` — a snapshot taken at `:1443` that already includes that append — so the versions are equal and the event is ignored. In both cases the external submission is not seen until the 30 s interval, returning to the pre-T3 wait.

**Concrete scenario A (follow-up guard).** Tick 1 marks a job `dispatched` and therefore appends to the store; its own watcher event arrives while `running` is true, sets `storeFollowUpQueued = true` and queues the follow-up. Tick 2 starts. An external `hermes submit` / MCP append lands after tick 2's last relevant `store.list()` read (for example during a JEV call or the up-to-5 s `git worktree list` refresh). Its watcher event is dropped at `:1410`; `pending` is already `false` for that iteration. Tick 2 ends; `storeVersionAfterTick` at `:1443` already includes the external append, so a delayed event is also ignored at `:1407`; the next tick is the interval.

**Concrete scenario B (post-tick snapshot).** A clean tick (no own write) reads the store, then an external append lands during the rest of the tick; its watcher event is delivered after the tick ends. Because the snapshot at `:1443` was taken after the append, `:1407` treats the event as "the version the tick left" and ignores it. The append was not seen by that tick and no follow-up runs.

**Reproduced** with a fake `watch` and a temp store:

- Tick 1 self-writes and fires its own event; tick 2 reads `["self1"]`, then appends `external` and fires its event; delayed event after tick 2. Result: exactly **2 ticks**, reads `[tick1: [], tick2: ["self1"]]`; no tick ever read `external` (it would wait for the interval).
- Clean tick, append during the tick, event after the tick: **1 tick**.
- Clean tick, append during the tick, event delivered during the tick: **2 ticks** — this is the path that works, confirming the common case is not lost.

The new test `store writes reported within a tick cannot keep re-queuing it` (`test/assessment-supervisor-events.test.mjs:107-120`) exercises only self-writes; it does not cover an external append during the follow-up, which is why this residual is not red.

**Why this is should-fix, not blocking:** no store record is lost and the 30 s interval still picks the append up; the failure mode is latency, not correctness, and the brief explicitly keeps the interval as the fallback. It does mean R6's "no idle wait" target can still be missed for a submission that lands in this window. A fix needs to distinguish self-writes from external writes instead of suppressing every store event for the whole follow-up — for example, remember the store version(s) the tick itself wrote and only ignore those, or use the brief's short post-tick cooldown while allowing a later version to queue another bounded follow-up — plus a regression test for an external append during a follow-up.

### N1 (note) — a null `fs.watch` filename silently disables both event sources

**File:** `src/assessment.mjs:1396`

`watchFile`'s listener is `(_, filename) => { if (filename === name) onChange(); }`. Node's `fs.watch` listener may pass `filename === null` when the platform/filesystem does not report a name. `null` never equals the store basename or `.agent-status`, so both the store watcher and every worktree watcher stay silent and the feature degrades to the 30 s interval without an error. The brief only requires fallback on watcher errors; a missing filename is not an error. Linux, the deployment target, reports filenames, so there is no current impact. Treating `null` as a change (the listener can only be for this directory) or falling back to a stat comparison would make the event path work on such platforms. Probe: fake watcher `change(null)` → **0 ticks** in 400 ms.

### N2 (note) — the worktree lookup re-derives `readRunStatus` and bypasses the injected `exec`

**File:** `src/assessment.mjs:1349`

`dispatchedWorktreeDirs` copies `readRunStatus`'s `git worktree list --porcelain -z` call but uses the module-global `execAsync`, not the assessor's injected `exec`/`readRunStatus` (`createAssessor` passes `overrides.exec` to `readRunStatus` at `src/assessment.mjs:636`; the original lookup is `src/completion.mjs:32-43`). Behaviour matches today and correctly supports custom worktree locations, but a caller that injects `exec` for tests or sandboxing is bypassed, and a future change to `completion.mjs`'s porcelain parsing would not propagate. The brief says "reuse whatever path helper `deps.readRunStatus` uses; find it, do not re-derive differently"; this is a re-derivation, not a reuse. Grouping by project root keeps the cost at one git process per root per tick, which is the right shape. No production failure was observed; a shared exported helper or passing the assessor's exec would remove the duplication.

## Lead-note checks

1. **Self-trigger loop.** Traced and probed. A tick's own store write can only set `storeFollowUpQueued` once; the flag is reset at `:1435` and the do/while at `:1437-1448` runs at most one extra iteration from events within that invocation. Delayed events for the version left by the tick are ignored by `:1407`. Real-`fs.watch` probes: a tick that writes and waits for its event ran **2** ticks and stopped (1.5 s window); a tick that writes and returns before delivery ran **1**. No endless loop. The one follow-up is bounded; S1 is about what the follow-up does **not** see, not about looping.
2. **Lost wake-ups.** Confirmed the common case works: an external append during a tick with no own write sets `pending` and a follow-up runs (probe: **2 ticks**). The version comparison does not swallow it because the append changes size and the event is delivered while `running` is true. However, the two S1 paths do swallow it: (a) the follow-up guard drops any store event while `storeFollowUpQueued` is still true, and (b) an append whose event is delivered after the tick is compared against a snapshot that already includes it. Both reproduced.
3. **`git worktree list` per project root after every tick.** `dispatchedWorktreeDirs` groups jobs by `projectRoot` and collects branches per root, so the cost is **O(project roots with dispatched jobs)** `git` processes per tick, not O(jobs). Calls run in parallel through `Promise.all` with `timeout: 5000` and `maxBuffer: 1 MiB`; failure/timeout is caught per root and leaves the interval fallback (`:1346-1360`, `:1446`). The work runs inside the supervisor worker thread: `src/server.mjs:434-440` creates the `dashboard-supervisors` worker, and `src/server.mjs:413-419` starts the assessment supervisor inside it; the up-to-5 s refresh therefore delays the worker's tick, not the HTTP loop. With many roots the repeated subprocess cost is real but acceptable at the 30 s cadence; there is no caching, and the brief asks for a refresh after every tick.
4. **Watchers closed on stop and when a job leaves `dispatched`; error fallback; `persistent:false`.** Closed on stop at `src/assessment.mjs:1463-1466` (store and every worktree watcher); stale worktree watchers are closed at `:1419-1423`; the test asserts `watchers.size` goes `2 -> 0` and `watching.worktrees` goes `1 -> 0` (`test/...:154-155`, `:175-186`). Sync `watch` errors return `null`; async `'error'` closes and drops that source; the interval still ticks (`test/...:158-173`). `persistent:false` is passed at `:1395`. A store watcher that errors is recreated on the next tick (`refreshStoreWatcher` is called after every tick at `:1445`), so the gap is at most one interval.
5. **`fs.watch` filename null.** See N1: the listener ignores `null`, so the event path is silently disabled on a platform that does not report a filename; the interval remains. Linux reports names, so this is a portability note, not a current failure.
6. **`gate-push` scope escalation on the new test file is a known false positive.** Confirmed. `gate-push -C . tasks/agent-codex-t3-event-tick.md c481399 8303f60` returns `{"verdict":"escalate","failed":"scope","extra":"test/assessment-supervisor-events.test.mjs"}` because the brief's `Files:` bullet is `test/assessment-supervisor-events.test.mjs (new file)` and the gate compares the literal text. Removing only the ` (new file)` suffix in a throw-away copy makes stage 1 return `{"verdict":"dry-ok","mode":"questions","asked":"tests","files":["src/assessment.mjs","test/assessment-supervisor-events.test.mjs"]}`; the diff is exactly in scope. No model/network call was made.

## Checks performed

| Check | Command | Result |
|---|---|---|
| Diff, scope, whitespace | `git diff --stat/--numstat/--name-status/--check c481399 8303f60` | 2 files, +303/−4; exactly `src/assessment.mjs` and the new test; clean |
| Syntax | `node --check src/assessment.mjs && node --check test/assessment-supervisor-events.test.mjs` | pass |
| Brief test | `node --test test/assessment-supervisor-events.test.mjs` | **9 tests, 9 pass, 0 fail** (~0.4 s) |
| All assessment tests | `node --test test/assessment*.test.mjs` | **103 tests, 103 pass, 0 fail** (~5.2 s) |
| Full suite | `npm test` | **1..1405, 1405 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo**, exit 0 (~19.1 s) |
| Red check | `git archive c481399` + head test file, `node --test` | **0 pass, 9 fail** on base; **9 pass, 0 fail** on head |
| Real-`fs.watch` latency proof | temp store, append a job line, print timestamps | append +101 ms, **tick +354 ms**, 1 tick, `watching.store=true` |
| Self-trigger, real `fs.watch` | tick writes and waits 100 ms for its event | **2 ticks** then stopped (1.5 s); no loop |
| Self-trigger, tick returns before event | tick writes and returns immediately | **1 tick**; delayed event ignored |
| External append during clean tick | fake watch, append after the tick started | **2 ticks** (follow-up) — common case works |
| External append during follow-up (S1a) | fake watch, tick 1 self-write+event, tick 2 external append+event, delayed event | **2 ticks**, reads `[tick1: [], tick2: ["self1"]]`; `external` never read |
| External append, event after tick (S1b) | fake watch, append during tick, deliver event after `kick()` | **1 tick**; event ignored |
| Null filename (N1) | fake watch `change(null)` | **0 ticks** in 400 ms |
| `gate-push` | full command above; then a copy with ` (new file)` removed, `--dry` | full: `escalate scope extra ...` (known false positive); cleaned: `dry-ok`, files exactly the two |
| Worker-thread placement | read `src/server.mjs:413-440` | supervisor started inside `runDashboardSupervisors`, which runs in the `dashboard-supervisors` `Worker`; not the HTTP loop |
| Karpathy rule 10 (`AGENTS.md:50-55`) | diff review | surgical: two small helpers, no new dependency/abstraction, no unrelated refactor, only the brief's two files; tests are red on base and green on head |

## Areas not verified

- The worktree event path was exercised with the injected fake `watch` (the new test creates a real git worktree but still injects the watcher); I did not run a real `fs.watch` against a live `.agent-status` write. The store path was verified with real `fs.watch`.
- No multi-project/scale run of `dispatchedWorktreeDirs`: the "one git process per project root per tick" shape and the 5 s timeout/`catch` fallback were reviewed statically, not measured with many roots and dispatched jobs.
- The null-filename behaviour is code-level and fake-watch only; no non-Linux platform was available.
- The implementer's own timestamp report is not part of the branch commit; the brief's acceptance proof was reproduced independently (above), not checked against a committed transcript.
- No live server, dashboard, worker thread or real dispatch was started; the supervisor was exercised only through unit/probe harnesses. No concurrent multi-process append race beyond the deterministic fake-watch ordering above.
- A real JEV/network call was not involved (no external network); the S1 window was reasoned from the code and the up-to-5 s git refresh, not measured with a live JEV call.
