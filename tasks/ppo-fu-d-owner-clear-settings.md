# Task: clearing a Claude owner removes its model keys from the project settings (PPO follow-up D)

Type: core

## Goal
Operator decision (2026-12-06): when a project's owner is cleared, Apply removes the keys the old
Claude profile wrote to `<project>/.claude/settings.json`: `model`, `effortLevel` and
`fallbackModel`. The project then falls back to the global `~/.claude` settings.

Remove each key **only when its value still equals the old profile's value**, so a value the user
set by hand is kept. Take a backup with the existing helper.

## Design
- **`src/strategy.mjs` `buildPlan`.** The project's fleet change already knows the old fleet policy.
  When the old `policy.orchestrator` resolves to a claude profile and the merged policy has no
  `orchestrator`, push a change of `kind: 'project owner clear'` with `projectDir` and
  `oldProfile: <name>`. Push it only when `projectOwnerClearDrift(projectDir, oldProfileObject)` is
  true.
- **`src/role-apply.mjs`.**
  - `projectOwnerClearDrift(projectDir, profile)`: true when the settings file contains at least
    one of the three keys with the profile's value. For `fallbackModel`, compare it with the
    profile's fallback ids.
  - `clearProjectOwner(projectDir, profile, { backup = true })`: removes the matching keys,
    applying the same symlink and regular-file checks as `applyProjectOwner`. It never throws and
    returns `{ ok, removed: [...] }`.
- **`applyPlan`.** Handle `project owner clear` changes like `project owner` ones, re-reading the
  fleet first. Report them under `projectOwners` with `cleared: true`.

Files:
- src/strategy.mjs
- src/role-apply.mjs
- test/strategy.test.mjs
- test/role-apply.test.mjs

## Scope
- In scope: the design above, plus tests:
  - select claude-x, Apply, clear, Apply: the model keys are removed and a backup exists;
  - a hand-edited model is kept;
  - with no settings file there is no change;
  - a codex old owner produces no clear change.
- Out of scope - do NOT touch: other files and existing assertions.

## Classification and review
- Required capabilities, tools, permissions and environment: core; Node ≥20.
- Complexity and ambiguity: moderate. The design is specified above.
- Incorrect-result impact: high. This writes the user's project settings.
- Review depth: high-impact. Independent reviewer plus an orchestrator line review.
- Base: main.

## Acceptance criteria
- [ ] The new cases pass; `npm test` gives 0 fail.
- [ ] A project never owned by a claude profile gets byte-identical settings.

## How to verify
```bash
for f in src/strategy.mjs src/role-apply.mjs; do node --check $f || exit 1; done
node --test test/strategy.test.mjs test/role-apply.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1.
