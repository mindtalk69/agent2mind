# CI1 independent review A — coordination intake once

- Base: `bce1b9b`
- Head: `cec1130`
- Brief: `tasks/coordination-intake-once.md`
- Verdict: **reject**

The implementation handles the brief's normal replay cases, but a duplicate receipt written through the store's stale-cache fallback can append a pre-cancellation job snapshot and undo the Orchestrator's decision.

## Findings

### B1 (blocking): a replayed duplicate can overwrite a cancellation with a stale running snapshot

`src/assessment.mjs:358` writes `{ ...existing, lastDuplicateSourceEventId }` directly. If `readAll()` has kept an old cache after a failed read (`src/assessment.mjs:303-305`), `existing` can be stale even though the lock excludes concurrent writers. This direct write does not have the run/terminal-state check used by `put(..., { duringRun: true })` at `src/assessment.mjs:323-329`.

Concrete reproduction with two store instances:

1. The supervisor store caches coordination job run 1 as `running`, with source event `e1`.
2. A second store receives distinct event `e2` for the same open revision, records `lastDuplicateSourceEventId: "e2"`, and then persists `cancelled`.
3. The supervisor's next read fails, so it retains the old `running` job and a delivery index without `e2`.
4. Replay `e2`. The receipt lookup misses, the stale job appears open, and line 358 appends that stale `running` snapshot after the cancellation.

The probe ended with `replayDuplicate: true`, `latestState: "running"`, `latestRun: 1`, and receipt `e2`. Thus an already-consumed event reopens the same run instead of leaving the job cancelled; a stale `superseded` decision can be overwritten the same way. This violates the brief's requirement that an Orchestrator decision stick.

The receipt update must not append an obsolete job snapshot. It needs a current, terminal/run-aware write under the lock, and the stale-read fallback must fail closed for this update.

### B2 (should-fix): failed reads can append the same duplicate receipt on every replay

At `src/assessment.mjs:358`, a successful `lastDuplicateSourceEventId` append does not update either in-memory delivery index. If subsequent reads fail while the cached job remains open, every replay misses the receipt and appends another full job record.

In the probe, the initial job plus first `e2` receipt produced two records. Three further `e2` submissions with simulated read failures all returned `duplicate: true` but grew the file to five records, including four copies of the `e2` receipt. This reproduces the every-tick store-growth pattern asked about in the lead questions. A successful receipt append should be reflected in the delivery cache immediately; the stale-read case also needs to avoid writing from stale state as described in B1.

## Lead questions

1. **Legacy identity and non-coordination channels:** with healthy reads, a legacy replay cannot reopen a cancelled/superseded job or re-create a finished job after a revision change. Historical records index `[correlationId, taskId]` only when `sourceEventId` is absent (`src/assessment.mjs:212-215`). A deliberate event with a new id and new correlation has a different legacy key and is accepted. MCP/local submit, reassess, review-gate submit, retry, and reassign do not pass `sourceEventId`, so they bypass the delivery/legacy lookup and retain the old resubmission behavior. MCP reaches `api.submit` without a source event at `mcp/capabilities.mjs:329`; its transport was inspected rather than exercised end to end.
2. **Delivery index:** incremental appends, inode replacement/full reload, and provisional-line visibility/undo stayed aligned in the custom probes. A full reload rebuilds `deliveries` from the records actually retained. Failed reads are not safe: B1 and B2 show the cached jobs/receipts becoming stale relative to appended records. No assessment-log compaction implementation was found or tested; a compaction that discards historical receipts cannot deduplicate the discarded events.
3. **`lastDuplicateSourceEventId`:** yes, it can repeat every tick after failed reads (B2), and its direct write can resurrect a stale run (B1). With healthy reads and no stale cache, the second receipt is indexed on the next read and does not repeat.
4. **Regression tests:** using the `cec1130` test file against `bce1b9b` gave 59 passes and five failures. The modified intake test failed because `sourceEventId` was absent; cancel-stick, legacy revision-change, distinct-event, and duplicate-delivery tests failed because replay reopened/retriggered work. The unchanged local-resubmission test passed as intended. At the head, the tests cover cancel-stick, revision change, local/API resubmission after cancel, and two distinct events for one task. They do not cover the failed-read cases above.

## Checks performed

- `node --check src/assessment.mjs` at `cec1130`: passed.
- `node --test test/assessment.test.mjs test/assessment-supervisor.test.mjs` at `cec1130`: **64/64 passed**.
- `npm test` at `cec1130`: **1667/1667 passed**, zero failed/skipped.
- Baseline check with `bce1b9b` implementation plus `cec1130` assessment tests: **59 passed, 5 failed**, for the expected reasons above.
- Custom two-store failed-read replay probe: reproduced B1 (`cancelled` became `running`, run 1).
- Custom failed-read duplicate probe: reproduced B2 (four copies of one receipt after the initial write plus three replays).
- Custom incremental/provisional/inode-reload probes: passed for healthy reads.
- `gate-push ... --dry`: offline scope check passed; only `src/assessment.mjs` and `test/assessment.test.mjs` changed. The lead reports the full gate-push verdict as accept.

## Not verified

- The full network-dependent JEV `gate-push` call was not rerun because this review forbids external network access.
- A live deployment and a real filesystem fault were not exercised; B1/B2 used two real store instances with `fs.openSync` read failures injected, while appends used the real filesystem.
- No live/external assessment-log compaction process or MCP transport round trip was exercised.
