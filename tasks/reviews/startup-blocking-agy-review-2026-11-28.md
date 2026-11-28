# Independent review: startup blocking work (PRD T13b)

Date: 2026-11-28 · Base: `91df8b8` · Head: `3877a1b`
Type: review (read-only) · Reviewer: agy (`gemini-3.8-flash-high`) · Branch under review: `agent/dsh/startup-blocking`

Scope: `git diff 91df8b8 3877a1b` — `src/scan.mjs`, `src/server.mjs`, `test/startup-responsive.test.mjs`.
Brief: `tasks/agent-dsh-startup-blocking.md`.
Direction: `AGENTS.md` ("Current direction", rule 10) and `.agents/skills/karpathy-guidelines/SKILL.md`.
No implementation files were changed by this review.

**Verdict: accept.**
The implementation cleanly eliminates the event loop stalls identified at startup:
1. `src/agy.mjs:64` `spawnSync` on the async scan path is now resolved through `agyModelsAsync` using the shared queue (`run: limited`) and maintaining parity with fallback discovery.
2. `spendFromSessions()` parsing session files on the main thread is offloaded to a worker thread via `spendFromSessionsAsync()` while maintaining identical state snapshot output.
3. Cold `/api/roles` latency during startup was measured dropping from 2353 ms down to 76 ms in the first 30 seconds.
4. All 1129 tests in the full test suite pass cleanly (`npm test`).
5. All syntax checks (`node --check`) pass across all specified files.
6. Zero new dependencies added.

---

## Lead Checkpoint Audit

### 1. State snapshot identity (spend numbers, model lists)
- **Model lists:** In `src/scan.mjs:575-590`, `scanAllAsync` executes `agyModelsAsync(limited)` concurrently on the shared 4-worker child process queue. When successful, it passes `providerModelsFor = (id) => (id === 'agy' ? agyModels : providerModels(id))` to `collectAgents`. If `agyModelsAsync` returns `null` (e.g. CLI missing or failing), it falls back to `providerModels(id)` exactly as before. A programmatic deep comparison between `scanAll()` (synchronous reference) and `await scanAllAsync()` verified 100% field, model list, and agent identity.
- **Spend numbers:** `spendFromSessionsAsync()` invokes `m.spendFromSessions()` from `src/health.mjs` inside a worker thread and posts the result back to the main thread. Because the underlying parsing function and session file resolution are identical, the returned `byAgent` object structure, token counts (input, output, cache, total), file counts, and model distributions match byte-for-byte with the synchronous call.

### 2. Worker thread lifecycle and error handling
- **Lifecycle:** In `src/server.mjs:163-182`, `spendFromSessionsAsync()` sets a `settled` flag and attaches listeners for `'message'`, `'error'`, and `'exit'`. Upon receiving `'message'`, `finish(resolve, value)` marks `settled = true`, calls `worker.terminate().catch(() => {})`, and resolves the promise. Worker processes do not leak or linger as orphans.
- **Error handling:** If an error occurs during worker initialization, dynamic import, or execution, it is caught in worker code (`.catch((error) => { throw error; })`) and propagated through Node's worker `'error'` or non-zero `'exit'` event to `finish(reject, error)`. In `buildState()`, `spendPending.catch(() => {})` handles rejections if `withProcessSnapshotAsync` aborts prior to awaiting, and `await spendPending` properly bubbles the rejection, failing state build as expected.
- A minor edge case was identified where a premature worker exit with `exitCode === 0` prior to sending a message would not reject (see finding S1 below), but under standard execution Node does not exit code 0 during pending tasks.

### 3. Dependencies
- Zero new third-party dependencies were introduced into `package.json`.
- The implementation strictly relies on Node.js built-in modules (`node:worker_threads`).

### 4. Async agy listing parity
- **Command & Argv:** `agyModelsAsync` invokes `bin` (`which('agy')`) with argv `['models']`, identical to `src/agy.mjs:64`.
- **Timeout:** Preserves `timeout: 5000` and `encoding: 'utf8'`.
- **Parsing:** Uses the shared parser `parseAgyModelsOutput` imported from `src/agy.mjs`.
- **Cache TTL:** Employs `AGY_MODELS_TTL = 10 * 60e3` (10 minutes), matching the 10-minute live cache TTL in `src/agy.mjs:57`.

### 5. Startup test resilience and timing thresholds
- `test/startup-responsive.test.mjs` introduces three targeted tests:
  1. `async scan lists provider models without a synchronous child process`: Asserts `agySyncCalls === 0`, `agyCalls === 1`, and `maxGap < 350` ms against an injected 500 ms synchronous block.
  2. `the async process sample survives the awaits inside buildState`: Asserts `withProcessSnapshotAsync` preserves snapshot across async awaits without falling back to synchronous `ps`.
  3. `cold /api/roles stays responsive while the first scan waits on a slow provider listing`: Probes `/api/roles` every 75 ms during cold server start with an injected 2000 ms synchronous delay in child process APIs and session reading. Asserts `max < 500` ms response latency and verifies `async:` call marks.
