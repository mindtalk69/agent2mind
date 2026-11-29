# Independent review — T3 event tick, round 2 (no lost wake-ups)

- **Reviewer:** `dsh/deepseek-flash`
- **Task:** `t3-event-tick-fix`; brief `tasks/agent-codex-t3-event-tick-fix.md` (committed on `main` at `5e8c82e`)
- **Base:** `8303f60` (`agent/codex/t3-event-tick`, round 1)
- **Head:** `5326666` (`agent/codex/t3-event-tick-fix`, one commit)
- **Verdict:** **ACCEPT** — no blocking findings. One should-fix (S1) records a latent non-termination when a follow-up's repeated write bypasses `store.put`; two notes record the shared-store/AsyncLocalStorage attribution risk (N1) and the byte-equality coincidence (N2). The four round-1 should-fix/note probes are now tests that are red on `8303f60` and green on head.

Read-only review. Only the two report files were written; no implementation file was changed, no server was started on 7317/7417, and no external network was used. Probes ran in throw-away `/tmp` directories and were removed.

## Brief item verification

| Brief requirement | Result | Evidence |
|---|---|---|
| Any store change not written by our own tick leads to a tick within the debounce | **pass** | Start/end version snapshots (`src/assessment.mjs:1454`, `:1465`) and per-iteration `pendingStoreEvent` (`:1401`, `:1453`, `:1471`); B1 and B2/S1 regression tests (`test/assessment-supervisor-events.test.mjs:133`, `:154`) red on `8303f60`, green here. |
| Our own writes never cause an endless loop; a tick that leaves the store unchanged ends the chain | **pass for the known path; S1 latent** | `ownPutsOnly` (`src/assessment.mjs:1466-1467`) suppresses the second follow-up after a put-only change; the advisory review-gate `save` is a `store.put` (`:655` → `:271`). Termination test (`test/...:116`) is 2 ticks. Uncounted write paths are S1. |
| Store version at tick START and END; events after the tick compare against the END version | **pass** | `storeVersion = startVersion` (`:1455`), `storeVersion = endVersion` (`:1472`); watcher compares it at `:1425`. |
| `filename` null/undefined treated as a possible change | **pass** | `filename == null \|\| filename === name` (`:1415`), deduped by the version check at `:1425`; test `:178` covers both `null` and `undefined`. |
| Injected exec in `dispatchedWorktreeDirs`, falling back to `execAsync` | **pass** | `deps.exec` exposed at `:633`; call site `:1431` uses `a.deps?.exec ?? execAsync`; test `:231` asserts only the injected command runs. |
| Tests for B1, B2/S1, one-write-then-quiet, null filename; existing tests pass | **pass** | `node --test test/assessment-supervisor-events.test.mjs` = 13 tests, 13 pass. Red check: same test file against `8303f60` = 9 pass / 4 fail (exactly B1, B2/S1, null filename, injected exec). |
| `tick()` itself untouched | **pass** | `git diff 8303f60 5326666 -- src/assessment.mjs` changes `createAssessor` (one deps field), the private helpers, and the supervisor only; the assessor's `async tick` at `:1126` is unchanged. |

## Diff and scope

- `git diff --stat 8303f60 5326666` = **2 files, +150/−36**: `src/assessment.mjs` (+45/−19) and `test/assessment-supervisor-events.test.mjs` (+105/−17). Exactly the brief's `Files:` allowlist.
- Cumulative vs the round-1 base `c481399` (`git diff $(cat /srv/orca/briefs/agent2mind/codex-t3-event-tick.base) 5326666 -- src/assessment.mjs`) = `src/assessment.mjs` only, +143/−4. No file outside the brief.
- `git diff --check` clean; no `package.json`/lockfile change; no new dependency; no `src/server.mjs` change; no secret.
- Round-1 behavior is preserved: store-directory watch, per-worktree watch, 250 ms debounce, interval fallback, `stop()` closes every watcher, `status().watching`.

## Correctness analysis requested by the lead notes

### 1. Is the byte count exactly what `createAssessmentStore.put` appends?

Yes for the production store. `put` (`src/assessment.mjs:271`) calls `write` (`:261-266`), which appends
`JSON.stringify(job) + '\n'` with default UTF-8 and then `chmodSync(file, 0o600)`. The wrapper (`:1380-1384`)
counts `Buffer.byteLength(JSON.stringify(returnedJob)) + 1`, re-serializing the same object `write` returned.
Probe: a job containing `ü`, `漢`, `😀`, a newline, a tab and quotes appended **134 bytes**, counted **134 bytes**,
on two consecutive puts. `chmodSync` changes ctime, not size/mtime, and no path in `createAssessmentStore`
rewrites or compacts the assessments file: `put`, `submit`, `claim` and `claimCompletion` all append via `write`
(`:271`, `:273`, `:302`, `:314`); `writePolicy` rewrites a **different** file (`:332-333`). The equality is therefore
exact for plain appends, and a plain external append always adds bytes (`end − start > own bytes`), so it cannot be
hidden by an append.

