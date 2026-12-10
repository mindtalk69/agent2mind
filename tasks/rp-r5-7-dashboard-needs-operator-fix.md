# Task: fix — remember the fleet-map state; heading and guard (R5 step 7 fix)

Type: ui

## Goal
Review of `agent/muse/rp-r5-7-dashboard-needs-operator` by opencode: **reject**, one blocking and two
notes (`tasks/reviews/` verdict for review ad773ac350be0d8a):

1. **B1 blocking:** the fleet-map open/closed state is never remembered. The `toggle` listener is
   on `document`, but the `<details>` `toggle` event does not bubble, so it never fires. Fix:
   register it in the capture phase (`document.addEventListener('toggle', handler, true)`) and
   filter for `.dash-map-details`, or attach it to the element after it exists. Restore the saved
   state on load (`a2m-dash-map-open`, default open).
2. **note:** the `h2` "Fleet map" heading became a bare `<summary>`, which has no heading role.
   Keep the heading: `<summary><h2>Fleet map</h2></summary>` (style it inline so it looks as
   before).
3. **note:** `renderStartOverview` calls `renderNeedsOperator()` without the try/catch the other
   two call sites use. Use the same guard there.

Files:
- public/app.js
- public/index.html
- public/style.css
- test/needs-operator-ui.test.mjs

## Context
- Continue on the existing branch; base is main.

## Acceptance criteria
- [ ] Test: a `toggle` event dispatched on the details element (not bubbling) stores the state in
      `localStorage` (fake), and a reload with `'0'` stored renders the details closed.
- [ ] The summary contains an `h2` "Fleet map".
- [ ] All three `renderNeedsOperator()` call sites are guarded.
- [ ] Existing assertions unchanged; `npm test` green; `node --check public/app.js`.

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
