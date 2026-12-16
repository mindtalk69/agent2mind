# Task: every direct JEV caller follows the decision profile (closes N4 of the JEV provider review)

Type: core · Impact: high (JEV gates decisions; wrong routing means checks fail or go to a provider the operator did not choose) · Review: independent, separate session.

## Problem
The assessor follows the operator's decision profile (`data/roles.json` default: `jev` with `options.provider: sumopod`, `model: jev-1.14.0`; merged in `b0bc29e`). Five other call sites call `checkDecision(...)` with no options, so they use the hosted TypeSafe endpoint and model `jev-latest`, which returns HTTP 402 (no credits). Evidence: coordination log pairs of `jev.check.completed` (model jev-1.14.0, from the assessor) and `jev.check.failed` (status 402, no model) seconds apart.
Call sites: `mcp/capabilities.mjs` `jev_check_decision` (~line 411) and `report_capability` (~439); `src/server.mjs` lane-assignment JEV check (~737) and provider-bind suitability check (~1732); the `check = checkDecision` default in `src/role-gate.mjs:50` when the server calls it without its own check.

Files: src/jev.mjs, src/assessor.mjs, src/decision-profile.mjs, mcp/capabilities.mjs, src/server.mjs, src/role-gate.mjs, test/jev.test.mjs, test/mcp.test.mjs, test/roles-routes.test.mjs, tasks/reports/jev-direct-callers.md

## Required
1. One shared helper, for example `profileJevOptions(roles, readKey)`, that resolves the default decision profile through the existing `resolveDecisionProfile` and builds the JEV options exactly as `jevOptions` in `src/assessor.mjs` does (reuse that function, export it, do not copy it). Profiles without JEV options, or a missing profile, return `undefined` so behaviour stays exactly as today.
2. Every call site above passes those options to `checkDecision(input, options)`. Roles come from `loadRoles()` per call (same as the assessor).
3. An unavailable provider (unknown id, disabled, wrong kind, missing key) returns the same `unavailable` shape these callers already return for an API failure; never a silent fallback to TypeSafe.
4. The key never appears in output, logs, errors or events (reuse `redactKey`).

## Tests (each fails on current main)
- with a SumoPod profile in a temp roles file, `jev_check_decision` and `report_capability` call the stubbed fetch at `<provider endpoint>/systemone` with the vault key and model `jev-1.14.0`;
- the lane-assignment and provider-bind checks do the same;
- no profile options: the request goes to the old endpoint with `jev-latest` (regression);
- unavailable provider gives `unavailable`, no request is sent, no key in output.

## How to verify
```
node --check src/server.mjs && node --check mcp/capabilities.mjs
node --test test/jev.test.mjs test/mcp.test.mjs test/roles-routes.test.mjs
bash -lc 'npm test'
```
Report `tasks/reports/jev-direct-callers.md`: which sites changed, which test fails without each change, anything you could not exercise (no live JEV call: stubbed fetch only).
