# Task: shell + nav accessibility pass (role-profiles R5 step 8a)

Type: ui

## Goal
Plan `role-profiles` rev 2, R5 step 8. Approved design `docs/design/2026-12-06-dashboard-refine.md`
§1 P9/P10/P12 and §3 "Nav" / "Page shell". The review cleanup notes are a separate step (8b).

Change:
1. **Real tablist.** `<nav class="tabs" id="tabs">` in `public/index.html` gets
   `role="tablist" aria-label="Sections"`; each `.tab` button gets `role="tab"`, `id="tabbtn-<name>"`,
   `aria-controls="tab-<name>"`; each `.tabpane` gets `role="tabpanel"`
   `aria-labelledby="tabbtn-<name>"`. `showTab()` in `public/app.js` sets `aria-selected` and a
   roving `tabindex` (0 on the active tab, -1 on the others). A `keydown` handler on `#tabs`:
   ArrowLeft/ArrowRight move focus to the previous/next tab, wrapping; Home/End go to the first/last
   tab. Moving focus also activates the tab (automatic activation, same as a click). Tab order and
   names are unchanged.
2. **Badges** where the data already exists, as `<span class="tab-badge">` inside the tab button,
   hidden at 0, with an `aria-label` of the count meaning:
   - Dashboard: the Needs-operator decisions count (from `needsOperatorModel`); hidden when the live
     store is unavailable;
   - Projects: number of projects with any pending role or agent change (the same pending test the
     Roles cell and agents column use).
   Update them where those values are already re-rendered.
3. **Notices popover focus.** Opening `#notices-pop` moves focus to its first focusable element (or
   the popover itself with `tabindex="-1"`); Escape closes it and returns focus to `#notices-btn`;
   `aria-expanded` stays in sync. Same Escape and return-focus for `#header-menu` (`<details>`).
4. **Slim header.** Move the theme radiogroup, the theme-preset select and the "Export strategy"
   link into the existing `#header-menu` overflow popover, keeping their ids, names and behaviour
   (the export stays an `<a download>`). The visible header row is brand, workspace, status pill,
   notices, drift chip, overflow.
5. **Narrow-width nav.** Remove the duplicated `.tabs` rules (`public/style.css` around lines 750,
   1036 and 3146) into one rule; the bar scrolls horizontally (`overflow-x:auto`, no wrap) with
   edge fades (mask-image) below 700px; the active tab is scrolled into view on `showTab`.
6. **Contrast record.** Compute WCAG contrast ratios for text on the amber and faint token pairs
   (`--amber`, `--faint` or the nearest names in `style.css`, on `--bg` and the panel background) in
   the dark and light themes, and write them to `tasks/reports/rp-r5-8a-contrast.md` (pair, ratio,
   pass/fail at 4.5:1). Change a token only if a text pair fails, and say so in the report.

Files:
- public/index.html
- public/app.js
- public/style.css
- test/shell-nav-a11y.test.mjs
- tasks/reports/rp-r5-8a-contrast.md

## Context
- Pattern: `showTab`, `updateTabIndicator`, `setNoticesOpen` and the `#notices-btn` click handler in
  `public/app.js`; pure-helper extraction as in `test/needs-operator-ui.test.mjs`.
- Existing tests that read `index.html` or the header must keep passing; if one asserts the old
  header position of the theme switch, keep the element and ids, adjust only where it sits.

## Classification and review
- Capabilities: ui. Complexity: moderate. Incorrect-result impact: moderate.
- Review: independent reviewer through Hermes; orchestrator review before merge. Base: main.

## Acceptance criteria
- [ ] Test: the markup has tablist/tab/tabpanel roles with matching ids; a key helper maps
      ArrowLeft/ArrowRight (wrapping)/Home/End to the right tab index; `showTab` sets
      `aria-selected` and roving tabindex (vm or extracted function).
- [ ] Test: badge helper hides at 0 and shows the count otherwise; Escape on the notices popover
      returns focus to `#notices-btn`.
- [ ] Theme, preset and export live inside `#header-menu` with unchanged ids.
- [ ] One `.tabs` rule; contrast report present with numbers.
- [ ] `npm test` green; `node --check public/app.js`; no file outside `Files:` changes.

## How to verify
```bash
node --check public/app.js
node --test test/shell-nav-a11y.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 2.

## Constraints
- No server or API change. No new dependency. Do not touch `data/*.json`. Do not change tab order or
  tab names.
