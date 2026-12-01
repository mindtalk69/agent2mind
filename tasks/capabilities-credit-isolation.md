# Task: buildCapabilities takes provider credits as an input so tests do not read live machine state (TI1)

Type: tests

## Goal
`npm test` on the main checkout fails `test/capabilities.test.mjs:127` ("profile-managed agents ... negative sentinel
prices are ignored": `tail specialist lane dsh ranks #1`, actual `pi`). `buildCapabilities` (`src/capabilities.mjs`
~217-224) always calls `readProviderCredits()`, which reads the live `data/provider-credits.json`. Since 2026-12-01 the
DeepSeek balance there is 0 (`status: 'empty'`), so dsh is penalized and the test outcome depends on the operator's
account balance. In a clean worktree without `data/` it passes. Tests must not depend on live machine state.

Files:
- src/capabilities.mjs
- test/capabilities.test.mjs

## Spec
1. Add a `providerCredits` parameter to `buildCapabilities`, defaulting to `readProviderCredits()` (production behavior
   unchanged), and pass it to `buildCapacity`.
2. In `test/capabilities.test.mjs`, pass `providerCredits: null` (or an explicit fixture) to every `buildCapabilities`
   call that does not test credits, so no test reads `data/provider-credits.json`.
3. Add one test: an explicit `providerCredits` fixture with the dsh provider `status: 'empty'` lowers dsh as today's
   live file does (proves the input is used).

## Acceptance criteria
- [ ] With a `data/provider-credits.json` whose deepseek entry is `{ "status": "empty", "available": false }`,
      `node --test test/capabilities.test.mjs` passes (the test must not read that file).
- [ ] The new credits-input test passes; `npm test` green.

## How to verify
```bash
node --test test/capabilities.test.mjs && npm test
```

## Constraints
- Only the files above. No new dependency. Do not modify `data/*.json` or `~/.config/agent2mind/*`; tests use fixtures.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
