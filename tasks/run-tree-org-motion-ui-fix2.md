# RTM2 fix 2: agent logo tiles must respect the light theme

Branch: `agent/<worker>/run-tree-org-motion-ui-fix2`, stacked on `agent/pi/run-tree-org-motion-ui-fix1`
(codex's RTM2 view plus pi's test fix, accepted by kilocode). Lane: UI and frontend. Plan: `tasks/run-tree-plan.md` revision 2.

## What was seen

The orchestrator rendered the real Run Tree files in headless Chromium in both themes. Dark is right. In the light theme the
logos of agents with a white or near-white glyph are almost invisible: the OpenAI (codex) logo shows as a faint ring and the
pi (OpenRouter) logo as an empty pale circle. Claude and Gemini show.

Cause: `public/style.css` colours some glyphs for a dark tile (`.agent-logo.t-openai{color:#fff}`,
`.agent-logo.t-openrouter{color:#e8eef7}`, `.agent-logo.t-x{color:#fff}`), and the existing views keep them readable in every theme
by putting the logo on the tile tokens (`.agent-logo-wrap` uses `--model-tile-bg`, `--model-tile-border`, `--model-tile-color`).
The new panel logo wrapper `.rt-org-logo` in `public/run-tree.css` (about line 130) uses `--surface-raised` and `--line-soft`
instead, so a white glyph sits on a pale surface in the light theme.

## Files

Files: public/run-tree.css, test/run-tree-view.test.mjs

Do not edit `public/style.css`, `public/tokens.css`, `public/run-tree-view.js`, `public/app.js` or anything under `src/`.

## What to change

1. In `public/run-tree.css`, make `.rt-org-logo` use the same tile tokens as `.agent-logo-wrap`:
   `background: var(--model-tile-bg)`, `border: 1px solid var(--model-tile-border)` and `color: var(--model-tile-color)`, for every
   theme (the tokens already switch per theme). Keep its size, circle shape and layout. No colour literals.
2. Add one test in `test/run-tree-view.test.mjs` that reads `public/run-tree.css` and asserts the `.rt-org-logo` block uses
   `var(--model-tile-bg)`, `var(--model-tile-border)` and `var(--model-tile-color)`, and no longer uses `--surface-raised`.
3. kilocode's should-fix S1 on the earlier fix: strengthen `settling preserves node, failed and attempt totals` so that after the
   update it also asserts the rendered summary markup (the output of `V.renderSummary` for the settled tree) shows the same
   counts as before the update. This edits that one test; it adds no test.

## Each change must be able to fail

Revert item 1 once (restore `--surface-raised`) and confirm the new test fails, then restore the fix. For item 3, change the
settled tree's failed count by one in memory and confirm the strengthened test fails. Record both in
`tasks/run-tree-org-motion-ui-fix2-report.md` (add it to Files), one line each, then revert the breaks.

## Acceptance

- `node --test test/run-tree-view.test.mjs` passes, with one more test than the 44 on the base branch.
- `npm test` passes; its `# tests` line is at least 3077 and `# fail` is 0.
- `git diff --stat agent/pi/run-tree-org-motion-ui-fix1...HEAD` lists only `public/run-tree.css`, the test file and the report.
- Dark theme unchanged: the `.rt-org-logo` size, radius and grid layout are the same as before.

## How to verify

```bash
node --test test/run-tree-view.test.mjs 2>&1 | grep -E "^# (tests|pass|fail)"
npm test 2>&1 | grep -E "^# (tests|pass|fail)"
git diff --stat agent/pi/run-tree-org-motion-ui-fix1...HEAD
```

## Constraints

- No new dependency. No colour literal in `run-tree.css`; tokens only.
- No `.skip` or `.todo`, and no removed assertions in existing tests.
