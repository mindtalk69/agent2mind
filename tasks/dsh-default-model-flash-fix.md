# Task: DSH3 fix round: update the catalog-order test the reorder breaks (DSH3-fix)

Type: core

## Goal
Branch `agent/codex/dsh-default-model-flash` (head e40a4ce) reorders `dshModels()` to `['deepseek-flash',
'deepseek-v4-pro']` as specified, but `npm test` has one failure: `test/providers.test.mjs:30` "dsh exposes the
built-in DeepSeek account catalog" asserts the old order. The lead's brief omitted that file from `Files:`; this round
adds it.

Files:
- test/providers.test.mjs

## Spec
1. Update only that test's expected array to the new order `['deepseek-flash', 'deepseek-v4-pro']`. Keep the rest of the
   test. No other change.

## Acceptance criteria
- [ ] `node --test test/providers.test.mjs test/scan.test.mjs` passes; `npm test` shows `# fail 0`.

## How to verify
```bash
node --test test/providers.test.mjs test/scan.test.mjs && npm test
```

## Constraints
- Only the file above. No new dependency.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
