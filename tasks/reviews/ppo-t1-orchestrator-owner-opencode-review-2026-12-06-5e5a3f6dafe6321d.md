# Independent review — ppo-t1-orchestrator-owner (PPO T1: orchestrator owner helper)

- Reviewer: opencode/opencode-go/glm-5.3-flash
- Base: `833f7e8691ab3095884314d2b3e174412e166f5b`
- Head: `bf1eb926f9f872a891f6f61e78a6ef46b8f566e7`
- Scope reviewed: `git diff 833f7e8691ab3095884314d2b3e174412e166f5b bf1eb926f9f872a891f6f61e78a6ef46b8f566e7` (single commit `bf1eb92`)
- Deliverable claimed: `src/orchestrator-owner.mjs` + call sites switched + tests

## What the diff does

1. New `src/orchestrator-owner.mjs`: `orchestratorProfiles(roles)` builds a profile map
   (implicit `default` from the stored `roles.orchestrator` Claude role, plus stored
   `roles.orchestratorProfiles`), `resolveOwner(policy, roles)` resolves `policy.orchestrator`
   → `roles.defaultOrchestratorProfile` → `default`, and `defaultCoordinators(policy, roles)`
   returns `[ownerAgent, ...NON_WORKER_COORDINATORS]` (deduped), falling back to the legacy
   `claude` list when the owner cannot be resolved. Unknown/agent-less profiles produce a
   structured error object instead of throwing.
2. Call sites switched off the hard-coded `['claude', 'hermes', 'jev']` list:
   `a2a-gateway.mjs`, `capabilities.mjs`, `ladder.mjs`, `routing.mjs`, `delegation.mjs`
   (`eligibility` now takes a coordinators parameter), and `plan.mjs`
   (`resolveCoordinators(policy, roles)` + `validatePlan` now forwards
   `policy?.orchestrator ?? fleet?.policy?.orchestrator`). `plan.mjs` re-exports
   `NON_WORKER_COORDINATORS` from the new module instead of defining its own.
3. `role-config.mjs`: `normalizeRoles` passes through optional `orchestratorProfiles` and
   `defaultOrchestratorProfile`; `saveRoles` persists them next to `roles` and returns them.
4. Tests: new `test/orchestrator-owner.test.mjs` (8 tests) and one new round-trip test in
   `test/role-config.test.mjs`. No existing test was modified.

## Acceptance criteria check

- **Interfaces as specified**: the brief text was not available to me; the interface is pinned
  by the new tests (`orchestratorProfiles`, `resolveOwner`, `defaultCoordinators`) and is
  self-consistent across all call sites. See unverified areas.
- **No-profile behaviour unchanged**: with no profile fields stored (the current state of
  `data/roles.json`), `defaultCoordinators` resolves the implicit Claude profile and returns
  `['claude', 'hermes', 'jev']` — byte-identical to the old lists at every switched call site.
  Verified by reading each call site and by the passing existing suites
  (coordinator-policy, coordinators, delegation, routing, ladder, capabilities, a2a-gateway).
  `test/delegation.test.mjs` calls `evaluateAssignment` without `policy`, which keeps the
  legacy `COORDINATORS` path (no disk read) — unchanged.
- **Hard-coded coordinator list only in plan.mjs, delegation.mjs, orchestrator-owner.mjs**:
  grep over `src/` confirms the literal list now exists only in `plan.mjs:114`
  (`DEFAULT_COORDINATORS`, kept as the malformed-input fallback), `delegation.mjs:22`
  (`COORDINATORS`, legacy/null-policy fallback) and `orchestrator-owner.mjs:4`
  (`NON_WORKER_COORDINATORS = ['hermes', 'jev']`). The match in `orchestrator.mjs:22` is
  generated contract prose, not code.
- **npm test green**: yes, 2251/2251.

## Checks performed

- `node --test test/orchestrator-owner.test.mjs test/role-config.test.mjs test/coordinator-policy.test.mjs test/coordinators.test.mjs test/delegation.test.mjs test/routing.test.mjs test/ladder.test.mjs test/capabilities.test.mjs test/a2a-gateway.test.mjs` → 135 pass, 0 fail.
- `npm test` → 2251 pass, 0 fail (this exact command is the task's verification).
- Import-cycle smoke: `plan.mjs`, `capabilities.mjs`, `orchestrator-owner.mjs` all import cleanly
  (orchestrator-owner → role-config → paths/backup only; no cycle back into plan/delegation).
- Audit of every `defaultCoordinators` call site (a2a-gateway, capabilities, ladder, routing,
  delegation, plan) and every `resolveCoordinators` call site (plan.mjs:399/572/919,
  coordinator-policy tests): no-profile paths reproduce the previous lists.
- Audit of `saveRoles` callers (`server.mjs:778/810`, `restoreRoleBackup`): found the profile
  wipe in S1 below; restore path preserves profiles.
- Confirmed `delegationPolicy(undefined)` still defaults to `{}`, so the removed `policy = {}`
  default in `evaluateAssignment` is safe; `delegation.test.mjs` passes.
- Confirmed `data/roles.json` currently has no profile fields, so the disk-derived fallback
  behaves identically in this repo today.

## Findings

### S1 — Settings save paths silently wipe stored orchestrator profiles (should-fix)

`normalizeRoles`/`saveRoles` only persist `orchestratorProfiles` / `defaultOrchestratorProfile`
when they are present in the save payload, and two pre-existing callers construct that payload
from scratch: `/api/roles/save` (`src/server.mjs:778`, `RC.saveRoles({ roles: b.roles })`) and
the runtime-role fallback in `/api/roles/apply` (`src/server.mjs:810`,
`saveRoles({ roles: { ...stored, ... } })` where `stored = RC.loadRoles().roles`). Once an
operator has profiles in `roles.json`, either routine Settings write silently deletes them and
the orchestrator owner reverts to Claude with no error. The task's headline goal is "profile
fields preserved", so these writers should carry the optional fields through (e.g. pass
`loadRoles()` config through, or have `saveRoles` merge over the stored file). No profile
writer exists yet, so nothing is lost today — hence should-fix, not blocking.

