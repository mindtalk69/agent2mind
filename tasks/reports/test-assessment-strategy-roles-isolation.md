# Assessment strategy roles isolation

The test reads unbound project roles through the assessor. Its hooks point `AGENT2MIND_ROLES` at a missing temporary file so `loadRoles` supplies defaults without a decision profile, then restore the original environment value.

1. **Syntax and fixtures.** `node --check test/assessment-strategy.test.mjs` passed. `node --test test/assessment-strategy.test.mjs` passed with the committed data and with the operator’s copied `roles.json` and `strategies/index.json`. Direct runs of the test file confirmed 5/5 in both cases. The Git index was read-only, so both files were restored from pre-run copies and checked against HEAD.
2. **Mutations.** Both mutations exited 1 with 4/5 tests passing. The leaked decision profile produced `undefined` at the `freeProfile.implicit` assertion. The empty-profile resolver mutation produced `false` at the same assertion. Each source file was restored after its run.
3. **Full suite.** `bash -lc 'npm test'` passed with 2,948 tests and 0 failures after rerunning with localhost and Git subprocess access. The sandboxed run hit permission errors in integration fixtures.
