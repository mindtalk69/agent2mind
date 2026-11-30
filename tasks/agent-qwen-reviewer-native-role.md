# Task: reviewer role accepts provider "native" (agent's own CLI login)

Type: core

## Goal
`data/roles.json` has `reviewer: {provider: "native", model: "hy3"}`: codebuddy reviews on its own WorkBuddy login. The
Settings Test fails with `provider "native" is not registered` because the role check only knows registry providers.
Teach the role check what "native" means for the reviewer role, without any network call. Plan
`tasks/reviewer-native-role.plan.json` r1, task N1.

Files:
- src/role-validate.mjs
- src/server.mjs
- public/roles.js
- test/role-validate.test.mjs
- test/roles-routes.test.mjs
- test/roles-ui.test.mjs

## Spec
1. `src/role-validate.mjs`:
   - `export const NATIVE_PROVIDER = 'native';`
   - `export function nativeAgentFor(model, agents = [])` -> the first agent row with `ready === true` whose
     `model.value === model` (scan rows carry `model: {value, source}`; also accept a plain string `model`) or whose
     `models` array includes `model`; else `null`.
   - Add an options argument `{ agents = [] }` to `validateRoleAssignment(roleId, cfg, providers, opts)`,
     `validateEffortAndFallback(roleId, cfg, providers, opts)` and `validateRoleConfig(roleId, cfg, providers, opts)`
     (validateRoleConfig already takes `{stateDir, env}`: add `agents` there). Existing callers keep working.
   - Provider `native`:
     - roleId `reviewer`: skip the registry and key checks; instead require `nativeAgentFor(model, agents)`, else the
       error `no ready agent runs "<model>" on its own login`. Same rule for each reviewer fallback entry whose provider
       is `native`.
     - any other role (primary or fallback): error `provider "native" is only for the reviewer role (it runs on the reviewer agent's own CLI login)`.
   - `testRoleConnection(roleId, cfg, providers, {..., agents = []})`: for reviewer + native, after validation, return
     `{roleId, provider: 'native', model, ok: true, native: true, agent: <id>, modelFound: true, latencyMs: null, count: null, models: [], error: null}`
     WITHOUT calling `discoverImpl` or `keyImpl` (never probe a WorkBuddy key - Tencent Token Plan terms). An invalid
     native config returns the usual `{ok:false, error:'invalid config', errors}`.
2. `src/server.mjs`: `/api/roles/test` and `/api/roles/apply` pass `{ agents: (await state()).scan.agents || [] }`
   (the cached scan, `state()` at line ~169; do not call `scanAllAsync()` per request).
3. `public/roles.js`: in `testRole` and `testAll`, when `r.ok && r.native` set
   `testState[id] = { state: 'ok', native: true, agent: r.agent, modelFound: true }`; in `statusHTML` an ok state with
   `native` shows the label `native · <agent> ready` (escaped as today). `providerOptions` already keeps an
   unknown stored value, so no select change is needed.

## Acceptance criteria
- [ ] Reviewer native/hy3 with agents `[{id:'codebuddy', ready:true, model:{value:'hy3'}}]`: validate ok, test ok with native:true, agent 'codebuddy', and the injected `discoverImpl`/`keyImpl` never called.
- [ ] Not ready, or no agent with that model: blocked with the message above.
- [ ] `native` on orchestrator, hermes, jev-decision, ms-decision (primary and fallback) rejected with the message above.
- [ ] Route tests: /api/roles/test and /api/roles/apply for reviewer native (stub the scan through the existing test setup; if the server cannot be given a stub scan, test the RV functions directly and say so).
- [ ] UI test: native result renders `native · codebuddy ready`.
- [ ] Every new test fails on main (`git stash` the src changes and show the failures in your report).

## How to verify
```bash
node --test test/role-validate.test.mjs test/roles-routes.test.mjs test/roles-ui.test.mjs && npm test
```

## Constraints
- No new dependency; no network in tests; never read or print a provider key; do not edit files outside the list.
- Do not change applyRole: the reviewer has no file target, apply records it in roles.json as today.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
