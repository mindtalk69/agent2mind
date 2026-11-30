# Task: rename provider kind workbuddy -> tencent (P1)

Type: core

## Goal
Operator 2026-11-30: `codebuddy` is the product CLI; **Tencent** is the provider (CodeBuddy Pro / Token Plan, managed at
https://www.codebuddy.ai/profile/plans-usage). T33 (2026-11-29) named the provider kind `workbuddy` from an earlier,
wrong statement. Rename it to `tencent`. Plan `tasks/tencent-provider.plan.json` r1, task P1.

Files:
- src/provider-kinds.mjs
- src/provider-discovery.mjs
- src/provider-adapters.mjs
- src/provider-vault.mjs
- public/catalog.js
- public/icons/providers/tencent.svg
- test/providers-six.test.mjs

## Spec
1. `src/provider-kinds.mjs`: rename the `workbuddy` entry to `tencent`; `label: 'Tencent (CodeBuddy)'`;
   `portalUrl: 'https://www.codebuddy.ai/profile/plans-usage'`. Keep every other field (envKey CODEBUDDY_API_KEY,
   endpointKey CODEBUDDY_BASE_URL, optional endpoint, docs URL, the Token Plan terms `warning`) unchanged. Rewrite the
   comment above it: codebuddy is the CLI, Tencent the provider (operator 2026-11-30, correcting 2026-11-29).
   `KIND_ALIASES = { codebuddy: 'tencent', workbuddy: 'tencent' }`.
2. `src/provider-discovery.mjs`: the refusal covers `tencent`, `workbuddy`, `codebuddy`; message says Tencent.
3. `src/provider-vault.mjs`: `neverProbed` true for `tencent`, `workbuddy`, `codebuddy`; rename the constant to
   `TENCENT_NO_PROBE` and say Tencent in its text and comments. The key is still NEVER sent anywhere.
4. `src/provider-adapters.mjs`: codebuddy adapter `supports: ['native', 'tencent']`; comment/note say Tencent.
   (`canonicalKind` already maps old kinds before the supports check - keep it that way.)
5. `public/catalog.js`: icon set uses `'tencent'` instead of `'workbuddy'`; `git mv public/icons/providers/workbuddy.svg public/icons/providers/tencent.svg` (same file, renamed; do not draw a new logo).
6. `test/providers-six.test.mjs`: update to the new kind; ADD tests: a stored `{kind:'workbuddy'}` and a stored
   `{kind:'codebuddy'}` provider both load as `tencent` with id/endpoint/env names unchanged; `neverProbed` and the
   discovery refusal hold for all three names (no fetch called).

## Acceptance criteria
- [ ] `grep -rn -i workbuddy src public` shows only the alias line and comments that explain the old name.
- [ ] Old kinds load as tencent; no key is ever probed; codebuddy adapter accepts a tencent provider.
- [ ] `npm test` green.

## How to verify
```bash
node --test test/providers-six.test.mjs && npm test
```

## Constraints
- Do not touch docs/README/GUIDE/HANDOFF (the lead updates them), data/, or any other file. No network in tests; never print a key.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
