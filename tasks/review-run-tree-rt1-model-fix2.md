# Review (read-only): RT1 Run Tree model, fix round 2

Range: `b5faa34..537e6a3` on `agent/agy/run-tree-rt1-model-fix2`. Fix brief: `tasks/run-tree-rt1-model-fix2.md`. Previous review: `tasks/reviews/run-tree-rt1-model-fix-codex-review-2026-12-16-43f8abe.verdict.json` (B1, B2, B4, B5 confirmed fixed; B3 and B6 left open). Do NOT edit implementation files; write one verdict JSON under `tasks/reviews/`.

Files: tasks/reviews/

Check, with evidence (revert only the relevant part on a temp copy of `public/run-tree-model.js` and show which test fails):
1. B3: an Orca task's bare dependency or gate id resolves inside its recorded run before any plain task. Re-run your earlier probes: plain `prep` plus `orca:run-a:prep` and `orca:run-a:deploy` (deploy's parent edge must come from the Orca prep, the plain task must not be marked Needs you); `prep` in two Orca runs under different objectives; one bare id matching two runs of the selected objective with no recorded run (warning, no edge).
2. B6: rows sharing a task id keep the union of attempts. Re-run your earlier probe in both row orders: nodes, edges and summary must be identical (recordedUsd 0.60, attemptsTotal 2, failed 1). Also try three rows and a conflicting cost for the same attempt id (null for that attempt plus a warning, still order independent).
3. Regressions: B1, B2, B4, B5 tests still fail without their fixes; retry keeps the failed node; orphans grouped with a warning; "Needs you" only for awaiting-human or an open gate; limits.costUsd never read as cost; totals ignore collapse state.
4. Scope: only `public/run-tree-model.js`, `test/run-tree-model.test.mjs`, `tasks/reports/run-tree-rt1.md`; no DOM, no network, no `src/` change, no Date.now.

Verify: `node --check public/run-tree-model.js && node --test test/run-tree-model.test.mjs && bash -lc 'npm test'` (orchestrator saw 20 targeted pass and 2825 total, 0 fail; with the previous model the two new tests, B3 and B6, fail and the other 18 pass). Say what you could not check.
