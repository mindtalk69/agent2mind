# Review (read-only): RT1 Run Tree model, fix round

Range: `c1188b3..43f8abe` on `agent/agy/run-tree-rt1-model-fix-run-101`. Brief of the fix: `tasks/run-tree-rt1-model-fix.md`. Earlier rejection: `tasks/reviews/run-tree-rt1-model-codex-review-2026-12-15-6444e1e.verdict.json` (six blocking findings B1 to B6). Do NOT edit implementation files; write one verdict JSON under `tasks/reviews/`.

Files: tasks/reviews/

For each earlier finding, check on a temp copy of `public/run-tree-model.js` that the fix is real and that its new test fails without it (revert just that part, show which test fails):
1. B1: the `Date.now()` fallback is gone; output depends only on `opts.now`.
2. B2: a running dispatch linked to the objective only by its branch name counts in `summary.running`.
3. B3: bare Orca task ids in gates and dependencies match run-qualified ids, so edges and open decisions are kept.
4. B4: an open gate no longer removes an attempt from the failed total.
5. B5: object-valued cost fields such as `{usd: 2}` are not counted as cost.
6. B6: the cost total is the same for any ordering of the same records, and each cost is counted once.
7. Regressions: retry keeps the failed node, orphans are grouped with a warning and get no invented parent, "Needs you" only for awaiting-human or an open gate, `limits.costUsd` is never read as a cost, totals ignore collapse state.
8. Scope: only `public/run-tree-model.js`, `test/run-tree-model.test.mjs`, `tasks/reports/run-tree-rt1.md`; no DOM, no network, no `src/` change.

Verify: `node --check public/run-tree-model.js && node --test test/run-tree-model.test.mjs && bash -lc 'npm test'` (orchestrator saw 18 targeted and 2793 total after a rebase, 0 fail; exactly six new tests fail on the old model). Say what you could not check.
