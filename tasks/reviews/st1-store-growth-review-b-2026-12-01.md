# ST1 store growth — independent review B

- Verdict: **reject**
- Base: `88fe40c`
- Head: `bb2b73f`
- Brief: `tasks/assessment-store-growth.md`
- Scope reviewed: `src/assessment.mjs`, `test/assessment-store.test.mjs`, and the assessment-store callers/review-gate consumers needed to assess the change.

## Findings

### B1 — ENOENT after a successful load still clears the cached jobs (blocking)

`src/assessment.mjs:273-282` special-cases only non-`ENOENT` errors for cache retention. Once a store has loaded successfully, an `ENOENT` still executes lines 278-281: it replaces `jobs` with an empty `Map` and clears `snapshot`, `tail`, and `tailUndo`. This contradicts brief spec item 3, which requires previous jobs to be kept when reading fails after a successful load; the `ENOENT` exception is for a first load only.

Concrete scenario: during compaction, the operator renames `assessments.jsonl` to a backup and there is a short interval before the compacted file is renamed into place. A supervisor tick in that interval sees an empty store and skips every queued/running/verifying job; `assessment_decide` can report `unknown assessment`. A submit in that interval can also treat an existing task as absent and create a duplicate record in a newly created file. This recreates the silent-empty-store failure the task is intended to prevent.

A direct probe against `bb2b73f` loaded `[cached]`, unlinked the file, and then observed `store.list()` return `[]`. The new unreadable-store test uses a directory (`EISDIR`/the explicit directory error), so it does not cover this `ENOENT` path.

## Checks performed

- Inspected `git diff 88fe40c bb2b73f` and surrounding store, supervisor, decision, HTTP, MCP, CLI, and review-gate code. No prior review report for this revision was read.
- Ran `node --check src/assessment.mjs` against an isolated archive of `bb2b73f`: passed.
- Ran the brief's focused command against `bb2b73f`:
  `node --test test/assessment-store.test.mjs test/reviewer-gate.test.mjs test/review-gate.test.mjs` — **86 tests, 86 passed, 0 failed**.
- Ran `npm test` against `bb2b73f` — **1,594 tests, 1,594 passed, 0 failed**.
- Replayed the new `test/assessment-store.test.mjs` against base `88fe40c`: **5 tests, 1 passed, 4 failed**. The failures are for the intended old behavior:
  - review-gate write test: five appended implementation records instead of one (`5 !== 1`);
  - line-wise decode test: empty result instead of all 32 records;
  - unreadable first load: no exception;
  - loaded-store read failure: empty result instead of `[cached]`;
  - missing-store test passed as expected.
- Ran a nine-step differential parser harness against base and head using complete lines, malformed lines, provisional tails completed over multiple reads, unchanged reads, small and >4 KiB appends, and compacted replacement with a new inode. All nine comparisons passed, including the final assertion that only the compacted `a` record remained. No double-applied, lost, or stale provisional record was found in these cases.
- Fingerprint review: using `data` alone when `data.length >= 4096` is equivalent because only the final 4,096 bytes are hashed; smaller appends still use `probe + data`.
- Gate-write review: the new comparison checks review-job ids and order, and `job` is refreshed immediately beforehand. The failed/finished/verdict logic is unchanged, completed verdicts are still saved unconditionally, and no later RG1/RQ1 path uses a redundant save's `updatedAt`, lease, `gate.at`, or reasons refresh for liveness.
- Caller error-path review: the supervisor catches a rejected tick and records `{ok:false,error}` (`src/assessment.mjs:1597`); MCP converts tool exceptions to error results (`mcp/capabilities.mjs:688-690`); `/api/assessments` reaches the HTTP 500 handler (`src/server.mjs:1604-1605`), with worker-request errors also returned through `parentPort`; CLI commands print the thrown error and exit nonzero rather than acting on an empty store.
- For a continuing non-`ENOENT` read failure, cached jobs can temporarily hide updates in a replaced compacted file. That is the brief's explicit cache-retention tradeoff. The old snapshot remains intact, so the next successful read detects the new inode and reloads rather than permanently hiding the replacement.

## Areas not verified

- No real 512 MiB operator store was read; the suite uses the brief-approved injected 1 MiB decode limit and 2 MiB synthetic records.
- No live compaction, permission failure, or filesystem I/O error was injected into a running service.
- HTTP, MCP, and CLI caller handling was inspected statically; no server was started and no live operator state was accessed.
