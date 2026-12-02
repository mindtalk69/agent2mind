# Task: the dashboard shows Apply plan warnings (DSH1d)

Type: ui

## Goal
Since DSH1c (merged 91cce74) `buildPlan` returns optional `warnings` (e.g. `provider binding goose -> azure-foundry
skipped (unknown-kind); its env.sh exports were not written`), and the browser copy goes through `redactPlan`. The CLI
`plan` prints them, but the dashboard's `renderPlan` (`public/app.js` ~9905) ignores them: a plan whose only news is a
skipped binding shows "Nothing to change — the strategy matches every writable target." Reviews of DSH1c flagged it
(grok N1, muse N2, codebuddy N1).

Files:
- public/app.js
- public/style.css
- test/plan-warnings-ui.test.mjs

## Spec
1. In `renderPlan`, when `plan.warnings` is a non-empty array, render a warnings block **above** the change list (and
   above the "Nothing to change" text when there are no changes): a heading "Warnings" and one line per warning,
   each passed through the existing `esc()`.
2. When there are warnings and no changes, replace "the strategy matches every writable target" with text that does not
   claim everything matches, e.g. "No file changes. Review the warnings above."
3. Style it like the existing `.priv` notice (reuse its colours/tokens, including the light-theme rule); add a
   `.plan-warn` class in `public/style.css`.
4. No change to Apply enablement, to the plan request, or to any other view.

## Acceptance criteria
- [ ] New test `test/plan-warnings-ui.test.mjs` (pattern: `test/agent-model-chip.test.mjs`, which reads `public/app.js`
      and `public/style.css`): `renderPlan` references `plan.warnings`, escapes each warning with `esc(`, and
      `style.css` defines `.plan-warn` (and a light-theme rule for it).
- [ ] `node --check public/app.js`; `npm test` green.

## How to verify
```bash
node --check public/app.js && node --test test/plan-warnings-ui.test.mjs && npm test
```

## Constraints
- Only the files above. No new dependency. No server on 7317/7417.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
