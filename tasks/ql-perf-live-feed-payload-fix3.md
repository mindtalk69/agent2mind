# Task: stall fix 7 — fix 3: signature memo actually hits, narrower key match, measured on the committed head

Type: core

## Goal
Branch `agent/goose/ql-perf-live-feed-payload-fix2` (base 31275db). Reviews: opencode accept, pi
reject. Both found that the report's head run used `git archive HEAD` **before** the fix was
committed, so it measured the old code.

The orchestrator measured the committed fix2 head as a review check, with the same script and
setup (10 min, dispatch and orca subscribers, read-only journal copy):

| Run | Dispatch patches | Dispatch mean / p95 bytes | Orca patches | Orca mean bytes | Total sent | CPU | RSS end |
|---|---:|---:|---:|---:|---:|---:|---:|
| base `bc4d2a8` | 288 | 499,592 / 1,273,031 | 112 | 1,266,236 | 272.4 MiB | 20.0 % | 467 MB |
| fix2 head (committed) | 137 | 172,339 / 1,226,633 | 19 | 1,226,616 | 44.7 MiB | 10.0 % | 366 MB |

## Change
1. **N3 (opencode), `src/server.mjs` `collectCoordinationWithClaude`:**
   - The function returns `{ ...collectCoordinationLive(), claude: CLAUDE.summary() }`. That is a
     new object on every poll, so the `coordinationSignatures` WeakMap in `live-state.mjs` never
     hits, and the whole ~1.2 MB tree is serialized again on every poll, for each feed.
   - Memoize the combined object: return the **same object** while
     `collectCoordinationLive()` returns the same reference **and** `JSON.stringify(CLAUDE.summary())`
     is unchanged. The summary is small.
   - Add a test proving that two polls with unchanged inputs return the identical reference. Use
     an exported helper or a small pure function, so the test needs no server.
2. **N1 (opencode), `src/live-state.mjs`:** narrow the signature's key filter to
   `key === 'generatedAt' || key === 'ageMs' || /AgeMs$/.test(key)`, so a future key such as
   `storageMs` is not ignored. Add a test case for that.
3. **Report `tasks/reports/ql-perf-live-feed-payload.md`:**
   - **Commit the code first.** Then run `git archive HEAD` and check that the archive contains
     the change:
     ```bash
     grep -q "AgeMs" $S/fix/src/live-state.mjs && grep -q '<your memo marker>' $S/fix/src/server.mjs
     ```
     Put that check's output in the report.
   - Run the provided script (copy it from `tasks/ql-perf-live-feed-payload-fix2.md`) for `base`
     (`bc4d2a8`) and for the committed head. The read-only copy of `~/.config/agent2mind` is
     authorized as before.
   - Paste the raw output, and include the orchestrator's fix2 row above for comparison.
   - Note that each coordination send is still the full ~1.2 MB payload. The fix reduces how often
     it is sent, not how big it is (opencode N2).
   - If the report needs to change after the measurement, commit it in a second commit. Never
     change code after measuring.

Files: src/live-state.mjs, src/server.mjs, test/live-feed-payload.test.mjs, tasks/reports/ql-perf-live-feed-payload.md

## How to verify
```bash
node --check src/live-state.mjs && node --check src/server.mjs && node --test test/live-feed-payload.test.mjs test/live-state.test.mjs test/live-store.test.mjs && grep -q 'RESULT window=' tasks/reports/ql-perf-live-feed-payload.md && npm test
```
