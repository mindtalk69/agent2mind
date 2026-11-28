# Independent review: startup blocking fix 2 (PRD T13b)

Date: 2026-11-28 · Base: `35e51f7` · Head: `f7a387a` (Full change: `91df8b8..f7a387a`)
Type: review (read-only) · Reviewer: agy (`gemini-3.8-flash-high`) · Branch under review: `agent/dsh/startup-blocking-fix2`

Scope:
- Head commit `f7a387a` vs base `35e51f7` (`src/agy.mjs`, `src/scan.mjs`, `test/startup-responsive.test.mjs`)
- Full change `git diff 91df8b8..f7a387a` (`src/agy.mjs`, `src/scan.mjs`, `src/server.mjs`, `test/startup-responsive.test.mjs`)
- Brief: `tasks/agent-dsh-startup-blocking-fix2.md`
- Direction: `AGENTS.md` ("Current direction", rule 10) and `.agents/skills/karpathy-guidelines/SKILL.md`
No implementation files were modified by this review.

**Verdict: accept.**
The round-2 fix cleanly resolves both the test race condition and model deduplication without introducing regressions or side effects:
1. **Fix2 Blocking issue resolved:** The deterministic failure in `test/startup-responsive.test.mjs` (`not ok 5 - a spend worker that exits 0 without a result rejects the state refresh`, where `marker` was empty) was correctly diagnosed. The startup warm refresh in `src/server.mjs` was still in-flight when the test issued its `/api/state` probe, causing the probe to join the doomed startup refresh rather than spawning a new worker. Adding `stdio: ['ignore', 'ignore', 'pipe']` and awaiting `waitForRefreshFailure()` ensures the warm build failure has logged and `refreshInFlight` has cleared before the explicit test request begins.
2. **Fix2 Should-fix issue resolved:** `FALLBACK` is now exported from `src/agy.mjs` and imported as `AGY_FALLBACK_MODELS` in `src/scan.mjs`, eliminating the duplicated 15-line model array and establishing a single source of truth.
3. **Round 1 Should-fix items confirmed closed:**
   - **Muse S1 (closed):** When `agy` CLI listing fails, times out, or returns empty, `src/scan.mjs` returns `AGY_FALLBACK_MODELS` directly. `providerModelsFor = (id) => (id === 'agy' ? (agyModels || AGY_FALLBACK_MODELS) : providerModels(id))` guarantees the async path never calls `providerModels('agy')` and never invokes `spawnSync`. Verified by test 1 with mock child process call counters (`agySyncCalls === 0`).
   - **Agy S1 / Muse N1 (closed):** In `src/server.mjs`, `spendFromSessionsAsync` attaches an `exit` listener that rejects on any exit before message delivery (including `exitCode === 0`), arms a configurable timer (`SPEND_WORKER_TIMEOUT_MS`, default 30s) that calls `worker.terminate()`, and ensures `refreshInFlight` clears in the `finally` block of `refreshState()`, allowing subsequent requests to recover.
4. **Test suite & stability:**
   - `node --check` passed across all modified files (`src/scan.mjs`, `src/agy.mjs`, `src/server.mjs`).
   - `test/startup-responsive.test.mjs` passed 5/5 consecutive runs (6/6 tests passing each run, ~5.8s per run).
   - Full test suite `npm test` passed: 1132 tests passing, 0 failing, 0 skipped.
5. **Zero new dependencies** in `package.json`.

---

## Detailed Audit of Changes

