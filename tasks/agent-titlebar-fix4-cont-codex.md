# Task: T3 fix round 4, continuation for a new worker: finish B1 and S1 in public/titlebar.js and verify the rest

Plan: command-deck shell r1.2, task T3. The worker (muse) that started this task was killed twice before finishing. You are taking over. Its uncommitted edits were committed unreviewed as the WIP commit `bb02bd1` on this branch (`agent/muse/t3-fix4-titlebar`, which is your base now); treat that work as someone else's draft and review it critically, do not assume it is correct. Read the original brief first, it is still the authority for B1, S1, S2, S3 and the acceptance list: `tasks/agent-titlebar-fix4.md`.
Files: public/titlebar.js, public/titlebar.css, test/titlebar.test.mjs, test/titlebar-css.test.mjs

## State of the WIP commit (what exists, what does not)
- `public/titlebar.css`: S2 (flex shrink, min-width 0, truncation) and S3 (`.modal` and `.modal-panel` offsets inside the `oa2m-chrome-offsets` block) are written. `.modal` and `.modal-panel` do exist in `public/style.css` lines 315 and 318, and `.modal-bg` is absolute inside `.modal`, so moving `.modal` is enough for the scrim. Check the rest of your CSS edits against the S2 requirements (window controls and the overflow button stay `flex: none`, nothing else may force the bar wider than the viewport at 640px) and keep every rule scoped under `html[data-oa2m-chrome="on"]`.
- `test/titlebar-css.test.mjs`: three new tests written (narrow viewport, ellipsis and bounded error message, modal inside the offsets block).
- `test/titlebar.test.mjs`: six new tests written (B1 a, b, c; S1 d-resolve, d-reject, e). Currently `node --test test/titlebar.test.mjs` ends with a file-level failure after seven passing tests, because `public/titlebar.js` is NOT fixed yet. Find out exactly why (the new tests failing, an unhandled rejection, or a harness problem) before you change anything, and say what it was in your report.
- `public/titlebar.js`: untouched. B1 and S1 are not done. That is the main work of this task.

## Do
1. Implement B1 and S1 in `public/titlebar.js` exactly as the original brief requires: one serialized handshake function used by initial load and persisted pageshow (never two `chromeReady` calls in flight; a pageshow during a pending handshake triggers exactly one follow-up after a successful one), one idempotent terminal failure routine for a resolved `false` or a rejection on any path (set `dead` first, tear down, remove the bar, restore moved nodes in reverse order, set `data-oa2m-chrome="off"`, no later handshake from that instance), track the trigger and menu listeners and remove them in teardown, and make `showError`, `applyState` and the `controller.state()` continuation inert once `dead`.
2. Make the six new tests pass. Review them critically while you do: they must protect the behaviour, not mirror your implementation. If one is wrong, fix the test and say so.
3. Prove the new B1 and S1 tests fail against the old script: copy `git show d4eda65:public/titlebar.js` and the current test file into a scratch directory (a temp dir outside the repo) with the same relative layout (`public/titlebar.js`, `test/titlebar.test.mjs`) and run the test file there. State which new tests fail there and which, if any, do not (a new test that passes against the old script proves nothing and must be strengthened).
4. Run the original brief's acceptance list in full: all 21 original title bar tests and 7 CSS tests unchanged in meaning, only the eight command names, no `data-tauri-drag-region`, no `innerHTML` with dynamic text, no `0.5px`, no `backdrop-filter`, `!important` only inside the offsets block.

## How to verify
```bash
node --test test/titlebar.test.mjs test/titlebar-css.test.mjs
node --test
```
Report the counts, the list from step 3 and the cause from the WIP section. State plainly that nothing was run in a browser or in the shell.

## Constraints
Only the four files above. No new dependencies. No push, merge, rebase or branch switch. One commit on top of `bb02bd1`.
