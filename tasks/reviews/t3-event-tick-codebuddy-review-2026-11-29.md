# Independent review — t3-event-tick (codex result)

- **Task:** T3 event-driven assessment supervisor (brief `tasks/agent-codex-t3-event-tick.md`)
- **Reviewer:** codebuddy/hy3
- **Base:** `c481399` · **Head:** `8303f60` (`agent/codex/t3-event-tick`)
- **Verdict: ACCEPT** (no blocking findings; two should-fix, two notes)

## Scope and method

Read-only review. Inspected `git diff c481399 8303f60` in full plus the surrounding code
(`src/completion.mjs:33-45` for the `readRunStatus` lookup, `src/assessment.mjs:158-270` for the
store, `src/server.mjs:402-469` for the supervisor worker). Ran the brief's verification commands,
`npm test`, and four standalone probes against the head code in `/tmp` (no implementation file
touched, no servers started, no network). Followed `.agents/skills/karpathy-guidelines/SKILL.md`
and AGENTS.md rule 10.

`git diff --name-status`: `M src/assessment.mjs`, `A test/assessment-supervisor-events.test.mjs`
— exactly the brief's Files allowlist. `git diff --check` clean. The new test file contains no
server spawn, no network call, and no `A2M_FLEET_AUDIT` dependence.

## Checks performed (real output)

| Check | Result |
|---|---|
| `node --check src/assessment.mjs` | OK |
| `node --test test/assessment-supervisor-events.test.mjs` | 9 tests, 9 pass, 0 fail (~0.28 s) |
| `npm test` | 1..1405, tests 1405, pass 1405, fail 0, cancelled 0, skipped 0, todo 0 (~54.7 s) |
| `git diff --check c481399 8303f60` | clean |
| Brief's red/green acceptance demo (my own temp-store run) | warm tick at +4001 ms; append of an external job line at +5002 ms woke a tick at +5253 ms (**251 ms**, well under 30 s); total ticks after 2.3 s post-append = 2, i.e. no self-loop |

The brief's acceptance criterion asked for a timestamped demonstration report. No such report
artifact was committed in `8303f60` (the commit contains only the two code/test files); I ran the
demonstration myself with a fake assessor and real `fs.watch` and recorded the timings above.

## Findings

### B1 (should-fix) — late watcher event for an external append is swallowed by the end-of-tick version snapshot

`src/assessment.mjs:1443` snapshots `storeVersionAfterTick` from the file's *current* state after
`a.tick()` returns; `src/assessment.mjs:1407` then ignores any event whose current version equals
that snapshot. If an external append lands **during** a tick and no later write changes the file,
the snapshot already contains the append, so the delayed notification for that append is
indistinguishable from the tick's own write and is dropped.

Concrete scenario (probe `/tmp/probe-supervisor2.mjs`, reproduced twice): store file pre-seeded;
tick 1 appends a line standing in for an external `hermes submit` while the tick runs; the watcher
event is delivered **after** `await sup.kick()` (i.e. after the snapshot). Result: `calls=1` after
the event and a 400 ms wait — the external job is not processed until the 30 s interval fires.
The fake-assessor variant where the append happens after the tick returns wakes correctly
(`calls=2`), so the loss is specific to the append-during-tick/late-event ordering.

Impact: a submission can still idle up to 30 s, which is the latency the brief exists to remove.
The interval fallback bounds the damage, so this is should-fix rather than blocking. A robust fix
would snapshot the version *before* `a.tick()` and track versions the tick itself wrote, so a late
event for a version the tick did not write is never discarded.

### B2 (should-fix) — `storeFollowUpQueued` suppresses genuine external events during the follow-up tick

`src/assessment.mjs:1410` returns early whenever `storeFollowUpQueued` is set, but that flag is
reset only once per `tick()` invocation at `src/assessment.mjs:1435` — outside the `do…while`
loop at :1437-1448. The "follow-up" iteration of the same invocation therefore cannot queue
another tick, even when the change is external rather than a delayed notification of the
supervisor's own write.

Concrete scenario (probe `/tmp/probe-followup.mjs`): tick 1 writes to the store and its watcher
event arrives during the tick → `storeFollowUpQueued = true`, `pending = true` → a follow-up tick 2
starts. During tick 2 an external submit appends `{"id":"EXTERNAL-submit"}` and its watcher event
fires (sequence: `tick-1 > tick-2 > external-append > external-event-fired`). Result: no tick 3;
the external job waits for the interval. In the real assessor a later `store.list()` inside tick 2
often picks the append up, so the loss occurs when the append lands after the tick's last store
read — narrow but real, and it is exactly the case the lead note asked to confirm.

Impact: same as B1 (lost latency goal, fallback still works) → should-fix, not blocking. Resetting
the guard per loop iteration while keeping a separate "own-write versions" set would bound the
self-loop without muting external events.

### N1 (note) — `filename === null` disables wake-ups on platforms that do not report the filename

`src/assessment.mjs:1395-1397` calls `onChange()` only when `filename === name`. Linux inotify
reports the filename for a non-recursive directory watch, which is the target platform and is what
the probes exercised. On platforms/backends where `fs.watch` on a directory yields a null filename,
no event ever triggers a tick and the code silently degrades to the 30 s interval with no error or
`status()` signal. Suggested low-cost mitigation: when `filename == null`, call `onChange()` and
let the version check at :1407 dedupe.

