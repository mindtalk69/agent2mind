# Independent review R2: startup-blocking-fix2 (PRD T13b)

Date: 2026-11-28 · Base: `35e51f7` · Head: `f7a387a` · Branch under review: `agent/dsh/startup-blocking-fix2`
Type: review (read-only) · Reviewer: muse (`muse-spark-1.3`)
Brief: `tasks/agent-dsh-startup-blocking-fix2.md` (on main) · Original brief: `tasks/agent-dsh-startup-blocking.md`
Direction: `AGENTS.md` "Current direction", rule 10 (karpathy-guidelines). No implementation files were touched by this review.

**Verdict: accept.** Both fix2 items are genuinely closed, the full change (`91df8b8`..head, original + fix + fix2)
still satisfies the original brief, and everything the brief asks to verify passes here.

## Scope inspected

- `git diff 35e51f7 f7a387a` — the whole fix2: [src/agy.mjs](/home/orca/projects/.worktrees/agent2mind/agent-muse-review-startup-blocking-fix2/src/agy.mjs) (1 line),
  [src/scan.mjs](/home/orca/projects/.worktrees/agent2mind/agent-muse-review-startup-blocking-fix2/src/scan.mjs) (import + deleted duplicated list),
  [test/startup-responsive.test.mjs](/home/orca/projects/.worktrees/agent2mind/agent-muse-review-startup-blocking-fix2/test/startup-responsive.test.mjs) (stderr pipe + readiness barrier).
- `git diff 91df8b8 f7a387a` — full change for round-1 should-fix closure: [src/server.mjs](/home/orca/projects/.worktrees/agent2mind/agent-muse-review-startup-blocking-fix2/src/server.mjs) worker + timeout,
  [src/scan.mjs](/home/orca/projects/.worktrees/agent2mind/agent-muse-review-startup-blocking-fix2/src/scan.mjs) `agyModelsAsync` + `providerModelsFor`.
- Round-1 reviews: agy accept with should-fix S1 (exit-0 hang) + notes; muse accept with should-fix S1
  (async agy failure must return fallback, never `spawnSync`) and note N1 (worker needs timeout + terminate).

## Fix2 item 1 (brief Blocking): test race — closed, real cause identified

The brief reported `not ok 5 - a spend worker that exits 0 without a result rejects the state refresh` failing
every run with `Input: ''` at `test/startup-responsive.test.mjs:379` (now line 392). The worker's report of the
root cause checks out against the code:

1. `startWorkerServer` spawned the server with `stdio: 'ignore'`, so the child's stderr was discarded.
2. The test's only readiness gate before truncating the marker file was `waitForMarker(marker, 'terminate')`.
   `terminate` is appended by `FakeWorker.terminate()`, which `spendFromSessionsAsync`'s `finish()` calls
   ([src/server.mjs:180](/home/orca/projects/.worktrees/agent2mind/agent-muse-review-startup-blocking-fix2/src/server.mjs:180)) — i.e. the marker
   fires when the worker *settles*, before `buildState` rejects and before `refreshState` clears `refreshInFlight`.
3. So the explicit `/api/state` request could arrive while the startup warm build's refresh was still in flight,
   join that doomed refresh (no new worker created), and the truncated marker file stayed empty — hence
   `assert.match(log, /create:exit0/)` against `''`.

The fix is the minimal correct barrier, not a longer sleep: stderr is now piped (`stdio: ['ignore', 'ignore', 'pipe']`)
and the test waits for `waitForRefreshFailure()`, i.e. stderr containing `state refresh failed:`. That log line is
emitted by `refreshInFlight.catch(...)` at [src/server.mjs:143](/home/orca/projects/.worktrees/agent2mind/agent-muse-review-startup-blocking-fix2/src/server.mjs:143), which runs
*after* the `finally { refreshInFlight = null; }` at line 139 — so observing it proves the startup refresh fully
settled and the next request really spawns its own worker. Ordering verified by reading the code, not just the comment.

## Fix2 item 2 (brief Should-fix): single FALLBACK source — closed

`FALLBACK` is now `export const` in [src/agy.mjs:10](/home/orca/projects/.worktrees/agent2mind/agent-muse-review-startup-blocking-fix2/src/agy.mjs:10) and imported as
`AGY_FALLBACK_MODELS` in [src/scan.mjs:10](/home/orca/projects/.worktrees/agent2mind/agent-muse-review-startup-blocking-fix2/src/scan.mjs:10); the 11-entry duplicated
literal is deleted. `grep` confirms zero literal model-id copies remain in `src/scan.mjs` — the only other
`FALLBACK` tokens in `src/` are unrelated (`src/policy.mjs` orchestration-policy fallback, `src/assessor.mjs`
`A2M_ASSESSOR_FALLBACK`, `src/dispatch-patch.mjs` regex name). See N1 for the remaining literal in the test file.

## Round-1 should-fix closure (full diff `91df8b8`..head)

