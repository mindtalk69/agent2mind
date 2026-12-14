# Supervisor reads jobs without deep-cloning the whole store (R1 + fix)

Date: 2026-12-13.

## Summary of changes

1. **Store & write-path hardening (`src/assessment.mjs`):**
   - Added `store.view()` returning `[...readAll().values()].filter((job) => job.id)` without `structuredClone`.
   - Records remain deep-frozen once when `parseRecord()` parses newly read lines in `readAll()` (`Object.isFrozen` short-circuits any repeat traversal; `view()` does not re-freeze).
   - `store.list()` remains a full deep-cloning API for external callers and mutating consumers; `store.listReadonly()` delegates to `store.view()` for existing callers outside scope (`src/server.mjs`, `test/assessment-readonly.test.mjs`).
   - Hardened the remaining store writer paths (`dropStaleGateReview`, `recordRuntimeQuestion`, `updateClaimedCompletion`, `recordCreditFailure`) and the two sibling write sites in `store.submit()` (the superseded-revision loop `write(structuredClone({ ...other, state: 'superseded', ... }))` and the `peers` map `structuredClone({ ...peer, state: 'queued', ... })`) so none return or construct frozen nested objects from cached records.

2. **Caller audit & switches:**
   - `src/assessment.mjs` `liveEligibility(..., jobs = store.view())`: read-only via `activeWork(jobs)` and `localEligibility()`. Switched default from `store.list()` to `store.view()`.
   - `src/assessment.mjs` `ensureGateReview`: read-only `.find(...)` returning `existing.id`. Switched from `store.list()` to `store.view()`.
   - `src/assessment.mjs` `runJob` dependency check: hoisted `store.list().some(...)` out of `t.dependsOn.filter(...)` into a single lazy `store.view()` scan that builds a `Set` of `taskId`s whose job `state === 'accepted'`.
   - `src/assessment.mjs` `api.failure`: read-only scan of prior recovery attempts, `failedAttempt` lookup, and `checkLocalEligibility(..., jobs)`. Switched from `store.list()` to `store.view()`.
   - `src/assessment.mjs` `api.decide`: duplicate recovery lookup switched from `store.list().find(...)` to `store.view().find(...)`, cloning only the single matched job (`structuredClone(existing)`) when returned.
   - `src/assessment.mjs` `api.tick`: switched the five `store.listReadonly()` loops directly to `store.view()`.
   - `src/assessment.mjs` `refreshWorktreeWatchers`: switched from `store?.list?.() || []` to `typeof store?.view === 'function' ? store.view() : (store?.list?.() || [])`. Audited `dispatchedWorktreeDirs()` (`src/assessment.mjs`): it only reads `job.task?.projectRoot`, `job.steps?.dispatch?.branch`, and `job.state`, never mutating `jobs` or any job object.
   - `src/plan-intake.mjs` `submitReadyPlanTasks`: read-only pass into `checkPlanTasks(plan, jobs, at)` and skip-reason formatting. Switched from `store.list()` to `typeof store.view === 'function' ? store.view() : store.list()`.

3. **Tests (`test/assessment-supervisor-events.test.mjs`, `test/assessment-view.test.mjs`):**
   - Updated the `setup` stub in `test/assessment-supervisor-events.test.mjs` so `store.view` returns `jobs` alongside `store.list`.
   - Added a regression test in `test/assessment-view.test.mjs` verifying that one `startAssessmentSupervisor().kick()` cycle on a temporary journal with one accepted job calls `store.list()` 0 times and `structuredClone` 0 times.
   - Added a test in `test/assessment-view.test.mjs` exercising `store.submit()` superseding an open revision while cached `view()` objects exist, confirming frozen `view()` records remain untouched and the returned job is mutable.

## Microbenchmark (50 inner `tick()` cycles and 50 full supervisor cycles)

