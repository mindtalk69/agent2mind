# Fix 1: Run Tree plan wiring must keep the default orchestrator for projects without a fleet

Base: branch `agent/codex/run-tree-plans-wiring` (head `39f9f49`, rebased on main, plus this brief). Small, bounded fix. Independent review (agy) follows.
Files: public/app.js, test/run-tree-plans.test.mjs, tasks/reports/run-tree-plans.md

The plan loading, the `runtreePlansFor` helper, the `planSummary` additions and the activity-timer refresh are correct and verified (9/9 new tests, 183 related, 3004 full, 7 of 9 fail on main). Keep all of that. One behaviour regressed.

## Defect (introduced on this branch)
On `main`, `runtreeResolveOrchestrator(project, roleProfiles)` for a project that has no `fleet` falls through to the role profile defaults: `policy` is null, the profile name is `entry.default || 'default'`, and the orchestrator is the default profile's agent and model (AGENTS.md rule 12: when a project names no profile the implicit default profile applies). This branch adds `if (!project?.fleet) return null;` at the top, and `runtreeBuild` only resolves when `scope.project` is set. So a project with no fleet, or the whole-run scope with no project, now shows "orchestrator not recorded" where it showed the default orchestrator. The operator's requirement is that a project does not need a fleet and the view must work the same without one. My earlier brief listed "no fleet" next to "orchestrator not resolvable" and was misread; correct reading: an absent fleet changes nothing about the orchestrator; only a role profile that cannot be resolved gives "not recorded".
Test 8 ("a fleetless project has no profile fallback") asserts the wrong behaviour and must change.

## Fix
1. `public/app.js`, `runtreeResolveOrchestrator`: remove the `if (!project?.fleet) return null;` line and read the policy as on main: `const policy = (project && project.fleet && project.fleet.policy) || null;`. It returns null only when the role profiles or the profile cannot be resolved, as on main.
2. `public/app.js`, `runtreeBuild`: resolve the orchestrator in every scope as on main (`orchestrator = runtreeResolveOrchestrator(archProject(), S && S.roleProfiles)` in a try/catch with null on failure); remove the `if (scope.project)` guard.
3. Keep the other `runtreeBuild` change (blanking `coordination.plan` when its project differs from `scope.project`).

## Tests (in `test/run-tree-plans.test.mjs`; the new ones must fail on the current head)
1. Replace test 8's second half: a project with no `fleet` resolves the default orchestrator profile (agent and model from `roleProfiles.orchestrator` default); the same with no project at all (whole-run scope); a project whose fleet names a profile that is not in `roleProfiles` gives null; role profiles missing gives null. Use the harness test 8 already uses for `runtreeResolveOrchestrator`.
2. Keep tests 5 and 7 (null orchestrator renders "orchestrator not recorded"; empty fleet keeps coordination and live history).
3. Plan ordering by `updatedAt` stays tested (the first half of test 8).
Update the report: remove any text that says a fleetless project has no profile fallback; say the orchestrator resolution is unchanged from main.

## How to verify
```bash
node --check public/app.js
node --test test/run-tree-plans.test.mjs test/run-tree-*.test.mjs
bash -lc 'npm test'
```
The new orchestrator test must fail on the current head; say so.
