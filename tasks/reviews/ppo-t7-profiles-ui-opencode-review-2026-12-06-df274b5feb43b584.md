# Review: ppo-t7-profiles-ui — opencode review (2026-12-06)

- task: ppo-t7-profiles-ui (PPO T7: Settings orchestrator profiles UI, project owner selector and badge)
- reviewer: opencode/opencode-go/glm-5.3-flash
- base: 0bddc0f5f5d3ab5e2a6e3fac0b3baf38a354ee2d
- head: 1c21fee0259ec6dbc7feaf47bd3cd4cef4f69f0a
- diff: `git diff 0bddc0f5f5d3ab5e2a6e3fac0b3baf38a354ee2d 1c21fee0259ec6dbc7feaf47bd3cd4cef4f69f0a` — exactly the three task files (`public/roles.js` +186, `public/app.js` +76, `test/orchestrator-profiles-ui.test.mjs` +314). No `src/`, `index.html` or other public-file changes; scope respected.

## Summary

The implementation matches the brief closely. `public/roles.js` adds an "Orchestrator
profiles" section below the role cards (table, add/edit form, delete with `confirm()`,
status line with `role="status"`), loaded in the same `load()` path as `/api/roles` and
submitted to the T3 endpoints. `public/app.js` adds a pure `projectOwnerCell()` rendered
after the project name, a cached `refreshOrchestratorProfiles()` loader (30s throttle,
hide-on-failure), a delegated `change` handler that POSTs
`/api/projects/<name>/orchestrator` and restores the previous value on error, and a
forced reload when the Projects tab opens. The test file follows the existing vm +
minimal-DOM pattern with 11 tests covering the table, add/400/409 flows, escape, the
owner select/badge/pending logic, and hide-on-null profiles.

## Checks performed

- `node --check public/roles.js && node --check public/app.js` — pass.
- `node --test test/orchestrator-profiles-ui.test.mjs test/roles-ui.test.mjs` — 52 tests, 0 fail.
- `node --test test/orchestrator-profiles-ui.test.mjs` — 11 tests, 0 fail.
- `npm test` — 2298 tests, 0 fail.
- Server contract cross-check against `src/server.mjs:828-888` (`GET/POST
  /api/roles/orchestrator-profiles`, `POST /api/projects/<name>/orchestrator`): request
  bodies, error shapes (`errors[]` on 400, `error` + `projects` on 409, 404 unknown
  project) all match what the UI code handles.
- Escaping audit: every server- or user-controlled value in new HTML goes through
  `esc()` (roles.js) or the local `q()` helper (app.js: names, option values, attribute
  values, `aria-label`); status text uses `textContent`; covered by the `<img src=x>`
  and `a<b` tests.
- Event-delegation audit: the new roles.js `click`/`submit` handlers key off
  `data-profile-*` / `#profile-form`, deliberately avoiding the role-card
  `data-act`/`data-for` names; app.js `change` handler only matches
  `[data-project-owner]`. No cross-tab interference found.
- Pending-state logic: `norm()` treats `null`/`undefined`/`''` as equal on both sides;
  verified by the parameterized test over four none/none combinations.
- Precedent check: raw `fetch()` without an auth wrapper is the established app.js
  pattern (`/api/notices`, `/api/service`, `/api/providers`, …), so the new raw fetches
  are consistent.
- CSS dependency check: `.sr-only`, `--input-bg/--input-color`, `--error/--success`,
  `--text-muted`, `--control-bg` all exist in `public/style.css`.

## Unverified areas

- Real-browser rendering and interaction (no browser in scope): select layout inside
  the project-name cell, tooltip visibility, and the visual pending treatment (see S1).
- End-to-end flow against the live server (unit tests stub `fetch`; the endpoints
  themselves are covered by the T3 route tests, not re-run here).
- The `data-prev-value` restore path under a rapid second change before re-render
  (analyzed, see N1; not exercised by a test).

## Findings

### S1 — `.pending` class on the owner select and badge has no matching CSS rule (should-fix)

`public/app.js:1919` adds `class="pending"` to the owner `<select>` and
`public/app.js:1921` to the `.owner-badge` tag, but `public/style.css` defines only
`.agent-source.pending{color:var(--amber)}` (line 2821). No rule matches
`select.pending` or `.tag.owner-badge.pending`, so the "existing pending styling" the
brief asked for is effectively a no-op for these elements: a pending owner looks
identical to a saved one unless the user hovers for the `title` tooltip. The task
constraints put `style.css` out of scope, so this needs a follow-up rule there
(e.g. `.project-name select.pending, .owner-badge.pending{color:var(--amber)}`) rather
than a re-do of this diff.

### N1 — `data-prev-value` can be stale if a second change lands before the re-render (note)

`public/app.js:1963` reads the restore value from `data-prev-value`, which is the
strategy value captured at render time. If the user changes the select again while the
first POST is still in flight (the row is not re-rendered until the success handler
runs), the second event's `prev` is one change behind; a failure on the second POST
would then restore the pre-first-change value instead of the immediately previous one.
Benign (the next successful POST or render corrects it), but worth knowing.

### N2 — Edit on the synthesized `default` row is a silent no-op when `profiles.profiles` lacks the key (note)

`public/roles.js:305` guards `profileEditName` with `Object.hasOwn(map, editName)`. In
production the GET always synthesizes the `default` entry (`src/server.mjs:830`), but
if the profiles GET fails and `profilesState` stays at `{ profiles: {} , …}`, the
section still renders a `default` row whose Edit button silently does nothing — no
form opens and no status message explains why. A fallback status message would make
the edge case self-explanatory.

## Verdict

Accept. All four acceptance criteria hold: profiles table/add/edit/delete with error
display (400 `errors[]` and 409 `error` + `projects` reach the status line), owner
select posts and shows the fleet badge with the pending marker, all interpolated values
are escaped, and `npm test` is green (2298 pass / 0 fail). The one should-fix (S1) is a
missing CSS rule in a file the task was told not to touch; it does not affect behavior
or data written through the validated endpoints.
