# Task: Reviewer profiles section in Settings (role-profiles R5 step 4)

Type: ui

## Goal
Plan `role-profiles` rev 2, R5 step 4. Approved design `docs/design/2026-12-06-dashboard-refine.md`
§2 "Reviewer (new): mode ∈ {lanes, dedicated} toggle; lanes = today's behaviour (no further
fields); dedicated reveals agent + model". Steps 1–3 are merged: the shared renderer
`profilesSection(options)` (with the draft mechanism) and the Decision section in `public/roles.js`;
the endpoints in `src/server.mjs`:

- `GET /api/roles/reviewer-profiles` → `{ ok, profiles, default, modes, invalid }`
  (`modes`: `['lanes','dedicated']`; `invalid`: name → error text for stored profiles that failed
  validation).
- `POST /api/roles/reviewer-profiles` `{ name, profile }` (`profile: null` deletes) → 200
  `{ ok, profiles, default, invalid, backup }`, 400 `{ errors[] }`, 409 `{ error, projects[] }`.
- A profile is `{ mode: 'lanes' }` or `{ mode: 'dedicated', agent, model, fallback: 'hold'|'lanes' }`
  (agent never `hermes` or `jev`).

1. **Reviewer profiles section** through `profilesSection` (no new global click/submit handlers),
   host `<div id="reviewer-profiles">` directly after `#decision-profiles` in `renderPanels()`.
   - `key: 'reviewer'`, title "Reviewer profiles", sub "Who reviews a finished task: the project's
     review lanes, or one dedicated agent and model. Pick one per project from the Projects tab."
   - Columns: Name, Mode, Agent / model (`agent · model`, or "project lanes"), If unavailable
     (`hold` → "hold the task", `lanes` → "use project lanes", "—" for lanes mode).
   - Fields: Name; Mode (select from `modes`); Agent, Model and If unavailable (select hold|lanes,
     default hold) **shown only when Mode is dedicated**.
   - Changing Mode re-renders the section from a draft of the current form values, so the
     dedicated fields appear or disappear without losing what was typed. Handle it with one
     delegated `change` listener that dispatches by section (like click/submit), not a
     reviewer-only global.
   - `read(form)`: lanes → `{ mode: 'lanes' }`; dedicated → `{ mode, agent, model, fallback }`
     (trimmed).
   - Client checks (`.rp-field-error`, no POST): dedicated without agent; dedicated without model;
     agent `hermes` or `jev`.
   - `canDelete`: never for `default`.
   - If `invalid` is not empty, show one `.roles-gate warn` line under the table listing each
     name and its error (escaped).
   - Load the GET in `load()` beside the other two; on failure render the built-in
     `default` (`{ mode: 'lanes' }`).
2. **Shared-renderer fixes from the step 3 review** (opencode, notes 1 and 3; apply to every
   section):
   - In add mode, show a Cancel button when a draft exists; Cancel clears the draft and the field
     errors.
   - A client field-check failure also clears the section status line (no stale "Saved profile X").
3. **Decision endpoint check** (step 3 note 2): the client endpoint check uses
   `URL.canParse(value)` plus an `http:`/`https:` protocol check, matching the server.

The orchestrator section must stay byte-identical to `test/fixtures/orchestrator-profiles-section.html`
(its add mode has no draft, so no Cancel button appears there).

Files:
- public/roles.js
- test/reviewer-profiles-ui.test.mjs
- test/decision-profiles-ui.test.mjs

## Context
- Pattern to copy: the Decision section in `public/roles.js` and `test/decision-profiles-ui.test.mjs`.
- Every user-controlled value goes through `esc()`. No Test button.

## Classification and review
- Capabilities: ui. Complexity: moderate. Incorrect-result impact: moderate.
- Review: independent reviewer through Hermes; orchestrator review before merge.
- Base: main.

## Acceptance criteria
- [ ] New `test/reviewer-profiles-ui.test.mjs`: rows from the GET (both modes); switching Mode to
      dedicated shows the three fields and keeps the typed name; back to lanes hides them; add
      lanes posts `{ mode: 'lanes' }`; add dedicated posts all four fields; each client check shows
      its field error with no POST and clears the status line; `invalid` renders the warn line;
      no Delete on `default`; 409 shows projects; GET failure renders the built-in default; values
      escaped.
- [ ] `test/decision-profiles-ui.test.mjs` gains: Cancel appears in add mode after a field error
      and clears the draft; `http://` with an unparseable host is rejected client-side
      (for example `http://exa mple.com`). Its existing assertions stay unchanged.
- [ ] `test/orchestrator-profiles-ui.test.mjs` and `test/profiles-component-ui.test.mjs` pass
      unchanged.
- [ ] `npm test` green; `node --check public/roles.js`; no file outside `Files:` changes.

## How to verify
```bash
node --check public/roles.js
node --test test/reviewer-profiles-ui.test.mjs test/decision-profiles-ui.test.mjs test/profiles-component-ui.test.mjs test/orchestrator-profiles-ui.test.mjs test/roles-ui.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 2.

## Constraints
- No server, API or schema change. No new dependency. Do not touch `data/*.json`.