### 1. Test Race Fix (`test/startup-responsive.test.mjs`)
- **Root cause:** When `startWorkerServer()` boots `src/server.mjs`, the server automatically starts an initial background state refresh (`refreshInFlight = refreshState()`). In tests 5 and 6, the fake worker terminates on startup. The test previously waited only for the fake worker's `terminate` string in the marker file and immediately truncated the marker before calling `get('/api/state')`. However, `refreshState()` is asynchronous and only settles after its ps sample and promise resolution. If the HTTP request arrived before `refreshState()` reached its `finally` block (`refreshInFlight = null`), the HTTP request coalesced into the existing in-flight startup promise. That promise rejected with 500, but no new worker was ever spawned, leaving the marker file empty and failing `assert.match(log, /create:exit0/)`.
- **Resolution:** `startWorkerServer()` now pipes `stderr` and exposes `waitForRefreshFailure()`, which waits for `stderr.includes('state refresh failed:')`. Both test 5 and test 6 await this barrier before clearing the marker file. When the test request to `get('/api/state')` arrives, `refreshInFlight` is guaranteed null, forcing a fresh worker creation and generating the expected log marker deterministically.

### 2. Agy Fallback Model Deduplication (`src/agy.mjs` & `src/scan.mjs`)
- In `src/agy.mjs:10`, `FALLBACK` is now exported: `export const FALLBACK = [ ... ];`.
- In `src/scan.mjs:10`, it is imported as `import { FALLBACK as AGY_FALLBACK_MODELS, parseAgyModelsOutput } from './agy.mjs';`.
- The duplicate local `const AGY_FALLBACK_MODELS = [ ... ]` array in `src/scan.mjs` was completely removed.
- Parity between sync discovery (`discoverAgyModels`) and async scan (`agyModelsAsync`) is guaranteed because both consume the exact same fallback array.

### 3. Round-1 Verification: Async Failure Fallback (Muse S1)
- In `src/scan.mjs:154-168`:
  ```javascript
  async function agyModelsAsync(run, now = Date.now()) {
    if (!AGENTS.some((def) => def.id === 'agy')) return null;
    if (agyModelsCache.models && now - agyModelsCache.at < AGY_MODELS_TTL) return agyModelsCache.models;
    const bin = which('agy');
    if (!bin) return AGY_FALLBACK_MODELS;
    try {
      const models = parseAgyModelsOutput(await run(bin, ['models'], { timeout: 5000, encoding: 'utf8' }));
      if (!models.length) return AGY_FALLBACK_MODELS;
      agyModelsCache.at = now;
      agyModelsCache.models = models;
      return models;
    } catch { return AGY_FALLBACK_MODELS; }
  }
  ```
- In `src/scan.mjs:589`:
  ```javascript
  const providerModelsFor = (id) => (id === 'agy' ? (agyModels || AGY_FALLBACK_MODELS) : providerModels(id));
  ```
- If `agy` CLI fails, times out, is uninstalled, or outputs invalid/empty data, `scanAllAsync` supplies `AGY_FALLBACK_MODELS` without invoking `providerModels('agy')` (which would have called `spawnSync`).
- Test 1 explicitly validates this with mock child process hooks: `agySyncCalls === 0` when `agy models` throws or returns empty.

### 4. Round-1 Verification: Spend Worker Lifecycle, Timeout & Recovery (Agy S1 / Muse N1)
- In `src/server.mjs:167-190`:
  - `finish()` sets `settled = true`, clears the timer, and terminates the worker.
  - `timer = setTimeout(...)` triggers after `timeoutMs` (configurable via `A2M_SPEND_TIMEOUT_MS`, default 30s) and rejects.
  - `worker.once('exit', (exitCode) => finish(reject, new Error(...)))` rejects on premature exit, regardless of exit code (including 0).
  - In `buildState()`, `spendPending.catch(() => {})` suppresses unhandled rejection warnings while `await spendPending` propagates failure to `refreshState()`.
  - In `refreshState()`, `finally { refreshInFlight = null; }` ensures the server clears the in-flight lock on failure.
- Tests 5 and 6 verify both scenarios (premature exit 0 and hung worker timing out) and prove that subsequent requests cleanly recover.

### 5. Karpathy-Guidelines Compliance (AGENTS.md Rule 10)
- **Simplicity first:** Uses existing stderr error logs as the barrier mechanism for the test instead of creating complex IPC mechanisms.
- **Surgical changes:** Exactly 3 files modified in Fix 2: 1 line in `src/agy.mjs`, 15 lines deleted in `src/scan.mjs`, and 24 lines in `test/startup-responsive.test.mjs`.
- **Goal-driven execution with verify step:** Each test directly asserts on the exact failure modes (sync call counts, event loop lag, worker log events, exit codes).

