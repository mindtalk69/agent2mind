# Task: independent review of T4a (tab rail polish and Ctrl/Cmd+1..7 tab shortcuts inside the Tauri shell)

Files: tasks/reviews/t4a-review-2026-12-17.verdict.json

## Goal
An independent review of `git diff 44ac654c9a8143b12485e6b614bec59610e073e7 33fdf019e8ddcf7cecf8d5255fa592b1f7e99ac8` in this repository (agent2mind), branch `agent/claude/t4a-integration`. Original brief: `tasks/agent-tab-rail.md`; the fix round is `tasks/agent-tab-rail-fix1.md` (the digit is read from `event.code` so AZERTY works). Read both; they state every acceptance criterion.

## What the change is for
The dashboard runs inside a Tauri desktop shell as well as in a normal browser. Inside the shell (`window.__OA2M__.shell === true`) `Ctrl+1..7` (`Cmd+1..7` on macOS) switches tabs; in a normal browser those chords belong to the browser and must do nothing. The selected-tab indicator slides with the shared motion tokens and is instant under `prefers-reduced-motion`. Count badges use the mono font with tabular digits.

## Where to look hardest
1. `public/tab-shortcuts.js` (pure helper, no DOM): `shortcutIndex(event, ctx)` must return -1 unless `ctx.shell === true`, with no shift, no alt, not `defaultPrevented`, not `isComposing`; on macOS only Meta without Ctrl, elsewhere only Ctrl without Meta; the digit comes from `event.code` (`Digit1`..`Digit9`) when a non-empty code exists, otherwise from `event.key`; `Numpad*` never matches; the index must be below `ctx.count`. Try to find an event shape that returns a wrong index or switches a tab outside the shell.
2. `public/app.js` (17 added lines, wiring only): one document `keydown` listener next to `handleTabKey`; `e.preventDefault()` runs only after `shortcutIndex` returned a valid index. Check: does the listener interfere with typing in inputs, textareas or the existing arrow-key tab handling; does `showTab(target.tab, true, target.mode)` behave like a normal tab click (hash, focus, the indicator update)? Tab buttons get `title` and `aria-keyshortcuts` only inside the shell; is the `tab.firstChild.textContent` read safe when a tab starts with an element or a badge?
3. `public/style.css`: the `#tab-indicator` transition and the reduced-motion block; `.tab-badge` must keep its compact single-line `.tab-badge{` form because `test/shell-nav-a11y.test.mjs` asserts it. `--dur-slow` and `--ease-spring` must exist in `public/tokens.css`.
4. `test/tab-shortcuts.test.mjs` (12 tests): do they protect the behaviours above or only mirror the implementation? The orchestrator mutated the code (ignore `ctx.shell`; indicator back to the old tokens; drop `tabular-nums`; read `event.key` only; let `Numpad` match) and each broke at least one test.

## Known and accepted, do not report as findings
- Nothing was rendered in a browser or in the shell. State what you could and could not verify. (A headless Chromium check of the earlier title bar worked on the merged dashboard with a stubbed shell, so a rendered check is possible later.)
- The shortcut labels are plain `title` text, not a visible hint.

## Report format
`tasks/reviews/t4a-review-2026-12-17.verdict.json`: `verdict` (accept | accept-with-should-fix | reject), `reviewer`, `task`, `base`, `head`, `findings` (each with `id`, `severity` blocking | should-fix | nit, `file`, `line`, `problem`, `fix`), `checked`, `unverified`, `notes`.

## How to verify
```bash
node --test test/tab-shortcuts.test.mjs
node --test
```
Run `node --test` in your worktree (the orchestrator saw 2960 tests, 0 failing, at the head below). Do not run anything in the main checkout of agent2mind; it has unrelated uncommitted changes. Pin your review to head `33fdf019e8ddcf7cecf8d5255fa592b1f7e99ac8`.

## Constraints
No edits except the verdict file; no push, merge, rebase or branch switch; no new dependencies.
