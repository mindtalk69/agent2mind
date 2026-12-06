# Task: validated roles save, orchestrator profile endpoints, project owner selection

Type: api

## Goal
This is task T3 of the per-project orchestrator plan (`tasks/per-project-orchestrator.plan.md`), on
top of T1 (`src/orchestrator-owner.mjs`) and T2 (`validateOrchestratorProfile(s)` and
`validateProjectOrchestrator` in `src/role-validate.mjs`).

Fix a data-loss bug: `/api/roles/save` (`src/server.mjs:797-801`) calls
`RC.saveRoles({ roles: b.roles })`, so since T1, saving from the current Settings page drops
`orchestratorProfiles` and `defaultOrchestratorProfile`. Then add validated endpoints to manage
profiles and to pick a project's owner. The owner is stored in the strategy; Apply (T4) writes it
into the project's fleet.json.

Files:
- src/server.mjs
- test/roles-routes.test.mjs

## Classification and review
- Required capabilities, tools, permissions and environment: api; Node ≥20.
- Complexity and ambiguity: moderate.
- Incorrect-result impact: high. This writes the role store and the strategy; a hole bypasses the
  role gate or loses profiles.
- Review depth: high-impact.
- Independent reviewer: a separate session chosen by Hermes, plus an orchestrator line review.
- Base: main after T2 merged.

## Scope
- In scope (all inside `src/server.mjs`, next to the existing `/api/roles*` routes around line 789):
  1. **`POST /api/roles/save`.** Load the current roles (`RC.loadRoles()`) and save
     `{ roles: b.roles, orchestratorProfiles, defaultOrchestratorProfile }`. Each of the two
     fields comes from the body when the body has that key (`Object.hasOwn`), else from the
     current file.
     - When the result has profiles or a default, run
       `validateOrchestratorProfiles(merged, providers, { agents })`, with providers from
       `PR.loadProviders().providers` and agents from the cached scan, the same source
       `/api/roles/test` uses.
     - On errors, respond `400 { ok:false, errors }` and do not write.
     - Response: `{ ok:true, roles, orchestratorProfiles, defaultOrchestratorProfile, backup }`.
  2. **`GET /api/roles/orchestrator-profiles`.** Responds
     `{ ok:true, profiles: orchestratorProfiles(loadRoles()), default: defaultOrchestratorProfile || 'default' }`,
     where `profiles` includes the implicit `default`.
  3. **`POST /api/roles/orchestrator-profiles`.** Body `{ name, profile }`; `profile: null` deletes.
     - Merge into the current roles, validate with `validateOrchestratorProfiles`, and save with
       `RC.saveRoles` (its backup applies).
     - Deleting the profile named in `defaultOrchestratorProfile`, or one a project currently
       selects (any `strategy.projects[*].policy.orchestrator`), gives 409 with the referencing
       projects listed.
     - Deleting `default` gives 400.
  4. **`POST /api/projects/:name/orchestrator`.** Body `{ profile }` (a string, or null to clear).
     - Unknown project: 404.
     - Validate with `validateProjectOrchestrator({ policy: { ...currentFleetPolicy, orchestrator: profile }, lanes: currentFleetLanes }, loadRoles())`,
       reading the project's fleet with the existing `readProjectFleet` helper or the project
       fleet reader the server already uses.
     - On errors: 400 with the errors.
     - On success: set `strategy.projects[name].policy.orchestrator = profile` (delete the key when
       null), `saveStrategy`, and respond
       `{ ok:true, project, profile, owner, applyRequired: true }`.
     - Do not write fleet.json here; Apply does that.
  5. **The new POST routes** are state-changing, so they already sit behind the merged same-origin
     guard. Do not add another.
  6. **`test/roles-routes.test.mjs`.** Follow its existing server-spawn pattern with temp state.
     Add:
     - a save without profile keys keeps the stored profiles (regression test for the bug);
     - a save with an invalid profile gives 400 and the file is unchanged;
     - profile create, list and delete;
     - delete of a referenced profile gives 409;
     - delete of `default` gives 400;
     - project select with a valid profile writes the strategy;
     - project select with an unknown profile gives 400;
     - an owner with a lane gives 400 unless `allowOwnerLane`.
- Out of scope - do NOT touch: `src/role-*.mjs`, `src/orchestrator-owner.mjs`, `src/strategy.mjs`,
  `public/`, existing test assertions.

## Acceptance criteria
- [ ] The regression test proves profiles survive a legacy save.
- [ ] All the cases above pass; existing tests unchanged and green; `npm test` is green.
- [ ] `node --check src/server.mjs`.

## How to verify
```bash
node --check src/server.mjs
node --test test/roles-routes.test.mjs test/server-origin-guard.test.mjs
npm test
```

## Review evidence
- Actual test results: fill at handoff.
- Reviewers inspect the diff and surrounding context; report blocking findings, nonblocking
  suggestions, checks performed, and unverified areas. Do not modify implementation files. Write
  `tasks/reviews/<name>.verdict.json`.

## Recovery
- Budget: maxAttempts 1. High-impact task failures return to the Orchestrator.

## Constraints
- No new dependencies. Match existing style; no unrelated refactors.
