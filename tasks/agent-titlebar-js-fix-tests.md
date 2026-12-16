# Task: fix five defects in public/titlebar.js and write its test file (T3a follow-up)

Plan: `command-deck-shell` r1.2, task T3a follow-up. Lane: ui (frontend JS). **Repo: this repo (agent2mind), dispatched from its own project.** You work in
a fresh worktree on a branch that already contains the first implementation of `public/titlebar.js` (commit `a89862a`, by another worker, who did not write
the required test file). The main checkout has uncommitted changes you must never touch or stage. Commit on your branch only; no push, merge or branch switch.

## What the script is (read `public/titlebar.js` first, about 290 lines)
It draws a custom title bar inside the Tauri desktop shell, only when `window.__OA2M__ = { shell: true, platform: "windows"|"linux"|"macos" }` exists (never in a
normal browser tab). It talks to the shell only through `window.__TAURI__.core.invoke(name)` with exactly eight names: `oa2m_window_minimize`,
`oa2m_window_toggle_maximize`, `oa2m_window_close`, `oa2m_window_start_drag`, `oa2m_window_state`, `oa2m_change_server`, `oa2m_forget_saved`, `oa2m_chrome_ready`.
On Windows and Linux the shell keeps the OS title bar until `oa2m_chrome_ready` succeeds and then removes it, so the page must never call it unless its own bar is drawn.
Never display or log the text of a rejected call (in development builds it can list earlier server addresses). The class names and DOM order of the bar are fixed by
`tasks/agent-titlebar-js.md` in this repo (the DOM contract); do not change them.

## Part 1: fix exactly these five defects in `public/titlebar.js` (no other edits)
1. **Handshake failure must stop everything (safety bug).** When `oa2m_chrome_ready` fails, the bar is removed, but the `resize`/`focus`/`blur` listeners, the document `mousedown`
   listener, the `MutationObserver`s and the `pageshow` listener stay registered. A later `pageshow` with `persisted` can then call `chromeReady()` successfully with no bar drawn,
   removing the OS title bar and leaving the window with no controls. After a failed handshake: remove every listener and disconnect every observer the script added, clear its timers,
   and never call `chromeReady` again from this instance.
2. **Restore order.** Moved nodes are put back in the order they were moved, but a node's remembered `nextSibling` can be another moved node that is no longer in the parent, which makes
   `insertBefore` throw when the markup has no whitespace between them. Restore in reverse order of moving.
3. **No way back from the native title bar.** The `native-titlebar` item sets the opt-out key, after which the bar is never drawn again, so the menu that holds the switch is gone. Fix:
   when `shouldDraw` is false only because `localStorage["a2m-native-titlebar"]` is `"1"` on Windows or Linux, `init` must add one button with `data-action="custom-titlebar"` and text
   `Use custom title bar` to the dashboard's existing overflow popover (`#header-menu .overflow-pop`, if present, appended last); clicking it removes the key and reloads. Nothing else is
   drawn in that case and `oa2m_chrome_ready` is still not called. Also make the in-bar item a plain `menuitem` (drop `role="menuitemcheckbox"` and the unused `aria-checked`) and make it set the key to `"1"`.
4. **Stale message.** In the two-step "Forget saved token" flow the line `Click again to forget the saved token.` stays visible forever and also after the token was forgotten. Hide `.oa2m-tb-msg`
   when the armed state is cleared (second click executed, or the 4 s disarm), and use a stored timer id so a rerun does not leave an older timer behind.
5. **`inFlight` stuck.** In `stateNow`, if `applyState` throws, `inFlight` stays true and window state never updates again. Reset `inFlight` in a `finally`-style second handler.
Keep the controller contract as is (`state()` resolves `{ ok, value }`; the other methods resolve `true` or `false`).

