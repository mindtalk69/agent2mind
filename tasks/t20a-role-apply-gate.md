# Task: one pure gate decides whether a role change may be applied (PRD T20, core part)

Type: core · Impact: high (it guards writes to agent configs) · PRD: docs/prd/2026-11-27-autonomous-loop.md T20

## Context
T20 asks four checks before `/api/roles/apply` writes anything:
1. runtime fit;
2. a live test;
3. the role's minimum class;
4. JEV confirms, or else the change is blocked or applied under a recorded operator override.

Checks 1 and the effort/fallback checks exist (`validateRoleAssignment`, `src/role-validate.mjs`
line 163). The orchestrator-profile class rule exists (`meetsOrchestratorClass`,
`src/role-capabilities.mjs` line 24), but the global `orchestrator` role is not class-checked.
This task builds the gate as a **pure function**. Wiring it into `src/server.mjs` (T20b) and the
Settings caveat card (T20c) are later tasks: do not touch those files.

## Change
`src/role-validate.mjs`: add

```js
export function validateRoleApply(roleId, cfg, providers = [], {
  agents = [], test = null, jev = null, override = null, now = Date.now(), testMaxAgeMs = 10 * 60 * 1000
} = {})
// -> { ok, blocked, checks: { assignment, minClass, liveTest, jev }, errors: [], override: null | {by, reason, at} }
```

1. **assignment**: `validateRoleAssignment(roleId, cfg, providers, { agents })`. Its errors block.
2. **minClass**: for `roleId === 'orchestrator'`, `meetsOrchestratorClass('claude', model)` must be
   true, or the change is blocked with an error naming the model. Other roles pass this check.
3. **liveTest**: `test` is a `testRoleConnection` result. It passes only when all of these hold:
   - `test.ok === true`;
   - `test.modelFound !== false` (native reviewer results pass);
   - `test.roleId`, `test.provider` and `test.model` equal the request's values;
   - `test.at` is an ISO time no older than `testMaxAgeMs` before `now`.

   A missing, stale or mismatched test blocks the change.
4. **jev**: `jev` is `{ decision: 'accept'|'escalate'|'unavailable'|'error', ref?, p? }`.
   - `accept` passes.
   - Anything else, or a missing `jev`, blocks the change **unless**
     `override = { by, reason }` with both fields non-empty strings. Then the change is allowed,
     and `override` comes back with `at` set to `now` as ISO.
   - An override never bypasses checks 1–3: overrides cover only the JEV check.

`ok = !blocked`. Collect every error; never stop at the first one.
Do not change `validateRoleAssignment`'s behavior or signature.

Files: src/role-validate.mjs, test/role-apply-gate.test.mjs

## Tests (`test/role-apply-gate.test.mjs`, fixtures only, no network, no real config)
- All four checks pass → `ok`.
- Each check failing alone blocks, with a specific error.
- A stale test, a test for another model or provider, and a test without `at` each block.
- A JEV `escalate` with an override → ok with the override recorded. The same override with a
  failing live test → blocked.
- An override missing `by` or `reason` does not count.
- A non-top-tier orchestrator model, for example a flash model, is blocked. The reviewer role with
  the same model is not blocked by minClass.

## How to verify
```bash
node --check src/role-validate.mjs && node --test test/role-apply-gate.test.mjs test/role-*.test.mjs && npm test
```
