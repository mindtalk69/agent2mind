# Independent review — startup-responsive (codex)

**Verdict: ACCEPT** — no blocking findings; three non-blocking notes.

- Base `bac6d5a`, head `553010c` (`agent(codex): agent/codex/startup-responsive`).
- Diff: 4 files, +183/−56, all inside the brief's `Files:` allowlist
  (`src/server.mjs`, `src/scan.mjs`, `src/audit-schedule.mjs`, `test/scan-async.test.mjs`); no
  dependency, config, secret or doc change.
- The result has three parts: (a) keep boot off the request path (`refreshOpenRouterOnStartup()`
  after `listen`; coordination + assessment supervisors moved to one worker; `assessment.mjs` no
  longer loaded in the main thread), (b) chunk the scan (`scanProjectInventory()` / `agentEntries()`
  yield per project/agent), (c) make the cold-scan test release-driven and retry-once.

## Findings

### N1 (note) — the new supervisor-worker path is outside the automated suite

`src/server.mjs:433` — every test that spawns `src/server.mjs` sets `A2M_ASSESSMENTS=off` and
`NODE_ENV=test`, so `startDashboardSupervisors()` returns `null` before the worker is created. The
98-line server change therefore has no test coverage. Concrete scenario: a future edit that breaks
the eval worker (references a module-scope binding that is not in the worker, or changes the
`{id,value,error}` message shape) leaves `npm test` green while `/api/assessments` returns 500 for
the life of the dashboard, because the route now awaits the worker
(`src/server.mjs:514`). I exercised the production path manually (ephemeral port, temp state,
assessments on and off): `/api/assessments` returned 200 with `enabled:true`, a real assessment tick
ran in the worker (`supervisor.last` non-null after 6 s), and the disabled env returned 200
`enabled:false`; stderr stayed empty. No defect today — but a regression here would be silent. A
follow-up test (spawn the server with assessments on in `test/scan-async.test.mjs`) would close it.

### N2 (note) — the first `/api/state` can now carry the previous OpenRouter cache

`src/server.mjs:1578` — the refresh moved from a top-level `await` before `server.listen` into the
listen callback. Concrete scenario: restart with a valid key and a slow/absent network; `listen`
fires immediately, `state()` builds, and `OR.modelsCache()` / `OR.creditsCache()` read the persisted
`data/openrouter-*.json` before the background refresh has written the new files. The first snapshot
can show `stale:true` models, or `credits.error:'not refreshed yet'` when no cache file exists,
where base guaranteed a just-refreshed cache before the first request. Route schema, auth and logic
are unchanged; the persisted cache is the intended fallback and the next `state()` rebuild (within
15 s) picks up the fresh file. Non-blocking, but the data-freshness trade is not called out in the
branch.

### N3 (note) — retry-once tolerates one event-loop stall the old assertion caught

`test/scan-async.test.mjs:140` — `expectResponsive()` succeeds on the second attempt when the first
is ≥200 ms, so a single synchronous burst that ends before the retry (e.g. a one-off 300 ms parse
that is not a mocked sync child process) now passes. The test still fails a hard block: the release
files are written only after the measurement, so a server blocked on the cold scan never answers and
the 15 s `AbortSignal` fires, and a synchronous fallback still trips the `sync:` marker assertion at
`:251`. This is the brief's explicit "retry the timing once" allowance, not a raised budget; recorded
so the weaker bound is not mistaken for the old one-shot 200 ms assertion.

## Lead checks

| # | Check | Result |
|---|---|---|
| 1 | yields keep output identical (order by dispatches, same fields) | **pass** |
| 2 | audit still gets `scan.home` and project `fleet.lanes` | **pass** |
| 3 | `recordCoordination` inbox event: project/severity/detail, fresh correlation, no duplicate | **pass** |
| 4 | `server.mjs`: what left the request path; no route behaviour change | **pass** |
| 5 | test change keeps its purpose (a blocked loop still fails it) | **pass** |

**(1) Output identity.** On this host `scanAll()` and `scanAllAsync()` produce identical objects
(ignoring `generatedAt`): 16 projects, 13 agents, `deepEqual` true. `scanProjects()` and
`scanProjectInventory()` are identical ignoring `branch` (inventory's `branch` is `null`; the audit
never read it), and both are sorted by `dispatches` descending (`src/scan.mjs:386,389,400`). The
per-agent order and every field are unchanged (`agentEntries` yields the same object literal the old
`collectAgents` mapped). The existing test `test/scan-async.test.mjs:46` also deep-equals sync vs
async.

**(2) Audit inputs.** `runScheduledTick` reads only `scan.projects[i].name/.dir/.fleet.lanes`
(`src/audit-schedule.mjs:216-221`) and `runFleetAudit` reads only `scan?.home`
(`src/audit-schedule.mjs:47`); the wrapper supplies `home: P.HOME`
(`src/audit-schedule.mjs:159`) and `projectEntries` already yields `fleet`, `dir`, `name`
(`src/scan.mjs:421-447`). The dropped `scanAllAsync` extras (`orca`, `agents`, `coordinators`,
`excluded`, per-project git branch) were never read by the audit, so removing them is safe and drops
a per-project git child and the model listings from the audit tick. I ran a real
`runFleetAudit({ projectRoot, scan: { home: P.HOME, projects: await scanProjectInventory() } })`:
`ok:true`, 5 lanes, 0 stale, 0 not routable.