---

## Findings

### Notes

#### N1 — Test readiness barrier couples to server stderr log message
- **Location:** `test/startup-responsive.test.mjs:353`
- **Summary:** `waitForRefreshFailure` listens for `stderr.includes('state refresh failed:')` to guarantee the server's initial warm build has settled and `refreshInFlight` has cleared before issuing the explicit `/api/state` request. This creates a clean barrier resolving the race condition, though it depends on the server logging format.
- **Scenario:** If `src/server.mjs` changes its error log string from `'state refresh failed:'` to another format, `waitForRefreshFailure()` in the test would wait until timeout (10s). The coupling is contained within the repository's internal test suite.

#### N2 — Timing thresholds and watchdog timeout in worker test
- **Location:** `test/startup-responsive.test.mjs:390`
- **Summary:** Worker failure test sets a 10s worker timeout (`A2M_SPEND_TIMEOUT_MS=10000`) and asserts `elapsed < 5000ms`, verifying the exit event triggers immediate rejection rather than waiting for timeout. The hang test sets 150ms timeout and asserts `elapsed >= 140ms`, which reliably distinguishes timeout settlement. Both thresholds demonstrated stability across 5 repeated runs.
- **Scenario:** On heavily saturated systems, thread scheduling could conceivably jitter, but 5 consecutive runs demonstrated consistent runtimes (1050-1580ms for test 5; 1590-1705ms for test 6) with no flakes.

#### N3 — Fallback list centralized in `src/agy.mjs` and reused on async failure path
- **Location:** `src/scan.mjs:10`
- **Summary:** Single source of truth achieved by exporting `FALLBACK` from `src/agy.mjs` as `AGY_FALLBACK_MODELS`. On async probe error, timeout, or missing CLI, `scanAllAsync` returns the fallback directly without ever invoking `providerModels('agy')` or `spawnSync`.
- **Scenario:** Maintains full parity between sync and async discovery without duplicating maintenance of the model list.

---

## Checks Performed

1. **Syntax Check:**
   ```bash
   node --check src/scan.mjs && node --check src/agy.mjs && node --check src/server.mjs
   ```
   - Result: 0 syntax errors across all modified files.

2. **Targeted Test Verification (5x loop):**
   ```bash
   for i in 1 2 3 4 5; do node --test test/startup-responsive.test.mjs || exit 1; done
   ```
   - Result: 5/5 runs passed (6/6 tests pass in each run; total duration ~5.7s to 6.4s per run).

3. **Full Test Suite (`npm test`):**
   ```bash
   npm test
   ```
   - Result: 1132 tests passed, 0 failed, 0 skipped (duration: ~44.9s).

4. **Diff & Scope Inspection:**
   ```bash
   git diff 35e51f7 f7a387a --stat
   git diff 91df8b8 f7a387a --stat
   ```
   - Result: Only permitted files touched (`src/agy.mjs`, `src/scan.mjs`, `src/server.mjs`, `test/startup-responsive.test.mjs`). No package.json changes.

5. **Closed-Loop Verification of Round-1 Items:**
   - Muse S1 verified: `src/scan.mjs` returns fallback on failure and does not call `providerModels('agy')`.
   - Agy S1 / Muse N1 verified: `src/server.mjs` handles exit 0 before message, includes configurable timeout, terminates worker, and clears `refreshInFlight`.
   - Fix2 blocking verified: `waitForRefreshFailure` eliminates startup warm refresh race.
   - Fix2 should-fix verified: `FALLBACK` exported and imported, deduplicated.

---

## Areas Not Verified

- Live production daemon running on port 7317 or 7417 (no running servers were touched, adhering to constraints).
- Real Google AI agy account CLI interaction against live cloud endpoints (offline test mocks and runner stubs verified the behavior without network calls).
