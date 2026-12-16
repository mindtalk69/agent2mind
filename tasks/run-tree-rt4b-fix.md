# Fix 1: RT4b Run Tree restyle, findings from the orchestrator's real-Chromium check

Base: branch `agent/muse/run-tree-rt4b-agent-tree-style` (head `7737f8f`). Same worker. Your tests pass (133 targeted, 2870 full) and fail on main for the right reasons, but the
real app does not behave like the tests. I ran your files in real headless Chromium (playwright-core) with the RT3 fixture.
Repro scripts (you cannot run them without a browser, read them for the exact scenario): `tasks/reports/run-tree-rt4b-repro/settle.mjs`
and `serve.mjs` (run: `PUBLIC_ROOT=<worktree>/public PW_NODE_MODULES=<dir> CHROME=<chrome-headless-shell> node settle.mjs`).

## B1 (blocking): the settle fold never fires in the real app
Scenario: snapshot 1 has task-a (owner) running with children task-c and task-r (a reviewer, `reviewOf` task-a#2), then snapshot 2
(`LIVE.applySnapshot` then `renderArchitecture()`) turns task-a accepted. The model statuses after snapshot 2 are exactly
`task-a#2=accepted, task-c#1=done, task-r#1=done`, so `settleCandidates(prev, next)` should return task-a. Observed over 1.2 s, with and
without `prefers-reduced-motion`: toggle stays `2 v`, every card stays at opacity 1, nothing folds. Your unit tests drive the
controller directly with stub trees, so they cannot see this. Find why the app path never reaches the fold (hypotheses to
check: `runtreeAfterRender` in `public/app.js` re-mounts or re-creates the controller on each render so the previous tree is lost; the
"pre-mount data" branch at ~1331 swallows the diff; the diff compares trees built from the same snapshot). Fix it, and add a test that goes
through the app wiring (`runtreeAfterRender` / `runtreeBuild` in the standalone eval harness the existing tests use), not only the controller.
Also state, per the operator rule, what happens to the reviewer card `task-r#1` when its branch folds: reviewers stay on screen.

## S1 (should-fix, visible)
- The orchestrator card's status chip ("Orchestrating") overlaps the name "Orchestrator" at 1200 px; keep them on separate rows or truncate the name.
- Leaf cards read "cost branch not recorded" (e.g. task-a#1, task-a#2). `branch` belongs only on a card that has children; a leaf says "cost not recorded".
- The fold label reads "Show 2 sub-agents of codex" but the owning card shown is agy (task-a#2). Name the owner as the card shows it.
- Orchestration panel naming: the decision panel reads "Decision step" when not observed and "JEV" when recorded; use one label (the role) and put the recorded source in its detail line.

## N1 (note, no change needed, say so in the report)
The narrow breakpoint moved from 640 to 559 px to follow the 560 px reference; two existing assertions were updated for it.

## Acceptance
- A real-browser-equivalent test of B1 through the app wiring that fails on the current head and passes after.
- Existing 133 targeted tests stay green except the assertions you change for S1 (list them); `bash -lc 'npm test'` 0 failures.
- Files: `public/run-tree-view.js`, `public/style.css`, `public/app.js`, `public/run-tree-model.js` (only if needed), the two test files, `tasks/reports/run-tree-rt4b.md`.
