# Task: fix — keep typed values when a Decision field check fails (R5 step 3 fix)

Type: ui

## Goal
Review of `agent/muse/rp-r5-3-decision-profiles-ui` (79f5ed7) by opencode, verdict accept with one
**should-fix** (`tasks/reviews/` verdict for review 5c2cdb5b942964ba):

> On a client validation error the submit handler sets `section.fieldErrors` and calls
> `renderSection(section)`, which repaints the form from `section.data`/`editName`, not from the
> form's current values. Name, provider, all fallback selects, endpoint and key file revert, so the
> user sees the `.rp-field-error` but must retype the whole profile.

Fix it in the shared renderer so every later section gets it:

1. When `validate` fails, keep the values the user entered: store them as the section's draft
   (for example `section.draft = { name, profile: options.read(form) }`) and let the form's field
   renderers fill from the draft when one exists, before falling back to the edited profile. The
   name field keeps the typed name (and stays disabled while editing).
2. Clear the draft on a successful save, on Cancel, and when Edit picks another row.
3. While a save is in flight ("Saving…"), clear the field errors from the DOM (review note 3).
4. The orchestrator section output stays byte-identical to `test/fixtures/orchestrator-profiles-section.html`.

Files:
- public/roles.js
- test/decision-profiles-ui.test.mjs

## Context
- Continue on the existing branch; base is main.
- Review notes 2 (hardcoded fallback for `providers`/`maxFallback` when the GET fails) is accepted
  as is: the GET-failure path is meant to render the built-in default.

## Acceptance criteria
- [ ] New test: fill provider `jev`, fallback 1 `jev`, endpoint `ftp://x`, name `lay` → submit →
      field errors shown, no POST, and the re-rendered form still holds `lay`, `jev`, `jev`,
      `ftp://x`. Fixing the fields and submitting again POSTs the corrected profile.
- [ ] Test: after a validation error, Cancel clears the draft (form is empty again).
- [ ] Existing decision, profiles-component and orchestrator-profiles UI tests pass unchanged.
- [ ] `npm test` green; `node --check public/roles.js`; no file outside `Files:` changes.

## How to verify
```bash
node --check public/roles.js
node --test test/decision-profiles-ui.test.mjs test/profiles-component-ui.test.mjs test/orchestrator-profiles-ui.test.mjs test/roles-ui.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 2.

## Constraints
- No server or API change. No new dependency. Do not touch `data/*.json`.
