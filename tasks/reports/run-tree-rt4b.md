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

Reviewer answer (corrected per the operator rule of 2026-12-16 — the fix-1
paragraph above was wrong): only worker attempt cards move; the reviewer
card itself must stay on screen when its owner's branch settles. Fix 1 only
kept `task-r#1` out of `settleCandidates` as a *candidate*, but still folded
it as a counted member of task-a's branch (toggle `+2 >`, reviewer inside the
hidden container). The real-Chromium end state this produced —
visible `["task-a#2"]`, toggle `+2 >` — violates the rule. See Fix 2 below.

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

## Fix 2 (2026-12-16): reviewers stay visible when a branch settles

Operator rule (B1, blocking): only worker attempt cards move; the
orchestration panels stay, "including assistant + decision + reviewer".
For the repro scenario (owner task-a#2 accepted, worker task-c#1 done,
reviewer task-r#1 done with `reviewOf` task-a#2) the required end state is:
visible `task-a#2` and `task-r#1`, toggle `+1 >` (worker children only),
reviewer selectable, focusable and in the roving tab order, still linked
("reviews task-a#2"); summary totals, history and the open inspector
selection unchanged; reduced motion reaches the same end state at once. A
reviewer whose target is a folded worker (review of task-c#1) stays visible
in the owner's review strip instead of hiding with the child.

Root cause: `branchMemberIds` and `hiddenCountFor` counted reviews as branch
members, and `renderTaskGroup` rendered the attached reviews inside the
collapsible `.rt-kids` container — so the settle fold hid the reviewer with
the workers it reviews.

Fix (`public/run-tree-view.js` only; no model, style or app change needed):

- `branchMemberIds` returns worker nodes only (`!n.reviewOf` in both the
  subtree walk and the membership pass); review tasks are never members, so
  reviewers neither fold nor block a fold. `settleCandidates` and the
  settling-edge fade inherit this through the same helper.
- `hiddenCountFor` counts worker descendants only; the `+N` toggle and its
  accessible name (`Show N sub-agents of …`) exclude reviewers.
- `renderTaskGroup` folds worker children only (`shut = kids.length`);
  `branchOwners`/`aria-expanded` track worker ownership only.
- Every review renders at column level in `renderTree` (outside all
  collapsible containers) with its recorded `reviews <target>` link, so a
  reviewer of a folded worker stays in the owner's review strip.
- `visibleNodes` always lists column reviews, keeping the reviewer in the
  roving tab order (and out of `[hidden]`, hence focusable) while folded
  workers leave it. `spawnIndexById` now also covers column-level reviews.
- `nodeHasKids`/cost roll-ups untouched: a review owner still reads as a
  branch for cost wording; only folding ignores reviews.

No `public/app.js` change: `runtreeAfterRender`/`remount`/controller flow
already diffs and folds correctly; no `public/style.css` change: `.rt-kids`
`display:none`, `.rt-reviews` strip and `prefers-reduced-motion` rules
already cover the column-level strip. No `public/run-tree-model.js` change:
`branchCost` (recorded-cost roll-up) still counts reviews — only folding
ignores them.

Verification:

- New tests (`test/run-tree-view.test.mjs`): pure unit
  (`branchMemberIds` excludes the reviewer, `hiddenCountFor` is 1,
  reviewer outside the hidden kids block, `visibleNodes` keeps it),
  review-of-folded-child variant (visible in the owner strip,
  `reviews task-c#1`, roving order
  `task-a#1, task-a#2, task-r#1, task-b#1`), and two app-wiring tests
  through `runtreeAfterRender` (animated: settling `['task-a']`, auto-fold,
  reviewer rendered/focusable/in-roving-list/selectable with inspector
  link, summary from the tree; reduced-motion: same end state at once).
  All four fail on the pre-fix head (plus the four updated assertions
  below — 8 failures total), all pass after.
- Changed assertions (fix-2 only): the collapsing test (`Show 2`/`+2 >`/
  `2 v` → `Show 1`/`+1 >`/`1 v`), B2 (`count` 2 → 1, review asserted
  *outside* the hidden block with its link kept), S2 roving (reviewer no
  longer `insideCollapsed`; ArrowDown reaches the reviewer, then the last
  card), fix-B1 app-wiring pair (`2 v`/`+2 >` → task-toggle `1 v`/`+1 >`,
  review asserted outside the hidden container — via a new `taskToggleText`
  helper that reads the branch's own `data-rt-toggle`, not the root
  fold-all control).
- Targeted: `node --test test/run-tree-view.test.mjs
  test/run-tree-model.test.mjs` — 60/60 pass.
- Full: `bash -lc 'npm test'` — 2880/2880 pass, 0 failures (fix 2 adds
  4 tests).

## Fix 3 (2026-12-16): agy real-Chromium findings (reject) + empty-state request

Verdict `tasks/reviews/run-tree-rt4b-agy-review-2026-12-16.verdict.json`
(reject): one blocking keyboard finding (B1), two should-fix (S1, S2),
one note (N1, no change). Plus the operator empty-state request
(`tasks/run-tree-rt4b-empty-state.md`: drop the "No tasks recorded" box
too) and the "Show 1 sub-agent" singular. All in
`public/run-tree-view.js`; no `public/app.js`, `public/style.css` or
`public/run-tree-model.js` change.

- B1 (blocking): `FOCUS_SEL` covered `[data-rt-dialog]` and
  `[data-rt-toggle-all]`, so `syncRovingItem()` put the only `tabindex="0"`
  on the Needs-you tile while `onKey()` only handled
  `[data-rt-node],[data-rt-toggle]`. Fix: the roving list is cards and
  branch toggles only (`FOCUS_SEL =
  '[data-rt-node],[data-rt-toggle]'`); header dialog tiles and the root
  fold-all control stay ordinary tabbable buttons in DOM order before the
  single tree stop. `openDialog`/`toggle-all` click paths no longer move
  `state.tabItem` onto header identities.
- S1 (should-fix): a live tick (`runtreeAfterPaint` → `update()`) during
  the 450 ms fade called `clearSettleTimer()` and the prev/next diff was
  empty, snapping the branch back open. Fix: `update()` carries the
  in-flight `state.settling` list across the timer reset and re-checks each
  branch against the new tree (still fully settled, open, unpinned); the
  surviving set re-fades on a fresh timer and still commits the fold.
- S2 (should-fix): `renderCard` used `branchHasKids(node)` (attempt count)
  for `.has-kids`. Fix: `nodeHasKids(tree, node)` (recorded child/review
  edges), so the failed retry predecessor `task-a#1` loses its connector
  dot while the branch owner keeps it.
- S3 (operator): `renderTree` with no objective returns only
  `<section class="rt" data-rt-root aria-label="Run Tree"></section>` —
  the "No objective recorded / follows the recorded plans" box and the
  printed `tree.warnings` (incl. "No recorded objective found") are gone
  from the view; `tree.warnings` stays in the model. With an objective and
  0 attempts the objective card and summary strip render with empty
  `.rt-cols` — the "No tasks recorded" box is gone. "Run Tree failed to
  render" and the app-level "Run Tree unavailable" error states (the only
  remaining `.rt-empty` users) are untouched, so no CSS change.
- Plural: `foldLabel` reads "Show/Hide 1 sub-agent of …" for one,
  "sub-agents" otherwise.
- N1: no change — full `renderArchitecture()` repaints still drop focus
  to BODY before `remount()` (existing RT1/RT2 behaviour).

Verification:

- New tests (`test/run-tree-view.test.mjs`, 7): B1 fresh-mount Tab order
  (Needs you → Failed → fold-all → first card in the real markup, one
  `tabindex="0"` on the first tree node, header buttons carry no roving
  tabindex, ArrowDown moves within cards through a DOM-faithful stub);
  S1 live-tick-mid-fade through the app wiring (`runtreeAfterPaint()` at
  100 ms, branch still ends folded); S2 leaf-retry dot (pure
  `nodeHasKids` + rendered `has-kids` on `task-a#2` only); S3 bare-root
  empty states (null/undefined/warnings-only, model keeps its warning),
  objective-with-0-attempts (card + summary, no placeholder), and
  mount-empty-then-fill; singular/plural `foldLabel`. All 7 fail on the
  pre-fix head (11 failures with the 4 updated assertions below), all
  pass after.
- Changed assertions (fix-3 only): the two `Show 1 sub-agents of agy`
  strings → `Show 1 sub-agent of agy`, B2 count regex → `sub-agents?`,
  and both `querySelectorAll` stubs rewritten selector-aware (roving
  selector answers cards/toggles only; header buttons answer their own
  selectors and are asserted never stamped with a roving tabindex).
- Targeted: `node --test test/run-tree-view.test.mjs` — 41/41 pass;
  `node --test test/run-tree-model.test.mjs
  test/architecture-view.test.mjs` — 81/81 pass.
- Full: `bash -lc 'npm test'` — 2887/2887 pass, 0 failures (fix 3 adds
  7 tests).

## Left for the reviewer (not run here)

Real-Chromium check at 1200, 640 and 390px, scale 1 and 0.63, with the RT3 fixture
(`tasks/reports/run-tree-rt3/`), plus a settle run (running → done). The 0.63
camera-scale connector tests stay green in `node:test`.

## Known limits accepted at merge (orchestrator, 2026-12-16, agy fix3 review: accept)
- S1: intermediate live ticks restart the 450 ms settle timer instead of keeping the original deadline. Single or repeated ticks at 100, 200 and 400 ms still end folded (16 real-Chromium runs, with and without reduced motion), but ticks arriving faster than every 450 ms hold the settled branch fading until they pause. The dashboard's live poll is 1 s, so this is a corner case; a per-branch deadline would close it.
- N1: the Agents, Running and Cost tiles are tab stops that jump to and inspect a matching card; with 0 running (or 0 attempts) Enter on them does nothing.
- Not verified: the real SSE feed from a running orchestrator, and visual comparison in the light theme.
