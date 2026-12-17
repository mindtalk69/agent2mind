# Task: T4a fix 1: read the digit from event.code so the tab shortcuts work on AZERTY keyboards

Type: ui

Fix round for `tasks/agent-tab-rail.md` (T4a). Everything in that brief still applies; only the points below change.

## Problem
`shortcutIndex` in `public/tab-shortcuts.js` reads the digit from `event.key` (`/^[1-9]$/`). On an AZERTY layout the unshifted
digit row types `&`, `é`, `"`, ..., so `Ctrl+1` arrives as `key: '&'` and the shortcut never fires; the shortcut already
rejects Shift, so those users have no way to trigger it. `event.code` (`Digit1`..`Digit9`) is the physical key and does not
depend on the layout.

## Change (in `public/tab-shortcuts.js`)
- Derive the digit like this: if `typeof event.code === 'string' && event.code !== ''`, use only `event.code` and require it
  to match `/^Digit([1-9])$/` (the digit is the captured group); otherwise (no `code`, older WebViews) fall back to
  `event.key` matching `/^[1-9]$/`. `Numpad1`..`Numpad9` do NOT trigger a tab switch.
- Everything else is unchanged: shell-only (`ctx.shell === true`), the macOS `meta` / other `ctrl` rule, no Shift, no Alt,
  `defaultPrevented`, `isComposing`, and `digit <= ctx.count`.

## Tests (in `test/tab-shortcuts.test.mjs`; keep every existing test)
Add, and keep each as its own `test(...)`:
- AZERTY: `{ ctrlKey: true, key: '&', code: 'Digit1' }` on windows returns `0`; `{ ctrlKey: true, key: '"', code: 'Digit3' }` returns `2`;
  `{ metaKey: true, key: 'é', code: 'Digit2' }` on macos returns `1`.
- A key that is a digit but not the digit row: `{ ctrlKey: true, key: '1', code: 'Numpad1' }` returns `-1`.
- Fallback: `{ ctrlKey: true, key: '2' }` (no `code`) returns `1`; `{ ctrlKey: true, key: '2', code: '' }` returns `1`.
- A letter key on the digit row position does not match: `{ ctrlKey: true, key: 'a', code: 'KeyA' }` returns `-1`.
- Shell guard still holds for the new shapes: with `ctx.shell === false`, `{ ctrlKey: true, key: '&', code: 'Digit1' }` returns `-1`.
If an existing test breaks only because it expected `key` to be used when `code` disagrees, change that test and say why in your report.

## Scope
- Files:
  - `public/tab-shortcuts.js`
  - `test/tab-shortcuts.test.mjs`
  - `tasks/agent-tab-rail-fix1.md`
- Out of scope - do NOT touch: `public/app.js`, `public/style.css`, `public/index.html`, anything else.

## Acceptance criteria
- [ ] `node --test test/tab-shortcuts.test.mjs` passes and the full `node --test` has no new failure.
- [ ] Mutation check, reported with the failing test names: (a) make `shortcutIndex` read `event.key` only again; (b) let `Numpad1` match. Each must fail a test. Restore both.
- [ ] Only the three files under Files: changed.

## How to verify
```bash
node --test test/tab-shortcuts.test.mjs
node --test
git diff --stat agent/claude/t4a-fix1-base...
```

## Classification and review
- Skills to load: none (browser JavaScript; no Tauri API involved).
- Incorrect-result impact: low. Independent reviewer: pending, after this fix; a different agent than the implementer.
- Base: branch `agent/claude/t4a-fix1-base` (the T4a worker branch plus this brief).
