# Task: dashboard title bar script, public/titlebar.js (T3a)

Plan: `command-deck-shell` r1.2, task T3a. Lane: ui/core (JS logic). **Repo: this repo (agent2mind), dispatched from its own project.** You already work in
a fresh worktree on branch `agent/claude/t3-base` (it contains the unmerged tokens task T1); the main checkout has
uncommitted changes you must never touch or stage. Commit on your branch only; no push, merge or branch switch.
Binding contract (the Tauri side was built and reviewed against it): the eight window commands, the handshake and the drag
rules below come from `docs/superpowers/specs/2026-12-14-shell-ipc-contract.md` r1.2 in the other repo. You cannot read it; everything
you need is in this brief. Do not widen it.

## The shell API the page can use (exactly this, nothing else)
- Present only inside the desktop shell: `window.__OA2M__ = { shell: true, platform: "windows" | "macos" | "linux" }`. In a normal browser tab it is `undefined`
  and the dashboard must render and behave exactly as today.
- `window.__TAURI__.core.invoke(name)` (no arguments, returns a Promise) for exactly these eight names: `oa2m_window_minimize`,
  `oa2m_window_toggle_maximize`, `oa2m_window_close`, `oa2m_window_start_drag` (valid only inside a primary-button `mousedown`),
  `oa2m_window_state` (resolves `{ maximized: bool, fullscreen: bool, focused: bool }`), `oa2m_change_server`, `oa2m_forget_saved`,
  `oa2m_chrome_ready`. Any other `invoke` name is forbidden. A call can reject (for example `"forbidden"`).
- On Windows and Linux the shell keeps the OS title bar until the page calls `oa2m_chrome_ready`, and then removes it, so the page must have
  already drawn its own bar. The shell restores the OS bar on every top-level navigation, so the page calls `oa2m_chrome_ready` again after every load.
- macOS keeps its native traffic lights (overlay title bar); the page draws a bar with 78px of left inset and no window buttons, and
  `oa2m_chrome_ready` is a harmless no-op there.
- Dragging is the page's: the attribute `data-tauri-drag-region` must NOT appear anywhere in `public/`. Use `data-oa2m-drag` with explicit handlers.
- Security: never display or log the text of a rejected call. In development builds the shell's rejection message can list earlier server
  addresses. Show only fixed sentences and call `console.warn` with a fixed string, never with the error object or its message.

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
Create `public/titlebar.js`, a classic script (IIFE, no modules, no dependencies) that draws the custom title bar inside the desktop
shell, wires the window controls, dragging, menus and the `oa2m_chrome_ready` handshake, and does nothing in a normal browser tab.
T3b (styles, `index.html` hook) runs in parallel on the same DOM contract; you do not touch CSS or `index.html`.

## Context
- Pattern to copy for the script shape and exported pure functions: `public/notices-view.js` (IIFE, publishes a global) and its test
  `test/notices-view.test.mjs`. For a hand-made fake DOM see `withStubDom` / `fakeEl` in `test/atomic-view.test.mjs` (there is no jsdom and
  you must not add a dependency). The existing header and the nodes to move are in `public/index.html` (`<header class="top">`, lines 57 to ~125):
  `#overall-status`, `.notices-wrap` (contains `#notices-btn`), `#drift-chip`, and the workspace text in `#machine` and `#orca`.
- `public/app.js` finds those nodes by id or selector and updates them later; moving nodes keeps that working. Do not edit `app.js`.
- Existing storage keys use the `a2m-` prefix (`localStorage`).

## Scope
- In scope: new `public/titlebar.js`, new `test/titlebar.test.mjs`.
- Out of scope, do NOT touch: any CSS, `public/index.html`, `public/app.js`, `src/*`, `data/*`, `AGENTS.md`, `CLAUDE.md`, the Tauri shell,
  the menu groups File, Edit, Window and Help of the native menu (see decisions), the command palette itself.

## Decisions already made (do not revisit)
- The menu has only the items listed in the DOM contract. Edit items are omitted (copy and paste shortcuts work natively without a menu),
  Window items are omitted (the window buttons exist), Help is omitted (no help address exists yet).
- "Forget saved token" must not use `window.confirm`. First activation arms the item (label becomes `Click again to forget the saved token`,
  announced politely); a second activation within 4 seconds calls `oa2m_forget_saved`; otherwise it disarms and the label returns.
