# Review (read-only): RT1 Run Tree model

Range: `cf086c9..6444e1e` on `agent/agy/run-tree-rt1-model-r5cb1091e7fe4c11c`. Brief under review: `tasks/run-tree-rt1-model.md` (plan `tasks/run-tree-plan.md`). Do NOT edit implementation files; write one verdict JSON under `tasks/reviews/` (same shape as earlier verdicts: verdict, findings, checks, unverified).

Files: tasks/reviews/

Check, with evidence (mutate on a temp copy of public/run-tree-model.js; show which test fails):
1. Diff touches only public/run-tree-model.js, test/run-tree-model.test.mjs, tasks/reports/run-tree-rt1.md; no DOM, no network, no src/ change.
2. Edges come only from recorded dependsOn / retry / review links. A task with no recorded parent is grouped under the objective with a warning and gets no invented parent edge. Mutation: invent a parent for orphans.
3. A retry keeps the failed attempt node and adds one retry edge failed -> new. Mutation: drop the failed node.
4. Stage (execution, review, acceptance) comes from recorded state and stays distinct. "Needs you" only for awaiting-human or an open gate; awaiting-orchestrator is not Needs you. Mutation: treat awaiting-orchestrator as needsOperator.
5. Cost is null unless a record carries an explicit numeric costUsd/cost; counted once; partial labelled; limits.costUsd is never read as a cost. Mutation: sum limits.costUsd.
6. summary totals cover every attempt, with no dependency on collapse state or node order.
7. Determinism: line ~448 falls back to Date.now() when opts.now is absent. The brief says no Date.now except through opts.now. Judge whether this is a blocking deviation or an acceptable default, and say so.
8. The report's four gaps (no per-attempt worker model, no orchestrator model on plans, no objective link on dispatch tasks, no parent lineage without a plan) are real: spot-check two against src/live-state.mjs and src/plan.mjs.
Verify: node --check public/run-tree-model.js && node --test test/run-tree-model.test.mjs && bash -lc 'npm test' (orchestrator saw 12 targeted, 2787 total, 0 fail). Say what you could not check.
