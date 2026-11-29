# Task: Settings redesign fixes (agy review reject of 7ac3a57)

Type: ui

## Goal
The Settings tab was redesigned in 7ac3a57 (role cards, table view, model search, dirty tracking, Test all).
agy's review rejected it: `tasks/reviews/settings-redesign-agy-review-2026-11-29.md` (+ `.verdict.json`), on main.
Fix every finding below in `public/roles.js` (the CSS lives inline at the top of that file) and add tests.
Keep the /api/roles request/response contracts exactly as they are (no src/ change).

- **B1** `renderTable()` (~line 387) reads `filled(id)` (saved) instead of the live edited `cfg(id)`: unsaved card
  edits vanish in Table view while Test/Save use the edited values. Table and cards must show the same live values.
- **B2** provider change handler (~line 613) replaces only `[data-f="model"]` via outerHTML and leaves/duplicates the
  sibling `[data-model-filter]` search input. Replace the whole model field group once; switching providers 3 times
  leaves exactly one filter input and one model control.
- **S1** Decisions card: `data-role` on inner `.role-sub` while `[data-dirty]` is on the outer card, so
  jev-decision / ms-decision never show the unsaved dot / `.is-dirty`. Fix so editing either shows it.
- **S2** `role-info` buttons have `data-info` but no click/keydown handler; either wire them (toggle an inline
  explanation, keyboard accessible) or make them non-interactive text. Remove the stray JEV-only data-info/title/
  aria-label from the combined Decisions card.
- **S3** `api()` must check `r.ok` (throw with the server's `error` text); `save()`, `testAll()`, `testRole()`,
  `applyRole()` use try/finally so buttons re-enable and "Testing..." clears on any error, and the error is shown.
- **S4** Advanced settings inputs/select get labels (`for`/`id` or `aria-label`); Test in Table view must not drop
  keyboard focus (update the row in place or restore focus to the same button).
- **N1** Discard calls `renderGate()` (keeps the unconfigured-roles banner) instead of `showNotice('', '')`.
- **N2** provider icons in `.role-provider-row` / `.prov-row` sized 20-24px.
- **Safety rule (must hold, test it):** Test and Test all never save or apply (incident 2026-11-27: this tab wrote
  `gpt-6.1-sol` into ~/.claude/settings.json). Only Save / Apply POST to the save/apply endpoints.

Files:
- public/roles.js
- test/roles-ui.test.mjs

## Scope
- Out of scope - do NOT touch: src/, public/index.html (unless a label truly needs markup there - say so), other
  tabs, public/style.css.

## Acceptance criteria
- [ ] test/roles-ui.test.mjs covers (pattern: the existing tests in that file; jsdom is NOT available - test the
      pure render helpers / string output, or extract small pure functions in roles.js and test those): table uses
      live cfg values (B1), one filter input after provider switches (B2), Decisions dirty marking (S1), api() throws
      on non-ok (S3), Test/Test all call only test endpoints (safety rule), Discard keeps the gate (N1).
- [ ] Report what you saw against a live dashboard on a spare port (`A2M_FLEET_AUDIT=off`, never 7317/7417), or
      say what you could not check.
- [ ] `node --check public/roles.js`; `npm test` green.

## How to verify
```bash
node --check public/roles.js
node --test test/roles-ui.test.mjs
npm test
```

## Constraints
No new dependencies. Every string into innerHTML goes through `esc`. Follow
`.agents/skills/karpathy-guidelines/SKILL.md`. Budget: project default. Reviewers: agy (re-review) + dsh.
