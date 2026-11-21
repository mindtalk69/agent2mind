# Review: P4b-ui — Tooling gallery

Type: review

## Goal
Independently review branch `agent/codex/p4b-ui-tooling-gallery` (commit `bc45fa9`, merged at `a8a2148`) against the P4b-ui brief. Report blocking findings, nonblocking suggestions, checks performed and unverified areas. Do not modify implementation files.

Base: `main` after P4b-core merge (`bd5d0d2`)
Head: `agent/codex/p4b-ui-tooling-gallery` (`bc45fa9`)
Implementer: codex / gpt-6.1-sol
Reviewer: agy / gemini-4-argon (different model family)

Files:
- public/index.html
- public/app.js
- public/catalog.js
- public/style.css
- public/icons/tools/
- src/server.mjs
- test/architecture-view.test.mjs

## What P4b-ui had to deliver
- Tools section in the Tooling tab built on `public/catalog.js` shared card component
- RTK visibly marked default and on for a fresh project
- Tri-state agent control per tool: on / off / inherit, rendered from resolved state
- `GET /api/tools` returning `listState` plus install evidence for the selected project
- `POST /api/tools/override` accepting `{project, agent, tool, enabled|null}` and persisting it (`null` = inherit)
- Validation: unknown tool, unknown agent, and non-boolean/non-null `enabled` rejected with 400
- No mutation exists only in `app.js`; control calls the route and re-renders from the server response

## How to verify
```bash
cd /home/orca/projects/.worktrees/providers-tooling-foundation
git diff bd5d0d2...bc45fa9
node --test test/architecture-view.test.mjs
```

## Specific questions
1. Are `GET /api/tools` and `POST /api/tools/override` inside the authenticated request section in `src/server.mjs`?
2. Does `POST /api/tools/override` strictly validate `tool` against `TOOL_CATALOG`, `agent` against known agents, and `enabled` as `boolean | null` before persisting?
3. When `enabled: null` (inherit) is saved, does it delete the override key so `resolveEffective` sees `undefined` rather than `null`?
4. Does the UI reuse `public/catalog.js` (`card`, `grid`, `icon` with letter-tile fallback) without forking card markup?
5. Was the out-of-scope `package-lock.json` removed before merge (`bc45fa9`)?

## Scope boundary
In scope: only the files listed above. Anything else in `bd5d0d2...bc45fa9` is a scope finding.

## Acceptance criteria for the review
- [ ] Findings labelled blocking/nonblocking with file and line
- [ ] Exact test command and real output included
- [ ] Unverified areas stated
- [ ] No implementation file modified

## Constraints
- Read-only: do not edit, commit or push anything

## Recorded review outcome (2026-11-21)
- **Reviewer:** `agy` (`gemini-4-argon`, independent session)
- **Outcome:** `accept` (0 blocking findings, 2 nonblocking observations)
- **Diff verified:** `git diff --stat bd5d0d2...bc45fa9` (`public/app.js` +69, `public/index.html` +4/-1, `public/style.css` +2, `src/server.mjs` +50/-1, `test/architecture-view.test.mjs` +69; generated `package-lock.json` dropped in `bc45fa9`)
- **Tests verified:** `node --check src/server.mjs` (ok); `node --test test/architecture-view.test.mjs` (38/38 pass)
- **Nonblocking notes:**
  - `n1`: `/api/tools` and `/api/tools/override` call `scanAll()` and `inspectTooling()` synchronously per request (acceptable for local single-operator toggles).
  - `n2`: `public/catalog.js` maps icon kinds against provider icons and falls back to letter tiles (`R`, `J`, `T`, `S`) for tool kinds (`terminal`, `search`, `gauge`, `book`).
