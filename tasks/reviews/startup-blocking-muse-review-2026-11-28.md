# Independent review: dsh startup-blocking (agent/dsh/startup-blocking)

- Reviewer: `muse` (docs & migration lane), second-opinion review at lead request
- Branch: `agent/dsh/startup-blocking`, head `3877a1b`, base `91df8b8`
- Brief: `tasks/agent-dsh-startup-blocking.md` (core, PRD T13b)
- Verdict: **accept** — no blocking findings. Two non-blocking findings below.

## What the branch does

Head commit `3877a1b` touches only the brief's allowed files:

- `src/scan.mjs` — new `agyModelsAsync()` (uses the shared async queue + the existing
  `parseAgyModelsOutput` parser) so the `agy` account-model listing no longer goes through
  `spawnSync` (`src/agy.mjs:64` via `src/providers.mjs:52-54`) on the async scan path.
  A missing binary or empty/failed listing returns `null` and `collectAgents` falls back
  to sync `providerModels` exactly as before.
- `src/server.mjs` — new `spendFromSessionsAsync()` runs the unchanged `spendFromSessions()`
  (up to 250 session files, sync reads) in a `node:worker_threads` worker; the shape it
  returns is unchanged. `error`/`exit`/settled-guard handling rejects instead of hanging
  when the worker throws, and `terminate()` is called on settle.
- `test/startup-responsive.test.mjs` (new, 226 lines) — three tests: no sync child process
  during `scanAllAsync` + async/sync snapshot equality; `withProcessSnapshotAsync` survives
  awaits; cold `/api/roles` stays responsive while the first scan waits on a slow (1500 ms)
  async `agy` listing and a slowed session read.

No forbidden files touched (`src/assessment.mjs`, `src/jev.mjs`, `mcp/`, UI all untouched).
No `package.json` change (verified: empty diff) — only builtin `node:worker_threads` added.

## Lead-note checks (all pass)

- State snapshot identical: async path reuses `parseAgyModelsOutput`, so a live listing
  parses to the same ids; missing/empty/failed async listing falls back to the sync
  `providerModels` (same FALLBACK list). Spend uses the same function with default args.
  Test 1 asserts `deepEqual(withoutTime(actual), withoutTime(expected))` — passed.
- Worker lifecycle/errors, no hang on throw: `error` and non-zero `exit` both reject, the
  `settled` guard makes double-settle a no-op, `terminate()` runs on settle, and
  `spendPending.catch(() => {})` prevents an unhandled rejection if `buildState` throws
  before awaiting. Independently probed: a worker whose dynamic import fails rejects
  promptly (`Cannot find module ...`), no 10 s hang. Test 3 exercises the live path.
- No new dependency: `git diff 91df8b8 3877a1b -- package.json package-lock.json` empty.
- Same timeout and argv: sync is `spawnSync(exe, ['models'], { timeout: 5000, ... })`
  (`src/agy.mjs:64`); async is `run(bin, ['models'], { timeout: 5000, encoding: 'utf8' })`
  (`src/scan.mjs:158`). Test 1 asserts `args == ['models']` and `timeout == 5000`.
- Test flakiness: thresholds are 350 ms gap (test 1) and 500 ms max cold `/api/roles`
  (test 3) against injected 250–2000 ms stalls — a sync regression would stall ~10x the
  threshold, so the tests discriminate. Ran the file twice: 3/3 pass both times.
  (Long-run CI-load flake rate remains unobserved — see Unverified.)

## Karpathy-guidelines (AGENTS.md rule 10)

Surgical and minimal: two small helpers reusing the existing parser and the existing spend
function, no new abstractions, no adjacent refactors, no speculative configurability.
Goal-driven: each test fails if the fixed call goes synchronous again (sync-call counters,
`sync-(exec|spawn)` markers, and latency assertions). No concerns.

## Checks performed (observed output)

- `node --check src/server.mjs src/scan.mjs` — OK, both files.
- `node --test test/startup-responsive.test.mjs` — 3 pass, 0 fail (run twice).
- `npm test` — 1129 pass, 0 fail, 0 skipped.
- Worker-throw probe (bad import URL, 10 s watchdog) — rejected promptly, no hang.
- `git diff --stat 91df8b8 3877a1b` — 3 files, all inside the brief's Files list.

## Findings

### S1 (should-fix) — async-failure fallback re-enters the blocking path
File: [src/scan.mjs](/home/orca/projects/.worktrees/agent2mind/agent-muse-review-startup-blocking/src/scan.mjs) (`agyModelsAsync`, `catch { return null; }`) with fallback at `providerModelsFor`
(`src/scan.mjs:586-588`).

Scenario: `agy` is installed but `agy models` hangs or errors (the exact condition this
task fixes). The async attempt waits out its 5 s timeout, returns `null`, and
`collectAgents` then calls sync `providerModels('agy')` → `discoverAgyModels()` →
`spawnSync` with another 5 s timeout **on the event loop**. Worst case is ~5 s async wait
plus ~5 s of loop block — marginally worse than the pre-fix 5 s block. An empty live
listing takes the same sync round-trip even though the result (FALLBACK) is already known.
Suggested fix (not required for acceptance): on async failure return `[]`/FALLBACK
directly instead of `null`, or bypass `discoverAgyModels`' shell-out in the async path.

### N1 (note) — spend worker has no timeout
File: [src/server.mjs](/home/orca/projects/.worktrees/agent2mind/agent-muse-review-startup-blocking/src/server.mjs) (`spendFromSessionsAsync`, `src/server.mjs:163-182`).

Throw/exit paths are handled (verified by probe), but a worker that never posts and never
exits (as opposed to throwing) would leave `await spendPending` pending forever, and
`refreshInFlight` would never clear (`finally` never runs), wedging all future `state()`
calls. Unreachable with the current pure-local parse (OOM/crash surfaces as non-zero
exit, which is handled), so this is a hardening note only: consider a timeout +
`terminate()` around the worker.

## Areas not verified

- Production before/after latency (lead note: 2353 → 76 ms worst `/api/roles` in the
  first 30 s). Not reproduced here — no `agy` binary or production host in this worktree;
  covered instead by the injected-delay tests (250–2000 ms stalls, thresholds 350/500 ms).
- Long-run flake rate of the wall-clock thresholds under CI load (2/2 green locally).
- `A2M_ASSESSMENTS=on` steady-state behavior (test runs with assessments off per brief scope).
