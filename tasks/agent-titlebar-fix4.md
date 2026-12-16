# Task: T3 fix round 4 (title bar script and styles): B1, S1, S2, S3 from the independent review

Plan: command-deck shell r1.2, task T3. Branch base: `agent/claude/t3-integration` (code head d4eda65). Earlier briefs for the same files: `tasks/agent-titlebar-js.md` (DOM contract), `tasks/agent-titlebar-js-fix-tests.md`, `tasks/agent-titlebar-css.md`. Read them first; nothing in them changes except what is listed here.
Files: public/titlebar.js, public/titlebar.css, test/titlebar.test.mjs, test/titlebar-css.test.mjs

## Why
An independent review of the integrated head rejected it. These four findings are yours; a different worker fixes the server and theme-test findings in other files at the same time, so do not touch `src/`, `public/style.css`, `public/tokens.css`, `public/index.html` or any other test.

### B1 (blocking), public/titlebar.js, the `controller.chromeReady()` block and the `pageshow` listener near the end of `init`
Only the first handshake handles failure. The `pageshow` listener calls `controller.chromeReady()` and discards the result, so after a failed handshake on a persisted pageshow: window listeners survive, `data-oa2m-chrome` stays `on`, and the next pageshow makes another handshake. There is also no in-flight guard: if a persisted pageshow arrives while the first handshake is still pending, a second handshake runs concurrently and the two outcomes race (one can fail and tear down while the other already succeeded, or the reverse). The native window then loses its OS title bar while no custom bar is drawn.
Required behaviour:
- One function owns the handshake, used by initial load and by persisted pageshow. At most one `chromeReady` call is in flight per instance. A persisted pageshow that arrives while one is pending sets a flag and runs exactly one more handshake after the pending one settles successfully (serialized, never concurrent).
- A failed handshake (resolved `false` OR a rejected promise) on any path runs one terminal failure routine: it sets `dead` first, tears down (listeners, observers, timers), removes the bar, restores moved nodes in reverse order, sets `data-oa2m-chrome="off"`. After it, no later event of that instance may call `chromeReady` again. The routine is idempotent.
- A handshake outcome that arrives after `dead` is ignored.

### S1 (should-fix), public/titlebar.js
- The click and keydown listeners attached to the workspace and overflow triggers and menus (near `[ [pill, wsMenu], [more, moreMenu] ].forEach`) are not tracked, so teardown does not remove them (a probe counted six after a failed handshake). Track them with the existing `tracked(...)` mechanism (add a list for them) and remove them in teardown.
- Asynchronous continuations must be inert after teardown: `showError`, `applyState` and the `controller.state()` continuation must return immediately when `dead`. A pending `state` call that rejects after teardown must not start the five-second timer, unhide the detached message node, or issue any IPC call.

### S2 (should-fix), public/titlebar.css
At a 640px viewport with a long host name the content needs about 658px: the workspace wrapper, status cluster, overflow wrapper and controls are all `flex: none`, and the 320px pill never shrinks, so the window controls overflow. Required: the window controls and the overflow button keep `flex: none` and always stay fully visible; the workspace wrapper and the status cluster may shrink (`flex: 0 1 auto; min-width: 0`) and truncate on the actual inner item (`overflow: hidden; text-overflow: ellipsis; white-space: nowrap` on the pill label); bound the inline error message (`max-width` with ellipsis). Keep every rule scoped under `html[data-oa2m-chrome="on"]`, no `0.5px`, no `backdrop-filter`.

### S3 (should-fix), public/titlebar.css
`public/style.css` (around lines 315 to 318) still positions `.modal` at `inset: 0` with `z-index: 60`, centered panel up to 84vh. The bar is above it, but at viewport heights below about 500px the modal header can sit under the 40px bar. Add the modal overlay to the existing `/* oa2m-chrome-offsets:start ... end */` block (the only place `!important` is allowed) so the overlay starts below the bar, and constrain its panel's max height to the space below the bar. Read `style.css` and `compact-panel.css` for the `.modal` rules and any mobile bottom-sheet variant; do not replace bottom-sheet sizing unnecessarily. Do not edit `style.css`.

## Acceptance (all must hold)
1. New tests in `test/titlebar.test.mjs`, using deferred promises: (a) failed handshake on a persisted pageshow tears down (zero window, document, bar, trigger and menu listeners left, bar removed, nodes restored in order, `data-oa2m-chrome` is `off`) and the next pageshow makes no further `chromeReady` call; (b) a persisted pageshow during a pending initial handshake makes no concurrent call, then exactly one follow-up call after the first succeeds; (c) a rejected promise (not just `false`) is treated as failure; (d) after teardown, settling a previously pending `state` call (resolve or reject) causes no timer, no DOM update and no IPC call; (e) descendant listener counts are zero after failure. Count listeners through the fake DOM's add/remove calls.
2. Assert each new test FAILS against the current `public/titlebar.js` at d4eda65 (check by running the new test file against `git show d4eda65:public/titlebar.js`) and say which ones in your final report.
3. `test/titlebar-css.test.mjs` gains assertions: controls and the overflow wrapper are `flex: none`; the workspace wrapper and status cluster have `min-width: 0` and may shrink; the pill label truncates with ellipsis; the error message is bounded; the `.modal` overlay rule exists inside the offsets block and uses `var(--oa2m-titlebar-h)`; `!important` appears only inside the offsets block.
4. All 21 existing title bar tests and 7 CSS tests still pass unchanged in meaning (you may edit a test only if its expectation is made wrong by B1; say which and why).
5. `public/titlebar.js` still invokes only the eight names `oa2m_window_minimize`, `oa2m_window_toggle_maximize`, `oa2m_window_close`, `oa2m_window_start_drag`, `oa2m_window_state`, `oa2m_change_server`, `oa2m_forget_saved`, `oa2m_chrome_ready`; no `data-tauri-drag-region` anywhere; no `innerHTML` with dynamic text; rejection text never reaches the DOM or the console.

## How to verify
```bash
node --test test/titlebar.test.mjs test/titlebar-css.test.mjs
node --test
```
Report the counts. State plainly that nothing was run in a browser or in the shell.

## Constraints
Only the four files above. No new dependencies. No push, merge, rebase or branch switch. One commit.
