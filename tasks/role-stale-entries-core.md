# Task: a role save must not be blocked by unchanged entries the registry has since dropped

Type: core

## Goal
The Hermes role was saved with the fallback `openrouter:google/gemini-2.5-flash`, valid at the time.
The OpenRouter registry has since dropped that model, so every later save of the role fails with
"model is not registered for provider" even when the operator touched nothing about that fallback.
Make the registry-membership check apply only to entries the operator changed in this save. An
unchanged entry that has drifted passes with a warning, and the API reports it as stale so the
dashboard can flag it. New or changed entries stay fully validated. The live-test, minimum-class and
JEV-or-override checks do not change.

Files:
- src/role-validate.mjs
- src/role-gate.mjs
- src/server.mjs
- test/role-validate.test.mjs
- test/role-gate.test.mjs
- test/roles-routes.test.mjs

## Classification and review
- Required capabilities, tools, permissions and environment: node, no network, no real keys
- Skills to load: none
- Complexity and ambiguity: moderate; this relaxes a validation gate, so the "changed vs unchanged" comparison must fail closed
- Incorrect-result impact: moderate: a wrong comparison would let a new invalid model through a role save
- Review depth: high-impact review of the comparison logic (gate code), routine elsewhere
- Independent reviewer: separate session, any assigned review lane except the implementer
- Base: main at the commit that adds this brief
- Head or immutable artifact: fill at review handoff

## Scope
- In scope:
  - `src/role-validate.mjs`: export `staleRoleEntries(roleId, cfg, providers)` returning a list of `{ kind: 'primary' | 'fallback', index?, provider, model, reason }` for every provider/model entry that fails the registry-membership rules already used by `validateRoleAssignment` and `validateEffortAndFallback` (`reason`: `provider-not-registered` or `model-not-registered`). Skip `native` entries and the orchestrator's non-Anthropic rule exactly as those functions do.
  - `validateRoleAssignment(roleId, cfg, providers, { agents, saved })` and `validateEffortAndFallback(roleId, cfg, providers, { agents, saved })`: `saved` is the previously stored config for that role. A registry-membership failure for an entry whose provider AND model are identical to an entry in `saved` (same slot kind: primary vs fallback) is not pushed to `errors`; it goes to a new `warnings` string list and a `stale` list. Any entry that is new, or whose provider or model differs from `saved`, still errors. All other errors are unchanged. With no `saved`, behaviour is exactly as today.
  - `validateRoleApply` in `src/role-validate.mjs`: accept `saved` in its options and pass it to `validateRoleAssignment`; carry `warnings` and `stale` through its result.
  - `src/role-gate.mjs` `gateRoleApply`: pass `saved` (the stored role it already reads) to both validator calls and include `warnings` in the success result and response body.
  - `src/server.mjs` GET `/api/roles`: add `stale`, an object keyed by role id, each value the `staleRoleEntries` list for the stored role (empty roles omitted).
- Out of scope - do NOT touch:
  - `src/strategy-store.mjs` (the strategy snapshot save also validates roles; report whether it needs the same treatment instead of editing it), `public/`, data files, the live-test, JEV, override and minimum-class logic

## Acceptance criteria
- [ ] Saving a hermes role whose stored fallback `openrouter:google/gemini-2.5-flash` is unregistered, with that fallback unchanged, passes the registry check and returns a warning and a `stale` entry for it
- [ ] Changing the primary to an unregistered model still fails; adding a new unregistered fallback still fails; replacing the stale fallback with a different unregistered model still fails
- [ ] A stale-but-unchanged save without a JEV accept or an override still fails the JEV check, and without a current live test still fails the live-test check
- [ ] With no `saved` argument the validators behave exactly as before (existing tests unchanged)
- [ ] GET `/api/roles` returns `stale` keyed by role id for the stored roles
- [ ] Existing tests and lint still pass

## How to verify
```bash
node --test test/role-validate.test.mjs test/role-gate.test.mjs test/roles-routes.test.mjs
npm test
```

## Review evidence
- Actual test results: fill at handoff
- Dependencies, assumptions and known limitations: the dashboard flag for stale entries is a separate task (`tasks/role-stale-entries-ui.md`) coded against the `stale` shape above
- Reviewers inspect the diff and surrounding context directly; report blocking findings, nonblocking
  suggestions, checks performed, and unverified areas. Do not modify implementation files.
- Every review also writes the structured verdict file `tasks/reviews/<name>.verdict.json`.

## Recovery
- Budget: project default from docs/agents/fleet.json policy.recovery
- Unknown cause with no commits: reassign (project default)
