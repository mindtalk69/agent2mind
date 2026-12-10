# Task: Dashboard "Needs operator" panel (role-profiles R5 step 7)

Type: ui

## Goal
Plan `role-profiles` rev 2, R5 step 7. Approved design `docs/design/2026-12-06-dashboard-refine.md`
§1 P1/P6 and §3 "Dashboard operator strip": the Dashboard's first screen must answer "what needs
me". Today the actionable queues live in the Architecture review gate (`#arch-gate-pending`) and
the notices popover; the Dashboard shows aggregate KPIs, and the fleet map dominates.

Data already in the page (`public/app.js`, no new API):
- `LIVE` (`window.LIVE_STATE`, `public/live-store.js`) with `execStore()`:
  - `LIVE.reviewGate(store, {})` → `{ awaitingReview, awaitingOrchestrator, awaitingHuman, items[] }`;
  - `LIVE.countsFor(store, {}).fleet.failed` → failed tasks in the live window.
  Use the canonical-store check the gate panel uses (`execIsLiveStore(store)` and
  `EXEC.transport !== 'legacy'`, see `execPaintGate`); when the live store is not available, show
  the panel's unavailable state, never zeros.

Change:
1. **Panel.** Add `<section id="needs-op" class="panel needs-op" aria-label="Needs operator">`
   in `public/index.html` directly **above** `#dash-kpis`. A new `renderNeedsOperator()` in
   `public/app.js` renders three linked counts:
   - **Decisions** = `awaitingOrchestrator + awaitingHuman` (title lists up to 5 task labels from
     `items`);
   - **In review** = `awaitingReview`;
   - **Failed** = `fleet.failed`.
   Each count is a `<button type="button" data-needs-op="decisions|review|failed">` that opens the
   Architecture tab (`showTab('architecture', true)`) and selects the review gate (the same effect
   as clicking `[data-select-gate]`). A count of 0 is rendered muted; any count > 0 uses the
   existing amber (decisions, review) or coral (failed) tone tokens.
   - Empty state: all three 0 → one line "Nothing needs you right now." plus the counts.
   - Unavailable state: "Live state unavailable — counts unknown." with no numbers.
   Re-render it wherever the gate panel is repainted from the live store (hook into the same
   update path as `execPaintGate`, and on Dashboard tab show).
2. **Map demoted.** Wrap the fleet map section's body (`#geo-map-host`, disclaimer, unknown list)
   so the map is collapsible: put `.geo-head` controls and the map inside a
   `<details class="dash-map-details" open>` with `<summary>Fleet map</summary>`; remember the
   open/closed state in `localStorage` (`a2m-dash-map-open`). Default open (no change for
   current users until they collapse it).
3. **Feed labels and states** (`renderFeed`): label the two streams — the coordinator strip gets
   the heading "Coordination", the event list "Task events". Empty state for the event list:
   "All idle — no events yet." (keep it as today's fallback wording only if there are no events
   at all). If the state load failed (`S` missing), show "Live feed unavailable — reload to
   retry." instead of the empty text.

Files:
- public/index.html
- public/app.js
- public/style.css
- test/needs-operator-ui.test.mjs

## Context
- Pattern: `execPaintGate`, the gate panel's `review` computation, `renderDashKPIs` and
  `renderFeed` in `public/app.js`; `public/live-store.js` for the store shape. For tests, evaluate
  a pure helper (for example `needsOperatorModel(review, counts, available)` returning the three
  counts and the state) from the app.js source, as `test/projects-roles-cell.test.mjs` does with
  `projectRolesCell`.
- Every user-controlled value (task labels) through `esc()`. Existing tokens only.

## Classification and review
- Capabilities: ui. Complexity: moderate. Incorrect-result impact: moderate.
- Review: independent reviewer through Hermes; orchestrator review before merge.
- Base: main.

## Acceptance criteria
- [ ] `test/needs-operator-ui.test.mjs`: the model sums decisions from orchestrator + human and
      takes review and failed counts; all-zero gives the empty state; unavailable gives no numbers;
      the rendered HTML has three `data-needs-op` buttons with muted/amber/coral classes as
      specified and escaped labels in the title.
- [ ] The map sits inside a `<details>` that remembers its state; the feed shows the two labels
      and the empty/unavailable texts.
- [ ] `npm test` green; `node --check public/app.js`; no file outside `Files:` changes.

## How to verify
```bash
node --check public/app.js
node --test test/needs-operator-ui.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 2.

## Constraints
- No server or API change. No new dependency. Do not touch `data/*.json`.
