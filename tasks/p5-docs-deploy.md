# Task: P5 — docs, idempotent migration test, and orca checkout alignment

Type: docs

## Goal
Update `README.md`, `GUIDE.md`, and `docs/HANDOFF.md` for the provider registry domain (`Target`, `Model`, `Binding`), pure adapter contract, `provider-apply`, the `Providers` and `Tooling` catalog tabs (`RTK` default on), capability freshness (`P1b`), reviewer gate (`P3b`), evidence shortlist (`P3c`), pluggable assessor + MAI Decision 1.1 (`P10a`/`P10b`), and the start-overview geography map (`P9a`/`P9b`). Add `test/migration.test.mjs` proving legacy binding migration and registry re-runs are idempotent without duplicating bindings.

Files:
- README.md
- GUIDE.md
- docs/HANDOFF.md
- test/migration.test.mjs

## Classification and review
- Complexity: bounded documentation + migration regression test.
- Incorrect-result impact: routine.
- Base: `main` after P9b merge

## Scope
- In scope:
  - `test/migration.test.mjs`:
    - Verify `migrateStrategyBindings` / `loadProviders` / `resolveBinding` / `plan` across repeated runs:
      - Migrating a legacy `strategy.agents` array (with `provider`, `providerFallback`, `providerModels`) to the default target multiple times produces identical bindings and never duplicates `(agent, target)` entries.
      - Re-running migration when explicit bindings already exist preserves explicit bindings (`native` or `provider`) and does not overwrite or duplicate them.
      - Both checkouts / target resolutions report consistent schema and version behavior.
  - `README.md` & `GUIDE.md`:
    - Document first-class registry records (`Target`, `Model`, `Credential`, `Binding` keyed by `(agent, target)`), pure `adapter.render()` + `src/provider-apply.mjs` (`plan`, `apply`, `verify`, drift hash, `0600` backups, pending unowned targets).
    - Document the **Providers** tab (product cards, per-account key status, routing matrix, detail drawer) and the **Tooling** gallery (shared `public/catalog.js` cards, `RTK` on by default, `jCodeMunch`, `TokenEconomizer`, `Skills`, tri-state `on / off / inherit` agent override via `/api/tools/override`).
    - Document the start overview (agent model, provider, token headroom, and inline SVG geography map with background cache and explicit unknown/stale state).
    - Document lane freshness (`verifiedAt`, 14-day window, `node src/cli.mjs lane <project> --lane <name> [--reverify]`), high-impact independent reviewer gate (`review:<taskId>`, `node src/cli.mjs workplan task-review`), `modelgrepRanking` shortlist ordering, and pluggable assessor (`src/assessor.mjs`, `src/mai-decision.mjs`, `docs/assessor-comparison.md`).
  - `docs/HANDOFF.md`:
    - Add a dated 2026-11-21 top entry summarizing the landed `providers-tooling-foundation` stack (`P1`–`P10b`, `P9a`, `P9b`, `P5`), the 5 retro reviews, the `main` merge (`b5c0ce6`), test verification counts, and current `orca` checkout state.

## Acceptance criteria
- [ ] `README.md` and `GUIDE.md` describe targets, the Providers and Tooling tabs, catalog defaults (`RTK` default on), start overview + geo map, lane freshness, reviewer gate, and assessor seam
- [ ] `test/migration.test.mjs` proves migration re-runs without duplicating bindings and preserves explicit bindings
- [ ] `docs/HANDOFF.md` records the 2026-11-21 state and verification results
- [ ] Existing tests pass

## How to verify
```bash
node --test test/migration.test.mjs
npm test
```

## Constraints
- Do not hand-edit marker-delimited generated blocks (`<!-- agent2mind:orchestrator:start -->` or `<!-- agent2mind:lanes:start -->`).
- Do not commit `package-lock.json`.
