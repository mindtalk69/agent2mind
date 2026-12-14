# RT1: pure Run Tree model (derive objective, tasks, attempts, relationships, totals from recorded evidence)

Type: core (no DOM, no network) · Impact: moderate (read-only derivation) · Plan: `tasks/run-tree-plan.md`
Independent review required before merge; RT2 (the view) depends on this being merged.

Files: public/run-tree-model.js, test/run-tree-model.test.mjs, tasks/reports/run-tree-rt1.md

## Pattern to copy
`public/exec-model.js` and `public/arch-model.js` (pure ES module / IIFE exposing a function, tested without a DOM in `test/exec-model.test.mjs`, `test/architecture-model.test.mjs`). Match how those export (check `public/atomic-view.js` and `test/atomic-view.test.mjs` for how a browser script is loaded by a node test).

## Signature
`buildRunTree(input, opts?) -> RunTree` where `input = { tasks, coordination, gates, plans? }` is exactly what the dashboard already holds (`store.tasks`, `store.coordination`, `store.gates`, and the plan records from `/api/plans` where present). No fetching inside. `opts = { objectiveId?, now? }`; with no `objectiveId`, select the most recent objective that has any task or event.

`RunTree = { objective, orchestrator, nodes, edges, summary, warnings }`
- `objective`: `{ id, title, project, state }` from the recorded objective event/plan; never invented.
- `orchestrator`: the project orchestrator recorded for that objective (agent + model) or `null` (then `warnings` says so).
- `nodes[]`: one per **attempt**: `{ id, taskId, attemptId, attempt, agent, model, title (one line), stage, status, statusLabel, tone, needsOperator, startedAt, endedAt, elapsedMs, cost, parentId, retryOf, reviewOf }`.
- `edges[]`: `{ from, to, kind }` with `kind` in `parent | retry | review`, one per recorded relationship only.
- `summary`: `{ running, openDecisions, failed, cost: { recordedUsd, attemptsWithCost, attemptsTotal, partial } }`, computed over **all** attempts of the objective regardless of any collapse state (the view collapses; the model never does).

## Rules (each is an acceptance item with a test)
1. **Only recorded relationships become edges.** `parentId` comes from a task's recorded `dependsOn` (first/only parent shown, extra parents kept as extra `parent` edges). A task that is tied to the objective (`objectiveId`) but has no recorded parent attaches to the objective; no guessed lineage, and a `warning` lists it as "parent not recorded".
2. **Retry keeps the failed attempt.** Two attempts of one task (`attempt` 1 failed, `attempt` 2 later) produce two nodes and one `retry` edge from the failed to the new attempt. The failed node is never dropped or overwritten, even if the store keeps only a capped `attempts[]` (use what is present, warn if capped).
3. **Execution, review, acceptance stay distinct.** `stage` is one of `execution | review | acceptance`, from the recorded task state (`executing`, `verifying`, `accepted`, review tasks carry `reviewOf`); a finished worker is not "accepted". Status words: running, queued, done (execution finished), in review, accepted, failed, blocked, **needs you**.
4. **"Needs you" only for an outstanding operator decision**: task or plan state `awaiting-human`, or an open entry in `gates`. `awaiting-orchestrator` is shown as "orchestrator deciding", not "Needs you". Tone and label both carry it (never colour alone).
5. **Cost is counted once and only if recorded.** No actual cost exists in the records today (the repo only has a policy `limits.costUsd`); `cost` is `null` per attempt unless a record carries it, `recordedUsd` sums each attempt once (dedupe by `attemptId`), and `partial` is true whenever `attemptsWithCost < attemptsTotal`. Never estimate. If you find a recorded cost field, cite its file and line in the report.
6. Elapsed: `endedAt - startedAt`, or `now - startedAt` for a running attempt; `null` if no start is recorded (shown as "not recorded").
7. Deterministic: same input -> same output, no `Date.now()` except through `opts.now`; ids stable across refreshes so the view can preserve selection and expansion.

## Fixture (shared with RT2)
Export a builder in the test file (and mention it in the report) for: one objective, one orchestrator, two **parallel** tasks A and B with no dependency, task C depending on A, an open operator gate on B, A first failing (attempt 1) then succeeding (attempt 2), one review task with `reviewOf`. Assert the exact node/edge/summary values.

## Also test
objective with a task lacking a parent; task with two parents; capped `attempts[]`; missing `startedAt`; empty input returns an empty tree and a warning instead of throwing; collapse is not a model input (summary identical regardless).

## How to verify
```
node --check public/run-tree-model.js
node --test test/run-tree-model.test.mjs
bash -lc 'npm test'
```
Report `tasks/reports/run-tree-rt1.md`: the record fields you relied on (file + line each), anything you could not derive, the cost finding.
