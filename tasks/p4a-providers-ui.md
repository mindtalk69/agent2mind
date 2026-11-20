# Task: P4a — Providers tab + start overview

Type: ui

## Goal
Add a Providers tab that renders each registered provider as a product card with its models, per-account key status and bound-agent count, plus a routing matrix. On the start view, show each agent's model, provider and token headroom without a click. Every action must go through an API route — the dashboard is a client, not the owner of logic.

Files:
- src/server.mjs
- public/index.html
- public/app.js
- public/catalog.js
- public/style.css
- public/icons/providers/
- test/architecture-view.test.mjs

## Classification and review
- Complexity: moderate-high; new routes plus a new tab.
- Incorrect-result impact: high — provider changes can rewrite agent configs.
- Review depth: high-impact, independent reviewer from a different family than codex.
- Base: `main` after P3 merge

## What already exists
- `ProviderRegistry` state: `providerState(strategy, scan)` returns providers, bindings, kinds, credential checks
- `provider-apply`: `plan()`, `apply()`, `verify()` (P3) — use these, do not re-implement
- Targets and per-account state come from the registry (P1/P2)
- Capacity/token data for the start view: `src/capacity.mjs` via the existing scan payload

## Scope
- In scope:
  - `GET /api/setup` returning providers, models, per-target credential status, bindings, capability matrix and drift/pending summary
  - `POST /api/providers/plan` and `/api/providers/apply` wrapping `provider-apply` (apply requires the existing token/permission behaviour)
  - a **Providers** tab: card grid, one card per provider (icon, label, kind, endpoint, key status per account, model count, bound agents), detail drawer with models and actions (test key, discover, plan, verify)
  - a **Routing** sub-view: agent × provider/model matrix with the current binding and native state
  - start overview: per-agent model, provider and token headroom above the fold
  - `public/catalog.js`: the shared card/grid/detail component both catalogs use
  - product icons in `public/icons/providers/*.svg` with a letter-tile fallback
- Out of scope - do NOT touch:
  - the Tooling gallery (P4b), providers/adapters/registry internals, docs

## Acceptance criteria
- [ ] No dashboard action exists only in `public/app.js`; every mutation has an API route
- [ ] Each provider card shows key status per account and bound-agent count
- [ ] The routing matrix shows each agent's current binding, including `native`
- [ ] The start view shows agent, model, provider and token headroom without a click
- [ ] A missing provider icon renders a letter tile, never a broken image
- [ ] `apply` is unreachable without the same permission the existing apply uses
- [ ] Existing tests and lint still pass

## How to verify
```bash
npm test
node --check src/server.mjs
# start the server on a free port and load the page; confirm the cards, the matrix and the start view
```

## Review evidence
- Actual test results: ...
- Known limitations to state: no remote targets in this phase; the tooling catalog is not part of this tab.
- Reviewers inspect the diff and surrounding context directly.

## Constraints
- No new dependencies; inline SVG only
- Match the existing dashboard style and its zero-build setup
- Do not edit generated docs
- If something is ambiguous, choose the simplest option and note it at the end
