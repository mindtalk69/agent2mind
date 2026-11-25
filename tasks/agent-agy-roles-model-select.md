# Task R1: Roles tab — working Save/Restore and provider-scoped model select

Type: ui
Plan: roles-provider-selection / revision 1; task R1.
Base: current main HEAD (record your exact base before editing).

## Goal
In `public/roles.js`: (1) the Save and Restore buttons in the Settings → AI Models & Agent Roles tab do nothing — the DOMContentLoaded callback declares `const save = document.getElementById('roles-save')` and `const restore = document.getElementById('roles-restore')`, shadowing the module's `save()`/`restore()` functions, then passes the button ELEMENT to addEventListener as the listener (it has no handleEvent, so clicks throw). Fix by renaming the element locals (e.g. `saveBtn`/`restoreBtn`) so the real functions are bound. (2) Each role card's Model field is free text. Render a `<select data-f="model">` populated from the currently selected provider's models when the provider entry in `state.providers` has a non-empty `models` array; re-render options when the Provider select changes (listen on the card's provider select; keep `data-f` attributes and the `cfg()` contract exactly as-is: strings for provider/model). Fall back to the existing free-text input when the provider has no models — never invent model ids. Empty model string stays possible (server validates).

Files:
- public/roles.js
- test/roles-ui.test.mjs (new)

## Rules
- Read `public/roles.js`, `test/architecture-view.test.mjs` (vm DOM pattern), and `public/app.js` settings wiring before editing. Follow existing zero-build, design-token style. No new dependencies, no framework.
- Do NOT touch server files, other tabs, or src/*. The GET /api/roles payload gains `models` on provider rows in a parallel task; write the UI to use them when present, fallback when absent.
- Preserve unrelated coordinator changes; you work in an isolated worktree.

## Acceptance
- Save and Restore click handlers bind the functions; test proves calling them (e.g. dispatch click in a vm DOM or directly assert the bound listener is a function, not the element).
- Provider with models → model select lists them, selected value follows cfg; provider without models → text input remains.
- cfg() unchanged for save/apply payloads.
- Test renders roles.js in a node:vm sandbox with a stubbed fetch/api; no real network.

## How to verify
```bash
PATH=/usr/bin:/bin node --test test/roles-ui.test.mjs
PATH=/usr/bin:/bin node --test test/architecture-view.test.mjs
git diff --check
PATH=/usr/bin:/bin npm test
```
Record actual counts. Known pre-existing: test/architecture-view.test.mjs:432 can hit a 60s timeout under load — it reproduces at the base commit; do not delete, skip or weaken it; report if it reproduces.

## Delivery
Work only in your assigned worktree. No push, no merge, no service restart, no live role changes. Report changed files, test outputs, diff reference and questions. No autonomous retry (budget 0); return blockers to the lead.
Placement: this machine (local), this project's current execution host.
