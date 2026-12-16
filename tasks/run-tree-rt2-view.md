# RT2: "Run Tree" view in the Architecture dashboard (UI over the RT1 model)

Type: ui · Impact: moderate (read-only) · Plan: `tasks/run-tree-plan.md` · Depends on: RT1 merged (`public/run-tree-model.js`, `buildRunTree`).
Independent review required before merge. Target worker: muse (UI lane) when ready; any ui lane is acceptable.

**Base (2026-12-16):** RT1 is not merged yet (third review round). This task is based on `agent/agy/run-tree-rt1-model-fix2`, which already holds `public/run-tree-model.js` with the main fixes; a final round only closes two corner cases inside the model and keeps its API (`buildRunTree` input and output shape). Use the model through that API only and do not edit `public/run-tree-model.js` or its test.

See also `tasks/run-tree-design-handoff.md` (card system, tokens, states, a11y).

Files: public/run-tree-view.js, public/style.css, public/app.js, public/index.html, test/run-tree-view.test.mjs, tasks/reports/run-tree-rt2.md

## Requirements (the operator's prompt, verbatim in intent)
Add a **Run Tree** view alongside Cards, Characters, Atomic and Neural. Its pricing-page objective, agent names and model names in the operator's recording are example content only. (The recording itself was not available to the orchestrator; build from this text.)
It answers three questions at a glance: what is the fleet working on, which tasks run in parallel, what needs the operator's attention.
- One selected objective with its project orchestrator in a compact card at the top. Parallel tasks side by side below. **Thin blue elbow connectors** for recorded parent-child relationships only. Each branch collapses to a visible child count. A task with an objective but no recorded parent is grouped under the objective, no guessed lineage (the model already does this; do not re-derive).
- Each task attempt is a card: agent, model, one-line description, status, elapsed time, cost where available. Text and colour together. "Needs you" only for an outstanding operator decision. Execution, review and acceptance look distinct. A failed attempt that was retried stays visible with the new attempt linked to it. Selecting either card opens its evidence in the **existing inspector**.
- Summary above the tree: running attempts, open operator decisions, failed attempts, recorded cost. **Collapsing a branch must not change these totals** (they come from `summary`, never from the visible DOM). Cost counted once; label a partial total when coverage is incomplete (today no cost is recorded: show "Cost: not recorded (0 of N attempts)").
- Preserve the operator's selection and expanded/collapsed branches across live updates (ids from the model are stable; keep the state in `ARCH_UI`, re-apply after each refresh, like the other views do).
- Read-only. No dispatch, no record edits. Hermes owns dispatch.

## Reuse (do not fork)
- Switcher: add one `data-arch-view="runtree"` button next to the others (`public/index.html` ~517-520); accept `'runtree'` wherever `ARCH_UI.fleetView` is validated (`public/app.js` ~37 and ~44, `setFleetView` ~5219, click handler ~9187, `aria-pressed` sync ~5248). Persist like the others.
- Inspector: open a node through the existing selection/inspector path (`archInspectorHead`, the `data-inspect` pattern, `archSelectedCard`); add an attempt-evidence section (task id, attempt id, state history, relationships, recorded evidence, "cost not recorded") rather than a new drawer.
- Refresh: take the same live-store updates the other views take; do not add a poller or a second source. Data in: `buildRunTree({ tasks, coordination, gates, plans })` from what the dashboard already holds.
- Keep the module a classic browser script like `public/atomic-view.js` / `public/neural-view.js` (controller object with `mount/update/destroy`), and add it to `public/index.html` the same way.

## Layout and accessibility
Desktop: objective card on top, task columns side by side, elbow connectors drawn in SVG or CSS borders, no overlap with cards. Narrow (<= 640 px): columns stack, connectors become a left rail, nothing clipped or overlapping, summary wraps. Cards are keyboard-focusable buttons, Enter/Space selects, collapse toggles are buttons with `aria-expanded` and an accessible name that includes the child count. Status is never colour alone. Respect `prefers-reduced-motion`. All record text through the existing escape helper.

## Tests (`test/run-tree-view.test.mjs`, stub-DOM `vm` style as in `test/atomic-view.test.mjs`)
Use the RT1 fixture (two parallel tasks, one operator gate, a failed attempt then a successful retry, one review task).
- two parallel branches render side by side; the operator-decision card is marked "Needs you" and the summary says `1` open decision.
- the failed attempt card and its retry both render, linked; selecting each opens the inspector with its evidence.
- collapse a branch: child count shown, summary totals **identical** before and after; reopen restores the history.
- a live update that changes one task's elapsed time keeps the selection and the collapsed branch.
- an objective with an orphan task: grouped under the objective, no connector invented.
- `<img onerror>` in a title is escaped; no cost recorded -> "not recorded", partial label present.
- the switcher accepts `runtree` and the other four views still work (existing arch tests stay green).

## How to verify
```
node --check public/run-tree-view.js && node --check public/app.js
node --test test/run-tree-view.test.mjs test/architecture-view.test.mjs test/atomic-view.test.mjs test/neural-view.test.mjs
bash -lc 'npm test'
```
Report `tasks/reports/run-tree-rt2.md`: what you reused, what you could not exercise (no browser here: say so), and any record field the view needed but the model did not provide.
