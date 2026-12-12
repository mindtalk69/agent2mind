# Task: the live dashboard store knows every coordination event type (PRD T6b, UI part)

Type: ui · Impact: moderate · PRD: docs/prd/2026-11-27-autonomous-loop.md T6b

## Problem
`src/coordination.mjs` exports `COORDINATION_EVENT_TYPES`. The server emits `worker.done` (from
`src/assessment.mjs`, about line 2378) and other types. The browser copy in `public/live-store.js`
(`COORDINATION_TYPES`, line 49) is a hand-kept subset that lacks `worker.done` and others, and
`coordinationEffectsFor` (line 368) has no effect for `worker.done`. The live board therefore misses
"worker finished" moments and can mis-classify those events.

## Change (public/live-store.js only)
- `COORDINATION_TYPES` contains every type in `COORDINATION_EVENT_TYPES`. Keep it a literal list:
  the browser file cannot import server modules. The test below keeps the two in step.
- `coordinationEffectsFor`: a `worker.done` event with an `agent` returns the same `return` effect
  shape as `result.reported`, with the default label `'worker done'`.
- Change nothing else. Do not change the exported names (line 961).

Files: public/live-store.js, test/live-store-coordination-types.test.mjs

## Tests (`test/live-store-coordination-types.test.mjs`)
Load the store the way `test/live-store.test.mjs` does (`import '../public/live-store.js'`).
- Every member of `COORDINATION_EVENT_TYPES` (imported from `src/coordination.mjs`) is in the store's
  `COORDINATION_TYPES`.
- Applying a `worker.done` event with an agent yields one `return` effect naming that agent and
  task. Without an agent, it yields no effect.
- A duplicate event id is still ignored.

## How to verify
```bash
node --check public/live-store.js && node --test test/live-store-coordination-types.test.mjs test/live-store.test.mjs test/coordination.test.mjs && npm test
```