If `put` ever wrote differently, the mismatch makes `ownPutsOnly` false and schedules an extra follow-up (safe)
rather than suppressing the change. The exception is a *systematic* mismatch (an uncounted per-iteration write),
which does not settle — S1 — or an external rewrite that nets to the same size — N2, not reachable today.

### 2. Would a simpler start==end rule meet the brief?

The brief's "a follow-up whose start and end versions are equal ends the chain" does **not** terminate for the
advisory review-gate re-save: `save` writes a `put` every tick while a job is `verifying`, so start ≠ end every
iteration. The byte count is what distinguishes "our own one write" from "an external change", and the brief
explicitly asks to check whether an empty tick writes and to make the rule terminate if it does. The added
complexity is therefore justified. It is contained in one helper and a few lines; the only simpler alternative
worth considering is a store-provided write sequence/line counter instead of re-serializing bytes, which would be
a store API change, not a supervisor simplification.

### 3. Termination for an always-writing tick

The known always-writes path is the advisory review gate (`src/assessment.mjs:1228` `save` → `:655` `store.put`).
Tick 1 writes and start ≠ end → one follow-up. The follow-up writes again, its growth equals the counted own bytes,
and `followUp && ownPutsOnly` is true → no third tick. The committed termination test (`test/...:116`) asserts
exactly 2 calls and passes; my probe of the same put-only shape also stopped at 2. The one-write-then-quiet test
(`:92`) similarly settles at 2. S1 is the untested variant where the repeated write is not a `put`.

### 4. Are the round-1 probes tests now?

Yes. Running the head test file against the round-1 source (`git archive 8303f60` in `/tmp`) gives **9 pass / 4 fail**;
the four failures are exactly the B1 test (`:133`), B2/S1 test (`:154`), null-filename test (`:178`) and injected-exec
test (`:231`). On head all 13 pass. The termination test (`:116`) was already green on round 1 (round 1 had a
coarser one-follow-up guard); it remains as the regression pin.

### 5. Null filename and injected exec

`watchFile` now accepts `filename == null` (`:1415`) and passes it to the store callback; the callback dedupes
by the file version (`:1425`), so a null-filename event with no file change is ignored and a changed file wakes.
The test covers `null` and `undefined` with a 9 ms/1 ms debounce boundary.

`createAssessor` now exposes `exec` in `deps` (`:633`), and `refreshWorktreeWatchers` uses
`a.deps?.exec ?? execAsync` (`:1431`). The test injects an `exec` that returns a fake porcelain record and asserts
the real `git` binary was never called; the worktree watcher is created. The fallback is preserved for assessors
without `deps.exec`.

## Findings

### S1 (should-fix) — termination relies on every repeated per-iteration write going through `store.put`

**File:** `src/assessment.mjs:1466` (equality), `:1383` (only `put` bytes counted), `:302`/`:314` (uncounted append paths)

`ownPutsOnly` compares the file growth with the bytes counted only from `store.put`. `store.submit`, `store.claim`
and `store.claimCompletion` also append to the same file via `write` (`:261-266`) but are not wrapped. If a
follow-up iteration's only store write is one of those (or any other direct append), `writes.bytes` stays `0`;
and if it mixes an uncounted append with a counted `put`, growth is still larger than the counted bytes. In both
shapes `ownPutsOnly` is false, `start != end` every iteration, and the `do/while` at `:1451-1474` never exits —
the supervisor busy-loops inside one `tick()` invocation.

Concrete scenario: the restart-crash injection at `:946` plus an injected short `config.leaseMs`. Each follow-up
iteration re-claims the still-`running` job (`store.claim`, an uncounted append) and re-runs the stage that calls
`save` (a counted `put`) before throwing `e.simulated`. Growth = claim bytes + put bytes, which always exceeds the
counted put bytes, so `ownPutsOnly` is false and the loop repeats without waiting for the interval. With
`config.leaseMs` at or below the iteration runtime the lease is expired each time. Reproduced with a fake tick that
alternates one `store.put` and one raw append: it ran **6/6** iterations with no settle (probe B). The current
default tick's repeatable write is the advisory-gate `put` (lease 5 min), so the brief's stated scenario
terminates; this is a latent termination invariant, not a current default failure. Count all appends (a store write
sequence or line counter), or cap the follow-up chain after a change the tick cannot account for.

### N1 (note) — patching a shared store object can attribute an in-process write to the tick

**File:** `src/assessment.mjs:1376-1387`; other user `src/server.mjs:418-423`

