# Task: T5a palette fix 2 (review of fix 1: focus-trap fight with the wait dialog)

Type: ui

Fix round on branch `agent/muse/palette-sections-ui-fix1-run-2` (fix 1 is in it). The independent review (kilocode,
2026-12-18) rejected fix 1 with one blocking finding. Change only what fixes it.

## Finding to fix
- **B1, `public/palette.js` ~389 (the palette's `focusin` trap):** while the blocking wait dialog is shown (`#wait-modal`,
  opened by `openWaitModal` in `public/app.js` ~10930 during save, preview, apply and lane operations), Ctrl/Cmd+K still opens
  the palette. The wait dialog's own `focusin` handler (`public/app.js` ~10953-10959) pulls focus back to its panel, and the
  palette's handler pulls it back to the input, so focus alternates without end (reproduced: more than 50 alternating moves).

## Fix (in `public/palette.js` only)
1. `open()` does nothing while **another** modal dialog is showing: any element with `aria-modal="true"` that is not inside
   the palette and is not inside an element with the `hidden` attribute. This covers `#wait-modal` (its panel is
   `role="alertdialog" aria-modal="true"`) and any other modal the dashboard shows.
2. The palette's `focusin` trap never moves focus when the newly focused element is inside another such modal dialog.
3. If another modal dialog appears while the palette is already open, the palette closes without trying to restore focus
   (the other dialog owns focus).

Do not edit `public/app.js`; the wait dialog's behaviour stays as it is.

## Scope
- In scope (Files:)
  - `public/palette.js`
  - `test/palette.test.mjs`
  - `tasks/palette-sections-ui-fix2.md`
- Out of scope: every other file.

## Acceptance
- Regression tests with a stub document that has a visible element with `aria-modal="true"` outside the palette:
  `open()` leaves the palette closed and focus unchanged; with the palette open, a `focusin` on that other modal's panel does
  not move focus, and the palette closes; a hidden modal (inside a `hidden` ancestor) does not block `open()`.
- A test that simulates both traps (the wait dialog's `keep` handler as written in `public/app.js` and the palette's) and
  shows focus settles in at most 2 moves.
- All existing palette tests, including fix 1's, still pass; `node --check public/palette.js`; the full `npm test` passes.
- The report states that nothing was checked in a browser.

## How to verify
```bash
node --check public/palette.js
node --test test/palette.test.mjs
npm test
```

## Fix 2 report (2026-12-18)
- `public/palette.js` only (no change to `public/app.js`): added `hiddenAbove` / `isModal` /
  `otherModalOpen` helpers (any `aria-modal="true"` element outside the palette, not inside a
  `hidden` ancestor), a `closeQuiet()` that hides the palette without restoring focus, a blocked
  `open()` (returns `false`, focus untouched, including on repeated open while open), and a
  `focusin` trap that closes quietly instead of pulling focus when another modal is showing.
- `test/palette.test.mjs`: 4 new tests (blocked `open()`, hidden modal does not block, `focusin`
  on another modal closes without moving focus, both-traps settle in at most 2 moves using the
  wait dialog's `keep` handler as written in `public/app.js`).
- Verify: `node --check public/palette.js` clean; `node --test test/palette.test.mjs` 26/26 pass
  (22 existing incl. fix 1's + 4 new); `npm test` 3085/3085 pass.
- Nothing was checked in a browser.
