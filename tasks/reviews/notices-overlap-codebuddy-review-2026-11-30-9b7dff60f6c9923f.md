# Review: notices-overlap

- **Task:** notices-overlap
- **Reviewer:** codebuddy/hy3
- **Base:** `7a8aeca86da8b056adbbaad72ac7e08e08fc39bd`
- **Head:** `e5e494538754c437eb002bbaa18162c920d03f61`
- **Verdict:** accept

## Scope reviewed

Exact diff `git diff <base> <head>` — 2 files, 25 insertions, 0 deletions:

- `public/style.css:950` — adds `z-index:50` to the `.top` rule that carries `backdrop-filter`.
- `test/notices-view.test.mjs:489-512` — adds one test parsing CSS text to assert `.top` z-index ordering.

## Analysis

**Root cause and fix.** `<header class="top">` (`public/index.html:56`) already established a stacking context because of `backdrop-filter:blur(18px)` (`public/style.css:949`), but at `z-index:auto` (effectively layer 0). Its descendant `.notices-pop` declares `z-index:60` (`public/style.css:4876`), yet that value is scoped *inside* the header's stacking context, so the popover could not rise above later-painted page content such as the Fleet KPI tiles (`#dash-kpis`, `public/index.html:137`). Giving `.top` an explicit positive `z-index:50` elevates the entire header stacking context above page content. This directly resolves the reported "Fleet KPI tiles cover the notices popover" symptom and is the minimal change that does so.

**Layering boundary.** The chosen value sits cleanly between the two groups in the stylesheet:

- page content and in-page dropdowns: `0`–`6`, tooltips `20`/`30`, `.ctx-drop` `40`, `.ctx-picker-drop` `45` — all below 50;
- full-screen layers: `.inspector-scrim` `55`, mobile inspector `56`, `.map-card.is-fallback-full` `58`, `.modal` / `.overflow-pop` / `.notices-pop` `60`, `.remove-modal` `70` — all above 50.

So the header now covers page content and every page-content dropdown, while modals and the inspector scrim still cover the header. There is no full-screen layer with a z-index below 50 that would now be wrongly occluded. Because `.top` was already a stacking context (via `backdrop-filter`), the change does not introduce a *new* capping of its descendants; it only promotes that existing context. `position:relative` on `.top` makes the z-index applicable, and no other `.top` rule (media queries, light theme, architecture tab) sets a competing z-index.

**Regression test.** The helper locates the `.top` rule whose body contains `backdrop-filter` (skipping the padding-only `.top` rules), and reads the first `.modal` / `.inspector-scrim` rules. It correctly resolves `.modal` (60) and `.inspector-scrim` (55) without confusing them with `.modal-panel`, `.modal-bg`, or `.remove-modal`. It reuses the file's existing `escapeRegExp` helper and is self-contained. Against the base CSS, `.top` has no z-index, so `assert.ok(m, ...)` fails — confirmed by replaying the exact helper logic over `git show <base>:public/style.css`: `base .top z-index: NO_Z_INDEX` → new test FAILS, as required.

## Findings

No findings.

The implementation meets all stated acceptance criteria: the `.top` rule with `backdrop-filter` has `z-index:50`; the test asserts `.top >= 50` and below `.modal` and `.inspector-scrim`, and fails on base; both the targeted test and the full suite are green.

## Checks performed

- `git diff 7a8aeca86da8b056adbbaad72ac7e08e08fc39bd e5e494538754c437eb002bbaa18162c920d03f61` — read in full; scope confirmed as 2 files / 25 insertions via `git diff --stat`.
- `node --test test/notices-view.test.mjs` — 23 tests, 23 pass, 0 fail (including `ok 22 - the header stays above page content but below full-screen layers`).
- `npm test` — 1567 tests, 1567 pass, 0 fail.
- Regression sensitivity: replayed the new test's `zIndexOf` logic against `git show <base>:public/style.css` via stdin — `.top` resolves to `NO_Z_INDEX`, `.modal` to 60, `.inspector-scrim` to 55; assertions fail on base as intended.
- Cross-checked every `z-index` declaration in `public/style.css` to confirm no full-screen layer sits below 50 and no page-content layer sits at or above 50.
- Read `public/index.html:56-123` and `public/style.css:945-952, 4870-4877` to confirm the notices popover is a descendant of `.top` and the KPI tiles are later page content.

## Unverified areas

- No browser/rendered-layout check was run: the test is a CSS-source assertion, so actual visual clearance of the popover over the KPI tiles (and clipping by any `overflow:hidden` ancestor) was not observed in a real viewport.
- No interaction test for opening the notices popover while a modal, the inspector scrim, or the fullscreen map fallback is active; ordering was verified statically from z-index values only.
- Responsive/mobile overrides for `.top` were inspected for conflicting z-index (none found) but not visually exercised at narrow widths.
- The test parses CSS text with a regex; unusual future rewrites (e.g. `z-index:var(--z-header)` or a moved rule) would fail the test even if rendering were correct. This is a known limitation of the chosen source-level approach, not a defect in this change.
