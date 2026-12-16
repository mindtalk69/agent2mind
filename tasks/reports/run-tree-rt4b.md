# RT4b: Run Tree follows the Agent Tree reference — report (2026-12-16)

Read-only work only. Hermes still owns dispatch; no approve/reject/retry path was added.

## What changed

- `public/run-tree-model.js`
  - New pure per-node `branchCost` (`{ recordedUsd, attemptsWithCost, attemptsTotal, partial }`):
    own cost plus every descendant counted once. Descendants are the nodes the branch
    renders together: children via recorded `parentId`, later attempts via `retryOf`,
    reviews via recorded `reviewOf`. Recorded cost only; `partial` when any member is
    missing cost; a leaf's branch is itself. Existing node fields untouched.
  - New node fields `gateQuestion` (first open gate's question/detail, else null) and
    `failReason` (recorded attempt/task reason on failed nodes, else null). Both feed
    the header dialog; both null-safe and escaped at render.
  - New top-level `orchestration: { hermes, decision }`, normalized from the same
    coordination input (`coordination.hermes`, `coordination.jev` else `msDecision`/`decision`).
    Unobserved input renders as `Not observed` — never a guessed state. Existing
    `objective/orchestrator/nodes/edges/summary` outputs unchanged.
- `public/run-tree-view.js`
  - Orchestrator root card: avatar, agent, model (applied profile, else "not recorded"),
    status chip from the recorded objective state, objective as the task line, footer
    `cost <total>` bold, fold control `N v` / `+N >` that folds all first-level branches.
  - Permanent orchestration row (orchestrator + Hermes + decision step). No toggle, no
    settling class, never hidden by collapse. Hermes keeps its lavender accent,
    the decision step its teal accent, the root its violet accent — all existing tokens.
  - Cards: equal widths, ~9px radius, 1px border, avatar left, name bold, model dim,
    chip top-right, tool mark (`⚙`, `◐` review, `◈` orchestrator) before the 2-line task,
    footer `cost <branch-or-own, bold> · elapsed`. Muted (`queued`/`cancelled`) cards and
    connectors. `has-kids` owners get the connector dot; elbows use round joins.
  - Header: added Agents tile (attempt count). Needs-you and Failed are `aria-haspopup`
    dialog buttons with `aria-expanded`; the dialog is read-only (gate question /
    recorded failure reason + "Show in inspector" per card, Close, Esc, focus in/out).
  - Motion: new cards get `is-spawn` staggered fade-in in display order; a branch whose
    members all turn Done/Accepted/Cancelled auto-folds after a ~450ms (`--dur-slow`)
    ease-out fade with retracting edges; Failed branches never auto-fold; hand-opened
    branches pin against auto-settle until new work arrives. Reduced motion collapses
    at once with no animation classes. First paint never animates.
- `public/style.css`: restyle on existing tokens only; first level side by side from
  560px (`minmax(240px,1fr)` equal columns, 3-equal orchestration row); below 560px a
  single indented column with a 2px left rail and no SVG. Breakpoint moved 640→559px
  (deliberate, per requirement 6).
- `public/app.js` (wiring only): stray-markup parity for `data-rt-toggle-all` via the
  controller's new `toggleAll()`.

## Verification

- `node --check` on both view/model/app files: clean.
- Targeted: `node --test test/run-tree-view.test.mjs test/run-tree-model.test.mjs
  test/architecture-view.test.mjs` — 109/109 pass.
- Full: `bash -lc 'npm test'` — 2870/2870 pass, 0 failures.
- Deliberate test updates (requirement-driven, not regressions): fold labels
  (`2 v` / `+2 >`, "Show N sub-agents of X"), bold card footer, 559px breakpoint query,
  focus-selector stubs for the new header tiles.

## Left for the reviewer (not run here)

Real-Chromium check at 1200, 640 and 390px, scale 1 and 0.63, with the RT3 fixture
(`tasks/reports/run-tree-rt3/`), plus a settle run (running → done). The 0.63
camera-scale connector tests stay green in `node:test`.
