# Task: role editor polish: override box hint and keyboard flow, stale chip follows the current selection

Type: ui

## Goal
When a role Apply fails only on JEV confirmation, Settings shows a "Reason for applying without JEV
confirmation" field and an "Apply with override" button. The field is an empty box with no hint, so
the operator cannot tell what to type or that the keyboard path is Tab, type, Enter. Add a placeholder
and a short hint, and move focus into the field when the form appears, so Tab and Enter work without
the mouse.

Files:
- public/roles.js
- test/roles-ui.test.mjs

## Classification and review
- Required capabilities, tools, permissions and environment: node; follow how `test/roles-ui.test.mjs` already loads `public/roles.js`
- Skills to load: none
- Complexity and ambiguity: low
- Incorrect-result impact: low (display and focus only; the override request itself does not change)
- Review depth: routine
- Independent reviewer: separate session, any assigned review lane except the implementer
- Base: main AFTER `role-stale-entries-ui` has merged (it edits the same two files; do not start from an older base)
- Head or immutable artifact: fill at review handoff

## Scope
- In scope:
  - (B) Stale chip follows the selection. `staleChipHTML(id, kind, index)` in `public/roles.js` (added by the merged stale-entries UI task) matches by saved slot only, so after the operator changes the primary or a fallback to a valid entry the chip stays until save and reload. Pass the control's CURRENT provider and model to it and render the chip only while they equal the stale entry's `provider` and `model`. Cover the primary re-render in the provider-change handler and the fallback rows. Also reset `state.stale` to `{}` when a `/api/roles` response lacks `stale`, so old flags cannot survive a load.
  - (A) Override box, as below.
  - `public/roles.js` `setApplyOverrideForm(id, show)` (around line 1665): when `show` is true,
    - give the input `placeholder="Why apply without JEV? Type a reason, then press Enter"`;
    - add a one-line hint paragraph `<p class="role-override-hint" id="apply-override-hint-<id>">JEV did not confirm this change. Your reason is recorded with the role. Tab to the field, type, press Enter to apply.</p>` and set `aria-describedby` on the input to that id (escape the id with the existing `esc`);
    - after the form is rendered, move focus to the input (`input.focus()` guarded for a missing element), so the operator can type straight away.
  - Keep `required`, `maxlength`, the label text, the submit button and the existing submit handler (around line 2093) unchanged: Enter in the input already submits the form natively, and Tab already reaches the button.
  - `test/roles-ui.test.mjs`: tests that showing the form renders the placeholder, the hint with the matching `aria-describedby`, and calls focus on the input; that hiding the form (`show` false) clears it as before; and that ids are escaped.
- Out of scope - do NOT touch:
  - `src/`, `public/app.js`, CSS files (reuse existing classes; if `role-override-hint` needs styling, report it instead of editing CSS), the override request payload, the table view

## Acceptance criteria
- [ ] (B) After changing a stale primary or fallback to a registered entry the chip is gone; changing it back to the stale entry shows the chip again; a response without `stale` clears old flags
- [ ] The override input has the placeholder and `aria-describedby` pointing at the hint paragraph, which is in the DOM next to it
- [ ] Focus moves to the input when the form appears; nothing steals focus when it is hidden
- [ ] Submitting with Enter and the button still send the same override request as before
- [ ] No new network call; every interpolated value is escaped
- [ ] Existing tests and lint still pass

## How to verify
```bash
node --test test/roles-ui.test.mjs
node --check public/roles.js
npm test
```

## Review evidence
- Actual test results: fill at handoff
- Dependencies, assumptions and known limitations: the hint has no dedicated CSS; it uses default paragraph styling until a stylesheet rule is added
- Reviewers inspect the diff and surrounding context directly; report blocking findings, nonblocking
  suggestions, checks performed, and unverified areas. Do not modify implementation files.
- Every review also writes the structured verdict file `tasks/reviews/<name>.verdict.json`.

## Recovery
- Budget: project default from docs/agents/fleet.json policy.recovery
- Unknown cause with no commits: reassign (project default)
