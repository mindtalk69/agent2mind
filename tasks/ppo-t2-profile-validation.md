# Task: orchestrator profile validation (runtime/provider fit, minimum class, project selection)

Type: core

## Goal
This is task T2 of the per-project orchestrator plan (`tasks/per-project-orchestrator.plan.md`), on
top of T1 (`src/orchestrator-owner.mjs`). Profiles in `roles.json` `orchestratorProfiles` must be
rejected when they cannot work:

- the wrong provider for the runtime (the 2026-11-27 incident wrote a GPT model into Claude Code);
- a model below the operator's minimum class;
- a coordinator-only agent;
- an agent that is not installed and ready.

Selecting a profile for a project must refuse an unknown profile, and must refuse an owner that
also holds a worker lane there unless the project opts in. The existing single-role checks keep
their behaviour.

Files:
- src/role-validate.mjs
- src/role-capabilities.mjs
- test/role-validate.test.mjs
- test/role-capabilities.test.mjs

## Classification and review
- Required capabilities, tools, permissions and environment: core; Node ≥20.
- Complexity and ambiguity: moderate; the rules are fixed below.
- Incorrect-result impact: high. This is the role gate. A hole lets an unusable or underpowered
  model run a project; an over-strict rule blocks the operator.
- Review depth: high-impact.
- Independent reviewer: a separate session chosen by Hermes, plus an orchestrator line review.
- Base: main after T1 merged.

## Scope
- In scope:
  1. **`src/role-capabilities.mjs`.** Add and export:
     ```js
     export const ORCHESTRATOR_RUNTIMES = Object.freeze({
       claude: Object.freeze(['anthropic', 'native']),
       codex: Object.freeze(['openai', 'azure-openai', 'native']),
       agy: Object.freeze(['gemini', 'native'])
     });
     // Operator decision 2026-12-06: top tier only. JEV confirmation is advisory in v1 (not here).
     export const ORCHESTRATOR_MIN_CLASS = Object.freeze({
       claude: /opus/i,
       codex: /^gpt-[0-9.]+-sol\b/i,
       agy: /(^|-)(pro|high)(-|$)/i
     });
     export function meetsOrchestratorClass(agent, model): boolean; // false for unknown agent or empty model
     ```
  2. **`src/role-validate.mjs`.** Add and export:
     ```js
     // name: profile key; profile: { agent, provider, model, fallback?, reasoningEffort? }
     // providers: registry rows; agents: scan rows ({ id, ready, models: [{id}|string] }).
     export function validateOrchestratorProfile(name, profile, providers = [], { agents = [] } = {}): { ok, errors: string[] };
     // Validates every entry in roles.orchestratorProfiles and that roles.defaultOrchestratorProfile
     // (when set) names an existing profile or 'default'. Errors are prefixed `profile "<name>": `.
     export function validateOrchestratorProfiles(roles, providers = [], { agents = [] } = {}): { ok, errors: string[] };
     // policy: a project's fleet policy; lanes: fleet.lanes; roles: loadRoles() result.
     export function validateProjectOrchestrator({ policy = {}, lanes = [] } = {}, roles): { ok, errors: string[], owner };
     ```
     **Rules for `validateOrchestratorProfile`:**
     - name matches `^[a-z0-9-]{1,32}$`;
     - `orchestratorProfiles` must be a plain object (not an array or string); a profile must be a
       plain object;
     - `agent` is one of `Object.keys(ORCHESTRATOR_RUNTIMES)`; `hermes` and `jev` get a specific
       message: "is a non-worker coordinator and cannot own a project";
     - `provider` is in `ORCHESTRATOR_RUNTIMES[agent]`;
     - for a non-native provider: the provider is registered and the model is registered for it,
       reusing the existing `providerModelRefs` check, with the same message style as
       `validateRoleAssignment`;
     - the agent is present in `agents` with `ready !== false`; when that agent lists models, the
       model is among them;
     - `meetsOrchestratorClass(agent, model)`, else
       `model "<m>" is below the orchestrator minimum class for <agent>`;
     - `fallback`: an array of at most `MAX_FALLBACK`; each entry's provider passes the same
       runtime table, and each model passes the class check;
     - `reasoningEffort`: only allowed when `agent === 'claude'` (validated against
       `CLAUDE_CODE_EFFORTS`); for codex and agy it must be empty in v1 ("effort is not supported
       for <agent> profiles yet").

     **Rules for `validateProjectOrchestrator`:**
     - use `resolveOwner(policy, roles)` from `src/orchestrator-owner.mjs`; when it is not ok, push
       its error;
     - when the owner is ok, `policy.allowOwnerLane !== true`, and any lane with
       `enabled !== false` has `agent === owner.agent`, push
       `owner <agent> also has a worker lane; set policy.allowOwnerLane to allow it`.
  3. **Keep unchanged** `validateRoleAssignment`, `validateEffortAndFallback`,
     `validateRoleConfig` and `roleCapabilities` for the existing `orchestrator` role (the default
     profile stays Claude-only).
  4. **Tests.** At least:
     - a valid claude/opus profile;
     - a valid codex/native `gpt-6.2-sol` profile;
     - a valid agy/native `gemini-4-hydrogen-high` profile;
     - refusals: codex with provider anthropic; claude with a sonnet model (class); agy with a
       flash model; agent hermes; agent not ready or missing; model not listed by the agent;
       unregistered provider; bad name; fallback over the limit; effort on a codex profile;
       `orchestratorProfiles` given as an array;
     - an unknown `defaultOrchestratorProfile`;
     - project: an unknown profile; an owner with an enabled lane is refused; the same with
       `allowOwnerLane`, or with the lane disabled, is ok;
     - every existing role test still passes untouched.
- Out of scope - do NOT touch: `src/role-config.mjs`, `src/orchestrator-owner.mjs`,
  `src/server.mjs`, `src/role-apply.mjs`, `public/`, any existing test assertion.

## Acceptance criteria
- [ ] The exports exist as specified; the rules hold exactly.
- [ ] Existing role tests are unchanged and green; `npm test` is green.
- [ ] `node --check` passes on the changed files.

## How to verify
```bash
node --check src/role-validate.mjs && node --check src/role-capabilities.mjs
node --test test/role-validate.test.mjs test/role-capabilities.test.mjs test/role-config.test.mjs test/orchestrator-owner.test.mjs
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
