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
  test/architecture-view.test.mjs` — 111/111 pass.
- Full: `bash -lc 'npm test'` — 2872/2872 pass, 0 failures.
- Deliberate test updates (requirement-driven, not regressions): fold labels
  (`2 v` / `+2 >`, "Show N sub-agents of X"), bold card footer, 559px breakpoint query,
  focus-selector stubs for the new header tiles.

## Fix 1 (2026-12-16): real-Chromium findings from the orchestrator

### B1: the settle fold never fired in the real app — fixed

Root cause, two compounding defects in `runtreeAfterRender` (`public/app.js`):

1. `renderArchMap` replaces `world.innerHTML` on every `renderArchitecture()`,
   detaching `#arch-runtree`. `runtreeAfterRender` then saw
   `RUNTREE_CTRL.state.root.isConnected === false`, destroyed the controller,
   and mounted a fresh one on the new tree — so the previous snapshot's tree
   was lost on every render and the "first paint never animates" branch took it.
2. Even when the controller survived (live-tick path), `runtreeAfterRender`
   called `mount()` (which paints the current tree) and then `update(tree)`
   with the same tree object — so `settleCandidates` compared the new tree
   against itself and always returned `[]`.

Both paths compared a tree with itself; the stub-driven controller tests could
never see this because they keep the controller alive across updates.

Fix (`public/run-tree-view.js`, `public/app.js`):

- New controller method `remount(root)`: re-points a live controller at the
  fresh mount after a host repaint, preserving the previous tree, pins,
  dialog and settling state — but never paints; the caller updates next.
- `runtreeAfterRender` uses `remount` for a detached root instead of
  destroy + recreate, and only calls `update(tree)` when the controller
  already existed. A fresh mount already painted the current tree, so a
  second `update(tree)` (the self-diff) is skipped.
- No model change was needed: `settleCandidates(prev, next)` already returns
  `['task-a']` for the repro snapshots.

Regression tests (`test/run-tree-view.test.mjs`): two tests drive the real
app functions (`runtreeBuild` + `runtreeAfterRender`, evaluated standalone
from source) through a stub world whose `repaint()` mirrors
`renderArchitecture()` detaching the mount, with the exact repro snapshots
(`tasks/reports/run-tree-rt4b-repro/settle.mjs`). Animated: settling is
`['task-a']`, the toggle flips to `+2 >` after the fade, history/summary
survive. Reduced-motion: folds at once, no animation markup. Both fail on the
pre-fix head (fresh controller each render, `settling === []`) and pass after.

Reviewer answer (per the operator rule): `task-r#1` is never itself a settle
candidate — `settleCandidates` skips review tasks, so a reviewer's own branch
never auto-folds and reviewers stay on screen. When task-a's branch folds,
`task-r#1` hides only as part of the counted branch (same hidden container,
per the earlier B2 fix: toggle `+2 >` counts child + review) and reopens with
it; history, totals and selection are never deleted.

### S1 — fixed

- Orchestrator chip overlap: `.rt-orch .rt-row1` now wraps (`flex-wrap`),
  so the status chip takes its own row instead of overlapping the agent name.
- Leaf cost wording: new `nodeHasKids(tree, node)` (parent-edge children plus
  reviews attached to the node; retry siblings are not children) threads into
  `branchCostLabel(node, hasKids)` used by `renderCard`. `branch` wording now
  appears only on cards with rendered children; leaves show their own cost or
  `cost not recorded`. E.g. `task-a#1` (retry predecessor, no children) reads
  `cost $0.05` instead of `cost $0.19 branch partial (3 of 4)`.
- Fold owner: `foldLabel` names the latest attempt's agent (the cards as
  shown) — `Show 2 sub-agents of agy`, not `of codex`.
- Decision panel: the name is always the role (`Decision step`); the recorded
  source moves into the detail line (`JEV · verdict accept`,
  `MS Decision · …`, `Decision · …`, `Not observed` when unrecorded).
- Changed assertions (S1 only, listed per the brief): the `task-a#1` footer
  expectation (`$0.19 branch partial (3 of 4)` → `cost <b>$0.05</b>` plus a
  `no leaf card carries branch wording` guard), the fold-owner name
  (`Show 2 sub-agents of agy`), three decision-panel assertions (constant
  `Decision step` label, `JEV ·` detail line, no `>JEV<` name), and the
  `.rt-orch .rt-row1` wrap CSS assertion.

### N1 — no change, as instructed

The narrow breakpoint moved 640 → 559px to follow the 560px reference; the
two existing assertions updated for it stay as they are.

## Left for the reviewer (not run here)

Real-Chromium check at 1200, 640 and 390px, scale 1 and 0.63, with the RT3 fixture
(`tasks/reports/run-tree-rt3/`), plus a settle run (running → done). The 0.63
camera-scale connector tests stay green in `node:test`.
