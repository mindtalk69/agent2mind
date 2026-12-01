# ST1 store growth — re-review B (fix rounds 1–2)

- Verdict: **accept**
- Reviewer: codebuddy/hy3
- Base: `88fe40c` — Head: `ada6635` (`agent/codex/st1-store-growth-fix2-rfe1e13c26065df64`)
- Briefs: `tasks/assessment-store-growth.md`, `-fix.md`, `-fix2.md`; AGENTS.md "Current direction" (karpathy-guidelines)
- Scope inspected: `git diff 88fe40c ada6635` (3 commits, 3 files, +187/−30) plus the surrounding store, supervisor, gate, MCP/HTTP/CLI caller and review-verdict code. No other review report for this revision was read; only the first-round review B (the slot I own) was consulted to confirm its finding was resolved.

## Resolution of first-round findings

- First-round **B1 (blocking)** — `readAll` cleared the cache on `ENOENT` after a successful load — is **resolved**. Head `src/assessment.mjs:273-275` returns the cached `jobs` for *any* error once `snapshot` is set, while a never-loaded store still maps `ENOENT` to the empty map. `test/assessment-store.test.mjs` "a loaded store keeps its jobs while the file is missing and reloads a replacement" passes at head and fails on base (`[]` instead of `[cached]`). Fix2's updated assertion in `test/assessment-store-cache.test.mjs:73-76` matches the new rule and passes.
- First-round N2 (verdict re-save loop) is resolved by the `{verdicts, notes}` comparison at `src/assessment.mjs:1388-1391`; the advisory-policy regression test records 0 extra appends across 3 further ticks at head (6 on base).

## Findings

### B1 — cache retention can hide a replaced compacted copy while the error persists (note)

`src/assessment.mjs:273-275` returns cached `jobs` and leaves `snapshot` untouched when a read fails after a successful load. Concrete scenario: the operator renames `assessments.jsonl` aside to compact it, the compacted copy lands with a new inode, but that path is momentarily unreadable (e.g. a directory left at the path during the rename, or a transient EACCES/EIO). Every tick in that window sees the pre-compaction snapshot, so the supervisor can act on jobs that the compacted copy already records as finished or cancelled. I probed this at head: loaded `[old]` → path replaced by a directory → `list()` still `[old]` → after the real file is restored → `list()` returns `[compacted]`. The stale view is bounded: the retained `snapshot` keeps the old inode, so the next successful read sees a different inode and reloads from offset 0. This is the explicit tradeoff mandated by `assessment-store-growth-fix.md` spec 1, not a deviation; recorded so the operator knows a persistent read error is silent in the supervisor status (which continues to report success).

### B2 — CLI reports a first-load error as an uncaught stack trace (note)

`src/assessment.mjs:275` throws a descriptive error on a first load that fails for a reason other than `ENOENT`; `src/hermes-cli.mjs:65-66` and `src/cli.mjs hermes tick` call `store.get`/`store.list` and `assessor.tick()` without a catch. Concrete scenario: `AGENT2MIND_ASSESSMENTS=<directory> node src/cli.mjs hermes state` prints `Error: cannot read assessment store <path>: path is a directory` followed by a stack trace and exits nonzero. That still reports the path and never acts on an empty store, so it satisfies the brief's "throw an error naming the file". The long-lived callers do catch it: the supervisor wrapper records `{ok:false,error}` (`src/assessment.mjs:1597`, probed), MCP converts tool exceptions to error results (`mcp/capabilities.mjs:688-690`), and `/api/assessments` reaches the HTTP 500 handler (`src/server.mjs:1604-1605`) via the worker's `parentPort` error reply (`src/server.mjs:436-444`). No service crash was found; the CLI output is just less friendly.

### B3 — verdict-change detection is key-order sensitive (note)

`src/assessment.mjs:1389` compares `JSON.stringify` of `{verdicts, notes}`. Concrete scenario: a caller injecting `readVerdicts` that returns the same logical objects with a different key insertion order on each tick would re-save the gate every tick, recreating the advisory-policy write loop that fix round 1 targeted. With the production `readVerdicts` (`src/review-gate.mjs:146-183`, `JSON.parse` of a stable verdict file) key order is stable, and the head regression test confirms 0 extra records; this is a watch item, not an observed defect.

## Checks performed

- Inspected `git diff 88fe40c ada6635` and the surrounding `readAll`, fingerprint, gate-loop, review-verdict, supervisor, MCP, HTTP and CLI code. No implementation or test file was modified.
- `node --check src/assessment.mjs` at head: passed.
- Brief's exact verify command at head: `node --test test/assessment-store.test.mjs test/reviewer-gate.test.mjs test/review-gate.test.mjs` → **88 tests, 88 pass, 0 fail**; `npm test` → **1596 tests, 1596 pass, 0 fail**.
- Focused store suite at head (added cache regression file included): `node --test test/assessment-store.test.mjs test/assessment-store-cache.test.mjs test/reviewer-gate.test.mjs test/review-gate.test.mjs` → **95 tests, 95 pass, 0 fail**.
- Replayed head's new tests against base `88fe40c` in an isolated `/tmp` archive: **14 tests, 7 pass, 7 fail**, all for the intended old behavior — qualified review appended 5 records instead of 1; advisory verdict appended 6 instead of 0; 2 MB store decoded to empty; removed file returned `[]` instead of `[cached]`; unreadable first load did not throw; recovery after a directory error lost the cache; fix2's removal assertion still expected `[]`. Missing-store test passed on base as expected.
- Ran a 22-case base-vs-head differential parser harness (provisional tails completed over multiple appends, same-id collision between complete and provisional records, malformed/blank lines, split UTF-8, new-inode reload while a provisional record is pending, same-size/mtime reload, and a >4 KiB incremental append): **22/22 identical outputs, 0 diffs**. No record applied twice, lost, or stale provisional left behind.
- Fingerprint review: `fingerprintData = data` when `data.length >= 4096` (`src/assessment.mjs:247`) is equivalent because only the last 4096 bytes are hashed; smaller appends still use `probe + data`.
- Gate-write review: `src/assessment.mjs:1366-1367` compares ids and order after a fresh `store.get`; the failed/finished/verdict logic is unchanged, and `updatedAt`, lease, `gate.at`, reasons and `reviewGate.jobs` are still saved whenever they actually change. No RG1/RQ1 path depends on the removed redundant save for liveness (`updatedAt` is only used for display/sorting).
- Error-path probes at head: cached jobs retained across a directory-at-path error and across `ENOENT`, then a new-inode file reloaded from offset 0; supervisor wrapper captured the first-load throw into `status().last.error` instead of crashing.

## Areas not verified

- No real 537 MB / >512 MiB operator store was read; the large-store test uses the brief-approved injected 1 MiB decode limit with ~2 MB of synthetic records.
- No live compaction, chmod/EACCES, or filesystem EIO was injected into a running service; error-path probes used isolated temp directories.
- MCP `assessment_decide` and HTTP `/api/assessments` handling was inspected statically; no server was started, no ports 7317/7417 were used, and `~/.config/agent2mind/`, `~/.dsh/` and other review reports for this revision were not accessed.
- No concurrency stress test with two live supervisors writing the same store; the lock/read logic itself is unchanged by this branch.
