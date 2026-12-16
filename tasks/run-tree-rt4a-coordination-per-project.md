# Task RT4a: Run Tree shows nothing because one project floods the shared coordination window

Type: core fix (server read path). Lane: core. Impact: moderate (read-only display data, no dispatch).

## Problem (reproduced 2026-12-16 from the on-disk log)
`collectCoordinationEntry()` in `src/server.mjs` (~line 368) does `readCoordination({ limit: 1000 })` and derives
the fleet summary AND every per-project summary (`deriveCoordination(read.events, { project })`) from those
1000 events only. Right now all 1000 are project `open-agent2mind` (one task, `tokens-css`, a JEV-check retry
loop, ~125 repeats of each of 8 event types in 13 minutes). For project `agent2mind` the window holds 0 events,
so `LIVE.coordinationFor(store, { project })` returns 0 handoffs and the Run Tree says "No objective recorded".
`readCoordination` already accepts `project`; it is only not used per project.

## Requirements
1. Build each project's summary from that project's own events: `readCoordination({ project, limit })` per
   project, so one noisy project cannot evict another's history. Keep the fleet summary behaviour (last 1000
   overall) unchanged unless a test shows it must change. Cost control: one pass over the already-built index per
   project, no extra file parse; stay inside the existing `COORDINATION_TTL_MS` cache and signature check.
2. Which projects: the distinct `project` values present in the index (not only those in the last 1000). If the
   index does not expose them cheaply, add a small exported helper in `src/coordination.mjs` that lists them from
   the already-loaded index, with a test.
3. Events with no `project` keep their current behaviour (they pass every project filter today; do not change that).
4. No change to event writing, to `deriveCoordination` semantics, to the Run Tree model or view.
5. If the live feed already carries plan records the view could use (search `src/live-state.mjs` and
   `src/plan.mjs`), say so in the report with file and line; do NOT wire plans in this task.

## Files
`src/server.mjs`, `src/coordination.mjs` (only a list-projects helper if needed), a new or existing test under `test/`
(find the one that covers `collectCoordinationEntry` or `deriveCoordination`), `tasks/reports/run-tree-rt4a.md`.

## Acceptance
- A test builds an event log where 1200 recent events belong to project A and 5 older events (one objective) belong
  to project B: the B summary has its handoff and objective, A's is unchanged, fleet is unchanged. This test must
  FAIL on current main.
- Existing coordination/server tests unchanged and green.
- Report states the measured cost (time of `collectCoordinationEntry` on the real 1.5 GB log index before/after,
  run read-only) and the plan-records finding.

## How to verify
`node --check src/server.mjs && node --test <the test file(s)> && bash -lc 'npm test'`
