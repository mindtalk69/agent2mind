# Task: Run Tree reads recorded plans, with or without a fleet

Type: core (UI data wiring, read-only), moderate impact. Base: `main`. Independent review follows.
Files: public/app.js, public/run-tree-model.js, src/plan.mjs, test/run-tree-plans.test.mjs, tasks/reports/run-tree-plans.md

## Problem
`public/app.js` (the Run Tree data assembly, around line 5547) calls `mod.buildRunTree({ tasks, coordination, gates, plans: [], orchestrator }, ...)`. The model already accepts plans (`normalizePlans`, `collectObjectives` in `public/run-tree-model.js`: it reads `plan.objectiveId || plan.id`, `plan.objective`, `plan.project`, `plan.state`, `plan.tasks[].id|taskId`, branch fields, and timestamps `updatedAt/lastAt/createdAt`), but the UI never loads plans, so an objective that exists only as a recorded plan is never shown. `GET /api/plans` already returns every plan through `planSummary` (`src/plan.mjs` around line 1256): id, revision, state, objective, project, authorization, tasks (id, state, agent, attempt, dependsOn), counts. It has no timestamps, no `objectiveId`, no orchestrator and no `projectRoot`.

## Requirement from the operator: a project does not need a fleet
Not every project has a fleet, and a project's fleet is sometimes removed. The Run Tree must work in all of these cases:
1. **No `docs/agents/fleet.json` or no lanes** (project discovery in `src/scan.mjs` accepts any git repo, so such a project is in `S.scan.projects`): its recorded plans, coordination and tasks still show. Nothing in the Run Tree data path may read fleet lanes, lane names or `hasFleet`.
2. **Fleet removed after work was recorded**: an agent or model named in a plan task, attempt or coordination record that is no longer in any fleet still shows on its card, taken only from the record. Never look an agent up in current lanes to decide whether to show it.
3. **Orchestrator not resolvable** (no profile, no fleet, `runtreeResolveOrchestrator` returns null): the objective is still listed with an orchestrator line that says it was not recorded. It must not hide the objective, throw, or show an error box.
4. Project selection behaviour is unchanged. A project that has disappeared from the scan (directory gone) still resets the selection as today; record that as a known limit in the report.

## Change
1. **UI** (`public/app.js`): load `/api/plans` for the Run Tree, following how the architecture view already fetches and refreshes other server data (find the pattern first; do not add a second timer). Pass the plans of the current project into `buildRunTree`. Failure or an empty list means `plans: []` with no error text (the empty-state box was removed on purpose). A refresh must keep the operator's selection and expanded branches, as the existing live updates do.
2. **Pure helper** (`public/run-tree-model.js`, exported, DOM-free so node can test it): `runtreePlansFor(rawPlans, projectName)` returns the plans of that project (match `plan.project === projectName`; when the UI scope is the whole Orca run with no project, return all). It accepts `{plans: [...]}` or an array and never throws on junk.
3. **Server** (`src/plan.mjs`, `planSummary`, additive only): if the tree needs them for ordering or labels, add `updatedAt`, `objectiveId` and the orchestrator from the plan record. Every existing field and every existing plan test stays unchanged. If the model works without them, change nothing here.
4. Derive every relationship and state from recorded evidence; no guessing lineage. A plan task with an `agent` and no recorded attempt shows as queued or planned, not running.

## Tests (new `test/run-tree-plans.test.mjs`; 1 to 4 must fail on main)
1. `runtreePlansFor` filters by project, accepts both input shapes, returns `[]` for null, strings and malformed entries.
2. A plan-only objective (no coordination, no tasks in the live store) in a project with no fleet appears in `buildRunTree` as an objective with its plan tasks.
3. A plan task whose agent is not in any fleet (fleet absent) shows that agent and the recorded state on its card.
4. The call site in `public/app.js` no longer passes a literal `plans: []`: if `test/run-tree-view.test.mjs` can load the app functions, test it there; otherwise a static assertion on the source is acceptable, and say which you used.
5. An unresolvable orchestrator (null) still lists the objective with a "not recorded" orchestrator line (guard; may already pass).
6. `GET /api/plans` shape is unchanged for existing fields (run the existing plan tests).
Report in `tasks/reports/run-tree-plans.md`: what changed, which tests fail on main, the fleet-less cases covered, the known limit from requirement 4.

## How to verify
```bash
node --check public/app.js public/run-tree-model.js src/plan.mjs
node --test test/run-tree-plans.test.mjs test/run-tree-model.test.mjs test/run-tree-view.test.mjs
bash -lc 'npm test'
```
