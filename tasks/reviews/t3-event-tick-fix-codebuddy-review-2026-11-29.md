# Independent review — T3 event tick, round 2 (codex)

- Reviewer: codebuddy/hy3
- Task brief: `tasks/agent-codex-t3-event-tick-fix.md` (on `main`, commit 39466f3)
- Base: `8303f60` → Head: `5326666` (branch `agent/codex/t3-event-tick-fix`)
- Cumulative baseline: `c481399` (round-1 base), via `/srv/orca/briefs/agent2mind/codex-t3-event-tick.base`
- Files changed in head diff: `src/assessment.mjs`, `test/assessment-supervisor-events.test.mjs` (2 files, +150/−36)
- Guidelines applied: AGENTS.md rule 10 + `.agents/skills/karpathy-guidelines/SKILL.md` (think before coding, simplicity first, surgical changes, goal-driven execution)

## Verdict

**ACCEPT.** No blocking findings. Round-1 items (codebuddy B1/B2/N1, dsh S1/N1/N2) are all addressed and covered by tests; termination and fail-safe direction check out against the real `createAssessmentStore.write`. Non-blocking findings below are hardening notes.

## What the diff does

1. `watchedFileVersion` now returns `{identity, size, key}` instead of a single string (`src/assessment.mjs:1365`).
2. `tickWithStoreWrites` wraps `store.put` in an `AsyncLocalStorage` context during a tick and counts the bytes of each returned job (`src/assessment.mjs:1374`).
3. The store watcher accepts a null/undefined filename and compares against `storeVersion` (`src/assessment.mjs:1412-1429`).
4. `tick()`'s do/while tracks `startVersion`/`endVersion`, `pendingStoreEvent`, and suppresses a follow-up only when its whole growth equals this tick's own `put` bytes (`src/assessment.mjs:1444-1477`).
5. `dispatchedWorktreeDirs` takes an `exec` argument, sourced from `a.deps.exec ?? execAsync`; `createAssessor` now exposes `overrides.exec` in `deps` (`src/assessment.mjs:633`, `1430-1431`).

## Findings

### C1 — should-fix — byte formula is an undocumented copy of the store's append format (latent unsafe direction)

`src/assessment.mjs:1383` counts `Buffer.byteLength(JSON.stringify(job)) + 1`; `src/assessment.mjs:1466-1467` compares that to `endVersion.size - startVersion.size`.

I checked the real writer: `createAssessmentStore.put` (`src/assessment.mjs:271`) calls `withLock(file, () => write({...job, updatedAt: new Date().toISOString()}))`, and `write` (`src/assessment.mjs:261-265`) appends exactly `JSON.stringify(job) + '\n'` in UTF-8, then only `chmodSync` (no size change, no compaction/rewrite elsewhere in the store). The wrapper stringifies the *returned* object, which is the same object `write` appended, including `updatedAt`. `Buffer.byteLength` measures UTF-8 bytes, matching `appendFileSync`'s default encoding. So for the current implementation the count is exact — including multi-byte content.

Failure direction: if `put` writes *more* bytes than counted (e.g. a future header, CRLF, or the already-uncounted `submit`/`claim` lines that go through `write` directly), growth > count → `ownPutsOnly=false` → one extra tick (fail-safe). The unsafe direction needs growth ≤ count: scenario — a future "compact old jobs on put" change removes a 100-byte line while this tick appends 200 counted bytes, and an external process appends a 100-byte job in the same window; total growth = 200 = counted bytes, so a follow-up sets `ownPutsOnly=true` and drops the external job's wake-up. Recommend a comment tying the formula to `write`, or deriving the count from the writer rather than re-deriving it, so a format change cannot silently flip the guard.

### C2 — note — the brief's suggested simpler rule would not terminate; current complexity is justified

`src/assessment.mjs:1471` (and the advisory gate at `src/assessment.mjs:1228`, `1247`).

The brief suggested "one follow-up after any change, then settle when start==end". I checked whether a tick that finds nothing to do writes: with `reviewerPolicy: 'advisory'`, each `verifying` job is re-saved via `save(job, {steps:{reviewGate: gate}})` on **every** tick (`src/assessment.mjs:1228`), and again when verdicts are read (`1247`). Both go through `store.put`. Therefore `startVersion.key !== endVersion.key` would hold forever and a pure "settle when start==end" rule would spin the do/while with no delay. The byte-accounting guard is needed to meet brief item 1(b). A marginally simpler alternative would be an explicit write counter maintained by `store` itself (avoiding JSON re-serialization); worth considering, but not required for acceptance.

### C3 — note — null filename is ignored in the file-absent window

`src/assessment.mjs:1425`: `if (version?.key === storeVersion?.key && (version || filename == null)) return;`

Scenario: the store file has never existed (`storeVersion === null`) and a create event arrives with `filename === null` (allowed by `fs.watch`). Then `version === null` too, so the guard returns early and the wake-up wait relies on the 30 s interval. The brief's N1 is otherwise fixed (`filename == null || filename === name` at `1415`); this is a narrow edge, and the version check would catch the file once it is actually readable.

### C4 — note — one-line change outside the "private helpers" wording

`src/assessment.mjs:633` adds `exec: overrides.exec` to `createAssessor`'s `deps`. The brief scopes changes to `startAssessmentSupervisor` and its private helpers, but its item 3 explicitly asks to use the assessor's injected exec and hints at exposing `overrides.exec`; this single line is the minimal way to do that and I treat it as in scope.

## Checks performed

- `node --check src/assessment.mjs` → exit 0 (`CHECK_OK`).
- `node --test test/assessment-supervisor-events.test.mjs` → **13 tests, 13 pass, 0 fail** (includes the four new probes and the injected-exec test).
- `npm test` → **1409 tests, 1409 pass, 0 fail**, 0 skipped, 0 todo.
- `git diff 8303f60 5326666` inspected in full; `git diff c481399 5326666 -- src/assessment.mjs` inspected in full.
- Read `createAssessmentStore.put`/`write`/`withLock` (`src/assessment.mjs:171-271`), `claim`/`submit` (uncounted direct writes), the advisory review-gate loop (`1177-1264`), and the worker message handler (`src/server.mjs:418-427`, read-only `store.list()`).
- Karpathy rules: changes are confined to the allowlisted files; no new dependencies; no refactor beyond the extracted helper already present in round 1; each round-1 repro has a named regression test with an explicit assertion and a capped probe.

## Areas not verified

- Real Linux `fs.watch` behavior: tests use a fake watcher, so the null-filename and late-event paths are verified only against synthetic event delivery (C3).
- A live advisory review-gate tick with real fleet/roles/store inputs; termination was verified by reading the write path plus the synthetic always-writes test, not by running a live supervisor for 2 s.
- Concurrent same-process callers invoking `store.put` on the *same store object* mid-tick would be counted as own writes; the in-repo worker message handler only calls `store.list()`, so this is theoretical here.
- No servers were started on 7317/7417 per constraint; no end-to-end dashboard check.
- Multi-byte byte accounting was verified by code reading (`Buffer.byteLength` + UTF-8 append), not by a dedicated unicode regression test.
