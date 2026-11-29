# Task: Settings round 3 - empty live values, Apply/restore error states, light-theme toggle, design labels

Type: ui

## Goal
Reviews of your two Settings rounds: dsh REJECT (`tasks/reviews/settings-dsh-review-2026-11-29.md`), agy accept
with should-fixes (`tasks/reviews/settings-agy-review-2026-11-29.md`). Fix:

- **B1 (dsh B1 = agy S1):** `renderTable()` (~line 458) uses `live.model || saved.model` and
  `live.provider || saved.provider`. A cleared model ("— none —") or a provider switch that resets the model to ""
  shows the stale saved model. Use the live value whenever the role has a live edit (`??`/explicit check, not `||`);
  an empty model shows "—" (dimmed), exactly what Save would send.
- **S1 (dsh S1 = agy S2):** `applyRole()` (~line 637) sets `testState[id] = { state: 'testing' }` and clears it only
  on success; reset it (to its previous value or `fail` with the error) on `!r.ok` and on a throw, so Table view never
  shows a stuck spinner.
- **S2 (dsh S2 / agy N2):** `restore()` (~line 658): try/catch/finally around `api()`, show the error in
  `#roles-gate`, re-enable the button.
- **S3 (agy S3):** the active Cards/Table toggle button is invisible in the light theme (`--control-bg` over
  `--panel` #FFFFFF). Give the pressed state a visible background/border in both themes using existing tokens.
- **N1 (dsh N1):** the operator's design names the table rows "Orchestrator, Hermes, JEV, MS Decision, Reviewer".
  Use those short names in the Table view Role column (the cards may keep their longer labels).
- **N1 (agy):** expose the per-role test result to screen readers: put the result in the Test button's
  `aria-label` (e.g. "Test Hermes - last test failed: <reason>") instead of only a `title` on an aria-hidden dot.

Files:
- public/roles.js
- test/roles-ui.test.mjs

## Acceptance criteria
- [ ] Tests (dsh N2): clearing a model to "" shows "—" in the table, not the saved model; a provider switch that
      resets the model shows "—"; Apply returning non-ok and Apply throwing both clear the testing state; restore()
      failure shows the error and re-enables the button; table role names are the five short names.
- [ ] `node --check public/roles.js`; `npm test` green.

## How to verify
```bash
node --check public/roles.js
node --test test/roles-ui.test.mjs
npm test
```

## Constraints
No src/ change. Every innerHTML string through `esc`. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
Reviewers: dsh + agy.
