# Review: R1 supervisor no-clone, fix revision

Independent review only. Do not edit implementation files.

## Objective
Re-review the R1 fix (supervisor reads the job store through `store.view()` instead of cloning it each cycle). The earlier review (pi, REJECT) found B1 (blocking): `refreshWorktreeWatchers` still deep-cloned the store every supervisor cycle through `store.list()`; and S1 (should-fix): benchmark artifacts lacked commit ids and input hashes. opencode raised a should-fix: two `submit()` write sites near `src/assessment.mjs:661` copy cached records without cloning.

## Exact range
- base: `e25f3d2b284d11a5e31d3ddcca55df05f9e3c5ca` (e25f3d2, the previous R1 head)
- head: `8cacba64e5b1b447799b4f2c3ff37aac5c245f9c` (8cacba6, branch `agent/agy/ql-perf-supervisor-no-clone-fix-r51ef6499fb028fdd`)
Review `git diff base...head` and the surrounding code. The R1 change itself (base vs main) was already reviewed.

## Check
1. B1 is fixed: `refreshWorktreeWatchers` is read-only via `view()`; no other per-cycle `list()` / `structuredClone` remains on the supervisor path.
2. The superseded-revision and peers write sites in `submit()` clone (or provably never mutate nested fields); no cached frozen object is mutated or leaked to a caller that mutates it.
3. The new regression tests really assert 0 `list()` and 0 `structuredClone` across one `kick()` cycle, and would fail without the fix.
4. Benchmark: one shared snapshot, commit ids and input hashes recorded, inner tick and full cycle reported separately, and the report states that the 0-clone count depends on journal contents.
5. No scope creep, no deleted or skipped tests.

## Verify (run, report exact output)
`node --check src/assessment.mjs && node --test test/assessment-view.test.mjs test/assessment-supervisor-events.test.mjs && bash -lc 'npm test'`
Run `npm test` in the background and poll; do not hold one shell call past 50 s.

## Deliverable
`tasks/reviews/ql-perf-supervisor-no-clone-fix-<reviewer>-review-<date>.verdict.json` with verdict accept|reject, findings (id, severity blocking|should-fix|nit, file, line, summary, details), checks performed, unverified areas. Separate blocking from non-blocking.

Files: tasks/reviews/