**(3) Inbox event.** `post()` now passes raw input with `at` and lets `recordCoordination` normalize
and mint `corr-…`; the recorder returns the event, and the fallback normalizes only if recording is
disabled/threw (`src/audit-schedule.mjs:170-177`). A fixture run produced exactly one
`supervision.report` in the inbox and one in the private log with the same id, with
`project`, `severity`, `detail`, `data.summary`, and a unique fresh `correlationId`; no duplicate.
`test/audit-schedule.test.mjs` asserts inbox ids equal log ids and posts each audit/credit notice
only once. The change also removes the redundant log replay: the old code passed a pre-normalized
event that already carried a *fresh* `correlationId`, so `recordCoordination` re-read both logs to
look for a matching handoff; the new input has no correlation id and skips that read. The emitted
event is identical.

**(4) What left the path / routes.** Moved off the boot/request loop: the coordination supervisor
(start, 2.5 s warmup, 30 s ticks), the assessment supervisor (start, 4 s warmup, store reads) and
`/api/assessments`'s `store.list()` snapshot (`src/server.mjs:404-469,513-514`); the OpenRouter
models+credits refresh (from a pre-`listen` await to the listen callback, `:1578`); and the
per-project / per-agent synchronous bursts (setImmediate yields, `src/scan.mjs:398,612`). The audit
tick also uses the lighter inventory and skips the coordination-log replay. Route conditions are
byte-identical in count (64 route conditions in both revisions), and the only route body changed is
`/api/assessments`: I checked a live enabled response (200, `{ok,enabled:true,store,supervisor,
assessments}`) and a live disabled response (200, `{ok,enabled:false,assessments:[]}`), matching the
old contract. No other route body or auth path changed.

**(5) Test purpose.** I ran the head test file against a `git archive bac6d5a` source tree (head test,
base code): 5 pass / 1 fail — the responsiveness test times out waiting for "the cold scan and
OpenRouter refresh" because base awaits the refresh before `listen`. So the new test fails on base
and passes on head; the release-file synchronization guarantees the slow scan is still pending when
the route is measured, and a synchronous fallback leaves a `sync:` marker that fails the final
assertion.

## Brief acceptance criteria

| Criterion | Result |
|---|---|
| Report with before/after numbers (event-loop max during cold scan; first `/api/roles` after boot) | **not present in the branch/commit** (the commit message repeats the brief). Reviewer spot check: isolated `scanAllAsync()` on this host — head max event-loop delay 25.9 ms, p99 14.2 ms, 16 projects/13 agents; an extracted base tree measured 12.0 ms max for the same isolated scan. Both are far inside the 200 ms budget; the boot block was the pre-`listen` OpenRouter await and the supervisor ticks, which the route test covers. |
| `node --test test/scan-async.test.mjs` 5 runs green while another `npm test` runs in parallel | **pass** — 5/5 runs, 6 pass / 0 fail each, launched while a full `npm test` ran (that run exited 0). A separate foreground full run: 1342 tests, 1342 pass, 0 fail, 0 skipped, 0 cancelled (~19.2 s). |
| `npm test` green; `node --check` on changed files | **pass** — `node --check` on `src/server.mjs`, `src/scan.mjs`, `src/audit-schedule.mjs`; full suite above; `git diff --check` clean. |

## Karpathy / AGENTS rule 10 audit

| Rule | Assessment |
|---|---|
| Think before coding | The code comments explain the yield points, the worker hand-off and the recorder replay; the branch has no written before/after report (criterion above), so the investigation narrative is unverified. |
| Simplicity first | No new dependency; the worker is the smallest way to keep the supervisor replays off the HTTP loop without merely delaying the same block. It does add a second eval-string/IPC channel, and that is the untested area (N1). |
| Surgical changes | Exactly the four allowlisted files; no adjacent cleanup; the `collectProjects`/`collectAgents`→generator renames are required for the yields; the `TEST_SERVER` dedupe is a one-line reuse. |
| Goal-driven verification | The head responsiveness test fails on base source (5 pass / 1 fail) and passes on head; 5/5 under load; full suite green. |

## Checks run

```bash
node --check src/server.mjs && node --check src/scan.mjs && node --check src/audit-schedule.mjs   # pass
for i in 1 2 3 4 5; do node --test test/scan-async.test.mjs; done                                # 6 pass / 0 fail each
npm test                                                                                          # 1342 pass / 0 fail
node --test test/startup-responsive.test.mjs                                                      # 6 pass / 0 fail
git diff --check bac6d5a 553010c                                                                  # clean
git archive bac6d5a | tar -x -C /tmp/...; node --test test/scan-async.test.mjs                     # 5 pass / 1 fail (base)
```

Also: real-host sync/async `deepEqual`; real `runFleetAudit` with inventory (`ok:true`, 5 lanes);
live `/api/assessments` on an ephemeral port with a temp state/home (assessments on and off, one
real warm tick, empty stderr); inbox fixture (1 inbox / 1 log, same id, fresh correlation);
`monitorEventLoopDelay` around `scanAllAsync` (above); route-condition diff (64 = 64). No servers on
7317/7417 were started and the openrouter/agy/project data used was local/mocked.

## Unverified

- Codex's own before/after event-loop/boot numbers: no implementation report exists in the branch
  or commit, so only the lead's counts and my spot measurements are available.
- The live systemd/7317/7417 instance and a real OpenRouter network refresh (out of bounds here;
  OpenRouter was stubbed or keyless, and all servers ran on ephemeral ports with temp state).
- Long-run flake rate beyond five loaded runs, and behaviour of the assessment worker with real
  queued assessment jobs or an external JEV/modelgrep lookup (the store was empty; only a warm tick
  was observed).
- N2's exact first-snapshot freshness window on a slow network (reasoned from the code, not measured
  with a live key).

**Verdict: accept.**
