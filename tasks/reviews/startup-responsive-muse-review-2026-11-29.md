# Independent review: codex startup-responsive (553010c vs bac6d5a)

- Reviewer: muse (Muse Spark, `muse-spark-1.3`), independent session, read-only except these two report files.
- Scope: `git diff bac6d5a 553010c` — 4 files, 183+/56-: `src/server.mjs`, `src/scan.mjs`,
  `src/audit-schedule.mjs`, `test/scan-async.test.mjs`. No implementation files touched by this review.
- Brief: [tasks/agent-codex-startup-responsive.md](/home/orca/projects/.worktrees/agent2mind/agent-muse-review-startup-responsive/tasks/agent-codex-startup-responsive.md)
- Verdict: **accept** (no blocking findings).

## What the change does

1. `src/scan.mjs` — `collectProjects`/`collectAgents` become `projectEntries`/`agentEntries` generators
   yielding identical objects; `scanProjects()` spreads and sorts with the same `byDispatches`
   comparator, so output order and fields are unchanged. New `scanProjectInventory()` collects the
   same project objects with an event-loop yield between projects; `scanAllAsync()` uses it and
   yields between agents.
2. `src/audit-schedule.mjs` — the scheduled tick's default scan drops the full `scanAllAsync`
   (child-process probes) for `{ home, projects: await scanProjectInventory() }`.
   `runFleetAudit` itself only needs `scan.home` (line 47: `scan?.home ?? P.HOME`) plus each
   `project.dir` / `project.fleet.lanes` (line 218-219 filter, line 45 re-reads fleet from disk),
   all still present — including `home: P.HOME`. Branch was already `null` on this path
   (old default passed `() => null` too), so no behavior change.
3. `src/audit-schedule.mjs` — `post()` passes the raw input to `recordCoordination` instead of a
   pre-normalized event. Old path minted a `corr-*` id in the first normalize, then the recorder
   saw `input.correlationId` set and replayed the log files looking for an anchor handoff
   (synchronous fs reads on the tick path). New path skips that replay; the recorder mints the
   same fresh id in its single normalize. `at` is unchanged (it comes from `input.at`, present in
   both versions). Disabled-coordination behavior is unchanged (fallback normalize still feeds the
   inbox). One event object is appended once — no duplicate.
4. `src/server.mjs` (98 lines) — moved off the request/startup path, no route behavior change:
   - coordination + assessment supervisor startup moved into a `worker_threads` worker with lazy
     `import()`; `/api/assessments` serves the identical row mapping via a message round-trip.
   - OpenRouter `refreshModels`/`refreshCredits` moved from top-level `await` (blocked module
     evaluation, i.e. the T13e ~1 s first request) into `refreshOpenRouterOnStartup()`, called
     after `server.listen` accepts connections.
   - `NODE_TEST_CONTEXT`/`NODE_ENV==='test'` folded into one `TEST_SERVER` const; I checked every
     use — the gate conditions are logically equivalent to the old double condition.
5. `test/scan-async.test.mjs` — `expectResponsive` allows one scheduling outlier then requires
   < 200 ms, but the test keeps its teeth: it waits until the cold scan / OpenRouter refresh is
   provably still pending before measuring, asserts `completed === 0` (cheap routes answered
   while the refresh was in flight), asserts both refresh requests arrived and share one scan,
   and asserts no mocked probe ever ran synchronously (`sync:` prefix check). A consistently
   blocked loop still fails both attempts.

## Karpathy check (AGENTS.md rule 10)

Surgical: every hunk traces to the brief (event-loop yields, off-path supervisors, deferred
OpenRouter refresh, cheaper audit scan, test hardening). No new dependencies, no route changes,
no speculative abstraction. The one cosmetic refactor (collect → generator) preserves the exact
output contract.

## Verification (observed, this session, worktree at 553010c)

- `node --check` on `src/server.mjs`, `src/scan.mjs`, `src/audit-schedule.mjs`: all pass.
- `npm test`: **1342 pass / 0 fail**, twice — once standalone, once as the parallel load below.
- `node --test test/scan-async.test.mjs` 5 consecutive runs **while a full `npm test` ran in
  parallel**: 6/6, 6/6, 6/6, 6/6, 6/6 (0 fail). Parallel full run: 1342 pass / 0 fail.

## Findings

### N1 (note) — supervisor-worker death degrades /api/assessments to 500, not stale data
File: [src/server.mjs](/home/orca/projects/.worktrees/agent2mind/agent-muse-review-startup-responsive/src/server.mjs) line 514.
Scenario: if the dashboard-supervisor worker ever exits, `fail()` rejects the pending request
and the outer handler catch (line ~1554) returns a 500 JSON for `/api/assessments`, whereas the
old in-process supervisor could not fail this way. Degradation is fail-loud, not fail-silent,
and the happy-path shape is byte-identical — acceptable, no action required.

### N2 (note) — 2.5 s audit warm-up tick kept as-is
File: [src/audit-schedule.mjs](/home/orca/projects/.worktrees/agent2mind/agent-muse-review-startup-responsive/src/audit-schedule.mjs) line 258.
Scenario: on a fresh state dir the first tick (still +2.5 s, the brief's "may move later" was
optional and not taken) runs a full due audit with synchronous per-project reads. The tick-time
scan itself is now cheap and yielding, and the T13e first-request cost (OpenRouter top-level
await) is gone, so this is acceptable — recorded only so a future slow-first-tick report knows
where to look.

## Checks performed

- Read the brief and the full `git diff bac6d5a 553010c` plus surrounding code
  (`coordination.mjs` normalize/record, `audit-schedule.mjs` `runFleetAudit`/`scheduleTick`,
  `server.mjs` supervisor wiring and handler catch).
- All five lead-note checks: yields preserve order/fields; audit-schedule still supplies
  `scan.home` + `fleet.lanes`; inbox event keeps project/severity/detail with a fresh id and no
  duplicate; server.mjs moves catalogued above with no route change; test still fails a blocked
  loop.
- Brief "How to verify": `node --check` x3, 5x `scan-async` under parallel `npm test`,
  full `npm test` — counts above.

## Not verified

- Real 7417 dashboard first-request latency after a restart (constraints forbid servers on
  7317/7417; relied on the test harness and code-path reasoning).
- `gate-push` re-run (lead recorded accept; not re-run in this review).
- Supervisor worker behavior under the production service manager (tests cover the
  `A2M_ASSESSMENTS=off` test path, not a worker crash; N1 covers the failure mode by reading).
