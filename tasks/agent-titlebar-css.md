# Task: title bar styles and page hook, public/titlebar.css + index.html (T3b)

Plan: `command-deck-shell` r1.2, task T3b. Lane: ui. **Repo: this repo (agent2mind), dispatched from its own project.** You already work in
a fresh worktree on branch `agent/claude/t3-base` (it contains the unmerged tokens task T1); the main checkout has
uncommitted changes you must never touch or stage. Commit on your branch only; no push, merge or branch switch.
Binding contract (the Tauri side was built and reviewed against it): the eight window commands, the handshake and the drag
rules below come from `docs/superpowers/specs/2026-12-14-shell-ipc-contract.md` r1.2 in the other repo. You cannot read it; everything
you need is in this brief. Do not widen it.

## Title bar DOM contract (shared by T3a, T3b; both briefs carry this block verbatim; do not change it)
Root, inserted as the FIRST child of `<body>` by `public/titlebar.js`:
`<div id="oa2m-titlebar" class="oa2m-titlebar" data-oa2m-drag data-platform="windows|linux|macos" data-maximized="false" data-focused="true" aria-label="Window title bar">`
Children, in this order (class names are the contract; T3b styles them, T3a creates them):
1. `.oa2m-tb-inset` (macOS only; empty spacer, `data-oa2m-drag`, CSS gives it `width: 78px`)
2. `.oa2m-tb-brand` (`data-oa2m-drag`): `img.oa2m-tb-logo` (`src="/logo.svg"`, `alt=""`, `width=20`, `height=20`) + `span.oa2m-tb-name` with text `agent2mind`
3. `.oa2m-tb-ws` wrapper: `button.oa2m-tb-pill` (`type="button"`, `aria-haspopup="menu"`, `aria-expanded="false"`; contains `span.oa2m-tb-ws-host` and `span.oa2m-tb-ws-path`) and `div.oa2m-tb-menu` (`role="menu"`, `hidden`) holding one disabled `button.oa2m-tb-item[role=menuitem][aria-disabled=true][data-action="current"]` (the current workspace) and `button.oa2m-tb-item[role=menuitem][data-action="change-server"]` ("Change server…")
4. `.oa2m-tb-center` (`data-oa2m-drag`, `data-slot="palette"`): empty flexible spacer; the command palette task (T5) fills it later. Do not add any visible content or placeholder.
5. `.oa2m-tb-status`: the EXISTING dashboard nodes `#overall-status`, `.notices-wrap` and `#drift-chip` MOVED here with `appendChild` (not cloned, ids and listeners kept). Remember each node's original parent and next sibling so they can be put back.
6. `.oa2m-tb-more-wrap` (Windows and Linux only): `button.oa2m-tb-more` (`type="button"`, `aria-label="Window and server menu"`, `aria-haspopup="menu"`, `aria-expanded="false"`, text `⋯`) and `div.oa2m-tb-menu` (`role="menu"`, `hidden`) with `button.oa2m-tb-item[role=menuitem]` entries `data-action="reload"` ("Reload dashboard"), `data-action="forget-saved"` ("Forget saved token"), `data-action="native-titlebar"` (`role="menuitemcheckbox"`, `aria-checked`, "Use native title bar")
7. `.oa2m-tb-controls` (Windows and Linux only): `button.oa2m-tb-btn` with `data-action="minimize"`, `data-action="maximize"` (its `aria-label` toggles `Maximize` / `Restore`), `data-action="close"`; each `type="button"` with an `aria-label` and an inline `<svg aria-hidden="true">` glyph
Also: `.oa2m-tb-msg` (`role="status"`, `aria-live="polite"`, `hidden` until used) as the last child.
`<html>` gets `data-oa2m-chrome="on"` while the custom bar is drawn and `data-oa2m-chrome="off"` when it was not drawn or was removed after a failed handshake.
Bar height is `--oa2m-titlebar-h: 40px`, defined by T3b in `titlebar.css` on `html[data-oa2m-chrome="on"]`.

## Goal
Style the title bar that `public/titlebar.js` (T3a, built in parallel by another worker) draws, and hook both files into `public/index.html`. Everything is
scoped under `html[data-oa2m-chrome="on"]`, so nothing changes in a normal browser tab or when the bar is not drawn.

## Context
- Tokens to use (from `public/tokens.css`, already in the base): `--bg`, `--surface`, `--surface-raised`, `--border`, `--text-primary`, `--text-secondary`, `--selection`,
  `--warning`, `--error`, `--success`, `--font`, `--mono`, `--dur-fast`, `--dur-base`, `--dur-slow`, `--ease-out`, `--space-1` to `--space-6`. Do not add or edit tokens.
  Look at `public/style.css` `.status-pill`, `.drift-chip`, `.notices-btn`, `.overflow-pop` (around line 4242) for the look to match; the dashboard's existing header
  is `.top` (a normal flowing header, not sticky).
- The bar is the first child of `<body>`; it sticks to the top of the window: `position: sticky; top: 0; z-index: 70` (above the modal at 60 and the architecture
  fullscreen card at 58), height `var(--oa2m-titlebar-h)`, surface background, `border-bottom: 1px solid var(--border)`. Use 1px borders only, never fractional.
