# Fix 1: keep the unbound-project guard, isolate the global roles instead

Base: branch `agent/codex/test-assessment-strategy-roles-isolation` (head `793f720`). Same worker. Low impact, tests only. Files: test/assessment-strategy.test.mjs

## What is wrong with the first round
It replaced `assessor.deps.readRoles({ project: 'no-such-decision-binding' })` with `{}`, so the unbound half no longer calls the code under test. I verified with a mutation:
make `readRolesForProject` in src/strategy-store.mjs return a profile (`decisionProfiles: { leaked: ... }, defaultDecisionProfile: 'leaked'`) for an unbound project: the first-round test still passes 5/5, the original test fails 4/5.
The original assertion existed to catch exactly that leak. Keep it.

## Change
1. Restore the original line: `const freeProfile = resolveDecisionProfile({}, assessor.deps.readRoles({ project: 'no-such-decision-binding' }));` and `assert.equal(freeProfile.implicit, true)`.
2. Make the test independent of the live `data/roles.json` by isolating the GLOBAL roles file the same way the file already isolates strategies: in `test.before` point `process.env.AGENT2MIND_ROLES` (read by `rolesFile()` in src/role-config.mjs:36) at a path inside the temp dir that does not exist (so `loadRoles` returns the defaults, no explicit decision profile); in `test.after` restore the previous value exactly like `OLD_ENV` does for `AGENT2MIND_STRATEGIES`. Check that `loadRoles({ file })` handles a missing file; if it does not, write a minimal valid roles file there instead.
3. Do not change src/, other tests, or any assertion's strength.

## Acceptance (run all, report each)
a) `node --test test/assessment-strategy.test.mjs` passes 5/5 with the committed data/roles.json AND with the operator's live one (copy /home/orca/projects/agent2mind/data/roles.json and data/strategies/index.json into your worktree's data/ for this run, then `git checkout -- data`).
b) Mutation 1: the leak above in readRolesForProject: the test must FAIL. c) Mutation 2: make `resolveDecisionProfile` return `implicit: false` for empty roles: the test must FAIL. Restore src after each.
d) `bash -lc 'npm test'` 0 failures. Write the three results in a short report tasks/reports/test-assessment-strategy-roles-isolation.md.

## How to verify
`node --check test/assessment-strategy.test.mjs && node --test test/assessment-strategy.test.mjs && bash -lc 'npm test'`
