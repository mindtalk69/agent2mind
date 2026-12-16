# Fix 2: RT4b, reviewer cards must stay visible when a branch settles

Base: branch `agent/muse/run-tree-rt4b-fix` (head `99246fd`). Same worker. Fix 1 works: the orchestrator's real-Chromium probe now shows the fold firing
(toggle `2 v` to `+2 >`, label names agy, 0 console errors), 2876 full tests pass, and 7 of the new tests fail on the previous sources.

## B1 (blocking, operator rule): the reviewer folds away with the branch
Operator rule (2026-12-16): only worker attempt cards move; the orchestration panels stay, "including assistant + decision + reviewer".
Observed in real Chromium after the owner task-a settles (task-a#2 accepted, task-c#1 done worker child, task-r#1 done reviewer with
`reviewOf` task-a#2): visible cards = `["task-a#2"]` only, toggle `+2 >`. Both task-c#1 and the reviewer task-r#1 are hidden.
Your report (lines ~96-100) reads the rule as "a reviewer's own branch never auto-folds"; that is not what the operator asked. The reviewer
card must stay on screen.

Required end state for that scenario: visible = `task-a#2` and `task-r#1`; toggle `+1 >` (only worker children count); the
reviewer stays selectable, focusable and in the roving tab order, still linked to its target ("reviews task-a#2"); summary totals,
history and the open inspector selection unchanged; reduced motion reaches the same end state at once. If the reviewer's target is a
folded worker (review of task-c#1), keep the reviewer visible in the owner's review strip, do not hide it with the child.
Repro: `tasks/reports/run-tree-rt4b-repro/settle.mjs` (read it; it prints the visible card ids at the end).

## Tests
- Through the app wiring (as you did for B1 in fix 1, `runtreeAfterRender`): after the settle pass the reviewer is still rendered, focusable, counted in
  the roving list, and the toggle count excludes it. Must fail on the current head.
- Model/view unit: `branchMemberIds`/fold hides only non-review nodes; the `+N` count is workers only.
- Keep the other tests; list every assertion you change (the "+2" counts that assumed reviewers fold).

## Acceptance
Targeted tests and `bash -lc 'npm test'` pass, 0 failures. Files: `public/run-tree-view.js`, `public/run-tree-model.js` (only if needed),
`public/style.css`, `public/app.js`, the two test files, `tasks/reports/run-tree-rt4b.md` (correct the reviewer paragraph).
