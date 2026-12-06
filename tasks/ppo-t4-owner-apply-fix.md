# Task: PPO T4 review fix: no permanent "project owner" plan entry

Type: core

## Goal
This is the orchestrator line review of PPO T4 (branch `agent/codex/ppo-t4-owner-apply`). Fix it on
that branch.

**Problem.** `buildPlan` (`src/strategy.mjs`, the `else if (ownerProfile)` branch) pushes a
`kind: 'project owner'` change for *every* owned project on *every* plan, even when nothing would
change. That includes codex and agy owners, for which `applyProjectOwner` never writes. A project
with an owner therefore always shows a pending change: the CLI plan never says "nothing to change",
and the dashboard Apply never settles.

**Fix.** Emit the reconcile change only when Apply would actually write. Add an exported pure helper
to `src/role-apply.mjs`:
```js
export function projectOwnerDrift(projectDir, profile)
```
It returns `true` only when:
- `profile.agent === 'claude'`, and
- the project's `.claude/settings.json`, read without writing, differs from what `writeClaudeRole`
  would produce: `model`, `effortLevel` when an effort is set, and `fallbackModel` when a fallback
  list is given.

A missing settings file counts as drift. An unreadable file or invalid JSON counts as drift too,
so Apply reports the error. Share the computation with `writeClaudeRole`, so the two cannot
disagree: factor the JSON-building step into one internal function that both call.

In `buildPlan`, push the `project owner` change only when
`projectOwnerDrift(proj.dir, orchestratorProfiles(roles)[owner.profile])` is true. Resolve the
roles once per plan. Keep the `fleet.json` change's owner fields as they are.

Files:
- src/strategy.mjs
- src/role-apply.mjs
- test/strategy.test.mjs
- test/role-apply.test.mjs

## Scope
- In scope: the change above, plus tests:
  - a codex-owned project with no fleet change gives a plan with no `project owner` entry;
  - a claude-owned project whose settings already match gives no entry;
  - a claude-owned project with a different model gives one entry, and Apply writes it;
  - `projectOwnerDrift` handles a missing file and invalid JSON (true).
- Out of scope - do NOT touch: other files; existing assertions; the CLI command.

## Classification and review
- Required capabilities, tools, permissions and environment: core; Node ≥20.
- Complexity and ambiguity: low to moderate.
- Incorrect-result impact: moderate. Without this, the plan is permanently dirty for owned projects.
- Review depth: orchestrator re-review of the combined branch.
- Base: `agent/codex/ppo-t4-owner-apply`.

## Acceptance criteria
- [ ] The new cases pass. `npm test` gives 0 fail on the branch and when merged onto current main
      locally (do not push or merge). Report both counts.

## How to verify
```bash
for f in src/strategy.mjs src/role-apply.mjs; do node --check $f || exit 1; done
node --test test/strategy.test.mjs test/role-apply.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies; no unrelated refactors.