`tickWithStoreWrites` temporarily replaces `store.put` on the object shared with the supervisor's worker. The
worker's `parentPort` handler (`src/server.mjs:418-423`) also uses that object, but only `store.list()`, and runs
in its own async context, so today no write is misattributed and reads still work. The unsafe direction is a
`store.put` that runs inside the tick's AsyncLocalStorage context (e.g. a future in-worker submit handler or a
callback invoked from the tick): its bytes are added to `writes.bytes`, growth matches, `ownPutsOnly` is true, and
the follow-up is suppressed even though the content was not necessarily processed. Probe C: a background
`store.put` created inside the follow-up's async context landed in the file, was counted as own, and the chain
stopped at 2 ticks. No current code path does this; a scoped wrapper store or a store write-sequence counter
would remove the shared-object/ALS coupling.

### N2 (note) — byte equality can in principle hide an external rewrite

**File:** `src/assessment.mjs:1466-1467`

The rule treats an end-size minus start-size equal to the counted own bytes as "own writes only". A plain external
append cannot satisfy that (it strictly increases growth), but an external rewrite or truncation that nets to the
same size while the tick also writes could. `createAssessmentStore` is append-only today and there is no
compaction/rotation path for `assessments.jsonl`, so this is not reachable in the current code; it is a constraint
the heuristic silently depends on and worth a comment or a store sequence number if the store ever gains compaction.

## Checks performed

| Check | Command | Result |
|---|---|---|
| Scope / whitespace | `git diff --stat/--numstat/--name-status/--check 8303f60 5326666` | 2 files, +150/−36; exactly the brief's files; clean |
| Cumulative scope | `git diff $(cat /srv/orca/briefs/agent2mind/codex-t3-event-tick.base) 5326666 -- src/assessment.mjs` | only `src/assessment.mjs`, +143/−4 |
| Syntax | `node --check src/assessment.mjs && node --check test/assessment-supervisor-events.test.mjs` | pass |
| Brief test | `node --test test/assessment-supervisor-events.test.mjs` | **13 tests, 13 pass, 0 fail** (~0.28 s) |
| Assessment subset | `node --test test/assessment*.test.mjs` | **107 tests, 107 pass, 0 fail** (~4.7 s) |
| Full suite | `npm test` | **1409 tests, 1409 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo**, exit 0 (~19.1 s, Node v22.23.3) |
| Red check | `git archive 8303f60` + head test file in `/tmp`, `node --test` | **9 pass / 4 fail**; the 4 are B1, B2/S1, null filename, injected exec |
| Byte-count exactness | temp store, `put` a job with `ü`/`漢`/`😀`/newline/tab/quotes; compare size delta | **134 == 134** on two puts |
| Follow-up external append, late event | fake assessor + real store, external raw append during follow-up, no manual event | **3 ticks** (third sees the append) |
| Uncounted-write loop | fake tick: `store.put` + raw append each iteration | **6/6**, no settle (S1) |
| In-context writer | fake tick: `store.put` from a background task created inside the tick's async context | chain stopped at **2**, write landed and was hidden (N1) |
| Source inspection | `put`/`write` at `:261-271`, store write methods `:302`/`:314`, assessor `tick` at `:1126`, worker handler `src/server.mjs:418-423` | append-only store, only `put` wrapped for counting |

## Areas not verified

- The real `assessor.tick()` was not run end-to-end with a live JEV/network call or a real dispatch; the tests
  and probes use the brief's fake assessor. The advisory-gate `save` → `put` path was verified by reading it, not
  by driving a real verifying job through the gate.
- No real `fs.watch` run: the event path was exercised through the injected fake `watch`; the tests do create a
  real git worktree, but the watcher itself is fake. The null-filename case is therefore platform-simulated, not
  observed on a platform that reports null filenames.
- The S1 uncounted-write loop was reproduced with a synthetic tick; I did not find a default production path that
  repeats an uncounted write every iteration, so its reachability is reasoned, not observed.
- No live server/dashboard/worker thread was started; no concurrent multi-process append race was measured beyond
  the deterministic fake-watch orderings above.
- The `git worktree list` cost per project root was reviewed statically (grouped by root, 5 s timeout, failures
  swallowed), not measured with many roots.

## Karpathy rule 10 (AGENTS.md:50-55)

- *Think before coding:* the change is limited to the four requested behaviors; no speculative options beyond the
  existing `watch`/`debounceMs` test seams.
- *Simplicity first:* one helper plus a few watcher variables; the byte counter is the minimum needed to terminate
  the known always-writing gate, although S1 shows the invariant should be documented or made store-wide.
- *Surgical changes:* only the two brief-listed files; `tick()` and the assessor logic are untouched; no dependency
  or unrelated refactor.
- *Goal-driven execution:* the four round-1 probes are tests, red on `8303f60` and green here; `npm test` is green.
