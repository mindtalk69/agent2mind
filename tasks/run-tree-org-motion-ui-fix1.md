# RTM2 fix 1: tests for the new Run Tree rules (quality gate: suite count)

Branch: `agent/pi/run-tree-org-motion-ui-fix1`, stacked on `agent/codex/run-tree-org-motion-ui` (codex's RTM2 work, 1 commit).
Lane: tests and CI. Plan: `tasks/run-tree-plan.md` revision 2.

## Why

The quality gate held RTM2: the full suite passes (3070 of 3070) but the count is below the base (3073).
`test/run-tree-view.test.mjs` went from 41 tests to 36: 16 removed, 11 added.

Most of the 16 removed tests are obsolete by design and stay removed: auto-fold and settle-fold of a finished
branch, `columnsFor` and connector-detour layout, tree-local camera coordinates, and "equal widths from 560px". Revision 2
(decision Q8) replaced them: finished panels dim and stay, nothing auto-folds, and the layout is the org chart from RTM1.

What is missing is tests for the NEW rules. Add them. Do not restore the obsolete ones, and do not weaken or delete any
existing test.

## Files

Files: test/run-tree-view.test.mjs, tasks/run-tree-org-motion-ui-fix1-report.md

Do not touch anything under `public/`, `src/` or `data/`. If a test below cannot pass because the view behaves otherwise,
do not change the view and do not weaken the test: leave it out and say so in the report.

## What to add (at least 5 new tests, all in `test/run-tree-view.test.mjs`)

Copy the pattern of `link draw precedes the drop, settle dims in place, and failure flashes once` (about line 1187):
`motionHarness(t)`, `motionMount()`, `settleTree(...)`, `fixtureTree(...)`, `V.createController({ getTree })`,
`ctl.mount(root)`, `ctl.update(tree)`, and `tween.advance(1)`.

1. **A failed panel stays until its retry appears.** Start with the failed attempt only; update so the retry node exists.
   Assert both panels are still in `root.innerHTML` (`data-rt-node` for the failed and the retry id), the failed panel
   markup carries its failed tone, and no panel `removed` flag is set for it.
2. **Settling never changes the summary totals.** Build the tree with a running child, then with the same child done.
   Assert the node count and the failed and total counts in the tree summary are unchanged, and that the done panel is
   still rendered (the dim is presentation only).
3. **Selection survives an update that moves panels.** Mount with `getSelected` returning one node id, then update with a
   tree where another panel is added above it so the layout shifts. Assert the same node id is still the selected panel
   in the markup (the selected class or `aria-selected`, whichever `renderPanel` emits).
4. **A reviewer of a collapsed worker stays rendered and focusable with motion disabled.** Use `reduced: true` in
   `motionHarness`, collapse the worker through the `collapsed` state, and assert the reviewer panel is in the markup, is
   reachable by tab order (not `tabindex="-1"` unless the view roves it, in which case assert the roving target exists),
   and its inspector target still names the worker.
5. **The stylesheet uses theme tokens only.** Read `public/run-tree.css`. Assert there is no hex colour literal and no
   `rgb(` or `hsl(` outside a `var(--token, fallback)` fallback, and that a `prefers-reduced-motion: reduce` block exists.

A test may be added beyond these. Each must call a real exported function, not a stub of the behaviour under test.

## Each new test must be able to fail

For every new test, break the matching behaviour once and confirm the test fails, then revert the break. Record one line
per test in the report: the test name, the break you made (file and one-line change), and the failure you saw. Do not
leave any change under `public/` in the final diff.

## Acceptance

- `node --test test/run-tree-view.test.mjs` passes with at least 5 more tests than the 36 on the base branch.
- `npm test` passes and its `# tests` line is **at least 3075**; `# fail 0`.
- `git diff --stat agent/codex/run-tree-org-motion-ui...HEAD` lists only the two files above.
- The report lists the 16 removed tests with one line each: "obsolete by design" and why, or "covered by <new test>".

## How to verify

```bash
node --check test/run-tree-view.test.mjs
node --test test/run-tree-view.test.mjs 2>&1 | grep -E "^# (tests|pass|fail)"
npm test 2>&1 | grep -E "^# (tests|pass|fail)"
git diff --stat agent/codex/run-tree-org-motion-ui...HEAD
```

## Constraints

- No new dependency. No change to the interfaces `RUN_TREE_VIEW`, `RUN_TREE_LAYOUT` or `RUN_TREE_MODEL`.
- No `.skip`, no `.todo`, no removed assertions in existing tests.
- Colours and timings come from the view and the theme tokens, never invented in a test.
