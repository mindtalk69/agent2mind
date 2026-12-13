# Supervisor reads jobs without deep-cloning the whole store (R1)

Date: 2026-12-13.

## Summary of changes

1. **Store (`src/assessment.mjs`):**
   - Added `store.view()` returning `[...readAll().values()].filter((job) => job.id)` without `structuredClone`.
   - Records remain deep-frozen once when `parseRecord()` parses newly read lines in `readAll()` (`Object.isFrozen` short-circuits any repeat traversal; `view()` does not re-freeze).
   - `store.list()` remains a full deep-cloning API for external callers and mutating consumers; `store.listReadonly()` delegates to `store.view()` for existing callers outside scope (`src/server.mjs`, `test/assessment-readonly.test.mjs`).
   - Hardened the remaining store writer paths (`dropStaleGateReview`, `recordRuntimeQuestion`, `updateClaimedCompletion`, `recordCreditFailure`) with `structuredClone` on the constructed record so none return frozen nested objects from cached records.

2. **Caller audit & switches:**
   - `src/assessment.mjs` `liveEligibility(..., jobs = store.view())`: read-only via `activeWork(jobs)` and `localEligibility()`. Switched default from `store.list()` to `store.view()`.
   - `src/assessment.mjs` `ensureGateReview`: read-only `.find(...)` returning `existing.id`. Switched from `store.list()` to `store.view()`.
   - `src/assessment.mjs` `runJob` dependency check: hoisted `store.list().some(...)` out of `t.dependsOn.filter(...)` into a single lazy `store.view()` scan that builds a `Set` of `taskId`s whose job `state === 'accepted'`.
   - `src/assessment.mjs` `api.failure`: read-only scan of prior recovery attempts, `failedAttempt` lookup, and `checkLocalEligibility(..., jobs)`. Switched from `store.list()` to `store.view()`.
   - `src/assessment.mjs` `api.decide`: duplicate recovery lookup switched from `store.list().find(...)` to `store.view().find(...)`, cloning only the single matched job (`structuredClone(existing)`) when returned.
   - `src/assessment.mjs` `api.tick`: switched the five `store.listReadonly()` loops directly to `store.view()`. (`refreshWorktreeWatchers` keeps `store.list()` because existing `test/assessment-supervisor-events.test.mjs` stubs `store.list = () => jobs` on a real store instance.)
   - `src/plan-intake.mjs` `submitReadyPlanTasks`: read-only pass into `checkPlanTasks(plan, jobs, at)` and skip-reason formatting. Switched from `store.list()` to `typeof store.view === 'function' ? store.view() : store.list()`.

## Microbenchmark (50 supervisor `tick()` calls)

Method (`tasks/reports/ql-perf-supervisor-no-clone/bench.mjs`):
- Read-only (`0444`) copies of `~/.config/agent2mind/assessments.jsonl` (1,296 jobs) and `~/.config/agent2mind/plans.jsonl` (7 plans) in a temporary directory; originals untouched.
- Stubbed `dispatch`, `assess`, `readEvents`, `readStatus`, `readRunStatus`, `readProcessLines`, `readFleet`, `readCaps`, `readProviderCredits`, `readRegistrySnapshot`, `readRegistryVersion`, `readRoles`, `readVerdicts`, `exec`, `record`, `inbox`, and `routingLog`.
- Wrapped `globalThis.structuredClone` with a counting wrapper inside the bench script only.
- Ran 1 warmup `tick()` (initial JSONL parse) followed by 50 timed `tick()` calls on `base` (`git archive HEAD` extracted to temp dir) and `head` (working tree).

Raw outputs:
- `tasks/reports/ql-perf-supervisor-no-clone/base.json`
- `tasks/reports/ql-perf-supervisor-no-clone/head.json`

| Metric (50 ticks) | Base (`HEAD`) | Head (working tree) | Change |
|---|---:|---:|---|
| Mean ms / tick | 1,281.782 ms | 18.642 ms | 68.8x faster (-98.5%) |
| p95 ms / tick | 1,358.811 ms | 20.355 ms | 66.8x faster (-98.5%) |
| Min / Max ms | 1,249.023 / 1,454.971 ms | 17.548 / 20.957 ms | — |
| Total ms (50 ticks) | 64,089.113 ms | 932.120 ms | -63,156.993 ms |
| `structuredClone` calls (50 ticks) | 64,800 (1,296/tick) | 0 (0/tick) | -64,800 (-100%) |
| Warmup `tick()` | 5,706.526 ms (1,296 clones) | 4,247.278 ms (0 clones) | -1,296 clones |
