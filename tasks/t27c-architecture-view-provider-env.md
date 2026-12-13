# Task: architecture-view provider test must not read the login shell's provider keys

Type: tests · Impact: routine · Depends on: none

## Evidence
The quality gate runs the suite as `bash -lc 'npm test'`. The login shell exports provider keys
(`CUSTOM_OPENAI_API_KEY`, `OPENAI_API_KEY`, `AZURE_OPENAI_API_KEY`, ...). In
`test/architecture-view.test.mjs` the test `provider setup and apply share authorization and reject unconfirmed writes`
(line ~433) adds a `custom-openai` provider with no models and expects `validationStatus` `needs-setup`
(line ~478, "client-supplied validation is not proof"). With `CUSTOM_OPENAI_API_KEY` in the environment,
`providerKeyInfo` (src/provider-registry.mjs ~610) finds a key, so the status is `registered` and the test fails.

Reproduce (fails today, passes under plain `node --test`):
`bash -lc 'node --test test/architecture-view.test.mjs'`

This held assessment `asm-ql-perf-supervisor-no-clone-ca44318e5f418980` twice (gate verify failure) although the
change is unrelated.

## Change
In that test, pass empty strings for every provider key variable the registry can read, in the `env` given to
`startServer` (the existing `TYPESAFE_API_KEY: ''` is the pattern): at least `CUSTOM_OPENAI_API_KEY`,
`OPENAI_API_KEY`, `AZURE_OPENAI_API_KEY`, `AZURE_FOUNDRY_API_KEY`, `DEEPSEEK_API_KEY`, `OPENCODE_GO_API_KEY`,
`OPENROUTER_API_KEY`, `SUMOPOD_API_KEY`. Do not change `src/` or `test/helpers/server.mjs`.
Then run the whole suite under a login shell and list any OTHER test that fails only there. Fix those in the
same way if the cause is the same leak and the file is a test file; otherwise report them, do not guess.

Files: test/architecture-view.test.mjs

## How to verify
```bash
node --check test/architecture-view.test.mjs && bash -lc 'node --test test/architecture-view.test.mjs' && bash -lc 'npm test'
```
Both must pass with 0 failures. Report the login-shell total test count.
