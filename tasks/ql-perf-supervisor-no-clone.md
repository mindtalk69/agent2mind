# Task: supervisor reads jobs without deep-cloning the whole store (profile R1)

Type: core · Impact: high · Depends on: ql-worker-isolation-cancel-fix2 merged (same file)

## Evidence
`tasks/reports/ql-perf-7317-panel-profile.md` §4 and §6 R1. The background supervisor worker spends
most of its active time in `structuredClone`, because `store.list()` deep-clones **every** job
(`src/assessment.mjs` `list()`). The review (S2) puts the assessment tick at about 15.5 s per
300 s, so the realistic saving is about 5 points; up to about 14 points if plan intake is included.

Read-only callers that clone the whole store today:
- `liveEligibility(..., jobs = store.list())`
- `store.list().find(...)` for an existing review (~1450) and an existing recovery (~2244)
- `!store.list().some(...)` **inside a loop over dependencies** (~1586): one full clone per
  dependency
- `const jobs = store.list()` in the tick (~1982)
- `src/plan-intake.mjs` `submitReadyPlanTasks` (~104)

## Change
1. **Store:** add `view()`, which returns the store's cached job objects **without cloning**.
   - Deep-freeze each job object once, when `readAll` loads or updates it, so a caller that tries
     to mutate one throws (ESM is strict mode). Freezing happens only for newly read records, not
     on every call.
   - `list()` stays a cloning API for external callers and for anyone who mutates.
2. **Switch the read-only callers above to `view()`** after auditing each one for mutation. A caller
   that mutates keeps `list()` or clones only the one job it changes; say which in the commit
   message.
3. Hoist the per-dependency `store.list()` (~1586) out of the loop: read once, and build a `Set` of
   accepted task ids.
4. `write()` and other paths that build new job objects from stored ones must not mutate a frozen
   object. They already spread and `structuredClone` the one job; keep that. Check
   `save`/`stage`/`report` paths: if any of them does `job.x = …` on an object obtained from
   `view()`, the tests must catch it.

Out of scope: `src/server.mjs` and `src/live-state.mjs` (R2, another task).

Files: src/assessment.mjs, src/plan-intake.mjs, test/assessment-view.test.mjs, tasks/reports/ql-perf-supervisor-no-clone.md

## Tests (`test/assessment-view.test.mjs`)
- `view()` returns frozen objects. A mutation attempt throws, and the store on disk is unchanged.
- `view()` and `list()` are deep-equal for a store with several jobs, including after an
  append-only update and after a full reload.
- The dependency check gives the same answer as before for accepted, missing and non-accepted
  dependencies.
- The existing assessment and plan-intake suites stay green unchanged.

## Measurement (report)
Microbenchmark on a **read-only copy** of `~/.config/agent2mind/assessments.jsonl` (temp dir,
never the original): time 50 supervisor `tick()` calls with dispatch stubbed out, on base and on
head. Report the mean and p95 ms per tick and the count of `structuredClone` calls, from a counting
wrapper in the bench script only. Keep the bench script and its raw output under
`tasks/reports/ql-perf-supervisor-no-clone/`.

## How to verify
```bash
node --check src/assessment.mjs && node --check src/plan-intake.mjs && node --test test/assessment-view.test.mjs && npm test
```
