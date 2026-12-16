# RT4a — project coordination windows

`collectCoordinationEntry()` builds each project summary from its own latest 1,000 eligible events. Project discovery scans the metadata in both coordination indexes. The fleet still uses its latest 1,000 events overall. Events without a project remain eligible for every project window, and the signature and 30-second default TTL govern the complete snapshot.

## Read-only benchmark

The benchmark ran the `collectCoordinationEntry()` body from `main` and from this worktree in Node 22.23.3. Both used the same warm in-process indexes built from fixed, read-only copies of the real private log (1,504,660,594 bytes) and shared mirror (830,065,895 bytes). Seven refreshes per version alternated order with a fresh snapshot cache for each sample. The initial index load and HTTP handling were outside the timed samples. A separate pass counted bytes read during one warm-index refresh and timed 1,000 subsequent snapshot cache hits.

| Measurement | Before | After |
| --- | ---: | ---: |
| Warm-index refresh, median | 455.7 ms | 1,599.7 ms |
| Warm-index refresh, range | 409.2–525.1 ms | 1,565.2–1,647.4 ms |
| Payload bytes read per refresh | 3,371,809 | 22,838,956 |
| Snapshot cache hit, median | 15.9 µs | 14.4 µs |
| Project summaries | 2 | 18 |
| `agent2mind` handoffs | 2 | 55 |
| Fleet handoffs | 3 | 3 |

The extra synchronous work occurs on a signature change or TTL expiry. Project reads scan the existing index and parse the selected payload ranges. Cache hits read zero payload bytes in both versions.

## Verification

The HTTP regression fixture has 1,200 recent A events, five older B events in one handoff, and a recent event without a project. On `main` (`0121daad`), the fleet and A assertions passed and the project list contained only A. With the fix, B reports its handoff and objective and both project summaries include the projectless event. The index test confirms that project discovery reads zero payload bytes from warm indexes.

- `node --check src/server.mjs` and `node --check src/coordination.mjs` passed.
- `node --test test/coordination-index.test.mjs test/coordination.test.mjs test/coordination-live-cache.test.mjs` passed all 24 tests.
- `bash -lc 'npm test'` passed all 2,859 tests. The project declares no lint script.

## Plan records in the live feed

The live feed already carries a derived plan summary for fleet and project scope. `src/coordination.mjs:442` derives it from `plan.*` coordination events, and `src/coordination.mjs:659` includes it in the coordination summary. `src/live-state.mjs:68` preserves those summaries when stripping handoff event lists, and `src/live-state.mjs:670` and `src/live-state.mjs:849` carry coordination in snapshots and patches. The Run Tree model already accepts `coordination.plan` at `public/run-tree-model.js:89`. The app supplies an empty explicit `plans` array at `public/app.js:5542`.

The persistent plan records in `src/plan.mjs:1299` are available through the separate `/api/plans` route at `src/server.mjs:603`.