### N2 (note) — worktree lookup re-implements `readRunStatus`'s git call instead of reusing it

The brief asked to "reuse whatever path helper `deps.readRunStatus` uses; find it, do not re-derive
differently". `readRunStatus` (`src/completion.mjs:33-45`) has no exported path helper: it runs
`git -C <root> worktree list --porcelain -z` inline. `dispatchedWorktreeDirs`
(`src/assessment.mjs:1346-1358`) duplicates that exact command, timeout (5000 ms) and buffer
(1 MiB), and its comment states the intent. This is a faithful match for the current code and
respects the brief's Files allowlist (changing `completion.mjs` would be out of scope), but the two
lookups can drift if `readRunStatus` is later changed. No behavioral defect found.

## Lead notes addressed

1. **Self-trigger loop.** Bounded. `storeVersionAfterTick` (:1443) drops delayed notifications for
   the exact file version left by the tick, and `storeFollowUpQueued` (:1410) allows at most one
   follow-up per `tick()` invocation. Probe `/tmp/probe-loop.mjs` (a tick that writes and reports
   its own write on *every* iteration) ends with `DONE, calls=2` — no loop. Real-watch demo: one
   warm tick that writes produced exactly one tick in 5 s, and an external append later produced
   exactly one more. The existing test `store writes reported within a tick cannot keep re-queuing
   it` pins the two-tick bound. (B2 is the flip side: the same guard mutes external events.)
2. **Lost wake-ups.** The main case is confirmed working: on a real `fs.watch`, an append whose
   event arrives before the snapshot has a different size/mtimeNs from `storeVersionAfterTick` and
   wakes the supervisor in ~251 ms; the committed test `notifications for the tick’s writes are
   ignored and a later append wakes it` passes. B1 and B2 are two orderings where the event *is*
   swallowed (version snapshot already includes the append; guard already set during the follow-up
   tick). Both are should-fix, neither blocks acceptance because `setInterval` at :1453 remains.
3. **`git worktree list` cost / timeout / thread.** `dispatchedWorktreeDirs` groups jobs by
   `task.projectRoot` into a `Map` (:1337-1344) and runs at most one git process per distinct root
   per tick, in parallel via `Promise.all` (:1346). `timeout: 5000`, `maxBuffer: 1 MiB` (:1350);
   failures are swallowed (:1358) and the `refreshWorktreeWatchers` await is itself wrapped in
   `try/catch` (:1446). `tick` runs inside the supervisor worker thread created at
   `src/server.mjs:434-440`, not the HTTP loop (`runDashboardSupervisors` at :404-428), so a slow
   git lookup does not block dashboard requests. With many dispatched jobs the cost scales with
   distinct project roots, not with job count. Acceptable; no finding.
4. **Watcher lifecycle / error fallback / persistence.** `stop()` closes the store watcher and all
   worktree watchers, clears the map and the debounce timer (:1457-1467); `refreshWorktreeWatchers`
   closes watchers for jobs no longer `dispatched` (:1419-1423); sync watch failures return `null`
   and async `error` closes the watcher and clears its registry entry (:1398, :1414, :1426), so
   the next tick retries and the interval keeps ticking. All are passed `{ recursive: false,
   persistent: false }` (:1395). The committed tests for these paths pass; probe with injected
   `EMFILE` and async `error` confirmed interval fallback. No finding.
5. **Null filename.** Documented as N1.
6. **Gate-push escalation on the new test file.** Treated as a known false positive per the lead
   note; not raised as a finding.

## Karpathy guidelines (AGENTS.md rule 10)

- *Think before coding:* the helper set is purpose-built for the four required behaviors; no
  speculative options beyond the brief's `watch`/`debounceMs` test seams.
- *Simplicity first:* no new dependency, no new abstraction layer; the version string packs
  dev/ino/size/mtimeNs in one place. The `storeFollowUpQueued` + version combination is the minimum
  loop guard, though B1/B2 show it is not fully sufficient.
- *Surgical changes:* only the two brief-listed files changed; `tick()`'s assessor logic, the store
  format and `src/server.mjs` are untouched.
- *Goal-driven execution:* nine focused tests cover the brief's six required scenarios and pass;
  full suite green; the latency criterion was demonstrated at 251 ms.

## Unverified

- No live service or real dispatch: the demo used a fake assessor with real `fs.watch` and a temp
  store, so interaction between a full `a.tick()` (network evidence, JEV, dispatch) and the watcher
  events was not observed end-to-end.
- B1/B2 were reproduced with injected/fake watchers and synchronous event delivery; exact inotify
  delivery latency on the production host under load was not measured.
- No multi-process stress test of concurrent external appenders against the same store file.
- Platforms other than Linux (null-filename behavior in N1) were not executed.
- No second independent reviewer verdict was available at review time; gate-push/JEV and external
  network were out of scope by constraint.

## Verdict rationale

The diff is in scope, syntactically clean, fully tested (9/9 focused, 1405/1405 full), and the
core latency goal is demonstrably met (251 ms). The self-trigger loop is correctly bounded and
watcher lifecycle/error handling satisfy the brief. The two should-fix findings are timing-dependent
lost-wake-up races with the 30 s interval as a fallback, not failures of the main path; the two
notes are portability/maintainability observations. No blocking finding → **accept**.
