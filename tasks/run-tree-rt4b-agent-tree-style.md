# Task RT4b: Run Tree follows the Agent Tree reference (look, roll-ups, settle animation)

Type: ui. Impact: moderate (read-only view). Depends on: RT4a is independent (use fixtures here).
Reference: https://www.affectui.com/components/agent-tree plus the operator's screenshot (orchestrator "Done" at top,
Researcher / Writer / Coder side by side, Scraper+Analyst under Researcher, two Tester attempts under Coder, one Failed).
An operator screen recording (mp4) of the demo may be added under `tasks/reference/`; if present, match its timings.

## What the reference does (from the screenshot and the page)
- **Root card = the orchestrator**: avatar, name, model, status chip top-right, objective as the task line, footer
  `cost . elapsed` bold, fold control `3 v` bottom-right (child count).
- **Equal-width dark cards**, ~10 px radius, 1 px subtle border, avatar left, name bold, model dim, status chip
  top-right (green "Done", red "Failed" with a warning icon), small tool marks before the task text, task text up to
  2 lines, footer `$cost . time`.
- **Connectors**: thin blue lines with rounded elbows; a small ring/dot where a parent's connector leaves its card;
  children of the first level hang below the parent with a left rail curving into each child's left edge.
- **Cost roll-up**: a parent card shows the branch total (own + descendants), a leaf shows its own.
- **Header bar**: title plus totals: agents, running, needs you, failed, cost. "Needs you" and "failed" are buttons
  that open a dialog with the agent's question or error. Fold labels read like "Show 2 sub-agents of Researcher".
- **Muted** queued and stopped cards and their connectors. Narrow (<560 px): everything indented with a left rail.
- **Settle animation (operator note)**: after a task finishes or stops, its panel goes away with an animation.

## Requirements for agent2mind (read-only; Hermes owns dispatch)
1. Restyle `public/run-tree-view.js` / `public/style.css` toward the reference using the existing dashboard tokens;
   keep tree roles, roving tab stop, `aria-expanded`, polite live region, inspector hookup, escaping, the
   no-guessed-lineage rule and the "not recorded" cost wording. Do not invent colours outside the token set.
2. Orchestrator as the root card of the tree (model from the applied orchestrator profile, else "not recorded").
3. Branch cost roll-up on parents: recorded cost only, partial label when any descendant cost is missing; each cost
   counted once. This needs a model addition: a pure, tested field on tree nodes (e.g. `branchCost`) in
   `public/run-tree-model.js`; extend `test/run-tree-model.test.mjs`; do not change existing outputs.
4. Header strip totals add an agents (attempts) count; "Needs you" and "Failed" become buttons opening a read-only
   dialog: the gate question for needs-you, the recorded failure reason for failed, with a link to select that card
   in the inspector. NO approve/reject/retry actions. Esc closes, first control focused, `aria-expanded` on the buttons.
5. Settle animation, our interpretation (state it in the report): when a running attempt becomes done or stopped
   while the view is open, its card plays a short settle transition and the finished branch FOLDS to its one-line
   summary (`+N`). History is never deleted: the failed card and every attempt stay reachable by unfolding, failed
   branches stay open, and the summary totals do not change. Selection and expanded branches survive. Honour
   `prefers-reduced-motion` (no animation, same end state). Replace this interpretation with the video's behaviour
   if the mp4 is provided and differs.
6. Equal card widths; first level side by side from 560 px; connectors measured at runtime in the tree's own
   coordinate space (already fixed in RT2, keep the 0.63 camera-scale tests green).

## Files
`public/run-tree-view.js`, `public/style.css`, `public/app.js` (only wiring), `public/run-tree-model.js` (branchCost only),
`test/run-tree-view.test.mjs`, `test/run-tree-model.test.mjs`, `tasks/reports/run-tree-rt4b.md`.

## Acceptance
- New tests for: branch roll-up incl. partial label; header buttons open and close the dialog with the right text and
  no action buttons; settle fold keeps totals, history, selection, and does nothing under reduced motion; widths.
- Real-Chromium check by the reviewer at 1200, 640 and 390 px, scale 1 and 0.63, with the RT3 fixture
  (`tasks/reports/run-tree-rt3/`), plus a settle run (running -> done).
- Existing 98 view tests and the model tests stay green; `bash -lc 'npm test'` 0 failures.

## How to verify
`node --check public/run-tree-view.js && node --check public/app.js && node --test test/run-tree-view.test.mjs test/run-tree-model.test.mjs test/architecture-view.test.mjs && bash -lc 'npm test'`
