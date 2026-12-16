# Review (read-only): RT1 Run Tree model, fix round 3

Range: `e48dcf3..b541f04` on `agent/agy/run-tree-rt1-model-fix3`. Fix brief: `tasks/run-tree-rt1-model-fix3.md`. Previous review: `tasks/reviews/run-tree-rt1-model-fix2-codex-review-2026-12-16-537e6a3.verdict.json` (B3 plain exact match skips multi-run ambiguity; B6 tied snapshots order dependent). Do NOT edit implementation files; write one verdict JSON under `tasks/reviews/`.

Files: tasks/reviews/

Check, with evidence (revert only the relevant part on a temp copy of `public/run-tree-model.js` and show which test fails):
1. B3: re-run your probe (plain `prep`, `orca:run-a:prep`, `orca:run-b:prep`, plain consumer with dependsOn ['prep'] and no recorded run): warning and no edge. The worker also made plain plus ONE Orca match ambiguous for an owner with no recorded run; judge whether that is acceptable or breaks a case that used to resolve (an owner WITH a recorded run must still resolve inside its run first; a plain-only or Orca-only single match must still resolve).
2. B6: re-run your probe (failed job#1 plus two tied job#2 snapshots with different dependsOn, review state and cost), all six permutations of the three rows: identical nodes, edges, summary. Also try snapshots that tie but differ only in a field the tie-break may not see (title, description, timestamps formatted differently).
3. Regressions: B1, B2, B4, B5, round-2 B3 and B6 tests still fail without their fixes; retry keeps the failed node; orphans grouped with a warning; "Needs you" only for awaiting-human or an open gate; limits.costUsd never read as cost; totals ignore collapse state.
4. Scope: only `public/run-tree-model.js`, `test/run-tree-model.test.mjs`, `tasks/reports/run-tree-rt1.md`; no DOM, no network, no `src/` change, no Date.now.

Verify: `node --check public/run-tree-model.js && node --test test/run-tree-model.test.mjs && bash -lc 'npm test'` (orchestrator saw 22 targeted pass and 2827 total, 0 fail; with the fix2 model the two new tests fail and the other 20 pass). Say what you could not check.
