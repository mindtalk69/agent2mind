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

## What could not be exercised (no browser here)

Pixel layout (no overlap of connectors/cards, elbow geometry from live
measurement — falls back to placeholder paths when measurement is
unavailable), keyboard walkthrough, both themes by eye, screen-reader
announcements, real live-store ticks. The operator should open Architecture →
Run Tree and check these by eye.

## Record fields the view needed but the model did not provide

None blocking. Two honest gaps, both surfaced in the UI rather than worked
around: (1) gate question text — the inspector says "an operator decision is
recorded as open" without quoting the question, because nodes carry no gate
payload; (2) per-attempt state history beyond what the records hold — the
"Attempt history" section lists the recorded attempts (agent/status/times),
which is all the model exposes. Cost coverage today is 0 of N everywhere, so
every card reads "not recorded" and the summary reads "Cost: not recorded
(0 of N attempts)" — no estimate anywhere.