### S2 — resolveCoordinators drops profile-resolution errors, unlike coordinator-format errors (should-fix)

`src/plan.mjs:118`: when `policy.coordinators == null`, `defaultCoordinators(policy, roles)`
silently falls back to the legacy `claude` list when the configured orchestrator profile is
unknown or agent-less, and returns `error: null`. A malformed explicit `coordinators` array, by
contrast, produces a blocking `invalid-coordinators` finding. Net effect: a project that names
a profile `fleet.json` does not have (e.g. roles not synced to this machine) validates clean
and every silent call site (capabilities matrix, ladder, routing, a2a-gateway, delegation gate)
reports the legacy list with no signal, while the intended owner is ignored. The fallback
direction is safe and the new test pins `resolveOwner`'s error object, but
`resolveCoordinators`/`validatePlan` should surface a finding (advisory at minimum) so a
misconfigured profile is visible instead of indistinguishable from the default.

### S3 — Assessment pipeline dispatch gate ignores the project's orchestrator policy (should-fix)

`src/assessment.mjs:1607` calls `dispatchGate(plan, { taskId, revision })` with no `policy`, so
the automated dispatch path resolves coordinators from disk roles only
(`resolveCoordinators({})` in `src/plan.mjs:919`). `validatePlan` honours
`policy?.orchestrator ?? fleet?.policy?.orchestrator`, but the scheduler's dispatch gate never
sees either: a project-level `policy.orchestrator` profile (and pre-existing
`policy.coordinators`) is not enforced where dispatch actually happens. The CLI path
(`src/cli.mjs:700/710`) does pass `{ ...strategy.policy, ...fleet?.policy }`. The policy-less
gate call predates this diff, but the profile feature newly depends on it; pass the fleet
policy into this dispatchGate call so validation and automated dispatch agree.

### N1 — Profile config is stored without validation (note)

`src/role-config.mjs:87-88` passes `orchestratorProfiles` and `defaultOrchestratorProfile`
through with no shape check (any JSON value, entries unnormalized), and `saveRoles` writes them
back as-is. `resolveOwner` degrades gracefully (non-object profile values yield the structured
"must have a string agent" error, spread of a string cannot crash), so this is a robustness
gap, not a fault: garbage profiles resolve to the legacy fallback rather than a validation
error at save time.

### N2 — evaluateAssignment policy-null vs object asymmetry and per-call disk reads (note)

`src/delegation.mjs:187`: `policy == null` keeps the hard-coded `COORDINATORS`, while any
object policy (including `{}`) derives coordinators from a fresh uncached `loadRoles()` disk
read. A configured `defaultOrchestratorProfile` is therefore honoured for `policy: {}` but
bypassed for `policy: null` in the same gate. The null branch preserves the old pure behaviour
and existing tests rely on it, so this is deliberate-looking but undocumented; a one-line
comment would prevent future confusion. The extra `readFileSync` per gate call in hot paths
(buildCapabilities, buildLadder, dispatch gate) is negligible next to their existing I/O.

## Verdict

Accept. The diff does what the task describes, no-profile behaviour is demonstrably unchanged
(all pre-existing suites pass untouched), the hard-coded-list constraint holds, and the full
suite is green (2251/2251). The three should-fix findings are follow-up quality gaps
(profile-preserving save paths, surfacing profile-resolution errors, and policy propagation
into the assessment dispatch gate), none of which change current behaviour in this repo.

## Unverified areas

- The original brief text was not available; "interfaces exactly as specified" is verified
  against the new tests and cross-call-site consistency, not against the brief.
- Live behaviour with a non-Claude profile configured end-to-end (assessment pipeline,
  dashboard, A2A gateway against a real fleet) — only unit-level paths were exercised.
- Consumers of `orchestratorProfiles` beyond the tested resolution paths (no production writer
  of profile fields exists yet; the Settings-tab UI is future work).
- Interactions with the server-side role check (PRD T20/T22 flow) that will eventually write
  these fields.
