# Task: fix review findings B1 and S1 on palette T5b (fix for agent/muse/palette-entities-ui)

Files: public/palette.js, public/app.js, test/palette.test.mjs, tasks/palette-entities-ui-fix1.md

## Context
Independent review (kilocode, `tasks/reviews/palette-entities-review-2026-12-18.verdict.json` on branch
`agent/kilocode/palette-entities-review`) rejected the branch with one blocking and one should-fix finding.
Continue on this branch (it is your base). Original brief: `tasks/palette-entities-ui.md`.

## B1 (blocking): selector built from untrusted names
`paletteGo` in `public/app.js` builds `[data-project="<name>"]` and `[data-agent="<id>"]` after stripping `"`. A name `a"b` matches
`ab` or nothing; a trailing backslash makes `querySelector` throw inside the timer.
Fix: do not build selectors from names. Look the element up by exact value, for example
`Array.from(document.querySelectorAll('[data-project]')).find((el) => el.getAttribute('data-project') === name)`
(same for `[data-agent]`). Keep the 60ms delay, scroll, focus and 1600ms highlight as they are; a missing element stays a quiet no-op.
Do not change the existing `openArchProjects` or `[data-open-agent]` code.

## S1 (should-fix): option ids contain raw names
`optionHtml` builds `a2m-palette-opt-<entry.id>` and `render` sets `aria-activedescendant` from the same raw id, so a name with a
space gives an invalid id. Fix: derive the DOM id from the list position or a counter (for example `a2m-palette-opt-<index>`),
never from an entity name; keep `data-entry` carrying the escaped entry id for `pick`. Static section ids may use the same scheme.
Keep `aria-activedescendant` pointing at the active option's DOM id.

## Tests (add, never delete or skip)
- Navigation for both kinds with names `a"b`, `a\`, `a]b` and `my project`: the right element is found, nothing throws, and a
  similar name (`ab`) is not matched. Exercise `paletteGo` or its lookup helper with a stub document, not only text of the source.
- Option ids contain no whitespace for an entity named `my project`, and `aria-activedescendant` equals the active option's id.
- Required proof: say which single-line change you reverted (restore the quote-stripping selector) and show a test fails, then restore it.

## Acceptance
- All existing tests pass unchanged; test count only grows. `node --check` clean; `npm test` passes.
- Nothing else in `public/` changes. Say plainly that nothing was seen in a browser.

## How to verify
```bash
node --check public/palette.js && node --check public/app.js
node --test test/palette.test.mjs
npm test
git diff --stat agent/muse/palette-entities-ui...HEAD -- src data public/index.html public/style.css public/tokens.css public/section-icons.js | tail -1
```
The last command must print nothing.

## Constraints
One commit on top of this base. No push, merge or rebase. No new dependency.
