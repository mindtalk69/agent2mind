# Task: tab rail polish (T4a): spring timing, mono badges, Ctrl/Cmd+1..7 inside the shell

Type: ui

Plan: `command-deck-shell` r1.2, task T4 part a (T4 is split: T4b, the Projects action bar and lane bars, follows once this
merges because both edit `public/app.js`, `public/style.css` and `public/index.html`). T1 (tokens) and T3 (title bar) are
merged.

## Goal
The tab rail feels like the rest of the command deck: the selected-tab bar slides with the shared motion tokens, count badges
are monospaced, and inside the Tauri shell `Ctrl+1..7` (`Cmd+1..7` on macOS) switches tabs. In a normal browser tab nothing
about shortcuts changes.

## Context (what already exists; do not rebuild it)
- `public/index.html:127-136`: `<nav class="tabs" id="tabs" role="tablist">` with seven `button.tab[data-tab]`
  (`dashboard fleet providers projects tooling architecture settings`), `span.tab-badge#tab-badge-dashboard` and
  `#tab-badge-projects` (hidden by default), and `span#tab-indicator` (the sliding bar).
- `public/app.js`: `const TABS` (line ~11244), `updateTabIndicator()` (~11284; sets `left`/`width` inline), `showTab(name,
  push, mode)` (~11294), the click handler (~11330) and `hashchange` handler, and `handleTabKey(e)` (~11392, arrow/Home/End
  roving focus). `hashTarget('#name')` turns a tab name into `{tab, mode}`.
- `public/style.css:2745` `#tab-indicator{...transition:left var(--dur-med) var(--ease-out),width var(--dur-med) var(--ease-out)}`;
  `public/style.css:649` `.tab-badge{...font:600 10.5px var(--font);...}` (one line; an existing test asserts the selector
  `.tab-badge{` exists, so keep the compact single-line format).
- `public/tokens.css` (T1) defines `--dur-fast:120ms --dur-base:200ms --dur-slow:320ms`,
  `--ease-out:cubic-bezier(.2,.8,.2,1)`, `--ease-spring:cubic-bezier(.2,.9,.25,1.15)` and `--mono`.
- The shell exposes `window.__OA2M__ = { shell: true, platform: 'windows' | 'macos' | 'linux' }`; it is undefined in a
  browser. `public/titlebar.js` is the pattern for a small classic-script module: an IIFE that sets
  `root.A2M_TITLEBAR = api` and `module.exports = api`, loaded by a `<script src defer>` before `app.js`, and tested by
  `await import('../public/titlebar.js')` then reading `globalThis.A2M_TITLEBAR` (`test/titlebar.test.mjs`).
- Existing tests that must keep passing: `test/shell-nav-a11y.test.mjs` (extracts functions from `app.js` source),
  `test/r5-cleanup.test.mjs`, `test/titlebar*.test.mjs`, `test/tokens.test.mjs`.
- No browser is available to you. Say in your report that the rendered rail is unchecked.

## Scope
- In scope (Files:)
  - `public/tab-shortcuts.js` (new)
  - `public/app.js` (wiring only, a few lines in two places)
  - `public/style.css`
  - `public/index.html` (one script tag)
  - `test/tab-shortcuts.test.mjs` (new)
  - `tasks/agent-tab-rail.md`
- Out of scope - do NOT touch: `public/tokens.css`, `public/titlebar.*`, `src/**`, the Projects tab, any other test,
  `data/`, `public/compact-panel.css`.

### 1. `public/tab-shortcuts.js`
Classic-script IIFE exporting `A2M_TABKEYS` (also `module.exports`) with two pure functions:
- `shortcutIndex(event, ctx)` -> integer `0..ctx.count-1`, or `-1`. `ctx = { shell: boolean, platform: string, count: number }`.
  Return `-1` unless ALL hold: `ctx.shell === true`; `event.key` is a single digit `1..ctx.count`; on `platform === 'macos'`
  `event.metaKey && !event.ctrlKey`, on every other platform `event.ctrlKey && !event.metaKey`; `!event.shiftKey &&
  !event.altKey`; `!event.defaultPrevented`; `!event.isComposing`. Never throw on a missing field.
- `shortcutLabel(platform, n)` -> `'⌘' + n` on macOS, `'Ctrl+' + n` elsewhere.

### 2. `public/app.js` wiring
- One document `keydown` listener (place it next to the `handleTabKey` registration, do not add a second tab-key path):
  `const i = A2M_TABKEYS.shortcutIndex(e, { shell: !!(window.__OA2M__ && window.__OA2M__.shell), platform: window.__OA2M__ &&
  window.__OA2M__.platform, count: TABS.length })`; if `i >= 0`, `e.preventDefault()` and switch exactly the way a click on
  that tab does (`const t = hashTarget('#' + TABS[i]); showTab(t.tab, true, t.mode);`). Guard for `A2M_TABKEYS` being absent.
  Do not move focus.
- Once at startup, only when `window.__OA2M__ && window.__OA2M__.shell`: for each tab button set
  `title` to `"<Label> (<shortcutLabel>)"` and `aria-keyshortcuts` to `"Control+<n>"` (`"Meta+<n>"` on macOS). In a browser,
  set neither attribute.