- `native-titlebar` item: Windows and Linux only. It stores `localStorage["a2m-native-titlebar"] = "1"` (or removes the key when switching back) and then reloads
  the page. When the key is `"1"` on Windows or Linux the bar is not drawn and `oa2m_chrome_ready` is not called, so the OS bar stays. On macOS the
  setting is ignored and the item is not rendered (the overlay title bar is fixed by the app's config).
- The command palette trigger is NOT drawn (T5 fills `.oa2m-tb-center`).

## Behaviour to implement
1. Exports `globalThis.A2M_TITLEBAR = { INTERACTIVE, platformOf, shouldDraw, workspaceLabel, isDragStart, createController, init }`. `init(deps)` takes
   optional `{ win, doc, storage, invoke, reload, raf, now }` overrides so tests can inject fakes; with no arguments it uses the real globals.
   The script calls `init()` once at load only when `window` and `document` exist.
2. `platformOf(win)` returns `"windows"`, `"linux"`, `"macos"` or `null` (null also when `win.__OA2M__` is missing or its `shell !== true`); an
   unknown platform string returns `null` and nothing is drawn.
3. `shouldDraw(win, storage)` implements the rules above (shell required; native-titlebar key honoured on Windows and Linux only).
4. `workspaceLabel(machineText, orcaText)` returns `{ host, path }`: `host` is the trimmed machine text, or `workspace` when it is empty or `—`; `path` is the
   trimmed orca text, or an empty string when empty or `—`. A `MutationObserver` (when the global exists) on `#machine` and `#orca` keeps the pill text current.
5. `isDragStart(event)`: true only for `event.button === 0`, `event.detail === 1`, and a target that is inside `[data-oa2m-drag]` and not inside
   `INTERACTIVE` (`'button, a, input, select, textarea, summary, label, [role="menu"], [role="menuitem"], [role="menuitemcheckbox"], [data-oa2m-nodrag]'`).
   A `dblclick` on such a target (same non-interactive rule) calls `oa2m_window_toggle_maximize`. Attach both on the bar root.
6. `createController({ invoke, onError })` wraps the eight commands: `minimize()`, `toggleMaximize()`, `close()`, `startDrag()`, `state()`, `changeServer()`,
   `forgetSaved()`, `chromeReady()`. Each returns a Promise that resolves `true` on success and `false` on any failure or if `invoke` is missing; none ever
   throws or rejects. On failure it calls `onError(kind)` with a short fixed string key, never the error.
7. Draw: build the DOM per the contract, move the three status nodes (guard each: skip silently when a node is missing), set `data-platform`, set
   `<html data-oa2m-chrome="on">`, then `await controller.chromeReady()`. If it resolves `false`: remove the bar, put every moved node back at its original
   parent and position, set `data-oa2m-chrome="off"`, and stop (the OS title bar stays). Call `chromeReady()` again on `pageshow` when `event.persisted` is true.
8. Window state: after drawing, and on `resize`, `focus` and `blur`, call `state()` and set `data-maximized`, `data-focused` and the maximize button's
   `aria-label`/glyph. Coalesce: at most one call in flight and at least 100 ms between calls, with one trailing call so the last event always wins.
9. Menus: the pill and the more button open their `.oa2m-tb-menu`; Enter, Space and click open it and focus the first enabled item; ArrowDown, ArrowUp, Home
   and End move focus among enabled items; Escape closes and returns focus to the trigger; a `mousedown` outside closes; only one menu is open at a time;
   `aria-expanded` always matches. Choosing an item closes the menu, then runs its action (`change-server` calls `changeServer()`, `reload` calls `reload()`).
10. Errors: when a command fails, show a fixed sentence in `.oa2m-tb-msg` for 5 seconds (for example `Could not change the server. Try again, or restart the app.`)
    and keep every control usable. No raw error text anywhere.

## Acceptance criteria
- [ ] In a fake browser (no `__OA2M__`): `init` does not change the document, does not call `invoke` and registers no listeners.
- [ ] Shell on Windows and Linux: the DOM matches the contract (class names, order, attributes, `data-platform`); on macOS: inset present, no controls, no more-menu,
      no native-titlebar item; status nodes are the original nodes (same identity) inside `.oa2m-tb-status`.
- [ ] `oa2m_chrome_ready` is called exactly once after drawing and again on `pageshow` with `persisted`; if it fails the bar is removed and every moved node is back in
      its original place; with the native-titlebar key set on Windows or Linux nothing is drawn and it is never called.
- [ ] Each window button calls exactly its command; the maximize label flips from `state()`; `state()` calls are coalesced (a burst of 20 resize events makes at most 2 calls).
- [ ] Drag: only a primary-button single mousedown on a non-interactive draggable area calls `oa2m_window_start_drag`; a button, a menu item, a right click and a
      `detail === 2` mousedown do not; double click on a draggable area calls `oa2m_window_toggle_maximize`.
- [ ] Menu keyboard behaviour (open, arrows, Home, End, Escape, outside click, one open at a time) and the two-step forget confirmation (arm, execute, disarm after 4 s with an
      injected clock).
- [ ] A rejected command with message `https://old.example/*` leaves that text out of the document and out of every `console.*` call (spy on `console.warn`, `console.error`, `console.log`).
- [ ] Only the eight command names are ever passed to `invoke` (assert across every test); the string `data-tauri-drag-region` appears nowhere in `public/titlebar.js`.
- [ ] `node --test` passes.

## How to verify
```bash
cd <your worktree>
node --test test/titlebar.test.mjs
node --test
grep -rn "data-tauri-drag-region" public/ && echo "FOUND (bad)" || echo "none (good)"
```

## Constraints
- No new dependencies. No `innerHTML` with any dynamic text (use `textContent` and `createElement`); static SVG glyph markup is the only exception and must be a constant.
- Do not use `eval`, `new Function`, inline event-handler attributes, or `document.write`.
- No `git push`, no merge, no branch switch. If anything in this brief is unclear or conflicts with the files, stop and say so in your report instead of guessing.
