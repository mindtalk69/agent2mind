# RT4a — project coordination windows

`collectCoordinationEntry()` builds each project summary from its own latest 1,000 eligible events. One traversal of each loaded index discovers valid projects and groups events. When both refreshes are due, the same traversal prepares the fleet window of 1,000 events overall. Windows share payload reads for selected records. Events without a project remain eligible for every project window.

The fleet refreshes on a log signature change or after its 30-second default TTL. The server reuses project summaries for up to 10 seconds by default, with an override in `A2M_COORDINATION_PROJECT_TTL_MS`. The first collection at or after expiry rebuilds the summaries and picks up newly seen projects.

## Read-only benchmark for the refresh cost fix

The benchmark ran the `collectCoordinationEntry()` body in Node 22.23.3 with warm indexes from fixed, mode-0400 copies of the real private log (1,509,352,085 bytes) and shared mirror (832,460,799 bytes). Each revision warmed its indexes once. Seven pairs of samples simulated a signature change 1 second after the preceding project refresh and another at 10 seconds. A controlled clock and a revision suffix on the real stat signature selected the cache paths while the copies stayed fixed. The timings cover synchronous collection and exclude cold indexing, append ingestion, and HTTP/SSE handling.

| Revision | Inside project TTL median | Inside project TTL worst | At project TTL median | At project TTL worst |
| --- | ---: | ---: | ---: | ---: |
| `main` (`14abd0e`, 2 project summaries) | 468.1 ms | 513.1 ms | 447.4 ms | 689.4 ms |
| Original RT4a (`537fcd1`, 18 project summaries) | 1,525.8 ms | 1,857.3 ms | 1,554.8 ms | 1,665.0 ms |
| RT4a fix (18 project summaries) | 396.9 ms | 484.9 ms | 930.1 ms | 1,119.9 ms |

The fleet-only path met the baseline target. The full refresh missed the 700 ms median target by 230.1 ms. It took 40% less time at the median than the original RT4a refresh on these copies.

## Original RT4a benchmark

The original benchmark ran the `collectCoordinationEntry()` body from `main` and the original RT4a change in Node 22.23.3. Both used the same warm in-process indexes built from fixed, read-only copies of the real private log (1,504,660,594 bytes) and shared mirror (830,065,895 bytes). Seven refreshes per version alternated order with a fresh snapshot cache for each sample. The initial index load and HTTP handling were outside the timed samples. A separate pass counted bytes read during one warm-index refresh and timed 1,000 subsequent snapshot cache hits.

| Measurement | Before | After |
| --- | ---: | ---: |
| Warm-index refresh, median | 455.7 ms | 1,599.7 ms |
| Warm-index refresh, range | 409.2–525.1 ms | 1,565.2–1,647.4 ms |
| Payload bytes read per refresh | 3,371,809 | 22,838,956 |
| Snapshot cache hit, median | 15.9 µs | 14.4 µs |
| Project summaries | 2 | 18 |
| `agent2mind` handoffs | 2 | 55 |
| Fleet handoffs | 3 | 3 |

## Verification

The HTTP regression fixture has 1,200 recent A events, five older B events in one handoff, and a recent event without a project. The fix preserves B's handoff and objective, and both project summaries include the projectless event. The iterator spy verifies one traversal per index for the fleet and both projects. A controlled-clock HTTP test verifies that a real append updates the fleet inside the project TTL, and that project summaries update at expiry while the fleet remains cached.

The mixed index fixture verifies exact equality with independent per-project reads across limits and filters. It covers shared and private overlap, duplicate IDs with changed scopes, projectless events, stable ties, malformed rows, and read warnings. Byte counters verify that project discovery reads no payloads and that the grouped reader reads each selected payload once.

- Both source files passed `node --check`. The three focused coordination files passed all 26 tests. `bash -lc 'npm test'` passed all 2,861 tests. The project declares no lint script.
- The original RT4a tests failed as expected on a temporary archive of `main` (`14abd0e`). The index test could not import `listCoordinationProjects`, and the HTTP test returned only A where it expected A and B.

## Plan records in the live feed

The live feed already carries a derived plan summary for fleet and project scope. `src/coordination.mjs:516` derives it from `plan.*` coordination events, and `src/coordination.mjs:809` includes it in the coordination summary. `src/live-state.mjs:68` preserves those summaries when stripping handoff event lists, and `src/live-state.mjs:670` and `src/live-state.mjs:849` carry coordination in snapshots and patches. The Run Tree model already accepts `coordination.plan` at `public/run-tree-model.js:89`. The app supplies an empty explicit `plans` array at `public/app.js:5542`.

The persistent plan records in `src/plan.mjs:1299` are available through the separate `/api/plans` route at `src/server.mjs:606`.
