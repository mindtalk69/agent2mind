# Task: AI Strategies, fix 1: pi review B1–B4 and S1–S5 (your commits 1942950, f4e220d)

Type: core

## Goal
pi rejected `1942950`. The verdict is `tasks/reviews/ai-strategies-pi-review-2026-12-08.verdict.json`
on main; read it first, because it has the details and the reproductions.

B1 went live. The orchestrator contained it in commit "contain: revert strategy role resolution in
the scheduler":
- `src/assessment.mjs` is back to `loadRoles()`;
- the wiring test in `test/assessment-strategy.test.mjs:38` is marked `todo`.

Restore the feature correctly:

- **B1 (blocking).** `readRolesForProject(project)` must return **the same shape as `loadRoles()`**,
  the roles document itself. Today it returns `{ source, roles: <document> }`, so the scheduler's
  `roles.roles || roles` unwrapped once and reached `DEFAULT_ROLES` (reviewer policy `automatic`
  instead of `mandatory`) for every project.
  - Put the provenance in a separate export, `strategySourceForProject(project)`, returning
    `'global'` or `{strategy, revision}`.
  - Then restore the wiring in `src/assessment.mjs`:
    `readRoles: overrides.readRoles || ((opts) => readRolesForProject(opts && opts.project))`, plus
    the two call sites with `{ project: plan.project }` and `{ project: job.task.project }`.
  - Remove the `todo` from the test.
  - Add a test: for an unbound project, `roleConfig(r.roles || r, 'reviewer')` deep-equals the same
    call on `loadRoles()` (use a temp `AGENT2MIND_ROLES` fixture whose reviewer is `mandatory`).
- **B2 (blocking).** Regenerate `data/strategies/balanced/rev-1.json` from the **committed** roles
  file (`git show HEAD:data/roles.json`), verbatim, with provenance only.
  - `data/roles.json` in the working tree holds the operator's uncommitted edits: never read or
    write it.
  - Add a test that the artifact's `roles` deep-equals a fixture copy of what it was built from.
    Fix `tools/migrate-roles-to-strategy.mjs` to take the source file as an argument.
- **B3 (blocking).** Publishing a revision must never replace an existing file. Write the temp file,
  then `fs.linkSync(tmp, file)` (or open with flag `'wx'`); on `EEXIST`, retry with the next
  number, then unlink the temp file. Add a test that pre-creates `rev-N.json` and proves that it is
  unchanged and that the save gets N+1.
- **B4 (blocking).** When a revision sets `policy.validation.reviewerPolicy`,
  `readRolesForProject` returns the roles document with `roles.reviewer.reviewerPolicy` set to that
  value, so the scheduler enforces the strategy's choice. Test it with a revision whose policy says
  `mandatory` while its role says `disabled`.
- **S1.** Validate the strategy name (`strategyNameOk`) and a positive integer revision **before**
  building any path, in `loadStrategyRevision` and `revFile`.
- **S2.** Validate before normalizing. An invalid fallback entry rejects the save; it is not dropped.
- **S3** (`public/strategies.js`). Choosing "new" must not reselect an existing strategy, and must
  not save into it.
- **S4.** A UI save must send the **whole** roles document from the loaded revision, keeping
  `decisionProfiles`, `reviewerProfiles`, `orchestratorProfiles` and their defaults. Only the
  edited fields change.
- **S5.** `diffRevisions` compares the full stored `roles` document, profiles included. Add a test
  where only a profile changes.
- **Backup.** `assignStrategy` and the index writer back up an existing `index.json` to
  `index.json.agent2mind.bak.<ts>` (mode 600) before replacing it, like other agent2mind writes.

Files:
- src/strategy-store.mjs
- src/assessment.mjs
- src/server.mjs
- public/strategies.js
- data/strategies/balanced/rev-1.json
- data/strategies/index.json
- tools/migrate-roles-to-strategy.mjs
- test/strategy-store.test.mjs
- test/assessment-strategy.test.mjs
- test/strategies-ui.test.mjs

## Context
- Skills to load: none.
- Never touch `data/roles.json`, `data/agents.json`, `data/providers.json` or `data/strategy.json`.
  They are the operator's uncommitted edits.
- Never use the real `~/.config` in tests.
- Commit after each blocking finding.

## Classification and review
- Required capabilities: core and ui; Node ≥20. Complexity: moderate.
- Impact: high. The scheduler resolves roles for every assessment through this code.
- Review: an independent reviewer through Hermes (pi found these), plus an orchestrator line review.
- Base: main.

## Acceptance criteria
- [ ] `git diff main -- test/` removes no lines except the `todo` option at
      `test/assessment-strategy.test.mjs:38`.
- [ ] `node -e` check: with no assignments, `createAssessor().deps.readRoles({project:'agent2mind'})`
      gives the same reviewer `reviewerPolicy` as `loadRoles()`.
- [ ] `npm test` gives 0 fail and 0 todo. Report the counts.
- [ ] `git diff main -- data/roles.json` is empty.

## How to verify
```bash
for f in src/strategy-store.mjs src/assessment.mjs src/server.mjs public/strategies.js; do node --check $f || exit 1; done
node --test test/strategy-store.test.mjs test/assessment-strategy.test.mjs test/strategies-ui.test.mjs
node --input-type=module -e 'import {createAssessor} from "./src/assessment.mjs"; import {loadRoles, roleConfig} from "./src/role-config.mjs"; const a=createAssessor().deps.readRoles({project:"agent2mind"}), b=loadRoles(); if (roleConfig(a.roles||a,"reviewer").reviewerPolicy!==roleConfig(b.roles||b,"reviewer").reviewerPolicy) process.exit(1)'
test -z "$(git diff main -- data/roles.json)"
npm test
```

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No unrelated refactors.
