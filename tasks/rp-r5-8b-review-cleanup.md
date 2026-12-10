# Task: R5 review cleanup (role-profiles R5 step 8b)

Type: ui

## Goal
Plan `role-profiles` rev 2, R5 step 8. Collected nonblocking review findings from steps 5, 6b, 7 and
8a (verdicts in `tasks/reviews/`). Behaviour stays the same except where an item says otherwise.

1. **Contrast report vs presets (8a should-fix).** `tasks/reports/rp-r5-8a-contrast.md` says no
   theme preset overrides the measured tokens, which is false (`public/style.css` preset blocks such
   as `cosmos-horizon`, `aether-spatial`, `aurora-glacier`, `solaris-titanium`, `perspectives`).
   Recompute the amber/faint text pairs for every preset that overrides them, add rows, and correct
   the conclusion. Change a preset token only if a text pair fails 4.5:1, and record it.
2. **Overflow menu roles (8a note).** `#header-menu .overflow-pop` has `role="menu"` but now holds a
   radiogroup, a select and a link. Drop `role="menu"` / `role="menuitem"` from that popover (plain
   group with `aria-label="More actions"`); keep the Escape/return-focus behaviour.
3. **Badge label (8a note).** The `.tab-badge` `aria-label` is inert on a plain span. Put the
   meaning in visually hidden text inside the badge (`<span class="sr-only">`) or in the tab
   button's accessible name; keep the visible count.
4. **Media blocks.** `public/style.css`: merge the two adjacent `@media(max-width:700px)` blocks
   around lines 1042 and 1045 (both style `.tabs`/header) into one. `public/roles.js` (around line
   178): merge its two `@media (max-width:700px)` blocks and remove the overlap between the
   `.roles-profiles .rp-table` narrow rule and the `.rp-table-scroll` wrapper (keep one horizontal
   scroll mechanism).
5. **renderProfiles independence (5 note).** In `public/roles.js`, `renderProfiles()` is called at
   the end of `renderPanels()`, so a missing `#roles-panels` skips the static profile hosts. Call it
   from the same place `renderPanels()` is called, independently of `#roles-panels`.
6. **Roles cell default label (6b should-fix).** `projectRolesCell` in `public/app.js` (around line
   1932): when `entry` is a plain map (no `profiles` key), `entry.default` is a profile object, not
   a name. Compute `defName` only from a `{profiles, default}` entry's string `default`; otherwise
   `'default'`.
7. **Dead state (6b note).** `S.orchestratorProfiles` (around line 1999) is assigned but no longer
   read: remove it.
8. **Fleet map heading style (7 note).** Remove the inline `style` on the `h2` inside the map
   `<summary>` in `public/index.html`; the `style.css` rule already covers it.
9. **Silent catch (7 note).** The three `try { renderNeedsOperator(); } catch {}` sites: log the
   error once with `console.warn('needs-operator render failed', err)` instead of swallowing it;
   one small helper used by all three.

Files:
- public/app.js
- public/index.html
- public/style.css
- public/roles.js
- tasks/reports/rp-r5-8a-contrast.md
- test/r5-cleanup.test.mjs

## Context
- Existing tests (`test/shell-nav-a11y.test.mjs`, `test/projects-roles-cell.test.mjs`,
  `test/needs-operator-ui.test.mjs`, `test/settings-assembly-ui.test.mjs`, profile UI tests) must keep
  passing; if one asserts `role="menu"` or the inline h2 style, update only that assertion and say so
  in the commit message. Do not delete tests.

## Classification and review
- Capabilities: ui. Complexity: routine. Incorrect-result impact: low.
- Review: independent reviewer through Hermes; orchestrator review before merge. Base: main.

## Acceptance criteria
- [ ] `test/r5-cleanup.test.mjs`: `projectRolesCell` with a plain-map entry whose `default` is an
      object renders `default (default)`; the overflow popover has no `role="menu"`; the badge has
      sr-only text; the map summary h2 has no `style`; a throwing `renderNeedsOperator` is logged
      through `console.warn`.
- [ ] Contrast report covers the overriding presets with numbers.
- [ ] One 700px block where two were adjacent; `S.orchestratorProfiles` gone.
- [ ] `npm test` green; `node --check public/app.js public/roles.js`; no file outside `Files:`.

## How to verify
```bash
node --check public/app.js && node --check public/roles.js
node --test test/r5-cleanup.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 2.

## Constraints
- No server or API change. No new dependency. Do not touch `data/*.json`.
