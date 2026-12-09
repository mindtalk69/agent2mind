# Task: Decision profiles section in Settings (role-profiles R5 step 3)

Type: ui

## Goal
Plan `role-profiles` rev 2, task R5, step 3. Approved design: `docs/design/2026-12-06-dashboard-refine.md`
§2 "Decision (new, ONE list for all four providers)". Step 1 merged the shared renderer
`profilesSection(options)` in `public/roles.js`; step 2 merged the endpoints:

- `GET /api/roles/decision-profiles` → `{ ok, profiles, default, providers, maxFallback }`
  (`providers` today: `jev, mai-decision, h2o-lightning, laya-local, laya-service`; `maxFallback` 3).
- `POST /api/roles/decision-profiles` `{ name, profile }` (`profile: null` deletes) → 200
  `{ ok, profiles, default, backup }`, 400 `{ errors[] }`, 409 `{ error, projects[] }`.
- A profile is `{ provider, fallback: [provider...], options?: { endpoint?, keyFile? } }`.

Add a **Decision profiles** section rendered by `profilesSection` (no second renderer, no new
global click/submit handlers), in its own host `<div id="decision-profiles">` placed directly after
`#orchestrator-profiles` in `renderPanels()`.

- `key: 'decision'`, title "Decision profiles", sub "Which engine answers routing checks, and what
  answers when it fails. Pick one per project from the Projects tab."
- Columns: Name (bold, as the orchestrator does), Provider, Fallback (each provider as an `.rp-tag`
  inside one `.rp-chips`; "—" when empty), Endpoint (`options.endpoint` or "default").
- Form fields: Name (disabled while editing); Provider (select from `providers`); Fallback 1..N
  selects where N = `maxFallback`, each with "— none —" plus the providers; Endpoint (text, optional);
  Key file (text, optional, a path; never read it).
- `read(form)` builds `{ provider, fallback }` from the non-empty fallback selects in order, adding
  `options` only with the non-empty endpoint/keyFile.
- Client checks before POST, each shown as `.rp-field-error` under its field (server stays the
  authority; its 400 `errors[]` go to the section status line):
  a fallback equal to the provider; a provider listed twice in fallback; an endpoint that does not
  start with `http://` or `https://`.
- `canDelete`: never for `default`.
- Load the GET beside the orchestrator profiles GET in `load()`; on failure the section still
  renders the built-in default row (`default`: jev, fallback mai-decision), as the orchestrator
  section does.

Files:
- public/roles.js
- test/decision-profiles-ui.test.mjs

## Context
- Pattern to copy: the orchestrator section's `profilesSection({...})` call in `public/roles.js`
  and the vm harness in `test/profiles-component-ui.test.mjs` (fake fetch, `__rolesProfilesTest`
  seam). Every user-controlled value goes through `esc()`.
- The JEV / MS Decision role card stays as it is (design: cards keep status; profiles live here).
- R2 shipped HTTP only: **no transport (http/mcp) field**.
- No Test button in this step.

## Classification and review
- Capabilities: ui. Complexity: moderate. Incorrect-result impact: moderate.
- Review: independent reviewer through Hermes; orchestrator review before merge.
- Base: main.

## Acceptance criteria
- [ ] `test/orchestrator-profiles-ui.test.mjs` and `test/profiles-component-ui.test.mjs` pass
      unchanged (the orchestrator section stays byte-identical to the fixture).
- [ ] New `test/decision-profiles-ui.test.mjs`:
  - renders rows from the GET, fallback as chips, endpoint or "default";
  - no Delete button on `default`; Delete on another profile POSTs `{ name, profile: null }` after
    confirm, and a 409 shows the error and project list in the status line;
  - Add posts `{ provider, fallback }` in select order with empty selects dropped, and `options`
    only when filled;
  - each client check shows its `.rp-field-error` and sends no POST;
  - a server 400 shows `errors` joined in the status line;
  - a GET failure still renders the built-in default row;
  - a user value containing `<script>` is escaped.
- [ ] `npm test` green; `node --check public/roles.js`; no file outside `Files:` changes.

## How to verify
```bash
node --check public/roles.js
node --test test/decision-profiles-ui.test.mjs test/profiles-component-ui.test.mjs test/orchestrator-profiles-ui.test.mjs test/roles-ui.test.mjs
npm test
git diff --stat main -- . ':!public/roles.js' ':!test/decision-profiles-ui.test.mjs'   # must print nothing
```

## Recovery
- Budget: maxAttempts 2.

## Constraints
- No server, API or schema change. No new dependency. Do not touch `data/*.json`.
