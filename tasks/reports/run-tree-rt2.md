# RT2 report — "Run Tree" view (`agent/muse/run-tree-rt2-view`)

Date: 2026-12-16 · Type: ui, read-only · Depends on: RT1 model (`public/run-tree-model.js`, used through `buildRunTree` only — not edited).

## What was built

`public/run-tree-view.js` (new, classic browser script like `atomic-view.js`): pure
grouping/label/HTML helpers plus a `createController({ getTree, onSelect,
getSelected, getCollapsed, onToggle })` with `mount/update/destroy`. One
selected objective with its orchestrator in a compact card, parallel tasks in
side-by-side columns, thin blue elbow connectors only for recorded edges
(`parent` / `retry` / `review`), per-branch collapse toggles with child
counts, attempt cards (agent, model, one-line title, status word + glyph,
elapsed, cost), "Needs you" only for `needsOperator`, execution / review /
acceptance visually distinct, failed attempts kept with the retry linked.
Summary strip (running / open decisions / failed / cost) reads
`tree.summary` on every render, so collapsing never changes it. Selection and
collapse state live in `ARCH_UI` (`ARCH_UI.selection` kind `run-attempt`,
`ARCH_UI.runtree.collapsed`) and are re-applied on each refresh.

Wiring (reuse, no forks): switcher button `data-arch-view="runtree"` next to
the others; `setFleetView` + persisted-view validation accept `runtree`;
`aria-pressed` sync is the existing generic loop (unchanged — the pinned
toolbar-group label was left untouched so `architecture-view.test.mjs` stays
green). Inspector: new `run-attempt` selection renders `archInspectorHead`
plus `attemptInspector` (task id, attempt id, stage, status, times, elapsed,
relationships, attempt history, "cost not recorded") — no new drawer.
Refresh: `runtreeBuild()` runs on the same live-store data the other views
take (`LIVE.scopeTasks`, `execCoordinationSummary`, `reviewGate().gates`,
`plans: []`, `now: Date.now()`); `runtreeAfterRender` on full renders,
`runtreeAfterPaint` on live ticks. No poller, no second source, no dispatch
or record edits anywhere in the view. Narrow (≤ 640 px): columns stack, edges
hide in favour of a left rail, summary wraps, toggles/tiles ≥ 40 px targets,
`prefers-reduced-motion` disables pulse/glow/lift. All record text through
the module's escape helper.

## Verification

```
node --check public/run-tree-view.js && node --check public/app.js
node --test test/run-tree-view.test.mjs test/architecture-view.test.mjs test/atomic-view.test.mjs test/neural-view.test.mjs
# 87 pass, 0 fail
bash -lc 'npm test'
```

`test/run-tree-view.test.mjs` (8 tests): RT1-shaped fixture through the real
model — two columns side by side, "Needs you" + summary `1`; failed + retry
render linked and both open inspector evidence; collapse shows `+N` with
identical summary totals and reopen restores; elapsed-only live update keeps
selection + collapse; orphan groups under the objective with zero invented
edges; `<img onerror>` escaped, "not recorded (0 of N attempts)"; switcher
accepts `runtree`, other four views intact.

## Fix round 2026-12-16 (codex review f3e41a0: B1-B4, S1-S2)

Each fix ships with a test that fails on the `70d7214` head (verified:
6 fail, 8 pass before the fix) and passes after. `public/run-tree-model.js`
and `src/` untouched.

- **B1 double toggle.** The mount in `public/run-tree-view.js` owns every
  click inside `#arch-runtree` (like Atomic/Neural own theirs) and stops the
  event; the Architecture document handler in `public/app.js` now calls the
  named `runtreeDocumentClick(target)`, which returns `false` for anything
  inside the mount and only handles stray markup outside it. Test `B1`: one
  native activation (click, Space, Enter each deliver one click) through both
  production handlers flips the collapse exactly once; mount owns all three,
  the document pass fires zero times; open renders `aria-expanded="true"`,
  one collapse renders `false`.
- **B2 hidden branch.** `public/style.css` gains `.rt-kids[hidden]{display:none}`
  so the author `display:flex` no longer beats the `hidden` attribute, and
  `renderTaskGroup` renders the reviews `hiddenCountFor` counts inside the
  same `.rt-kids` container (new `reviewsByTask` map from `columnsFor`;
  toggle appears whenever kids or attached reviews exist). Test `B2`: the
  CSS rule exists, the toggle count (2) equals the cards inside the hidden
  block, `task-c#1` and `task-r#1` both sit inside it. Hidden content is out
  of layout and out of the tab order, so none of them stays focusable.
- **B3 connector crossing.** New pure `routeConnector(from, to, boxes, opts)`
  keeps the two-bend elbow when its lane is clear and otherwise detours
  through the nearest vertical gutter between card columns; `layoutConnectors`
  feeds it measured boxes. `sampleEdgePath` parses a path for the test.
  Test `B3`: with fixture-mirroring boxes at 1200 px, no sample of the
  `task-a#2 → task-r#1` path lies inside any unrelated card, and a clear
  lane keeps the exact straight elbow.
