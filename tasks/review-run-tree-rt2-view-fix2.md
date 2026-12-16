# Review (read-only): Run Tree view fix 2, third pass, real Chromium

Type: review. You write only a verdict file under tasks/reviews/; do not edit implementation files.
Range: `885c308..1747750` on branch `agent/copilot/run-tree-rt2-view-fix2-core` (copilot wrote fix 2 on top of muse's first build and fix 1).
Files: tasks/reviews/run-tree-rt2-view-fix2-codex-review-2026-12-16.verdict.json

## Re-run your own probes in real Chromium
1. B3 blocking: at the dashboard's 0.63 camera scale, the paths task-a#2 -> task-r#1 and task-a#2 -> task-c#1 must not cross task-a#1. Sample points as before, at scale 1, 0.63 and one more value, at 1200 px and 640 px widths. Check the narrow-layout switch uses unscaled width.
2. S1: attempt ids containing a double quote keep focus on repaint and when the inspector closes (opener lookup in app.js and captureFocus in the view).
3. S2: roving tab stop only visits visible items; End then repaint keeps the stop; the parent treeitem has aria-expanded matching state; Tab leaves the tree from a visible item.
4. Regressions: single toggle (click, Space, Enter), collapsed removal from layout and focus, header orchestrator, escaping of hostile titles, summary totals independent of collapse, other four views unchanged.
5. Scope: no change to public/run-tree-model.js or src/; new tests fail on the previous head (6 expected: B3, S1 x3, S2 x2).

## Output
Verdict JSON: verdict accept|reject, findings (blocking/should-fix/note), checks performed, unverified areas. If you cannot run Chromium, say so.
