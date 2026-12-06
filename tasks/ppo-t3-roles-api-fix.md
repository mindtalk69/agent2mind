# Task: PPO T3 review fixes (owner clear must store null; validate profiles only when they change)

Type: core

## Goal
These are the orchestrator review findings on PPO T3 (branch
`agent/codex/ppo-t3-roles-api-r27d071aa0908722a`). Fix them on that branch.

1. **Blocking.** `POST /api/projects/:name/orchestrator` with `profile: null` deletes
   `strategy.projects[name].policy.orchestrator`. Since PPO T6, Apply's `mergeFleet` keeps the old
   fleet value when the generated policy has none. Deleting therefore never clears fleet.json.
   PPO T4 (`tasks/ppo-t4-owner-apply.md` step 2) defines an explicit `null` as "clear". Store
   `policy.orchestrator = null` instead of deleting it, and respond `profile: null`.
2. **Nonblocking, fix here.** `POST /api/roles/save` validates the *stored* profiles against the live
   scan even when the body changes no profile key. With agy temporarily not ready, an unrelated
   role save would return 400. Run `validateProfiles` only when the body has
   `orchestratorProfiles` or `defaultOrchestratorProfile`. Keep the merge, which preserves stored
   profiles, unconditionally.
3. **Also include** any blocking finding the independent T3 review reports, listed under
   "Reviewer findings" below if present.

Files:
- src/server.mjs
- test/roles-routes.test.mjs

## Classification and review
- Required capabilities, tools, permissions and environment: core/api; Node ≥20.
- Complexity and ambiguity: low.
- Incorrect-result impact: high. Owner clearing silently fails; unrelated saves are blocked.
- Review depth: high-impact (role store and strategy writes); orchestrator re-review of the combined
  branch.
- Base: the T3 branch above.

## Scope
- In scope:
  - the two changes above;
  - tests in `test/roles-routes.test.mjs`:
    - select a profile, then clear with null: the strategy has `policy.orchestrator === null`, and
      the response has `profile: null`;
    - a legacy roles save, with stored profiles whose agent is absent from the scan, returns 200
      and keeps the profiles;
    - a save that changes a profile key still validates (400 on an invalid one).
- Out of scope - do NOT touch: other routes, other files, existing assertions.

## Acceptance criteria
- [ ] The new cases pass; `node --test test/roles-routes.test.mjs` is green; `npm test` gives 0 fail.

## How to verify
```bash
node --check src/server.mjs
node --test test/roles-routes.test.mjs test/server-origin-guard.test.mjs
npm test
```

## Reviewer findings
- None blocking (codebuddy and opencode accepted). opencode notes N1–N5 are nonblocking and stay out of scope; they are logged as follow-ups.

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies; no unrelated refactors.
