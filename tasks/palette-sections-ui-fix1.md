# Task: T5a palette fix 1 (review B1, B2)

Type: ui

Fix round for `tasks/palette-sections-ui.md` on branch `agent/muse/palette-sections-ui`. The independent review (kilocode,
2026-12-18) rejected it with two blocking findings. Change only what fixes them; everything else in the branch stays.

## Findings to fix
- **B1, `public/palette.js` ~261-290 (dialog key handling):** the dialog says `aria-modal="true"` but focus is not kept
  inside it. Tab and Shift+Tab leave the palette and reach dashboard controls behind the open backdrop, and Escape only
  works from the input.
  Fix: while the palette is open, Tab and Shift+Tab keep focus inside the dialog (wrap between its first and last
  focusable element; with only the input focusable, focus stays on the input). Escape closes the palette from any element
  inside it. A `focusin` outside the dialog while it is open moves focus back to the input. Do not use `inert` on page
  elements (it would have to be undone on every element and the page has many mounts).
- **B2, `public/palette.js` ~326-351 (`open` / `close`):** a second `open()` while the palette is already open overwrites
  `state.opener` with the palette input, so `close()` returns focus to a hidden element.
  Fix: `open()` while already open does not change `state.opener`; it only refocuses the input and selects its text.

## Scope
- In scope (Files:)
  - `public/palette.js`
  - `test/palette.test.mjs`
  - `tasks/palette-sections-ui-fix1.md`
- Out of scope: every other file, including `public/app.js`, `public/palette.css`, `public/section-icons.js`,
  `public/index.html`, and all other tests.

## Acceptance
- New DOM-level tests in `test/palette.test.mjs` (a small stub document is fine, as in the existing tests):
  - B1: with the palette open, Tab and Shift+Tab from the input keep `activeElement` inside the dialog; Escape dispatched
    on an element inside the dialog closes it; a `focusin` on an outside element returns focus to the input.
  - B2: `open(); open(); close()` returns focus to the element that was focused before the first `open()`.
- All existing palette tests still pass unchanged; `node --check public/palette.js`; the full `npm test` passes.
- The report states that nothing was checked in a browser.

## How to verify
```bash
node --check public/palette.js
node --test test/palette.test.mjs
npm test
git diff --stat HEAD~1...HEAD -- public/app.js public/palette.css public/section-icons.js public/index.html src data | tail -1
```
The last command must print nothing (run it after your single fix commit).

## Fix report (2026-12-18)

- B1 (`public/palette.js`, dialog `keydown` + document `focusin`): Tab / Shift+Tab while open
  wrap between the first and last focusable element in the dialog (single focusable input keeps
  focus); Escape on the dialog closes it from any element inside via bubbling; `focusin` on a
  target outside the dialog refocuses the input. No `inert` used.
- B2 (`public/palette.js`, `open`): a repeated `open()` while already open returns early after
  refocusing the input and selecting its text; `state.opener` is untouched so `close()` restores
  the pre-first-open element.
- Tests: 4 new stub-DOM tests in `test/palette.test.mjs` (Tab, Shift+Tab, inner Escape, outside
  `focusin`, repeated-open focus restore). All 18 pre-existing palette tests pass unchanged;
  `node --check public/palette.js` clean; full `npm test` green.
- Nothing was checked in a browser.
