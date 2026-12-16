# Fix 3: RT4b, findings from agy's real-Chromium review (reject) + the operator's empty-state request

Base: branch `agent/muse/run-tree-rt4b-fix2` (head `4801a01`). Same worker. Verdict: `tasks/reviews/run-tree-rt4b-agy-review-2026-12-16.verdict.json` (read the details, they carry line numbers).
Repro scripts agy used are in its verdict; the orchestrator's are in `tasks/reports/run-tree-rt4b-repro/`.

## B1 (blocking): keyboard trap from FOCUS_SEL
`[data-rt-dialog]` and `[data-rt-toggle-all]` were added to `FOCUS_SEL`, so `syncRovingItem()` makes "Needs you" in the header the only tab stop on mount,
but `onKey()` (~line 1173) only handles `[data-rt-node],[data-rt-toggle]`: arrows do nothing and Tab jumps to the Cost tile, skipping Failed, fold-all and every card.
Fix: keep the header buttons and fold-all as ordinary tabbable buttons OUTSIDE the tree's roving stop (the roving list is the cards and their toggles only; the first
tree node holds tabindex 0 on mount), or handle them in onKey. Your fake `querySelectorAll` stubs (test lines ~676 and ~750) were widened to the new selector and hid this:
rewrite them to return the real header buttons too, and add a test that on a fresh mount Tab order reaches Needs you, Failed, fold-all, then the first card, and ArrowDown moves within cards.

## S1 (should-fix): a live update during the 450 ms fade cancels the fold
`update()` sets `state.settling` and `state.settleTimer`; a second `update()` (every live tick via `runtreeAfterPaint`) calls `clearSettleTimer()`, the tree is already
settled so `settleCandidates(prev, next)` is empty, and the branch snaps back (opacity 1, toggle "1 v", child visible) 100 ms in. Preserve in-flight settling branches across
intermediate updates (or commit their collapse before painting). Test through the app wiring: settle, then `runtreeAfterPaint()` at 100 ms, the branch still ends folded.

## S2 (should-fix): connector dot on leaf retry predecessors
`renderCard` uses `branchHasKids(node)` (attempt count) for `.has-kids`; use `nodeHasKids(tree, node)` so `task-a#1` (failed, only a retry sibling) has no child dot. Test it.

## S3 (operator request, from tasks/run-tree-rt4b-empty-state.md, do it here, same file)
Remove the "No objective recorded / Run Tree follows the recorded plans..." box and the "No recorded objective found" warning text, and remove the "No tasks recorded" box
shown when an objective has 0 attempts. Empty state renders only `<section class="rt" data-rt-root aria-label="Run Tree"></section>`; with an objective and 0 attempts
render the objective card and summary strip, no placeholder. Keep `tree.warnings` in the model, keep "Run Tree failed to render". Tests: both empty cases contain none of the three
strings and a later render with an objective fills the same root. Remove `.rt-empty` CSS only if unused.
Also fix the plural: "Show 1 sub-agent of X" (singular for one), with its test.

## Notes (no change required; say so in the report)
N1 (a full `renderArchitecture()` repaint drops focus to BODY before `remount()`) is existing RT1/RT2 behaviour, left as is.

## Acceptance
New tests fail on the current head and pass after; targeted tests and `bash -lc 'npm test'` 0 failures; every changed assertion listed. Files: `public/run-tree-view.js`,
`public/app.js`, `public/style.css`, `public/run-tree-model.js` (only if needed), the two test files, `tasks/reports/run-tree-rt4b.md`.
