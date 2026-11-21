# Task: Validate the worker choice in Projects with Hermes's checks and JEV

## Goal
In the dashboard's Projects tab, when the user picks an agent (and optionally a model override)
for the checked projects, show right away whether that lane would work: one row per project with
the verdict (ok / warn / block), the blockers, the checks that are not passing, and the naming
hint. A "Check with JEV" button asks JEV with the real values. Assigning over a block asks for
confirmation. Nothing may say "verified".

## Context
- Endpoint (exists, read-only): `GET /api/capabilities/validate-assignment?projects=a,b&agent=&model=`
  returns `{ ok, snapshot, agent, model, note, results: [{ project, verdict, blockers[], checks:
  [{id,status,detail}], hints[], untested[] }], jev? }`. `&jev=1` (one project only) adds
  `jev: { ok, verdict, probability, confidence } | { ok:false, error }`.
- Existing UI: `#assign-agent` select, `#assign-model` input, `#assign-selected` button in
  `public/index.html` (~line 300) and their handlers in `public/app.js` (`updateProjectTools` ~1303,
  the assign click handler ~8854). Checked projects come from `projectChecked()`.
- Pattern for a testable classic script: `public/capability-view.js` (IIFE publishing a global, pure,
  every string through a passed `esc`). Escaping helper in app.js: `esc`.
- Acceptance test, already written: `test/assign-validation.test.mjs`. Read it first.

## Scope
- New `public/assign-validation.js` publishing `globalThis.A2M_ASSIGN = { url({projects, agent,
  model, jev}), render(body, esc), worst(body) }` — pure, no DOM, no fetch.
- `public/index.html`: load it before app.js; add an `<div id="assign-validation" aria-live="polite">`
  under the assign fields and a `<button data-assign-jev-check>` "Check with JEV" (enabled only when
  exactly one project is checked).
- `public/app.js`: on change of `#assign-agent`, `#assign-model` (debounced ~400 ms) or the project
  checkboxes, fetch `A2M_ASSIGN.url(...)` and put `A2M_ASSIGN.render(...)` into `#assign-validation`;
  ignore stale responses (only the latest request renders); the JEV button fetches with `jev: true`.
  In the assign click handler, if the latest verdict is `block`, `confirm()` before posting.
- `public/style.css`: compact styles for the rows using existing CSS variables (all theme presets).
- Out of scope — do NOT touch: `src/`, `test/`, `docs/`, `data/`, other `public/` files.

## Acceptance criteria
- [ ] `node --test test/assign-validation.test.mjs` passes.
- [ ] `node --test` passes in full.

## How to verify
```bash
node --test test/assign-validation.test.mjs
node --test
```

## Constraints
- No new dependencies; no unrelated refactors. If something is ambiguous, choose the simplest option
  and say so at the end of your output.

<!-- Orchestrator only: agent=muse branch=agent/muse/assign-validation base=main -->
