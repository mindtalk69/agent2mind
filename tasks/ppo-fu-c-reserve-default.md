# Task: reserve the profile name "default" (PPO follow-up C)

Type: api

## Goal
Operator decision (2026-12-06): the name `default` is reserved for the implicit profile, which is
built from the orchestrator role. In `src/server.mjs` `POST /api/roles/orchestrator-profiles`,
refuse `name === 'default'` with any non-null profile:
`400 { ok:false, errors:['"default" is reserved for the built-in profile; edit the Orchestrator role instead'] }`.
Deleting `default` is already refused.

`POST /api/roles/save` with `orchestratorProfiles` containing a `default` key gets the same 400.

Files:
- src/server.mjs
- test/roles-routes.test.mjs

## Scope
- In scope: the two refusals, plus tests: POST of `default` gives 400; save with a `default` key gives
  400; other names are unaffected.
- Out of scope - do NOT touch: other files and existing assertions.

## Classification and review
- Required capabilities, tools, permissions and environment: api; Node ≥20.
- Complexity and ambiguity: low.
- Incorrect-result impact: low.
- Review depth: routine.
- Base: main.

## Acceptance criteria
- [ ] The new cases pass; `npm test` gives 0 fail.

## How to verify
```bash
node --check src/server.mjs
node --test test/roles-routes.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1.