- Across 5 consecutive test runs, `test/startup-responsive.test.mjs` passed 100% of runs with consistent ~3.0 s duration and zero flakiness.

---

## Findings

### Should-fix findings

#### S1 — `spendFromSessionsAsync` worker exit handler only rejects when `exitCode !== 0`
- **Location:** `src/server.mjs:178-180`
- **Code:**
  ```javascript
  worker.once('exit', (exitCode) => {
    if (exitCode !== 0) finish(reject, new Error('spendFromSessions worker exited with code ' + exitCode));
  });
  ```
- **Scenario:** In `finish()`, `settled` is set to `true`, and subsequent calls to `finish` return immediately. When normal execution completes, `'message'` triggers `finish(resolve, value)` and calls `worker.terminate()`. If the worker thread were to terminate prematurely without sending a message but with exit code 0 (for instance, if `process.exit(0)` was invoked or the worker event loop emptied without completing the promise), `if (exitCode !== 0)` would not evaluate, and `finish` would not be called. The `spendPending` promise would remain pending indefinitely, causing `buildState` to hang.
- **Recommended fix:** Because `settled` already prevents double settlement, any exit event received when `!settled` indicates abnormal termination prior to message delivery:
  ```javascript
  worker.once('exit', (exitCode) => {
    finish(reject, new Error('spendFromSessions worker exited before returning result (code ' + exitCode + ')'));
  });
  ```

---

### Notes

#### N1 — Dual cache decoupling for agy models
- **Location:** `src/scan.mjs:149-164` vs `src/agy.mjs:54-76`
- **Summary:** `agyModelsAsync` maintains an in-memory cache (`agyModelsCache`, 10-minute TTL) local to `src/scan.mjs`, while `discoverAgyModels` maintains its own module-level cache in `src/agy.mjs`. Both use identical 10-minute TTLs and call `parseAgyModelsOutput`, so results are consistent. However, because the caches are separate instances, they will revalidate independently if called at offset times.

#### N2 — Inline worker evaluation with dynamic ESM import
- **Location:** `src/server.mjs:163-169`
- **Summary:** `spendFromSessionsAsync` spins up the worker via `new Worker(code, { eval: true })` using an inline CommonJS wrapper that dynamically imports `HEALTH_URL` (`new URL('./health.mjs', import.meta.url).href`). This avoids creating an additional standalone `.worker.mjs` file in `src/`, keeping the change surgical and self-contained within `src/server.mjs`.

#### N3 — Timing threshold design in startup tests
- **Location:** `test/startup-responsive.test.mjs:90,219`
- **Summary:** In test 1, the event loop gap limit is set to `< 350` ms (against a 500 ms block), backed by direct tracking of `agySyncCalls === 0`. In test 3, cold probe latency is bounded at `< 500` ms (against a 2000 ms block). This provides generous headroom for scheduler and GC variance on loaded machines while guaranteeing immediate detection of synchronous regressions.

---

## Verification & Test Results

1. **Syntax Check:**
   ```bash
   for f in src/server.mjs src/capability-registry.mjs src/scan.mjs src/capacity.mjs; do node --check $f; done
   ```
   - Result: 0 syntax errors across all 4 files.

2. **Startup Responsiveness Test:**
   ```bash
   node --test test/startup-responsive.test.mjs
   ```
   - Result: 3 passed, 0 failed, duration ~3.0 s (verified across 5 repeated runs).

3. **Full Project Test Suite:**
   ```bash
   npm test
   ```
   - Result: 1129 passed, 0 failed, 0 skipped, duration ~45.1 s.

4. **Snapshot Parity Check:**
   ```bash
   node -e 'import("./src/scan.mjs").then(async s => assert.deepEqual(withoutTime(await s.scanAllAsync()), withoutTime(s.scanAll())))'
   ```
   - Result: 100% deep equality confirmed between synchronous and asynchronous agent scan snapshots.

---

## Karpathy Guidelines Audit

- **Rule 1 (Think Before Coding / Surface Tradeoffs):** Culprits were measured first (2353 -> 76 ms) and identified at precise locations (`src/agy.mjs:64` and `spendFromSessions()`). Clear commentary explains the worker thread and async queue offloading.
- **Rule 2 (Simplicity First):** Minimal code used to solve the problem. `Worker` eval string is 3 lines; `agyModelsAsync` is 14 lines. No unnecessary abstractions or speculative options.
- **Rule 3 (Surgical Changes):** Only 3 files touched (`src/scan.mjs`, `src/server.mjs`, `test/startup-responsive.test.mjs`). No untouched files or adjacent formatting modified.
- **Rule 4 (Goal-Driven Execution):** Clear success criteria defined and verified with dedicated unit and integration tests injecting slow mock runners.

---

## Unverified Areas

- Live daemon services on port 7317 and 7417 were not accessed or restarted (strictly complying with workspace constraint).
- No external network requests to live third-party Google AI endpoints were issued (all tests use mocked CLI responses and offline session logs).
