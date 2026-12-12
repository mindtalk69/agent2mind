# Task: worker isolation — fix 2 (both reviewers reject; findings below)

Type: core · Impact: high

## Goal
Branch `agent/agy/ql-worker-isolation-cancel-fix` (head 562b8fe). The probe-first design is right.
Fix these findings from opencode and codebuddy; each one reproduces.

1. **The async probe bypasses the injected exec (B1 opencode, B2 codebuddy).**
   `probeWorkerScopeAsync` calls `execFileAsync` directly. A test that injects only `exec` still
   starts a **real** `a2m-probe` scope on this host: `test/runtime-adapter.test.mjs:221`,
   `test/review-gate.test.mjs:251` and `test/review-gate.test.mjs:1468`, plus the async
   continuation test codebuddy cites.
   - The probe must run through the same runner the dispatch uses: the injected `exec` on the
     async path, the injected `spawn` on the sync path. Use the real `execFile` / `spawnSync`
     only when nothing is injected.
   - Audit every test that calls `defaultDispatch` and is not about isolation, and pass
     `scope: null` there.
   - Add a guard test: `defaultDispatch` with only an `exec` mock and a forced scope, which
     asserts that the probe call went to the mock (argv ends in `-- true`) and that no real process
     started.
2. **Unit names are unique only to the millisecond (B1 codebuddy, S3 opencode).** Use a per-call
   nonce, `crypto.randomBytes(4).toString('hex')`, in place of `sha(job.id + now)`. Add a test:
   two `workerScope` calls with the same job and the same fixed clock give different units.
3. **The probe swallows errors and caches them (S1, S5).**
   - Cache only a **completed** probe run (status or spawn error). If the runner throws (for
     example a mock assertion), rethrow and do not cache.
   - Remove the `ERR_ASSERTION` carve-out from `isSpawnErrorBeforeRun`.
   - Export a cache reset for tests, and call it in each isolation test's setup.
4. **S2:** the ENOENT/before-start fallback carries
   `reason: <first line of the scoped error message>`, like the probe-failure fallback.
5. **S4:** a cancel recorded `cancelStop.pending: true`, and then the in-flight dispatch failed (no
   worker). Update `cancelStop` to
   `{ ok: true, pending: false, detail: 'dispatch failed after cancel; no worker started', at }`.
   Use the same terminal-safe store write as `recordCancelStop`. Add a test.

Files: src/runtimes/agent-dispatch.mjs, src/assessment.mjs, test/worker-isolation.test.mjs, test/runtime-adapter.test.mjs, test/review-gate.test.mjs, test/completion.test.mjs, test/assessment-decide-guards.test.mjs

## How to verify
```bash
node --check src/runtimes/agent-dispatch.mjs && node --check src/assessment.mjs && ! grep -n "ERR_ASSERTION" src/runtimes/agent-dispatch.mjs && node --test test/worker-isolation.test.mjs test/runtime-adapter.test.mjs test/review-gate.test.mjs test/completion.test.mjs test/assessment-decide-guards.test.mjs && npm test && ! systemctl --user list-units --all --no-legend 'a2m-probe-*' 'a2m-worker-*' | grep -q .
```
The last check proves that the test run left no probe or worker units behind.