- **muse S1 (async agy failure must return the fallback, never reach `spawnSync`) — closed.** `agyModelsAsync`
  ([src/scan.mjs:153-165](/home/orca/projects/.worktrees/agent2mind/agent-muse-review-startup-blocking-fix2/src/scan.mjs:153)) returns `AGY_FALLBACK_MODELS` on missing
  binary, empty parse, and throw; `providerModelsFor` ([src/scan.mjs:589](/home/orca/projects/.worktrees/agent2mind/agent-muse-review-startup-blocking-fix2/src/scan.mjs:589)) is now
  unconditional `(id) => (id === 'agy' ? (agyModels || AGY_FALLBACK_MODELS) : providerModels(id))`, so the agy path
  can never fall back into sync `providerModels`/`discoverAgyModels`/`spawnSync`. The dedicated test forces both the
  throw and the empty-string outcomes and asserts `agySyncCalls === 0` via mocked `execFileSync`/`spawnSync`.
- **agy S1 (exit-0 hang) — closed.** The exit handler at [src/server.mjs:189](/home/orca/projects/.worktrees/agent2mind/agent-muse-review-startup-blocking-fix2/src/server.mjs:189)
  rejects on *any* exit before a result, including code 0; `settled` still prevents double-settlement after a message.
- **muse N1 (timeout + terminate, `refreshInFlight` clears) — closed.** `spendFromSessionsAsync` takes
  `{ timeoutMs = SPEND_WORKER_TIMEOUT_MS }` (env-overridable, 30 s default, `unref`'d timer), and `finish()` always
  calls `worker.terminate()` — including on the timeout path, since the timeout goes through `finish(reject, ...)`.
  `refreshState` clears `refreshInFlight` in `finally`, and `spendPending.catch(() => {})` avoids an unhandled
  rejection if the build throws first. The hang test asserts recovery end-to-end: after the timeout rejection the
  next `/api/state` returns 200 with `scan` and `capabilities` — passed in all 5 runs here.

## Findings

### Notes

#### N1 — `AGY_FALLBACK` literal in the test file is an independent oracle, not a single-source violation
- **Location:** `test/startup-responsive.test.mjs:37`
- **Scenario:** the test keeps its own 11-entry `AGY_FALLBACK` literal and asserts
  `assert.deepEqual(agy.models, AGY_FALLBACK)` at line 84. Importing `FALLBACK` from `src/agy.mjs` instead would make
  the test compare the code against itself and stop detecting drift between the sync path (`discoverAgyModels`) and
  the async path. The brief's one-source rule targets `src/scan.mjs` vs `src/agy.mjs`, which is satisfied. No change wanted.

#### N2 — timing thresholds have honest headroom; stability observed, not proven for CI
- **Location:** `test/startup-responsive.test.mjs:141,270,390,413`
- **Scenario:** `maxGap < 350` ms against a 500 ms injected block; cold `/api/roles` `max < 500` ms against a 2000 ms
  block; exit-0 `elapsed < 5000` ms against a 10 s worker timeout; hang `elapsed >= 140` ms against a 150 ms timeout.
  All four are generous in the safe direction (upper bounds far above the expected fast path; the hang assertion is a
  lower bound, so machine load can only push it further above the threshold, never below). Five consecutive local runs
  passed 6/6 in ~5.6–5.8 s each with no marginal timing output. A loaded CI runner is the residual risk (see Unverified).

## Verification & test results (observed in this session)

1. `node --check src/scan.mjs && node --check src/agy.mjs && node --check src/server.mjs` — OK, no errors.
2. `for i in 1 2 3 4 5; do node --test test/startup-responsive.test.mjs || exit 1; done` — 6 pass / 0 fail in all
   5 runs (`duration_ms` ~5619–5808 per run). This includes the previously deterministically failing exit-0 test.
3. `npm test` — 1132 pass, 0 fail, 0 skipped (~46 s).
4. `grep -rn FALLBACK src/ test/` — single `src/` source (`src/agy.mjs:10`, imported at `src/scan.mjs:10`); no
   duplication; remaining matches are unrelated names or the test oracle (N1).
5. Read `refreshState`/`buildState` (`src/server.mjs:134-146,168-191`): failure-log ordering confirms the new test
   barrier (`state refresh failed:` after `refreshInFlight = null`) is a valid readiness gate, not a sleep.

## Karpathy guidelines audit (rule 10)

- **Think before coding:** the worker report names the real mechanism (ignored stderr + premature terminate marker),
  and it matches the code I read. No silent guessing.
- **Simplicity first:** fix2 is a stderr pipe plus a log-string barrier and an export/import — the smallest change
  that removes the race rather than papering over it with retries or sleeps.
- **Surgical changes:** exactly the brief's `Files:` list (`src/scan.mjs`, `src/agy.mjs`,
  `test/startup-responsive.test.mjs`); no adjacent refactors, no new dependencies (`node:worker_threads` only, builtin).
- **Goal-driven execution:** brief's verify commands (`node --check`, 5× file run, `npm test`) all executed and green here.

## Unverified areas

- Live dashboard ports 7317/7417 were not touched; no production before/after latency re-measured here (no `agy`
  binary or production host in this environment). Covered by injected-delay tests (`test/startup-responsive.test.mjs:92,207`).
- No live network calls to the agy account backend; all agy listings are mocked runners/fake `agy` outputs.
- Long-run flake rate of the wall-clock thresholds under CI load beyond 5 local green runs.
- `A2M_ASSESSMENTS=on` steady-state path (tests run with `A2M_ASSESSMENTS=off`, same as the brief's own procedure).
