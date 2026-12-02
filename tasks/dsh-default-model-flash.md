# Task: dsh's scanned default model is deepseek-flash (DSH3)

Type: core

## Goal
Operator decision 2026-12-02: dsh's default model is DeepSeek-V4.1-Flash (`deepseek-flash`); the operator switched dsh to
it. The scan cannot read dsh's session model (no `--model` flag, no config the scan reads), so `scanAgents`
(`src/scan.mjs` ~518-532) falls through to `{ value: provider[0], source: 'provider catalog' }`, where `provider` is
`dshModels()` (`src/providers.mjs:47`) = `['deepseek-v4-pro', 'deepseek-flash']`. The first entry is taken as dsh's
current model, so `lane --reverify` re-pinned the dsh lane back to `deepseek-v4-pro` right after DSH2 pinned it to
`deepseek-flash` (lead reproduced it; the change was discarded).

Files:
- src/providers.mjs
- test/scan.test.mjs

## Spec
1. `dshModels()` returns `['deepseek-flash', 'deepseek-v4-pro']`: the default first. Add a one-line comment that the
   first entry is the default the scan reports, because dsh exposes no model setting the scan can read.
2. Add a test that the scan (or `providerModels('dsh')`) reports `deepseek-flash` as dsh's default/first model and still
   advertises both. Put it in `test/scan.test.mjs` next to the existing provider-catalog tests (create the test there
   if none exist).
3. No other change.

## Acceptance criteria
- [ ] Test (fails on main): dsh's provider-catalog default is `deepseek-flash`; both models are advertised.
- [ ] `node --check src/providers.mjs`; `npm test` green.

## How to verify
```bash
node --test test/scan.test.mjs && npm test
```

## Constraints
- Only the files above. No new dependency. Do not read `~/.dsh/` or `~/.config/agent2mind/`.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
