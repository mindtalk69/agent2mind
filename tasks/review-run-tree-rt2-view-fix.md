# Review (read-only): Run Tree view (RT2), fix round

Range: `905c66c..9b1f9a7` on `agent/muse/run-tree-rt2-view-fix`. Fix brief: `tasks/run-tree-rt2-view-fix.md`. Your earlier verdict: `tasks/reviews/run-tree-rt2-view-codex-review-2026-12-16-f3e41a0.verdict.json` (B1 to B4 blocking, S1 and S2 should-fix). Do NOT edit implementation files; write one verdict JSON under `tasks/reviews/`.

Files: tasks/reviews/

Re-run each of your earlier browser probes against this head in real Chromium with the production handlers and the dashboard styles (the worker had no browser, so its tests use a stub DOM; the browser is where these bugs showed):
1. B1: one click, and Space/Enter on the focused toggle, collapses the branch once (`aria-expanded="false"`); the next activation expands it.
2. B2: after a collapse the counted cards have no layout box and are not focusable, and the count equals the cards removed; the review card is inside the collapsible container.
3. B3: at 1200 px sample the `task-a#2` to `task-r#1` path and every other recorded connector; no sample inside an unrelated card; also check 640 px and the stacked layout still hides the SVG or keeps the rail.
4. B4: the header shows the project's applied orchestrator when one exists, and the honest fallback when none does.
5. S1: focus a card, repaint with a changed elapsed time, the same id stays focused; after the inspector closes, focus returns to the current card.
6. S2: tree and treeitem roles, roving tab stop, Arrow, Home and End, and a polite live region that announces changes to running and open-decision totals only when they change. State exactly which handoff items the report says were left out.
7. Regressions: the earlier confirmed items still hold (one switcher button, escaping, summary independent of collapse, side-by-side then stacked layout), and the other four views are unchanged.
8. Scope: only the six files of the RT2 brief; no change to `public/run-tree-model.js` or `src/`.

Verify: `node --check public/run-tree-view.js && node --check public/app.js && node --test test/run-tree-view.test.mjs test/architecture-view.test.mjs test/atomic-view.test.mjs test/neural-view.test.mjs && bash -lc 'npm test'` (orchestrator saw 93 targeted pass and 2852 total, 0 fail; with the previous view sources exactly the six new tests fail). Say what you could not check.
