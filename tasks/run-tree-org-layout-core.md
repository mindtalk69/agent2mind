# Task: Run Tree org-chart layout and motion model (RTM1)

Type: core

Plan: `tasks/run-tree-plan.md` revision 2 (operator, 2026-12-18), task RTM1. RTM2 (the view) builds on this.

## Goal
A pure module that turns one Run Tree (the output of `buildRunTree` in `public/run-tree-model.js`) into an org-chart layout,
and turns two consecutive layouts into a list of motions for the view to play. No DOM, no timers, no GSAP.

## Context (read, do not change)
- `public/run-tree-model.js` `buildRunTree(input, opts)` returns `{ objective, orchestrator, nodes, edges, orchestration,
  summary, warnings }`. Each node: `id, taskId, attemptId, attempt, agent, model, title, stage, status, statusLabel, tone,
  needsOperator, startedAt, endedAt, elapsedMs, cost, gateQuestion, failReason, parentId, retryOf, reviewOf`. Edges:
  `{ from, to, kind }` with `kind` in `EDGE_KINDS = ['parent', 'retry', 'review']`. Statuses include `running`, `queued`,
  `in-review`, `needs-you`, `orchestrator-deciding`, `done`, `accepted`, `failed`, `cancelled`.
- `public/run-tree-model.js` is the pattern for the module shape: an IIFE that sets `root.RUN_TREE_MODEL = api` and
  `module.exports = api`, tested by `test/run-tree-model.test.mjs`.

## Scope
- In scope (Files:)
  - `public/run-tree-layout.js` (new)
  - `test/run-tree-layout.test.mjs` (new)
  - `tasks/run-tree-org-layout-core.md`
- Out of scope - do NOT touch: `public/run-tree-model.js`, `public/run-tree-view.js`, `public/app.js`, `public/index.html`,
  any CSS, any other test, `src/**`, `data/`.

## Module `public/run-tree-layout.js`
IIFE exporting `RUN_TREE_LAYOUT` (`root.RUN_TREE_LAYOUT` and `module.exports`) with constants and three pure functions.

Constants: `PANEL = { w: 220, h: 92 }`, `COMPACT = { w: 120, h: 40 }`, `GAP_X = 24`, `GAP_Y = 56`, `COMPACT_AFTER = 6`.

### `orgLayout(tree, opts = {})`
Returns `{ width, height, scale, root, boxes, links }`.
- `root` is the orchestrator box `{ id: 'orchestrator', x, y, w, h, depth: 0 }`, centred at the top.
- **Visible nodes:** every node except `status === 'cancelled'` (cancelled panels are drawn only while they leave; see
  `motions`). Children of a hidden node are re-parented to that node's own parent (or the orchestrator).
- **Hierarchy:** a node's parent is the `from` of its first incoming edge, by edge order; nodes with no incoming edge from a
  visible node hang under the orchestrator. Siblings keep the order they have in `tree.nodes`. A cycle in the edges must not
  loop: a node is placed once, at its first reached position.
- **Tiers:** depth 1 holds the orchestrator's children, depth 2 theirs, and so on. A tier with more than `COMPACT_AFTER` boxes
  uses `COMPACT` size for that whole tier and marks each box `compact: true`.
- **Placement:** a tidy tree. Each parent is centred above its children, subtrees never overlap, siblings are `GAP_X` apart and
  tiers `GAP_Y` apart. Coordinates are integers.
- **Fit:** `width` and `height` are the natural extent. `scale = Math.min(1, opts.viewWidth / width)` when `opts.viewWidth` is a
  positive number, else 1. Positions are not pre-scaled.
- **Boxes:** `{ id, x, y, w, h, depth, compact, parentId, status, tone }` keyed by node id in a plain object.
- **Links:** one per placed child `{ id: parent + '>' + child, from, to, kind }`, where `kind` is the edge kind, or `'root'` for
  a child of the orchestrator.
- An empty or null tree returns only the root box, no links, never throws.

### `motions(prev, next, prevTree, nextTree)`
Compares two layouts (either may be null) and returns an ordered array of `{ id, type, from, to }`. `from` and `to` are boxes
or null. Types, and when each is emitted:
- `enter`: the id is in `next.boxes` and not in `prev.boxes` (on the first call, with `prev` null, every box enters).
- `leave-up`: the id is in `prev.boxes`, missing from `next.boxes`, and its node in `nextTree` has status `cancelled`.
- `leave`: the id is in `prev.boxes` and missing from `next.boxes` for any other reason.
- `move`: the id is in both, and `x`, `y`, `w` or `h` differ.
- `fail`: the id is in both, and its status changed to `failed`.
- `settle`: the id is in both, and its status changed to `done` or `accepted`.
- `link-enter` and `link-leave` for links, by link id, the same way.
One id may get both `move` and a status motion. Order: leaves first, then moves, then enters, then status motions, then links,
each group sorted by id, so the output is stable.

### `isActive(status)`
`true` for `running`, `in-review`, `orchestrator-deciding`; else `false`. The view uses it to decide where packets flow.

## Acceptance
`test/run-tree-layout.test.mjs` covers, with small hand-built trees:
- an empty tree; one root attempt; two parallel tasks; a failed attempt with its retry below it; a review edge; a node with a
  cancelled parent (re-parented); an edge cycle (terminates, each node once);
- no two boxes overlap and every parent is centred above its children, for a tree of 3 tiers with uneven fan-out;
- a tier of 7 boxes is compact and a tier of 6 is not;
- `scale` with and without `viewWidth`;
- every motion type, the grouped order, and that a cancelled node yields `leave-up` while a removed non-cancelled node yields
  `leave`;
- `isActive` for every status listed above.

`node --check public/run-tree-layout.js` and the full `npm test` pass. No dependency is added.

## How to verify
```bash
node --check public/run-tree-layout.js
node --test test/run-tree-layout.test.mjs test/run-tree-model.test.mjs
npm test
git diff --stat main...HEAD -- public/run-tree-model.js public/run-tree-view.js public/app.js public/index.html src data | tail -1
```
The last command must print nothing.
