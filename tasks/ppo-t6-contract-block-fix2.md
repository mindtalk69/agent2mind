# Task: PPO T6 second fix: a configured default owner, the bootstrap paths, explicit coordinators, a missing model

Type: core

## Goal
These are the independent review findings on PPO T6. Both reviews (codebuddy, opencode) rejected it.
B1, the test isolation, is already fixed on `agent/codex/ppo-t6-contract-block-fix-r43f9e5a829948ecb`.
Fix the rest on that branch.

1. **B2, blocking (codebuddy).** `src/strategy.mjs` (around line 775) and `src/scaffold.mjs` (around
   line 207) compute `owner = policy.orchestrator == null ? null : projectOwnerInfo(policy)`. When
   `data/roles.json` sets `defaultOrchestratorProfile` (for example `gpt-lead`), a project without
   `policy.orchestrator` is owned by that default, but its contract block shows no owner line and
   lists the legacy coordinators.

   Fix it by adding one exported helper in `src/orchestrator.mjs`:
   ```js
   export function docsOwner(policy, roles) // roles optional, as resolveOwner
   ```
   It returns `null` when `policy?.orchestrator == null` **and** the roles have no
   `defaultOrchestratorProfile`. This keeps the block byte-identical when nothing is configured.
   Otherwise it returns `projectOwnerInfo(policy, roles)`. Give `projectOwnerInfo` an optional
   `roles` argument, passed through to `resolveOwner` and `defaultCoordinators`.

   Use `docsOwner` at every call site that currently builds an owner:
   - `strategy.mjs` buildPlan;
   - `scaffold.mjs` scaffold.
2. **S1, should-fix (opencode).** `bootstrapPlan` (`src/scaffold.mjs:343`) and the CLI bootstrap
   (`src/cli.mjs:960`) render AGENTS.md and CLAUDE.md with no owner and never create GEMINI.md.
   - Pass `owner: docsOwner(<project fleet policy>)` at both sites.
   - When `owner?.agent === 'agy'` and GEMINI.md is missing, add it the same way each path adds the
     other docs, using `renderGemini`.
3. **N1 (opencode).** The owner block lists `defaultCoordinators(policy)` even when the fleet sets an
   explicit `policy.coordinators`. In `projectOwnerInfo`, use
   `coordinators: Array.isArray(policy?.coordinators) ? policy.coordinators : defaultCoordinators(policy, roles)`,
   matching the other resolvers.
4. **N2 (opencode).** The owner line prints `owner.model` raw. When the model is empty or missing,
   print `` `(model not set)` `` instead of an empty or `undefined` value.

Files:
- src/orchestrator.mjs
- src/scaffold.mjs
- src/strategy.mjs
- src/cli.mjs
- test/orchestrator.test.mjs

## Classification and review
- Required capabilities, tools, permissions and environment: core; Node ≥20.
- Complexity and ambiguity: moderate. The fix is specified above.
- Incorrect-result impact: moderate. Generated contract docs would name the wrong owner.
- Review depth: moderate. The orchestrator re-reviews the combined T6 branch, plus an independent
  re-review by Hermes.
- Base: `agent/codex/ppo-t6-contract-block-fix-r43f9e5a829948ecb`.

## Scope
- In scope: the four changes above, plus tests in `test/orchestrator.test.mjs`:
  - with roles `defaultOrchestratorProfile: 'gpt-lead'` and no `policy.orchestrator`, the block
    names gpt-lead and codex;
  - with nothing configured, `docsOwner` returns null and the block equals `orchestratorBlock()`
    byte for byte;
  - `bootstrapPlan` for an agy-owned project includes GEMINI.md, and its AGENTS.md has the owner
    line;
  - an explicit `policy.coordinators` is listed as given;
  - a profile without a model renders `(model not set)`.

  Pass roles to the helpers explicitly in tests. Never read the real `~/.config`.
- Out of scope - do NOT touch: `orchestrator-owner.mjs`, `role-*`, `server.mjs`, `public/`, existing
  assertions.

## Acceptance criteria
- [ ] The new cases pass. `node --test test/orchestrator.test.mjs test/strategy.test.mjs` is green.
- [ ] `npm test` gives 0 fail on the branch, and also when merged onto current main locally (do not
      push or merge). Report both counts.

## How to verify
```bash
for f in src/orchestrator.mjs src/scaffold.mjs src/strategy.mjs src/cli.mjs; do node --check $f || exit 1; done
node --test test/orchestrator.test.mjs test/strategy.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies; no unrelated refactors.
