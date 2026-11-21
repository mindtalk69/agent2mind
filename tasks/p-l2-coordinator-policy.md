# Task: P-L2 — coordinator policy

Type: core

## Goal
Move coordinator exclusion from the hardcoded `COORDINATORS` constant into project policy (`policy.coordinators`, defaulting to `['claude', 'hermes', 'jev']`) so a project can remove `claude` from `policy.coordinators` and assign it a worker lane, while `hermes` and `jev` remain non-workers unconditionally. Report invalid `policy.coordinators` values explicitly instead of silently ignoring them.

Files:
- src/plan.mjs
- src/strategy.mjs
- src/cli.mjs
- test/coordinator-policy.test.mjs

## Classification and review
- Complexity: moderate; policy normalization + coordinator eligibility check.
- Incorrect-result impact: high — must never allow `hermes` or `jev` to become workers or break default `claude` exclusion for existing projects.
- Review depth: high-impact; independent reviewer from a different model family than codex.
- Base: `main` after P-L1 merge

## Behavior
1. **Coordinator resolution helper (`resolveCoordinators(policy)` in `src/plan.mjs`)**:
   - `NON_WORKER_COORDINATORS = Object.freeze(['hermes', 'jev'])` are always excluded, even if omitted from `policy.coordinators` or assigned a lane.
   - `DEFAULT_COORDINATORS = Object.freeze(['claude', 'hermes', 'jev'])`.
   - When `policy?.coordinators` is `undefined` or `null`, active coordinators are `new Set(DEFAULT_COORDINATORS)` and `error: null`.
   - Validation of `policy.coordinators`:
     - Must be an array of non-empty lowercase strings; additionally, if it omits `'hermes'` or `'jev'` or if a lane attempts to use `'hermes'` or `'jev'`, `hermes` and `jev` remain excluded and `validatePlan` records a blocking finding (`code: 'invalid-coordinators'`) when `policy.coordinators` is not an array, contains non-strings/empty strings, or attempts to make `hermes`/`jev` eligible workers.
     - If `policy.coordinators` is a valid array (for example `['hermes', 'jev']`), `claude` is no longer in the excluded coordinator set and can be assigned a lane like any other worker.
2. **Eligibility & Plan Validation (`src/plan.mjs`)**:
   - `workerEligible(worker, task, options)` checks `NON_WORKER_COORDINATORS` (`hermes`, `jev` are never eligible) and checks the effective coordinator set from `options.coordinators` / `options.policy?.coordinators` (defaulting to `DEFAULT_COORDINATORS`).
   - `assignmentForTask(task, workers, options)` forwards `options` to `workerEligible`.
   - `validatePlan(plan, { workers, fleet, policy, now })` resolves `coordinators` from `policy?.coordinators ?? fleet?.policy?.coordinators`:
     - If `coordinators` is invalid (not an array when defined, or contains invalid entries, or a lane in `fleet.lanes` / `workers` assigns `hermes` or `jev`), emits a blocking finding (`code: 'invalid-coordinators'`).
     - Passes the resolved `coordinators` set into `workerEligible` and `assignmentForTask`.
   - `dispatchGate(plan, { taskId, revision, workers, policy, at })` also forwards `policy` / `coordinators` into `assignmentForTask`.
3. **Strategy / Fleet preservation (`src/strategy.mjs`, `src/cli.mjs`)**:
   - In `src/strategy.mjs` (`fleetJson` / `mergeFleet`), if a project or strategy policy defines `coordinators`, preserve `policy.coordinators` in `fleet.json` (and keep `policy.exclude` aligned when `coordinators` is not overridden).
   - In `src/cli.mjs` (`workplan` `fleetFor`), forward `found.fleet.policy` into `validatePlan` and `dispatchGate`.

## Acceptance criteria
- [ ] the default behaviour (`['claude', 'hermes', 'jev']` excluded) is unchanged for every existing project
- [ ] a project that removes `claude` from `policy.coordinators` (e.g. `coordinators: ['hermes', 'jev']`) can assign `claude` a lane
- [ ] `hermes` and `jev` are never eligible, even if a project removes them from `policy.coordinators` or lists them in `lanes`/`workers`
- [ ] an invalid `policy.coordinators` value (e.g. non-array, empty/non-string entries, or attempting to enable `hermes`/`jev`) is reported as a blocking finding, not silently ignored
- [ ] Existing tests and lint still pass

## How to verify
```bash
node --check src/plan.mjs src/strategy.mjs src/cli.mjs
node --test test/coordinator-policy.test.mjs test/plan.test.mjs
npm test
```

## Constraints
- No new dependencies.
- Do not commit `package-lock.json`.