Method (`tasks/reports/ql-perf-supervisor-no-clone/bench.mjs`):
- Took **one** read-only (`0o444` files in a `0o555` directory) snapshot outside `~/.config/agent2mind` and used that exact snapshot for both `base` (`main`) and `head` (working tree), giving each measured phase an isolated writable scratch copy of the snapshot so warmups cannot cross-contaminate.
- Provenance recorded in both `base.json` and `head.json`:
  - Base (`main`): `ef0e281eaebac43dcf36d4b093a972eff4e8aef3` (`git archive main` extracted to temp dir)
  - Head: `e25f3d2b284d11a5e31d3ddcca55df05f9e3c5ca` with uncommitted working tree changes (`headDirty: true`)
  - Node: `v22.23.3`
  - Command: `/home/orca/.nvm/versions/node/v22.23.3/bin/node /home/orca/projects/.worktrees/agent2mind/agent-agy-ql-perf-supervisor-no-clone-fix-r51ef6499fb028fdd/tasks/reports/ql-perf-supervisor-no-clone/bench.mjs --ticks 50`
  - Input snapshot (`1,321` jobs, `7` plans):
    - `assessments.jsonl`: `261,527,316` bytes, sha256 `92e22d69c82a39e6a5661b34694ada1cc08434986c5a2e267c9acb1ad91d2e33`
    - `plans.jsonl`: `1,187,047` bytes, sha256 `be3fadec131eac7ddc74728d4a8d6af87550bd0c0a0412a346cdef5dacf3ce42`
    - `assessment-deliveries.jsonl`: `23,734` bytes, sha256 `1200bbf49413b5986af67aef3500e782175bea64a2f7c31a2cf36c875afc707b`
- Stubbed `dispatch`, `assess`, `readEvents`, `readStatus`, `readRunStatus`, `readProcessLines`, `readFleet`, `readCaps`, `readProviderCredits`, `readRegistrySnapshot`, `readRegistryVersion`, `readRoles`, `readVerdicts`, `exec`, `record`, `inbox`, `routingLog`, and `watch`.
- Wrapped `globalThis.structuredClone` and `store.list` with counting wrappers inside the bench script only.
- Measured two phases independently (each with 1 warmup cycle followed by 50 timed cycles):
  1. **Inner `tick()`** (`assessor.tick()`).
  2. **Full supervisor cycle** (`startAssessmentSupervisor().kick()`, covering `a.tick()` + `refreshStoreWatcher()` + `refreshWorktreeWatchers()`).

> [!NOTE]
> The head `structuredClone` count of `0` depends on the journal contents (no tasks in the snapshot needing a write/clone during `tick()`, such as `queued`/`running` runs, expired `qualified` reassessments, or `verifying` gate transitions under the stubbed dependencies), not only on the code change. On `base`, the clones came from `submitReadyPlanTasks()` (`1,321`/cycle) and `refreshWorktreeWatchers()` (`1,321`/cycle).

Raw outputs:
- `tasks/reports/ql-perf-supervisor-no-clone/base.json`
- `tasks/reports/ql-perf-supervisor-no-clone/head.json`

| Cycle scope (50 cycles) | Base mean / p95 (`main`) | Head mean / p95 | Speedup | Base `store.list()` / `structuredClone` | Head `store.list()` / `structuredClone` |
|---|---:|---:|---|---:|---:|
| Inner `tick()` (`assessor.tick()`) | 1,577.228 / 2,819.911 ms | 17.384 / 19.769 ms | 90.7x faster (-98.9% mean) | 50 (1/tick) / 66,050 (1,321/tick) | 0 / 0 |
| Full supervisor cycle (`kick()` = `tick()` + watcher refresh) | 2,755.600 / 3,927.791 ms | 18.412 / 19.467 ms | 149.7x faster (-99.3% mean) | 100 (2/cycle) / 132,100 (2,642/cycle) | 0 / 0 |

Additional cycle stats (50 timed cycles + 1 warmup):
- **Inner `tick()`:**
  - Base min / max / total: `1,260.826 / 3,430.291 / 78,861.406 ms` (warmup: `5,964.428 ms`, `1,321` clones, `1` list)
  - Head min / max / total: `15.825 / 22.897 / 869.202 ms` (warmup: `4,430.971 ms`, `0` clones, `0` lists)
- **Full supervisor cycle (`kick()`):**
  - Base min / max / total: `2,515.838 / 5,080.853 / 137,779.976 ms` (warmup: `6,875.915 ms`, `2,642` clones, `2` lists)
  - Head min / max / total: `17.113 / 21.703 / 920.620 ms` (warmup: `4,331.477 ms`, `0` clones, `0` lists)
