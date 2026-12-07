# Task: decision profiles, a global default plus a per-project pick (role-profiles R1)

Type: core

## Goal
Plan `role-profiles` revision 2 (`tasks/role-profiles.plan.md`), task R1. The operator wants the
decision role (JEV, Microsoft Decision, later Laya) chosen by named profiles: one global default,
and a project may pick another. Today the provider comes from `config.assessor.provider` /
`A2M_ASSESSOR_PROVIDER` (`src/assessor.mjs:35`). JEV falls back to MS Decision when JEV is
unavailable (`src/assessor.mjs:67-80`).

1. **New module `src/decision-profile.mjs`**, copying the shape of `src/orchestrator-owner.mjs`:
   ```js
   export const DECISION_PROVIDERS = ['jev', 'mai-decision', 'h2o-lightning'];   // laya-* arrive in R2
   export function decisionProfiles(roles)          // roles.decisionProfiles, or an implicit {default: {provider:'jev', fallback:['mai-decision']}}
   export function resolveDecisionProfile(policy, roles)
     // -> { ok:true, name, provider, fallback:[...], options } | { ok:false, error }
     // policy.decision names the profile; missing -> roles.defaultDecisionProfile || 'default'.
     // An unknown name is an error, never a silent fallback.
   export function validateDecisionProfile(name, profile)   // -> { ok, errors:[] }
   ```
   - A profile has the shape `{ provider, fallback: [provider...] (≤ MAX_FALLBACK from
     role-config.mjs), options?: object }`.
   - The name matches `^[a-z0-9-]{1,32}$`. The provider and every fallback are in
     `DECISION_PROVIDERS`. The fallback has no duplicates and does not repeat the provider.
2. **`src/role-config.mjs`:** `normalizeRoles` keeps `decisionProfiles` and
   `defaultDecisionProfile`, and drops invalid entries with a warning, as `orchestratorProfiles` does.
   `saveRoles` round-trips them.
3. **`src/assessor.mjs` `assess(input, config)`:** accept `config.profile`, a resolved profile. When
   present, the provider is `profile.provider`, and on `unavailable` it tries `profile.fallback` in
   order. This generalises today's JEV → MS Decision fallback. Record `decidedBy` and
   `profile: name`. With no `config.profile`, behaviour stays byte for byte as today.
4. **`src/assessment.mjs`:** change ONLY the two `deps.jev({...})` call sites (around lines 1540
   and 1910) and the `jev:` wrapper in `createAssessor` (around line 1110).
   - Resolve `resolveDecisionProfile(fleet.policy, loadRoles().roles)` from the project fleet already
     in scope, and pass it as `profile`.
   - If resolution errors, hold the assessment with that error (the existing `block` path), and do
     not dispatch.
   - Leave the JEV policy and advisory logic untouched.

Files:
- src/decision-profile.mjs
- src/role-config.mjs
- src/assessor.mjs
- src/assessment.mjs
- test/decision-profile.test.mjs
- test/assessor-fallback.test.mjs

## Context
- Skills to load: none.
- Patterns:
  - `src/orchestrator-owner.mjs` (`orchestratorProfiles`, `resolveOwner`);
  - `test/assessor-fallback.test.mjs` (fallback tests);
  - `normalizeRoles` handling of `orchestratorProfiles`.
- In `src/assessor.mjs` the provider id for Microsoft Decision is `mai-decision`; the role is
  `ms-decision`.
- Never use the real `~/.config` in tests: set `AGENT2MIND_STATE` and `AGENT2MIND_ROLES` to temp
  paths before a dynamic import, as `test/strategy.test.mjs` does.

## Scope
- Out of scope: Laya providers (R2), reviewer profiles (R3), any UI or API endpoint, and the
  JEV-advisory block.

## Classification and review
- Required capabilities, tools, permissions and environment: core; Node ≥20.
- Complexity and ambiguity: moderate.
- Incorrect-result impact: high. Every routing assessment goes through this path.
- Review depth: high-impact. An independent reviewer through Hermes, plus an orchestrator line
  review.
- Base: main.

## Acceptance criteria
- [ ] With no profiles in roles.json and no `policy.decision`, existing tests pass unchanged. Every
      existing assessor test is green with no assertion edits.
- [ ] New tests cover:
  - a project picking a `mai-decision` profile;
  - fallback order on `unavailable`;
  - an unknown profile name holding the assessment;
  - validation refusals (bad name, unknown provider, duplicate fallback, more than 3 fallbacks).
- [ ] `npm test` gives 0 fail. Report the counts.
- [ ] `~/.config/agent2mind/env.sh` is unchanged by your test runs (`wc -l` before and after).

## How to verify
```bash
for f in src/decision-profile.mjs src/role-config.mjs src/assessor.mjs src/assessment.mjs; do node --check $f || exit 1; done
node --test test/decision-profile.test.mjs test/assessor-fallback.test.mjs test/assessor.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies; no unrelated refactors.
