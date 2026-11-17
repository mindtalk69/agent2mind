# Task: Show capability evidence in the map's Details drawer and a drift marker on worker cards

## Goal
When a project is selected on the orchestration map, selecting a worker shows that worker's
capability evidence from agent2mind's registry in the Details drawer: configured vs observed
model, availability, evidence freshness and tested outcomes as separate facts, missing tools,
limitations and the user's note. A worker card shows a small marker only when its configured and
observed models differ. Nothing may imply "verified".

## Context
- Data: `GET /api/capabilities/profiles` returns `{ ok, enabled, status, snapshot }`;
  `snapshot.workers[]` has `{ project, worker, key, modelMatch, description }` where
  `description = { configuredModel, observedModel, modelMatch, availability, evidenceFreshness,
  suitability: { testedOutcomes, missingTools[], unknownTools[] }, limitations[], userNote }`.
  Producer: `src/capability-registry.mjs` (read only, do not change).
- The current project is `archProject()` in `public/app.js` (null in the Fleet overview).
- Pattern for a classic browser script that publishes a global and is testable in node:
  `public/agent-identity.js` / `public/agent-character.js` (IIFE, `globalThis.X = {...}`).
- Drawer: `archInspectorAgent(card, model)` (public/app.js ~2721). Card: `archAgentCard` (~1829).
  Escaping helper in app.js: `esc`.
- Acceptance test, already written: `test/capability-view.test.mjs`. Read it first.

## Scope
- In scope:
  - New `public/capability-view.js` publishing `globalThis.A2M_CAPABILITY = { workerFor(snapshot,
    project, agentId), inspectorHtml(profile, esc, { version, needsProject }), markerFor(profile, esc) }`,
    pure (no DOM, no fetch). Every string through the passed `esc`; at most 4 limitations;
    observed model empty -> "not observed"; no profile -> `data-capability="none"` block, with
    "Pick a project …" text when `needsProject`.
  - `public/index.html`: `<script src="/capability-view.js" defer></script>` before app.js.
  - `public/app.js`: fetch `/api/capabilities/profiles` at most once per 60 s (also on an
    explicit refresh), keep the last good body; in `archInspectorAgent` add the block via
    `A2M_CAPABILITY.inspectorHtml(...)` (project from `archProject()`, `needsProject` when none);
    in `archAgentCard` add `A2M_CAPABILITY.markerFor(...)` next to the existing card header badge.
    A failed fetch must not break the map: show the empty state.
  - `public/style.css`: compact styles for the block and marker using existing CSS variables, so
    every theme preset (dark/light/system and the 5 palettes) still works.
- Out of scope — do NOT touch: `src/`, `test/` (run only), `docs/`, `data/`, other `public/` files.

## Acceptance criteria
- [ ] `node --test test/capability-view.test.mjs` passes (7/7).
- [ ] `node --test` passes in full.
- [ ] No "verified" wording, no single combined badge.

## How to verify
```bash
node --test test/capability-view.test.mjs
node --test
```

## Constraints
- No new dependencies. Match existing code style; no unrelated refactors or reformatting.
- If something is ambiguous, choose the simplest option and say so at the end of your output.

<!-- Orchestrator only: agent=agy branch=agent/agy/capability-drawer base=main -->
