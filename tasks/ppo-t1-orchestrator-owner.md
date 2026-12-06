# Task: orchestrator owner helper, profile fields preserved, one coordinator default

Type: core

## Goal
This is the foundation of the per-project orchestrator plan (`tasks/per-project-orchestrator.plan.md`,
T1). A project's coordinator list must come from its **orchestrator profile**, not a hard-coded
`['claude','hermes','jev']`, which today is copied in 6 places. With no profile configured, behaviour
must stay byte-for-byte as today.

This task adds the pure resolution helper and keeps the new roles.json fields through load and save.
It switches every copied default to the helper. No validation, UI, API or apply work belongs here.

Files:
- src/orchestrator-owner.mjs
- src/role-config.mjs
- src/plan.mjs
- src/delegation.mjs
- src/ladder.mjs
- src/routing.mjs
- src/capabilities.mjs
- src/a2a-gateway.mjs
- test/orchestrator-owner.test.mjs
- test/role-config.test.mjs

## Classification and review
- Required capabilities, tools, permissions and environment: core; Node ≥20.
- Complexity and ambiguity: moderate; the interfaces are fixed below.
- Incorrect-result impact: high. The coordinator set decides who may be a worker. A wrong default
  would let a coordinator take a worker lane, or drop real workers, in every project.
- Review depth: high-impact.
- Independent reviewer: a separate session chosen by Hermes, plus an orchestrator line review.
- Base: main at the commit that adds this brief.

## Scope
- In scope:
  1. **`src/role-config.mjs`.** `normalizeRoles` (line 82) and `saveRoles` (line 97) must keep two
     optional top-level fields alongside `roles`. Shape only, no validation:
     - `orchestratorProfiles`: an object keyed by name; each value is a plain object, kept as given;
     - `defaultOrchestratorProfile`: a string.

     Leave either absent when it is absent in the input. `saveRoles` writes them when present.
  2. **New `src/orchestrator-owner.mjs`**, with no IO except the lazy `loadRoles` named below. It
     exports exactly:
     ```js
     export const DEFAULT_PROFILE = 'default';
     export const NON_WORKER_COORDINATORS; // re-export plan.mjs's ['hermes','jev'] (move the constant here; plan.mjs re-exports it)
     // Profiles from roles (the loadRoles() result). Always includes 'default' unless roles.orchestratorProfiles defines it:
     // { agent: 'claude', provider: roles.roles.orchestrator.provider, model: roles.roles.orchestrator.model,
     //   fallback: roles.roles.orchestrator.fallback || [], reasoningEffort: roles.roles.orchestrator.reasoningEffort }
     export function orchestratorProfiles(roles): Record<string, {agent, provider, model, fallback, reasoningEffort}>;
     // name = policy?.orchestrator ?? roles?.defaultOrchestratorProfile ?? 'default'
     // roles === undefined → loadRoles() once (lazy import of ./role-config.mjs); roles === null → treat as {}.
     // Unknown name → { ok:false, profile:name, agent:null, provider:null, model:null, error:`unknown orchestrator profile "${name}"` }
     // Known → { ok:true, profile:name, agent, provider, model, error:null }; a profile without a string agent → ok:false with error.
     export function resolveOwner(policy, roles): {ok, profile, agent, provider, model, error};
     // The default coordinator list for a project whose policy has no explicit `coordinators`:
     // owner ok → [owner.agent, 'hermes', 'jev'] (deduplicated); owner not ok → ['claude','hermes','jev'].
     export function defaultCoordinators(policy, roles): string[];
     ```
  3. **`src/plan.mjs:112-123`.**
     - `DEFAULT_COORDINATORS` stays exported, unchanged, for compatibility.
     - `resolveCoordinators(policy, roles)` gains an optional second argument. When
       `policy.coordinators == null`, it returns `new Set(defaultCoordinators(policy, roles))`.
       Everything else is unchanged, including the invalid-value branch, which keeps
       `DEFAULT_COORDINATORS`.
  4. **Replace each hard-coded default with `defaultCoordinators(policy)`,** passing the local policy
     object:
     - `src/ladder.mjs:134`;
     - `src/routing.mjs:19`;
     - `src/capabilities.mjs:280`;
     - `src/a2a-gateway.mjs:73`, where `excluded` falls back to
       `new Set(defaultCoordinators(fleet?.policy))`;
     - `src/delegation.mjs`: `COORDINATORS` (line 22) stays exported. `eligibility` (line 130) uses
       `defaultCoordinators(policy)` when it is given a policy (thread `p`/`policy` from
       `evaluateAssignment` into it), and `COORDINATORS` otherwise.
  5. **Tests.**
     - New `test/orchestrator-owner.test.mjs`, which always passes `roles` explicitly. Cover:
       - the implicit default (no profiles) gives `['claude','hermes','jev']`;
       - `policy.orchestrator: 'gpt-lead'` with a codex profile gives `['codex','hermes','jev']`;
       - `defaultOrchestratorProfile` applies when the policy names none;
       - an unknown name gives an error and the claude default list;
       - a profile with no agent gives ok:false;
       - an explicit `policy.coordinators` is still honoured by `resolveCoordinators`.
     - `test/role-config.test.mjs`: a load/save round-trip keeps `orchestratorProfiles` and
       `defaultOrchestratorProfile`, and omits them when absent.
- Out of scope - do NOT touch:
  - `src/strategy.mjs`: its `exclude` copy from `policy.coordinators` stays; read-time derivation
    is the operator's decision, so fleet.json files are not rewritten;
  - `src/role-validate.mjs`, `role-apply.mjs`, `server.mjs`, `assessment.mjs`, `orchestrator.mjs`,
    `public/`;
  - `src/agents.mjs` `COORDINATORS` (the scan's coordinator strip).

## Acceptance criteria
- [ ] The interfaces exist exactly as specified.
- [ ] With no profiles in roles, every existing test passes unchanged; no existing test edited
      except the round-trip addition in role-config.
- [ ] `rg -n "\['claude', 'hermes', 'jev'\]" src` returns only `plan.mjs` (`DEFAULT_COORDINATORS`),
      `delegation.mjs` (`COORDINATORS`) and `orchestrator-owner.mjs`.
- [ ] `node --check` passes on every changed file; `npm test` is green.

## How to verify
```bash
for f in src/orchestrator-owner.mjs src/role-config.mjs src/plan.mjs src/delegation.mjs src/ladder.mjs src/routing.mjs src/capabilities.mjs src/a2a-gateway.mjs; do node --check $f || exit 1; done
node --test test/orchestrator-owner.test.mjs test/role-config.test.mjs test/coordinator-policy.test.mjs test/coordinators.test.mjs test/delegation.test.mjs test/routing.test.mjs test/ladder.test.mjs test/capabilities.test.mjs test/a2a-gateway.test.mjs
npm test
```

## Review evidence
- Actual test results: fill at handoff.
- Reviewers inspect the diff and surrounding context; report blocking findings, nonblocking
  suggestions, checks performed, and unverified areas. Do not modify implementation files. Write
  `tasks/reviews/<name>.verdict.json`.

## Recovery
- Budget: maxAttempts 1. Unknown cause with no commits: reassign. High-impact task failures return
  to the Orchestrator.

## Constraints
- No new dependencies. Do not change existing exported signatures, except the added optional
  parameters named above.
- Match existing style; no unrelated refactors.
