# Task: Run Tree shows no message when no objective is recorded

Type: ui (tiny). Base: main after RT4b fix 2 is merged (the same file is being edited there; do not start from older code).
Operator request (2026-12-16): the text "No objective recorded / Run Tree follows the recorded plans, coordination and tasks; nothing is
recorded for this scope yet. / No recorded objective found" must be removed from the Run Tree.

## Change
In `public/run-tree-view.js`, `renderTree(tree, ui)`: when `!tree || !tree.objective`, render only
`<section class="rt" data-rt-root aria-label="Run Tree"></section>` with no heading, no explanatory text and no warning spans. The mount and
controller must still work with that empty root (live updates fill it when an objective appears; selection and expanded branches survive).
Keep `tree.warnings` in the model output unchanged (data, tested); the view just does not print them in the empty state.
Also remove the "No tasks recorded" box shown when an objective exists but has 0 attempts (operator screenshot 2026-12-16, objective `tokens-css`, "0 attempts"): render the objective card and the summary strip only, with no placeholder box under them. Leave "Run Tree failed to render" (error state) as it is.
Remove the now-unused `.rt-empty` rules only if nothing else uses them (grep first); do not touch other views.

## Acceptance
- A view test: empty tree and `{ warnings: [...] }` without objective both render the empty root with none of the three strings; an objective with 0 attempts renders no "No tasks recorded" text; a later render with an
  objective fills the same root. It must fail on main.
- No assertion elsewhere depended on the old text (grep found none); `bash -lc 'npm test'` 0 failures.
- Files: `public/run-tree-view.js`, `public/style.css` (only if `.rt-empty` becomes unused), `test/run-tree-view.test.mjs`.

## How to verify
`node --check public/run-tree-view.js && node --test test/run-tree-view.test.mjs && bash -lc 'npm test'`