## Part 2: write `test/titlebar.test.mjs`
Plain `node:test` and `node:assert/strict`, no new dependency (there is no jsdom). Load the script with `import` or `createRequire` (it exports `module.exports` and `globalThis.A2M_TITLEBAR`),
and drive `A2M_TITLEBAR.init({ win, doc, storage, invoke, reload, now, raf })` with a hand-made fake DOM. Pattern for a fake DOM: `withStubDom` and `fakeEl` in `test/atomic-view.test.mjs`. Your fake needs:
`createElement`, `createElementNS`, `setAttribute/getAttribute`, `appendChild`, `insertBefore`, `removeChild`, `parentNode`, `nextSibling`, `hidden`, `textContent`, `className`, `id`, `matches(selector)`,
`querySelector` and `querySelectorAll` for the simple selectors the script uses (`#id`, `.class`, `[attr="value"]`, comma lists), `addEventListener` with a `dispatch(type, event)` helper, and `focus` with `doc.activeElement`.
Injectable fake clock and timers: stub `setTimeout`/`clearTimeout` on `globalThis` inside the test and restore them. Cover, one test each unless noted:
1. Browser tab (no `__OA2M__`): `init` returns null, the document is unchanged, `invoke` never called, no listeners registered on `win` or `doc`.
2. Windows and Linux DOM: root is the first child of `body`, `id="oa2m-titlebar"`, `data-platform`, children in contract order with the right classes and attributes, controls present, status nodes are the SAME node objects inside `.oa2m-tb-status`.
3. macOS: inset present, no `.oa2m-tb-controls`, no `.oa2m-tb-more-wrap`.
4. `oa2m_chrome_ready` called exactly once after drawing; again on `pageshow` with `persisted: true`; not on `pageshow` with `persisted: false`.
5. Handshake failure (`invoke` rejects only for `oa2m_chrome_ready`): bar removed, every moved node back in its original parent and position (test with and without whitespace text nodes between them), `data-oa2m-chrome="off"`,
   and afterwards a `pageshow` with `persisted: true`, a `resize` and a `focus` event produce NO further `invoke` calls (defect 1 and 2).
6. Native title bar key `"1"` on Windows and Linux: no bar, no `chrome_ready`, and the `custom-titlebar` button is appended to `#header-menu .overflow-pop`; clicking it removes the key and calls `reload`. On macOS the key is ignored and the bar is drawn.
7. Each of the three window buttons calls exactly its command; the maximize label flips between `Maximize` and `Restore` from `state()`; a burst of 20 `resize` events makes at most 2 `oa2m_window_state` calls (use the fake clock); an `applyState` that throws does not stop later updates (defect 5).
8. Drag: a primary-button single `mousedown` on a non-interactive draggable area calls `oa2m_window_start_drag`; a mousedown on a button, a menu item, with `button: 2`, or with `detail: 2` does not; `dblclick` on the draggable area calls `oa2m_window_toggle_maximize`, and not on a button.
9. Menus: Enter, Space and click open and focus the first enabled item; ArrowDown, ArrowUp, Home, End move focus with wrap-around; Escape closes and refocuses the trigger; a `mousedown` outside closes; opening the second menu closes the first; `aria-expanded` always matches.
10. Forget token: first activation arms and shows the message, a second activation within 4 s calls `oa2m_forget_saved` and hides the message, waiting over 4 s disarms and hides it (defect 4).
11. Secrets: a rejected command whose message is `https://old.example/*` leaves that text out of the document (walk all `textContent` and attributes) and out of every `console.log/warn/error/info` call (spy and restore).
12. Across the whole suite, assert every name ever passed to `invoke` is one of the eight allowed names.
13. Source checks on `public/titlebar.js`: the string `data-tauri-drag-region` does not appear; no `innerHTML`, `eval`, `new Function` or `document.write`.

## Scope
- In scope: `public/titlebar.js` (the five defects only), new `test/titlebar.test.mjs`.
- Out of scope, do NOT touch: any CSS, `public/index.html`, `public/app.js`, `src/*`, `data/*`, `AGENTS.md`, `CLAUDE.md`, other tests.
- If a test shows a defect that is not in the list, do not fix it: leave the test in place expecting the correct behaviour, mark it `{ todo: 'reason' }` and describe it in your report.

## Acceptance criteria
- [ ] `node --test test/titlebar.test.mjs` passes and exercises every numbered item above.
- [ ] Items 5, 6, 7 (throwing `applyState`), 10 would each fail against the original `a89862a` version of `public/titlebar.js` (say in your report that you checked, for example with `git stash` or by running the test file against `git show a89862a:public/titlebar.js`).
- [ ] `git diff a89862a -- public/titlebar.js` changes only what the five defects need.
- [ ] `node --test` (the whole suite) passes.

## How to verify
```bash
cd <your worktree>
node --test test/titlebar.test.mjs
node --test
git diff --stat a89862a -- public/titlebar.js
```

## Constraints
- No new dependencies. No `git push`, no merge, no branch switch. Time budget is 15 minutes: write the fixes first (small), then the tests, and commit when each part passes. If you run short, commit what passes and say what is missing.
