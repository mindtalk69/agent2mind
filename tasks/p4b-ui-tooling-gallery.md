# Task: P4b-ui — Tooling gallery

Type: ui

## Goal
Render the Tooling tab as a gallery built on the shared `public/catalog.js` card component: one card per catalog tool, its effective state for the selected project, RTK marked as the default, and a tri-state agent override that writes through an API route.

Files:
- public/index.html
- public/app.js
- public/catalog.js
- public/style.css
- public/icons/tools/
- src/server.mjs
- test/architecture-view.test.mjs

## Classification and review
- Complexity: moderate; UI plus two small routes.
- Incorrect-result impact: high — an override bug silently enables or disables tools.
- Review depth: high-impact; independent reviewer from a different family than codex.
- Base: `main` after P4b-core merge

## Inputs
- `src/tool-catalog.mjs`: `TOOL_CATALOG`, `resolveEffective`, `listState`
- existing project tooling state in the scan/state payload (`inspectTooling` results)
- `public/catalog.js`: `card`, `grid`, `detail`, `icon` — reuse, do not fork

## Scope
- In scope:
  - a **Tools** section in the Tooling tab: card per catalog entry with icon (letter-tile fallback), label, kind, scope badge, install state, and whether it is the catalog default
  - RTK visibly marked **default** and **on** for a fresh project
  - a tri-state agent control per tool: **on / off / inherit**, rendered from the resolved state
  - `GET /api/tools` returning `listState` plus each tool's install evidence for the selected project
  - `POST /api/tools/override` accepting `{project, agent, tool, enabled|null}` and persisting it; `null` means inherit
  - validation: unknown tool, unknown agent and a non-boolean/non-null value are rejected
  - no mutation exists only in `app.js`; the control calls the route and re-renders from the response
- Out of scope - do NOT touch:
  - tool installation/apply, provider code, docs, Herdr/T3

## Acceptance criteria
- [ ] RTK renders as default and on for a fresh project
- [ ] an agent-level `off` displays as off and beats a project `on` in the rendered state
- [ ] `inherit` renders differently from explicit `on` and `off`
- [ ] the toggle writes through `POST /api/tools/override` and re-renders from the server response
- [ ] unknown tool/agent and invalid values return 400 with a clear error
- [ ] a missing tool icon falls back to a letter tile
- [ ] Existing tests and lint still pass

## Note on scope
The plan's file list omitted `src/server.mjs`, but its acceptance requires an API route for the override. Adding that route is in scope for this task and `src/server.mjs` is listed above accordingly.

## How to verify
```bash
npm test
node --check src/server.mjs
# load the dashboard, open Tooling, toggle a tool, reload and confirm persistence
```

## Review evidence
- Actual test results: ...
- Known limitations to state: installation/apply is not part of this task.
- Reviewers inspect the diff and surrounding context directly.

## Constraints
- No new dependencies; inline SVG only
- Reuse `public/catalog.js`; do not fork the card markup
- Match the existing dashboard style and zero-build setup
- If something is ambiguous, choose the simplest option and note it at the end
