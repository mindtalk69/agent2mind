# Task: T5a palette fix 3 (review of fix 2: modal appearing without focus, and a test that never runs both traps)

Type: ui

Fix round on branch `agent/muse/palette-sections-ui-fix2` (fixes 1 and 2 are in it). The independent review (kilocode,
2026-12-18) rejected fix 2 with two blocking findings. Change only what fixes them.

## Findings to fix
- **B1, `public/palette.js` ~452:** the palette closes on another modal only inside a `focusin` handler for an element outside
  the palette. If another `aria-modal="true"` dialog becomes visible **without taking focus**, both stay visible and the
  palette stays active. This really happens: `openServiceModal` in `public/app.js` inserts and unhides an `aria-modal`
  dialog without focusing it.
- **B2, `test/palette.test.mjs` ~491:** the "two traps settle" test cannot fail. Its stub `focus()` only assigns
  `activeElement`, so no `focusin` fires from a focus move, and the test fires one `focusin` by hand on the wait panel, so
  the wait dialog's handler sees focus already inside and never calls `focus()`. It counts a single initial focus call.

## Fix (in `public/palette.js` only)
1. While the palette is open, observe the document for another modal becoming visible: one `MutationObserver` on
   `root.document.body` with `{ childList: true, subtree: true, attributes: true, attributeFilter: ['hidden',
   'aria-modal'] }`. Its callback calls the existing `otherModalOpen()`; when that is true it closes the palette **without
   restoring focus** (the other dialog owns focus), exactly as the existing focusin path does.
2. Start the observer in `open()` and disconnect it in `close()`, so nothing observes while the palette is closed. Guard for
   `MutationObserver` being absent (then keep the current focusin behaviour). The callback must be cheap: no reads other
   than `otherModalOpen()`.
3. Leave `open()`'s refusal while another modal is visible, and the focusin guard, as they are.

Do not edit `public/app.js`.

## Scope
- In scope (Files:)
  - `public/palette.js`
  - `test/palette.test.mjs`
  - `tasks/palette-sections-ui-fix3.md`
- Out of scope: every other file.

## Tests to add or replace
- **B1 regression:** a stub `MutationObserver` that records its callback and options. Open the palette, then make a modal
  visible with no focus change (insert an element with `aria-modal="true"`, or remove `hidden` from one), invoke the
  recorded callback, and assert the palette closed, focus was not moved, and the observer was disconnected. Also assert that
  `close()` disconnects the observer and that a second `open()` after close observes again.
- **B2 replacement (replace the old test, do not keep both):** a stub whose `focus()` sets `activeElement` **and
  synchronously dispatches `focusin`** to the registered listeners with that element as the target. Install the wait
  dialog's `keep` handler exactly as written in `public/app.js` (`openWaitModal`, the function `keep` and its
  `document.addEventListener('focusin', keep)`), copied into the test with a comment naming the source lines. Count every
  `focus()` call and fail the test if more than 10 happen (so a fight is a failure, not a hang).
  - Case 1: wait dialog visible first, then the open shortcut: the palette does not open and the palette input receives no
    `focus()` call.
  - Case 2: palette open first, then the wait dialog appears and focuses its panel: total `focus()` calls after that moment
    is exactly 1, and the palette is closed.
  - Case 3: both handlers installed and the palette closed: moving focus around outside both triggers no calls from the
    palette.
- All earlier palette tests, including fixes 1 and 2, still pass.

## Acceptance
- `node --check public/palette.js`; `node --test test/palette.test.mjs`; the full `npm test` passes; no dependency added.
- The report states which test was replaced, and that nothing was checked in a browser.

## How to verify
```bash
node --check public/palette.js
node --test test/palette.test.mjs
npm test
git diff --stat HEAD~1...HEAD | tail -1
```
The diff stat after your single fix commit must list only the three files above.

## Fix 3 report (2026-12-18)
- `public/palette.js` only (no change to `public/app.js`): one
  `MutationObserver` on the body while the palette is open (`childList`,
  `subtree`, `attributes`, `attributeFilter: ['hidden', 'aria-modal']`).
  Its callback only reads `otherModalOpen()` and closes quietly (no focus
  restore) when another modal is visible. Started in `open()`, disconnected
  in `close()` and `closeQuiet()`; absent `MutationObserver` keeps the
  focusin behaviour. `open()` refusal and the focusin guard unchanged.
- `test/palette.test.mjs`: new B1 test (stub observer; modal visible with
  no focus change closes the palette, focus unmoved, observer disconnected;
  `close()` disconnects; reopen observes again). Replaced the fix2 test
  'fix2: the palette and wait traps settle in at most 2 moves' with three
  fix3 B2 case tests whose stub `focus()` dispatches `focusin`
  synchronously and fails past 10 calls; the wait `keep` handler is copied
  verbatim from `public/app.js` `openWaitModal` (lines 10930-10959).
- Verify: `node --check public/palette.js` clean;
  `node --test test/palette.test.mjs` 29/29 pass; full `npm test` green.
- Nothing was checked in a browser.
