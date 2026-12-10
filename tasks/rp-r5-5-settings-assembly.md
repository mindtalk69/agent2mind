# Task: Settings assembly (role-profiles R5 step 5)

Type: ui

## Goal
Plan `role-profiles` rev 2, R5 step 5. Approved design `docs/design/2026-12-06-dashboard-refine.md`
§2 and §5 step 5 ("Four sections, flow-strip state dots, gate summary copy (blocking vs advisory),
table-view parity"). Steps 1–4 put three profile sections (Orchestrator, Decision, Reviewer) into
`public/roles.js`, all rendered **inside `#roles-panels`**.

Problem found by the orchestrator: `applyView()` hides `#roles-panels` in the table view, so all
three profile sections vanish when the operator switches to Table.

Change:
1. **Own container.** In `public/index.html`, add after `#roles-assignments` (before the Providers
   subhead):
   ```html
   <div id="roles-profiles" class="roles-profiles-wrap">
     <h3 class="roles-subhead">Profiles</h3>
     <div id="orchestrator-profiles"></div>
     <div id="decision-profiles"></div>
     <div id="reviewer-profiles"></div>
   </div>
   ```
   `renderPanels()` stops creating these hosts inside `#roles-panels`; the sections render into the
   static hosts and stay visible in both views. The orchestrator section's own HTML (inside its
   host) stays byte-identical to `test/fixtures/orchestrator-profiles-section.html`.
2. **Default line.** Each section header shows "Default: <name>" under the sub line (for example
   `<p class="rp-sub rp-default-line">Default: <b>default</b></p>`) — **except the orchestrator
   section**, whose markup must not change (its default is already tagged in the table).
3. **Flow-strip state dots.** In `renderOverview()`, the Orchestrator, Decision (on the decision
   group) and Reviewer nodes get a small dot `<i class="ro-dot" aria-hidden="true"></i>` plus a
   `title` reason when that role's configured default profile is not `default`, or (reviewer) when
   `invalid` is not empty. Re-render the strip after each profiles GET and successful save.
   Clicking those nodes keeps opening the role card as now.
4. **Hermes note.** The Hermes role card shows one muted line: "Hermes stays a single global
   setting; it has no profiles."
5. **Gate summary.** `renderGate()` keeps the "Define roles to begin" warning; additionally, when
   reviewer `invalid` is not empty, show an advisory line ("Advisory: N stored reviewer profile(s)
   are invalid and ignored; see Profiles."). Label blocking issues "Blocking:" and advisory ones
   "Advisory:" in the copy.
6. **Narrow screens.** At `max-width: 700px` each `.rp-table` scrolls horizontally inside its
   section (wrap tables in `<div class="rp-table-scroll">` — except the orchestrator's, keep its
   markup: use a CSS-only rule on `.roles-profiles .rp-table` such as `display:block;
   overflow-x:auto` instead) and `.rp-form` is one column.

Files:
- public/index.html
- public/roles.js
- test/settings-assembly-ui.test.mjs

## Context
- Pattern: `renderOverview`, `renderGate`, `renderPanels`, `applyView` in `public/roles.js`; the vm
  harnesses in `test/reviewer-profiles-ui.test.mjs` and `test/orchestrator-profiles-ui.test.mjs`.
- Every user-controlled value through `esc()`. Existing tokens only.

## Classification and review
- Capabilities: ui. Complexity: moderate. Incorrect-result impact: moderate.
- Review: independent reviewer through Hermes; orchestrator review before merge.
- Base: main (after the step 4 fix merges).

## Acceptance criteria
- [ ] New `test/settings-assembly-ui.test.mjs`: the three sections render into the static hosts
      and stay present after switching to the table view; "Default: <name>" appears for decision
      and reviewer; the flow nodes get a dot only when the default is not `default` (or reviewer
      invalid exists), with a title; the Hermes note renders; the advisory gate line appears with
      reviewer invalid present and reads "Advisory:".
- [ ] All existing UI tests pass with assertions unchanged (the orchestrator fixture is identical).
- [ ] `npm test` green; `node --check public/roles.js`; no file outside `Files:` changes.

## How to verify
```bash
node --check public/roles.js
node --test test/settings-assembly-ui.test.mjs test/reviewer-profiles-ui.test.mjs test/decision-profiles-ui.test.mjs test/profiles-component-ui.test.mjs test/orchestrator-profiles-ui.test.mjs test/roles-ui.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 2.

## Constraints
- No server or API change. No new dependency. Do not touch `data/*.json`.
