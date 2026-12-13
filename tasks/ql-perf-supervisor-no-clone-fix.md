# Task (fix): supervisor cycle still deep-clones the store after every tick

Type: core · Impact: high · Continue from branch `agent/agy/ql-perf-supervisor-no-clone-r6241cdc41d1c1e88` (base = that branch)
Review: `agent/pi/review-c8a217dd4a407d76-pi`, file `tasks/reviews/ql-perf-supervisor-no-clone-pi-review-2026-12-13-c8a217dd4a407d76.verdict.json`, verdict **reject**.

## What is wrong (verified by the orchestrator)
**B1 (blocking).** `startAssessmentSupervisor()` calls `refreshWorktreeWatchers()` after every `a.tick()`
(`src/assessment.mjs` ~2949-2987). That helper does
`dispatchedWorktreeDirs(store?.list?.() || [], ...)` (~2950). `list()` deep-clones every job, so a real
supervisor cycle still clones the whole store once, which is the cost this task removes. The benchmark
called `assessor.tick()` directly, so it never saw it. `dispatchedWorktreeDirs` (~2872) only reads job state,
projectRoot and the dispatch branch.

**S1 (should fix).** The benchmark artifacts do not identify the code or the data they measured:
`base.json` and `head.json` record paths only; `bench.mjs` copies the live journal separately for each run.

## Change
1. `refreshWorktreeWatchers`: read jobs with `store.view()` (keep a fallback to `store.list()` only when the
   store has no `view`). Audit `dispatchedWorktreeDirs` for mutation; it must stay read-only.
2. `test/assessment-supervisor-events.test.mjs` stubs `store.list = () => jobs` (line ~33). Change the fixture so
   the stub serves `view` as well (same data), instead of leaving production code on `list()` to suit the stub.
3. Add a regression test in `test/assessment-view.test.mjs`: one `startAssessmentSupervisor().kick()` cycle on a
   temporary journal with one accepted job calls `store.list()` **zero** times and `structuredClone` **zero**
   times (count both with a wrapper in the test). The review's probe measured `{lists:1, views:1, clones:1}` before the fix.
4. Benchmark (S1): in `bench.mjs` take ONE read-only snapshot of the journals into a temp directory outside the
   live config dir and use it for both runs; record in the JSON: exact base commit id, head commit id, node
   version, the command line, and sha256 of each input file. Measure **both** the inner `tick()` and one full
   supervisor cycle (tick plus watcher refresh), and report them as two separate rows. Re-run on the current
   `main` as base and on your head, 50 cycles each. Update the report.

5. **Second review (opencode, verdict accept, should-fix).** Two sibling write sites near `src/assessment.mjs:661`
   still spread frozen cached records without `structuredClone`: the superseded-revision loop
   (`write({ ...other, state: 'superseded', ... })`) and the `peers` map
   (`({ ...peer, state: 'queued', ... })`). Apply the same pattern as the other hardened writers
   (`write(structuredClone({ ... }))`), or show in the report that `write()` never mutates nested fields so no
   clone is needed. Add a test that exercises the superseded path against `view()` objects. Also record in the
   report that the head clone count of 0 depends on the journal contents (no tasks needing a clone), not only on the change.

Files: src/assessment.mjs, test/assessment-supervisor-events.test.mjs, test/assessment-view.test.mjs, tasks/reports/ql-perf-supervisor-no-clone.md, tasks/reports/ql-perf-supervisor-no-clone/

## How to verify
```bash
node --check src/assessment.mjs && node --test test/assessment-view.test.mjs test/assessment-supervisor-events.test.mjs && bash -lc 'npm test'
```
0 failures. The report's full-cycle row must show 0 `structuredClone` calls on head; if it does not, say so and find the remaining caller.
