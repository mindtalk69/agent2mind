# Review B — CI1 coordination intake once

**Verdict:** reject (1 blocking, 1 should-fix, 1 note)

**Scope:** `git diff bce1b9b cec1130` (only `src/assessment.mjs` and `test/assessment.test.mjs`), the
surrounding `createAssessmentStore` readAll/submit code, and the intake loop at `src/assessment.mjs:1536`.
Brief: `tasks/coordination-intake-once.md`. I did not open any other review report for this revision.

The normal append-only path is implemented well: the intake records `sourceEventId`, the delivery check
precedes the state check, other channels bypass the check, and the new tests fail on `bce1b9b` for the
right reason. The blocking problem is durability: the delivery index is reconstructed from old records
instead of from the latest job state, so the operator's documented compaction of the live store throws
the receipts away and reinstates the cancel-undo failure.

### B1 — Delivery receipts live only in append-only history, so the operator's compaction reopens a decided job (blocking)

The new index is rebuilt from every record in the file (`indexDeliveries`, `src/assessment.mjs:212-215`;
full reload at `src/assessment.mjs:290-291`). A resubmission after cancel constructs a fresh job at
`src/assessment.mjs:368-376` that keeps only the new `sourceEventId` and `correlationId`; it does not carry
the earlier event ids or `lastDuplicateSourceEventId` forward. The latest record is therefore not
self-sufficient. On a reload of a compacted store (latest record per job, which ST1 documents as the
operator's maintenance path in `tasks/assessment-store-growth.md`: the live file is "compacted separately"),
the old receipt is gone. The surviving record has a `sourceEventId` and the new correlation, so
`indexDeliveries` adds no legacy key for it and the old `[c1, T]` key is not recoverable either; the check at
`src/assessment.mjs:346-351` misses and the cancelled/superseded fall-through at `src/assessment.mjs:356`
queues the old revision again.

Concrete scenario, reproduced on a temporary store (no repo files touched):

1. Event `e1/c1` creates revision `R` of task `T` (run 1); the Orchestrator cancels it.
2. Event `e2/c2` deliberately resubmits the same revision (run 2); the Orchestrator cancels it.
3. The operator compacts `assessments.jsonl` to the latest record per job and the service reloads.
4. Replay `e1`: expected duplicate/cancelled; actual `{duplicate:false, state:'queued', run:3}` — the
   exact cancel-undo CI1 was written to stop.

The same loss happens when a distinct event's `lastDuplicateSourceEventId` was recorded on an older record
and a later resubmission (a new run record) drops it. This is not reachable through the append-only writer in
this checkout, but it is the documented operator maintenance path, it is precisely the "full reload
(inode change, compaction)" case, and the acceptance tests restart against an unchanged full-history file so
they cannot see it. Fix direction: persist a cumulative `sourceEventIds` / delivery-key array on the job
(including the legacy `[correlationId, taskId]` receipt) so the latest record alone is sufficient, or keep
receipts in a structure the compaction preserves.

### B2 — No regression test for a compacted snapshot (should-fix)

Both restart tests reload a full-history copy of the store (`createAssessmentStore({ file: s.store.file })`
at `test/assessment.test.mjs:374` and `test/assessment.test.mjs:411`), so they pass while B1 fails. Add a
test that rewrites the temp store to the latest record per job (the operator's compaction) before the second
runner replays `e1`/`e2`, and assert the job stays cancelled/duplicate with no run increment. That test must
fail on the current head.

### B3 — Channel and superseded coverage notes (note)

The post-cancel resubmit test at `test/assessment.test.mjs:381-393` exercises `api.submit`'s local path only.
MCP calls the same `a.submit(args.task, { channel: 'mcp' })` with no `sourceEventId`
(`mcp/capabilities.mjs:329`), so the behavior is equivalent, but the MCP path is not named by a test. No test
names a superseded legacy job; the delivery check runs before the state check, so it should behave like the
cancelled case, but the explicit scenario is missing. The two-distinct-events tests (`:395` and `:420`) cover
a resubmit after cancel and a queued duplicate; they do not cover a second distinct event arriving for an
already accepted/superseded revision, which is consumed by the marker by design but worth stating.

## Lead questions

1. **Legacy jobs.** With the same event/correlation, a replay of a cancelled or superseded legacy job is a
   duplicate, and a finished job is not re-created after a revision-formula change; every historical record
   contributes its legacy key on a full-history reload. A deliberate resubmission with a new correlation is
   not swallowed, and gate review / retry / reassign are unchanged because they pass no `sourceEventId` and
   the delivery check is skipped. The guarantee breaks after compaction (B1).

2. **Delivery-index correctness.** Incremental reads, an unchanged inode replacement, the provisional last
   line and `tailUndo`, and the ST1 failed-read path keep `deliveries` and `jobs` in step (the read applies
   both after staging; a failed read leaves both at the old snapshot; provisional receipts live in
   `provisionalDeliveries` and are cleared/rolled back with the provisional job). A compacted snapshot is
   the one path where the latest job record cannot re-derive the delivery set, so `deliveries` and `jobs`
   disagree with the history the code relies on (B1).

3. **`lastDuplicateSourceEventId` growth and races.** A stable distinct event writes the marker once; five
   further submits produced zero extra records, because the next `readAll` indexes the marker and the early
   duplicate return runs before the write. The marker write is under `withLock`, spreads the current job and
   changes neither `run` nor `state`, so it does not trip `AssessmentRunStopped` or the stale-run guard.
   Compaction is the exception: it drops the marker and the write can repeat/reopen (B1).

4. **New tests.** Four of the five new tests fail on `bce1b9b` for the right reason (base `triggered` is
   non-empty: the cancelled/revision-changed job is reopened or re-created; the new-event test's job keeps
   `c-1` because `e1` reopens first). The local-resubmit test passes on both revisions, as intended. They
   cover cancel-stick, revision-change, local resubmit after cancel, and two distinct events (one after a
   cancel, one queued duplicate). They do not cover compaction (B2) or name the MCP/superseded cases (B3).

## Checks performed

- Reviewed `git diff bce1b9b cec1130`; only `src/assessment.mjs` and `test/assessment.test.mjs` changed.
- `node --check src/assessment.mjs`; `git diff --check bce1b9b cec1130`.
- Focused: `node --test test/assessment.test.mjs test/assessment-supervisor.test.mjs` on head -> 64/64 pass.
- Full: `npm test` on head -> 1667/1667 pass.
- `gate-push -C <head worktree> tasks/coordination-intake-once.md bce1b9b cec1130` -> `accept`, tests 0.88.
- Base regression check: head `test/assessment.test.mjs` over `bce1b9b` source -> 4 fail / 1 pass; failures
  are `triggered: [{ id, reason: 'task received' }]` (reopen/re-create), test 3 (local resubmit) passes.
- Temp-store probes: full-history reload keeps `e1`/`e2` duplicates; latest-record compaction loses `e1`
  and re-queues run 3; provisional/tailUndo and failed-read recovery keep the delivery set consistent;
  repeated duplicate submits add no records; a legacy cancelled job plus a new-correlation event resubmits
  run 2 and the old event still replays as a duplicate.

## Unverified

- The live systemd service and the real `~/.config/agent2mind/assessments.jsonl` were not read or touched.
- No live MCP server or dashboard was started (no servers on 7317/7417). The MCP path was inspected in
  `mcp/capabilities.mjs`, not exercised end to end.
- The exact operator compaction script/format was not inspected; B1 follows the ST1 text that the operator
  keeps the latest record per job. If the compaction preserves historical records, B1 does not trigger.
- `deps.readEvents` implementations other than `readCoordination` (which drops events without an `id`) were
  not exercised; an event without `id` would silently skip the new check.
- No long-running soak beyond the existing suite.