- **B4 orchestrator.** New pure `runtreeResolveOrchestrator(project,
  roleProfiles)` reads the selected project's applied fleet policy
  (`project.fleet.policy.orchestrator`, default profile fallback) against
  `S.roleProfiles.orchestrator.profiles`; `runtreeBuild` passes it as the
  model's explicit `orchestrator` argument (the model already accepts it;
  `null` keeps the honest "not recorded" fallback). Test `B4`: applied
  profile resolves to `{agent, model}`, missing profiles resolve to `null`,
  the header shows the name or the fallback, and `runtreeBuild` passes it.
- **S1 focus.** `update()` captures the focused card/toggle/goto id before
  replacing the markup and focuses its newcomer after; `runtreeSyncSelection`
  re-points a detached `ARCH_UI.drawerOpener` at the live card for the
  current run-attempt selection, so drawer close (which focuses the opener)
  lands back on the current card and Esc works unchanged. Test `S1`: focus a
  card, repaint with changed elapsed time, the same id is focused; a detached
  opener is refreshed to the live card.
- **S2 tree semantics.** `.rt-cols` is `role="tree"` ("Run attempts"),
  columns are `role="group"`, cards are `role="treeitem"` buttons with
  `aria-level`, `aria-selected` (replacing `aria-pressed`) and a single
  roving `tabindex`; the controller moves the stop with ArrowUp/Down,
  Home/End and collapses/expands the current branch with ArrowLeft/Right;
  a `role="status"` polite live region announces running/decisions totals
  only when they change (silent baseline, no per-tick chatter). Native
  buttons keep activation; Esc still closes the drawer onto the current
  card via S1. Left out and said plainly: `aria-setsize`/`aria-posinset`
  are omitted (the model records no set sizes, and a wrong number is worse
  than none); summary tiles stay Tab-reachable outside the roving order;
  Left/Right move only within collapse/expand, not to parent/first-child.
  Test `S2` covers roles, the single tab stop, the four key moves, ignored
  keys, and announce-only-on-change.

## Verification (fix round)

```
node --check public/run-tree-view.js && node --check public/app.js
node --test test/run-tree-view.test.mjs test/architecture-view.test.mjs test/atomic-view.test.mjs test/neural-view.test.mjs
# 93 pass, 0 fail
bash -lc 'npm test'
# 2841 pass, 0 fail, 0 skipped
```

## What could not be exercised (no browser here)

Pixel layout (no overlap of connectors/cards, elbow geometry from live
measurement — falls back to placeholder paths when measurement is
unavailable), keyboard walkthrough, both themes by eye, screen-reader
announcements, real live-store ticks. The operator should open Architecture →
Run Tree and check these by eye.

## Fix round 2026-12-16 (B3/S1/S2 follow-up)

- **B3 scaled geometry.** Connector layout now converts measured card positions
  into the Run Tree/SVG local coordinate space, sets a matching SVG `viewBox`,
  and chooses the rail breakpoint from the unscaled container width. The
  `B3: connector layout uses tree-local coordinates at every camera scale`
  regression failed before the fix: at 63%, the review path crossed
  `task-a#1`. It now checks both reported edges at 100% and 63%, plus a
  680 px local container whose scaled screen width is below 640 px.
- **S1 quoted IDs.** Focus capture/restore and detached-opener lookup compare
  exact data-attribute values instead of constructing selectors from IDs.
  Before the fix, `S1: repaint preserves quoted attempt ids` failed because
  repaint restored no focus for `task"b#1`.
  `S1: detached opener lookup matches quoted attempt ids` separately covers
  the dashboard close-focus path; the old quote-stripping selector cannot
  match that ID.
- **S2 visible roving order and branch state.** Arrow navigation now skips
  descendants in hidden containers, preserves the current visible item on
  repaint, and puts `aria-expanded` on the parent treeitem. Before the fix,
  `S2: branch owner treeitem exposes expanded state` failed because the
  parent had no expansion state. The separate
  `S2: collapsed descendants stay out of roving navigation and repaint keeps
  End stop` regression checks visible ArrowDown targets and retention of
  `End` across repaint.

Verification:

```
node --check public/run-tree-view.js && node --check public/app.js
node --test test/run-tree-view.test.mjs test/architecture-view.test.mjs test/atomic-view.test.mjs test/neural-view.test.mjs
# 98 pass, 0 fail
bash -lc 'npm test'
# 2857 pass, 0 fail, 0 skipped
```

No real browser was exercised for this fix round. The connector regression
uses the production controller with transformed DOM-rectangle stubs; it does
not verify actual Chromium rendering, camera transforms, screen-reader output,
or live dashboard refresh behavior.

## Record fields the view needed but the model did not provide

None blocking. Two honest gaps, both surfaced in the UI rather than worked
around: (1) gate question text — the inspector says "an operator decision is
recorded as open" without quoting the question, because nodes carry no gate
payload; (2) per-attempt state history beyond what the records hold — the
"Attempt history" section lists the recorded attempts (agent/status/times),
which is all the model exposes. Cost coverage today is 0 of N everywhere, so
every card reads "not recorded" and the summary reads "Cost: not recorded
(0 of N attempts)" — no estimate anywhere.
