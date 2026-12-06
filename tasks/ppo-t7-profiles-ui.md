# Task: Settings UI for orchestrator profiles, plus a per-project owner selector and badge

Type: ui

## Goal
This is task T7 of the per-project orchestrator plan (`tasks/per-project-orchestrator.plan.md`). T3
(merged) added these endpoints in `src/server.mjs`:

- `GET /api/roles/orchestrator-profiles` returns
  `{ ok, profiles: { <name>: {agent, provider, model, fallback?, reasoningEffort?} }, default }`.
  `profiles` always includes the implicit `default`.
- `POST /api/roles/orchestrator-profiles` takes `{ name, profile }` to create or replace, or
  `{ name, profile: null }` to delete.
  - It returns `400 { ok:false, errors:[...] }` for an invalid profile, or
    `409 { ok:false, error, projects }` when the profile is in use.
  - The name must match `^[a-z0-9-]{1,32}$`. `default` cannot be deleted.
- `POST /api/projects/<name>/orchestrator` takes `{ profile: "<name>" | null }`, where `null`
  clears the owner. It returns `{ ok, project, profile, owner, applyRequired: true }` or
  `400 { errors }` / `404`.

Add the UI for these endpoints. Do not change any server code.

Files:
- public/roles.js
- public/app.js
- test/orchestrator-profiles-ui.test.mjs

## Scope
- In scope:
  1. **`public/roles.js`, profiles section.** Below the role cards, which `renderPanels` writes
     around line 585, render an "Orchestrator profiles" section:
     - Load it with `api('/api/roles/orchestrator-profiles')`, in the same load path as
       `api('/api/roles')` (around line 681).
     - Show a table: name, agent, provider, model, and a "default" tag on the default profile.
     - Give every row Edit and Delete buttons, except that `default` has no Delete.
     - Add an "Add profile" form with:
       - name (text);
       - agent (select: `claude`, `codex`, `agy`);
       - provider (select filled from the providers already loaded for the role cards);
       - model (text);
       - reasoning effort (optional select: blank, low, medium, high).
     - Submit with `POST /api/roles/orchestrator-profiles`. Show a 400's `errors` and a 409's
       `error` plus `projects` in the section's status line, with `role="status"`. On success,
       re-render from the response's `profiles`.
     - Delete asks `confirm()` first. `default` cannot be deleted.
     - Escape every value through the file's existing escaping helper.
     - The existing role save (`save()`, line 709) stays as it is. It already preserves profiles
       on the server.
  2. **`public/app.js`, project owner.** In `renderProjects` (line 1904), inside the project-name
     cell after the name:
     - Add a `<select data-project-owner="<name>">` with a blank "default owner" option plus every
       profile name. Load the profiles once with `fetch('/api/roles/orchestrator-profiles')` into
       `S.orchestratorProfiles`. Reload them when the Projects tab renders, and when the load
       fails, hide the select.
     - The selected value is `S.strategy.projects[name]?.policy?.orchestrator ?? ''`.
     - On change, POST `{ profile: value || null }` to `/api/projects/<name>/orchestrator`:
       - on ok, set `S.strategy.projects[name].policy.orchestrator` (creating `policy` if
         needed) and re-render;
       - on error, show the first error with the page's existing toast or notice helper and
         restore the previous value.
     - Add an owner badge, `<span class="tag owner-badge">`, that shows the saved owner,
       `p.fleet?.policy?.orchestrator`, when it is set.
     - When the strategy value differs from the saved fleet value (treat `null`/`undefined`/`''`
       as equal), add the existing `pending` styling and a title saying it is pending Apply.
  3. **`test/orchestrator-profiles-ui.test.mjs`.** Follow the vm and minimal-DOM pattern of
     `test/roles-ui.test.mjs`, with a stubbed `fetch`/`api`:
     - the profiles table renders `default` with no Delete button and a named profile with one;
     - Add posts the expected body, and a 400 shows its error text;
     - a 409 on delete shows the project names;
     - profile values containing `<` are escaped.

     For `app.js`, if booting it in vm is impractical, extract the owner cell into a pure,
     top-level function, `projectOwnerCell(p, strategyCfg, profiles)`, that returns HTML, and test
     that function by evaluating it from the source text. The test cases:
     - the select marks the strategy value;
     - the badge shows the fleet value;
     - the pending marker appears only when the two differ.
- Out of scope - do NOT touch: `src/` (server and validation), other public files, `index.html`
  (unless a style rule is strictly needed; if so, report it rather than editing), existing test
  assertions.

## Classification and review
- Required capabilities, tools, permissions and environment: ui; Node ≥20; no browser required for
  tests.
- Complexity and ambiguity: moderate. The server contract is fixed.
- Incorrect-result impact: moderate. The UI writes the role store and the strategy through validated
  endpoints. The server rejects invalid input, so a UI bug cannot write an invalid profile.
- Review depth: moderate. An independent reviewer is chosen by Hermes, plus an orchestrator line
  review.
- Base: main.

## Acceptance criteria
- [ ] The new test file passes. `test/roles-ui.test.mjs` is unchanged and green. `npm test` gives
      0 fail.
- [ ] No inline user-controlled HTML is left unescaped.
- [ ] With no profiles configured, the Settings page shows only the `default` row, and every project
      select shows "default owner".

## How to verify
```bash
node --check public/roles.js && node --check public/app.js
node --test test/orchestrator-profiles-ui.test.mjs test/roles-ui.test.mjs
npm test
```

## Review evidence
- Report the actual test counts. Reviewers inspect the diff and write
  `tasks/reviews/<name>.verdict.json`.

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies, frameworks or build steps. Match the existing vanilla-JS style.
