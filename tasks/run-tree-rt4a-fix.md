# Fix 1: RT4a per-project coordination windows, cost blocker from the agy review

Base: branch `agent/codex/run-tree-rt4a-coordination-per-project` (head `537fcd1`). Same worker. The correctness and tests already pass; only the refresh cost blocks the merge.
Review: tasks/reviews/run-tree-rt4a-agy-review-2026-12-16.verdict.json (B1 blocking, N1 note).

## B1: warm refresh is 1.7-2.6 s on the 1.5 GB log, on every 1 s poll
agy measured: 18 `readCoordination({ project })` calls cost 1.15-2.06 s because each call re-scans the whole index
(even a ~200-event project costs 31-37 ms); lowering the limit does not help (limit 200: 949 ms, 1000: 1067 ms).
`coordinationSignature()` changes on every append (a noisy project appends ~1.2 events/s) and `collectDispatchLive()`
polls every 1000 ms, so every poll bypasses the 30 s cache.

### Required change (operator chose this option)
1. **One pass, not 18.** Add one function in `src/coordination.mjs` (e.g. `readCoordinationByProject({ limit })`) that walks
   the already-loaded indexes ONCE, buckets entries by project, applies the same filters and ordering as `readCoordination`
   (dedupe by entry.id across shared and file, projectless events still count for every project, latest `limit` per
   project), and reads payloads only for the selected entries. Results must equal the per-project `readCoordination` output;
   prove it with a test that compares the two on a mixed fixture.
2. **Throttle the per-project part.** In `collectCoordinationEntry()` keep the fleet summary behaviour as it is today
   (recomputed on a signature change or the 30 s TTL). Reuse the previous per-project summaries until a separate
   per-project TTL (default 10 s, env `A2M_COORDINATION_PROJECT_TTL_MS`) expires, even if the signature changed. A project
   seen for the first time may be added at the next per-project refresh. Document the staleness bound (<= 10 s) in a comment.
3. **N1:** fold project discovery into the single pass (or make `listCoordinationProjects` skip entries without an id and
   pass real warnings) so it cannot disagree with `readCoordination`.

### Acceptance
- All existing RT4a tests stay green and still fail on main.
- New tests: (a) single-pass output equals per-project `readCoordination` for every project on a mixed fixture (incl.
  projectless events and shared/file overlap); (b) a refresh with N projects scans the index once, shown by a counter or
  spy, not by timing; (c) within the per-project TTL a signature change refreshes the fleet but not the project summaries,
  and after the TTL it does.
- Report: warm-index timings on the real log, read-only copies as in the first report, >= 5 runs, median and worst, for
  (i) a signature-change refresh inside the per-project TTL (fleet only), (ii) a refresh that also rebuilds the project
  summaries. Target: (i) not above today's baseline, (ii) <= 700 ms median. If a target is missed, say so with numbers;
  do not tune the benchmark.
- Files: `src/coordination.mjs`, `src/server.mjs`, `test/coordination-index.test.mjs`, `test/coordination-live-cache.test.mjs`,
  `tasks/reports/run-tree-rt4a.md`. No change to event writing, `deriveCoordination`, the Run Tree model or view.

## How to verify
`node --check src/server.mjs && node --check src/coordination.mjs && node --test test/coordination-index.test.mjs test/coordination.test.mjs test/coordination-live-cache.test.mjs && bash -lc 'npm test'`