- Sticky and fixed elements that assume the viewport top must move below the bar (`style.css` line numbers at the base): `.inspector` (sticky, `top:16px`, line ~1128,
  also `max-height: calc(100vh - 32px)`), `.map-card.is-fallback-full` (fixed, `inset:0`, line ~824) and `.inspector-scrim` (fixed, `inset:0`, line ~1362). Override them
  under `html[data-oa2m-chrome="on"]` in `titlebar.css` only (do not edit `style.css`). Check the rest of `style.css` and `compact-panel.css` for any other
  `position: sticky`/`fixed` or `100vh` use that would hide content under the bar and cover it too; list what you checked in your report.

## Scope
- In scope: new `public/titlebar.css`, edit `public/index.html` (one `<link rel="stylesheet" href="/titlebar.css" />` after the `/compact-panel.css` link, and
  one `<script src="/titlebar.js" defer></script>` placed BEFORE the `/app.js` script tag so the bar is drawn first), new `test/titlebar-css.test.mjs`.
- Out of scope, do NOT touch: `public/style.css`, `public/tokens.css`, `public/titlebar.js`, `public/app.js`, `src/*`, `data/*`, `AGENTS.md`, `CLAUDE.md`.

## Styling requirements
1. Layout: a flex row, `align-items: center`, `gap: var(--space-2)`, padding `0 var(--space-2)`. `.oa2m-tb-center` has `flex: 1 1 auto; min-width: 0`.
   `.oa2m-tb-inset` is `width: 78px; flex: none`. Text is `user-select: none` except inside menus.
2. Windows and Linux window buttons: `.oa2m-tb-btn` are 46px wide and the full bar height, transparent, glyph `currentColor`; hover uses a subtle raised surface; the close button's hover
   background is `#c42b1c` with white glyph (declare it as a local `--oa2m-close-hover` custom property inside the title bar rules, not a global token); active slightly darker.
   `.oa2m-tb-controls` sits at the far right. When `data-focused="false"` the bar text and glyphs dim to `--text-secondary`.
3. Brand and pill: logo 20px; name in `--text-primary`, weight 600. `.oa2m-tb-pill` is a pill-shaped (`border-radius: 999px`) 1px bordered button; host in `--mono`, path in `--text-secondary`, ellipsis on
   overflow with a sensible max width; `aria-expanded="true"` shows the selection accent border.
4. Menus: `.oa2m-tb-menu` is an absolutely positioned popover under its trigger (`top: calc(100% + 4px)`), surface-raised, 1px border, 10px radius, shadow, `min-width: 200px`, z-index above the bar,
   items 32px tall with a visible hover and a `:focus-visible` ring (2px `--selection`, offset 1px); `[aria-disabled="true"]` items are dimmed; `[aria-checked="true"]` shows a check mark via a pseudo-element.
   The `.oa2m-tb-ws` wrapper and `.oa2m-tb-more-wrap` are `position: relative`.
5. Status cluster: compact the moved nodes inside `.oa2m-tb-status` so they fit 40px: `.status-pill` smaller (height 24px, hide its secondary text span below 900px wide), the notices bell and the
   drift chip vertically centred; the attention dot may pulse (opacity/transform only, `--dur-slow`), and only while the pill has an attention or warning state class that already exists in `style.css`
   (find the class names; do not invent them). In the dashboard's own header, hide `.top .workspace` (the pill replaces it) under the same scope.
6. Every interactive control has a `:focus-visible` ring; text and glyph contrast is at least 4.5:1 against the bar and menu surfaces in the dark theme and the light themes (state in your report how you checked,
   for example by computing the ratio from the token values in `tokens.css`).
7. Motion: only `transform` and `opacity` animate; durations and easings come from the motion tokens. `@media (prefers-reduced-motion: reduce)` removes every transition and animation in the title bar.
   Do not use `backdrop-filter` in this file.
8. `.oa2m-tb-msg`: a small inline message after the controls area, warning colour with an icon-free text label, never colour alone, clipped with an ellipsis, `hidden` by attribute.
9. Narrow windows: below 900px wide hide `.oa2m-tb-ws-path`; below 640px hide `.oa2m-tb-name` and the workspace pill's host stays.

## Acceptance criteria
- [ ] Every selector in `titlebar.css` starts with `html[data-oa2m-chrome="on"]` (the only allowed exceptions: the reduced-motion block's inner selectors, and `@keyframes`).
- [ ] `titlebar.css` defines `--oa2m-titlebar-h: 40px` on `html[data-oa2m-chrome="on"]`; contains no `0.5px`, no `backdrop-filter`, no `!important` except in the sticky/fixed overrides that must beat `style.css`.
- [ ] `index.html` has the new `<link>` after `/compact-panel.css` and the new `<script defer>` before the `/app.js` tag; a diff of `index.html` shows exactly those two added lines and nothing else.
- [ ] `test/titlebar-css.test.mjs` asserts the three bullets above and that each class name in the DOM contract appears in `titlebar.css`.
- [ ] Without `data-oa2m-chrome` on `<html>` nothing in the page changes (state that you reasoned this from the scoped selectors, and say honestly that you did not view it in a browser if you did not).
- [ ] `node --test` passes.

## How to verify
```bash
cd <your worktree>
node --test test/titlebar-css.test.mjs
node --test
git diff --stat HEAD~1 -- public/index.html   # two added lines only
```

## Constraints
- No new dependencies; CSS only plus the test. No `@import`, no `url()` to external hosts, no web fonts added.
- No `git push`, no merge, no branch switch. If the brief conflicts with the files you read, stop and say so instead of guessing.