### 3. `public/style.css` (edit in place, keep each rule on its existing line format)
- `#tab-indicator` transition: `left var(--dur-slow) var(--ease-spring),width var(--dur-slow) var(--ease-spring)`.
  Add `@media (prefers-reduced-motion:reduce){#tab-indicator{transition:none}}` next to it. Keep `left`/`width`
  (one element, not a table), keep everything else in the rule.
- `.tab-badge`: monospaced digits: `font:600 10.5px var(--mono)` and add `font-variant-numeric:tabular-nums`. Keep its
  amber attention colours and border.

### 4. `public/index.html`
Add `<script src="/tab-shortcuts.js" defer></script>` immediately before the `app.js` script tag (after `/titlebar.js`).

### 5. `test/tab-shortcuts.test.mjs`
`node:test`, `node:assert/strict`, no network. Cover:
- `shortcutIndex`: `Ctrl+1` and `Ctrl+7` on windows/linux return `0` and `6`; `Cmd+1` on macos returns `0`; `Ctrl+1` on macos
  returns `-1`; `Cmd+1` on windows returns `-1`; `Ctrl+Shift+1`, `Ctrl+Alt+1`, `Ctrl+8`, `Ctrl+0`, `Ctrl+a`, a
  `defaultPrevented` event and an `isComposing` event all return `-1`; and, for every digit and both modifier styles,
  `ctx.shell === false` returns `-1` (a browser tab is never affected).
- `shortcutLabel('macos', 3) === '⌘3'` and `shortcutLabel('windows', 3) === 'Ctrl+3'`.
- Source guards reading the real files: `style.css` has the `#tab-indicator` transition using `--dur-slow` and `--ease-spring`
  and a `prefers-reduced-motion` block that sets `#tab-indicator` transition to `none`; `.tab-badge` uses `var(--mono)` and
  `tabular-nums`; `index.html` loads `/tab-shortcuts.js` before `/app.js`; `app.js` contains no `ctrlKey`/`metaKey` digit
  handling outside the one `shortcutIndex` call (grep that `shortcutIndex(` appears exactly once in `app.js`).

## Acceptance criteria
- [x] `node --test test/tab-shortcuts.test.mjs` passes.
- [x] Full `node --test` passes with no new failure (one test, "bound project resolves its strategy decision profile through
      the assessor roles (opencode F1)" in `test/assessment-strategy.test.mjs`, can fail in a checkout whose `data/` has
      uncommitted edits; in your clean worktree it must pass).
- [x] Mutation check, reported with the failing test names: (a) make `shortcutIndex` ignore `ctx.shell`; (b) change the
      indicator transition back to `--dur-med`; (c) drop `tabular-nums`. Each must fail a test. Restore all three.
- [x] Only the files under Files: changed. `app.js` diff is wiring only (no refactor, no reformatting).

## How to verify
```bash
node --test test/tab-shortcuts.test.mjs
node --test
git diff --stat main...
```

## Classification and review
- Required capabilities: edit CSS/HTML/JS, write node tests. Tools: shell. Permissions: none.
- Complexity and ambiguity: low. Incorrect-result impact: low (cosmetic plus one shell-only shortcut; a wrong guard could
  swallow `Ctrl+digit` in a browser, which the test forbids).
- Review depth: moderate. Independent reviewer: a different agent than the implementer, separate session.
- Base: branch `agent/claude/t4-base` (main at 061709b plus this brief).
- The implementation patch against `1aab3b04db30acdae52a6d609df351613efe1892` is `/tmp/t4a-review.5AqDso.patch`.
  Its SHA-256 is `f21eb390c6218d2366dbd6e207c1d1cd810c54a09d0e410db935b4bee414bb9b`.
  The automatic commit will capture the working changes on `agent/codex/t4a-tab-rail`.

## Review evidence

- `node --test test/tab-shortcuts.test.mjs` passed. All seven subtests also passed with `--experimental-test-isolation=none`.
- `node --test` passed all 2,955 tests, including the opencode F1 strategy-profile test. The run used sandbox escalation
  after the baseline hit restrictions on localhost listeners and child processes.
- `node --check public/app.js`, `node --check public/tab-shortcuts.js`, and `git diff --check` passed. The project has no lint script.
- A stubbed DOM verified the startup hints and tab activation on macOS, Windows, and Linux, with focus preserved.
  It also verified browser key handling and startup without the shortcut module.
- The scope check included uncommitted and new files. `git diff --stat main...` shows only the committed task brief until
  the automatic commit lands. `public/app.js` adds 17 lines of wiring in two places.

| Mutation | Failing test |
| --- | --- |
| Ignore `ctx.shell` | browser number shortcuts are ignored with either modifier |
| Restore `--dur-med` for the indicator | tab indicator uses the slow spring and respects reduced motion |
| Drop `tabular-nums` | tab badges use monospaced tabular digits |

Each mutation ran on a temporary copy. After restoration, all seven tests passed again.
The checks followed the repository's pinned Karpathy guidelines and the Superpowers test-driven development and
verification-before-completion skills.

The rendered rail is unchecked because no browser was available. The patch and evidence are ready for independent review.
