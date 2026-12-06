# Independent review: ppo-t2-profile-validation (opencode)

- Reviewer: opencode/opencode-go/glm-5.3-flash
- Date: 2026-12-06
- Base: `0669b007adaecce2b359258c5966472776256c1d`
- Head: `81e8c43659e9d06c1d86e13e0e06f839386d641c`
- Diff scope: `src/role-validate.mjs`, `src/role-capabilities.mjs`, `test/role-validate.test.mjs`, `test/role-capabilities.test.mjs` — exactly the Files allowlist in `tasks/ppo-t2-profile-validation.md`.

## Summary

The diff adds the orchestrator-profile validation surface from the brief: `ORCHESTRATOR_RUNTIMES`,
`ORCHESTRATOR_MIN_CLASS` and `meetsOrchestratorClass` in `src/role-capabilities.mjs`;
`validateOrchestratorProfile`, `validateOrchestratorProfiles` and `validateProjectOrchestrator` in
`src/role-validate.mjs`; and tests for both. Out-of-scope files (`src/role-config.mjs`,
`src/orchestrator-owner.mjs`, `src/server.mjs`, `src/role-apply.mjs`, `public/`) are untouched, and
the pre-existing validators (`validateRoleAssignment`, `validateEffortAndFallback`,
`validateRoleConfig`, `roleCapabilities`) are unchanged.

I checked each brief rule against the implementation line by line:

- `ORCHESTRATOR_RUNTIMES` / `ORCHESTRATOR_MIN_CLASS` match the brief's literals and regexes exactly,
  including the `Object.freeze` nesting; `meetsOrchestratorClass` returns a real boolean and is
  false for an unknown agent, a non-string model, or an empty model (verified: `'claude opus x'`
  still passes the class regex, but whitespace models are separately rejected by the caller).
- `validateOrchestratorProfile`: name regex, plain-object guards, coordinator-only rejection with
  the exact "is a non-worker coordinator and cannot own a project" wording for `hermes`/`jev`,
  runtime-table provider check, non-native registration via the reused `providerModelRefs` with the
  same message style as `validateRoleAssignment`, agent-ready + agent-listed-model checks, the exact
  "below the orchestrator minimum class" wording, `MAX_FALLBACK` limit on `fallback` with runtime +
  class checks per entry, and Claude-only `reasoningEffort` against `CLAUDE_CODE_EFFORTS` with the
  exact "effort is not supported for <agent> profiles yet" wording for codex/agy. All present.
- `validateOrchestratorProfiles`: per-profile `profile "<name>": ` prefix, plain-object guard, and
  the `defaultOrchestratorProfile` check (`'default'` via `DEFAULT_PROFILE` or an existing key).
- `validateProjectOrchestrator`: delegates to `resolveOwner`, pushes its error when unresolved, and
  otherwise refuses an enabled owner lane unless `policy.allowOwnerLane === true`, with the exact
  "owner <agent> also has a worker lane" wording.

The tests cover every case the brief lists (valid claude/codex/agy profiles; codex+anthropic;
sonnet/flash class refusals; hermes and jev; missing and `ready: false` agents; a model the agent
does not list — chosen as `gpt-6.1-sol`, which passes the class check so it genuinely exercises the
listing rule; unregistered provider and model; empty registry; bad name; 4-entry fallback;
non-list effort; effort on codex and agy; malformed field values; `orchestratorProfiles` as array,
string, null and Date; unknown default; project unknown profile, owner-lane conflict, opt-in, and
disabled lane). Existing test assertions were only appended to, never modified.

## Checks performed

- `node --check src/role-validate.mjs && node --check src/role-capabilities.mjs` → passed.
- `node --test test/role-validate.test.mjs test/role-capabilities.test.mjs test/role-config.test.mjs test/orchestrator-owner.test.mjs` → 41/41 pass.
- `npm test` → 2270/2270 pass (60s), no failures.
- Read the full diff plus surrounding context in `src/role-validate.mjs`, `src/role-capabilities.mjs`,
  `src/orchestrator-owner.mjs` and `src/role-config.mjs` (`fallbackList`, `MAX_FALLBACK = 3`).
- Ad-hoc probes (node -e, read-only) for edge behaviors cited in the findings below: malformed
  `roles` roots, a provider row with no model list, an unregistered fallback provider, and string
  fallback entries inheriting the profile provider.
- Confirmed the diff touches only the four files in the brief and appends (does not modify)
  existing test assertions.

## Findings

### N1 — `validateOrchestratorProfiles` returns ok for a non-object `roles` root (note)

`src/role-validate.mjs:132`. When `roles` is a truthy non-object (a string, number or array —
probed with `'garbage'`, `42`, `[]`), destructuring yields no `orchestratorProfiles`, so the
function returns `{ ok: true, errors: [] }` without validating anything. Real callers pass a
`loadRoles()` result (always an object), and the brief only specifies validating
`roles.orchestratorProfiles`, so this is not blocking — but a malformed root silently passing is
slightly against this repo's fails-closed style. A one-line `isPlainObject(roles)` guard would
close it.

### N2 — Profile model registration is stricter than `validateRoleAssignment` when the provider row lists no models (note)

`src/role-validate.mjs:93`. The new check rejects any model when the registry row's model list is
empty (`refs.length === 0` → "registered: none"), while the existing `validateRoleAssignment`
(`src/role-validate.mjs:180`) deliberately allows any well-formed model in that case (discovery may
not have populated the row yet). The new test (`emptyRegistry`) shows this is an intentional,
stricter choice for the orchestrator gate, and fails-closed suits it — but it means a registered
provider with an undiscovered model list blocks even a top-tier profile until discovery fills the
row. Worth a sentence in the operator docs if that situation occurs in practice.

### N3 — Fallback entries are not checked against provider registration or the agent's model list (note)

`src/role-validate.mjs:110-118`. Object fallback entries pass the runtime table and the class check
only (probed: an unregistered `anthropic` fallback provider on a claude/native profile validates
ok). This matches the brief's narrower fallback rule exactly, but it is asymmetric with the primary
model, which is registration- and listing-checked; existing `validateEffortAndFallback` also
registration-checks fallbacks for the single-role path. If the profile gate is later expected to
guarantee fallback usability, this is the hole — a spec decision, not an implementation bug today.

## Unverified areas

- Integration: nothing in `src/server.mjs`, `src/role-apply.mjs` or the Settings tab calls these
  validators yet (later tasks in the plan) — only the exported behavior and tests were reviewed.
- No live network or real registry/scan data was used; all evidence is from unit tests and ad-hoc
  probes with synthetic rows.
- The operator's "top tier only" model-class policy itself (the regexes as written) was taken as
  given from the brief, not re-derived from external model evidence.

## Verdict

Accept. All brief rules are implemented as specified, the four listed files are the only ones
touched, and the full suite is green. The three notes above are edge behaviors consistent with (or
explicitly encoded by) the brief; none blocks the task.
