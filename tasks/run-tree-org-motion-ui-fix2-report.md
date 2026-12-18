# RTM2 fix 2 verification

## Regression checks

- Restoring `background: var(--surface-raised)` made the logo tile test fail at the background assertion (`# fail 1`). Restored `--model-tile-bg`.
- Incrementing `done.summary.failed` from `0` to `1` in memory after the model totals assertion made the rendered Failed count assertion fail (`# fail 1`). The mutation expired with the test process.

## Final verification

- `node --test test/run-tree-view.test.mjs` reported `# tests 45`, `# pass 45`, and `# fail 0`.
- `npm test` reported `# tests 3077`, `# pass 3077`, and `# fail 0`.
- Compared with the base branch, `.rt-org-logo` retains its 22px dimensions, 50% border radius, and centered grid layout.
- The worktree diff and status show only `public/run-tree.css`, `test/run-tree-view.test.mjs`, and this report. The `...HEAD` diff is empty pending the automatic commit.
