# CI1 independent re-review A — fix round

- Base: `bce1b9b`
- Head: `67fe4b2` (first round: `cec1130`)
- Briefs: `tasks/coordination-intake-once.md`, `tasks/coordination-intake-once-fix.md`
- Verdict: **reject** (1 blocking finding)

I inspected `git diff bce1b9b 67fe4b2`, the surrounding store and supervisor code, and the intake at
`src/assessment.mjs:1560-1567`. I formed and reproduced the finding below before reading either first-round
review. The normal replay, compaction, stale-read, and non-coordination paths are substantially fixed, but a
failed receipt append can still leave a job without its delivery receipt and later reopen a cancelled event.

## Standards

No documented-standards violation was found. The diff is limited to the two permitted files, adds no
dependency, retains Node ESM and `node:test`/`node:assert/strict`, and includes focused regression coverage.
The shared record parser and separate receipt reader are reasonably scoped. Naming `readAll({ fresh })` is
somewhat misleading—the option forbids stale fallback rather than forcing an already-attempted read—but this
is a judgement call, not a separate finding.

## Spec

### B1 (blocking): a failed receipt append leaves a replayable job and can undo a later cancel

`src/assessment.mjs:406-407` appends the job first and its delivery receipt second. If the receipt append
throws, the job remains committed with `sourceEventId`, but there is no receipt. On a later replay,
`src/assessment.mjs:368-380` checks only the receipt index and the latest jobs' `correlationId`/`taskId`; it
does not check the job's `sourceEventId`. Once a deliberate second delivery has replaced that job's current
correlation and source event, the first event is indistinguishable from a new delivery and the cancelled run
is resubmitted.

Concrete reproduction against the exact head, using a temporary store and injecting one `EIO` from
`fs.appendFileSync` only for `assessment-deliveries.jsonl`:

1. Submit `e1/c1`: the run-1 job append succeeds, then the e1 receipt append fails. The stored job is
   `queued`, run 1, `sourceEventId: "e1"`, `correlationId: "c1"`; no e1 receipt exists.
2. Cancel that job. Submit deliberate `e2/c2` for the same revision: run 2 now has `sourceEventId: "e2"`
   and `correlationId: "c2"`, and e2 gets a receipt. Cancel run 2.
3. Replay `e1/c1`. The receipt index contains only e2 and the latest job no longer matches c1, so both
   duplicate checks miss. The cancelled state falls through at `src/assessment.mjs:385`.
4. Actual result: `e1` is queued as **run 3**, and a new e1 receipt is appended. Expected: duplicate, with
   the Orchestrator's cancellation preserved.

The probe printed, in order: run 1/e1/c1 after the failed receipt, run 2/e2/c2 after the deliberate
resubmission, then run 3/e1/c1 after replay; the final receipt ids were `e2,e1`. A process crash between the
two appends creates the same durable gap. This violates the original brief's one-time-delivery/cancel-stick
requirement (`tasks/coordination-intake-once.md:19-20`) and leaves `deliveries` and `jobs` permanently in
disagreement. The new tests inject read failures, not receipt-append failures, so they do not cover this
path. Submission and receipt persistence need an atomic or recoverable protocol, with this sequence as a
regression test.

## Lead questions

1. **Legacy jobs and other channels.** With healthy persistence, a pre-deploy job with no `sourceEventId`
   is matched by `[correlationId, taskId]` before the cancelled/superseded resubmission rule. Replay therefore
   cannot reopen that cancelled or superseded legacy job, and an accepted legacy job is not re-created after
   the revision formula changes (`test/assessment.test.mjs:340-414`). A deliberate event with a new id **and
   new correlation** is accepted after cancellation; the receipts for both events survive job compaction
   (`test/assessment.test.mjs:416-449`). A new correlation is not swallowed by the legacy key. Review-gate
   submission (`src/assessment.mjs:1489`), reassess, retry, and reassign (`src/assessment.mjs:1336-1355`) pass
   no `sourceEventId`, so they never enter the delivery/legacy lookup. B1 is the missing-receipt exception to
   the legacy/replay guarantee.
2. **Delivery index.** `readDeliveries` uses device/inode/size for incremental reads (`src/assessment.mjs:241-258`),
   reloads from offset zero on inode change or truncation, retains complete records at the right offset, and
   recognizes a valid provisional last line through `trailingDelivery`. `writeDelivery` inserts the required
   newline after a provisional line (`src/assessment.mjs:268-274`). Non-ENOENT read errors retain the previous
   index, and ENOENT clears it as specified (`src/assessment.mjs:259-263`). A known receipt returns before any
   job write; a new delivery requires a fresh job read and fails closed on an unknown receipt-read error. Job
   compaction no longer removes receipts. The remaining disagreement is the job-append/receipt-append failure
   window in B1.
3. **Duplicate-marker growth and races.** `lastDuplicateSourceEventId` is gone. A distinct event for an open
   revision appends only its receipt, and `deliveries.set` updates the in-memory index immediately
   (`src/assessment.mjs:273`), so subsequent ticks add neither receipts nor job snapshots. The test at
   `test/assessment.test.mjs:486-511` verifies two receipts but one job line, then no growth over three ticks.
   Because replay no longer writes a job snapshot, it cannot overwrite a running/cancelled job or trip
   `AssessmentRunStopped`/the stale-run guard.
4. **Regression tests.** The tests cover cancel-stick, revision-change, MCP-style resubmission after cancel,
   superseded legacy replay, two distinct events after a cancel, two distinct events for one queued revision,
   compaction/restart, stale job reads, receipt stability, and receipt-read failures. With the head test file
   over base `bce1b9b`, the focused new-test selection gave **7 failed / 2 passed**: the source-event,
   cancel/reopen, revision-change, superseded, distinct-event, and missing-receipt assertions failed for the
   expected reasons; MCP-after-cancel passed as the unchanged control. The stale-read case also passed on the
   original base through its legacy fallback; importantly, it fails on first-round `cec1130` by restoring
   `queued` instead of `cancelled`. The same selection over `cec1130` gave **4 failed / 5 passed**: compaction
   reopened work, the stale read restored `queued`, and the separate-receipt tests found no receipt file.
   None of the new tests covers B1's receipt-write failure.
5. **Generic duplicate-rule scope.** The rewrite at `src/assessment.mjs:385` is behavior-preserving. For an
   ordinary submit, both old and new code return duplicate for every state except `cancelled` and
   `superseded`, which remain resubmittable. For `reassess`, both return duplicate only for
   `ACTIVE_STATES` (`queued` and `running`) and resubmit every other existing state. MCP/local submissions,
   review-gate jobs, reassessments, retries, and reassignments therefore have unchanged state semantics; the
   only new behavior for coordination duplicates is the intended receipt append.

## First-round findings

Both first-round reports were read only after the independent finding and reproduction above.

- **dsh B1/B2 (receipts lost by compaction; no compaction test): resolved.** Receipts now live outside job
  snapshots, and `test/assessment.test.mjs:416-449` compacts to latest-record-per-job before repeated replay.
- **dsh B3 (unnamed MCP and superseded coverage): resolved.** Named tests are at
  `test/assessment.test.mjs:381-414`.
- **kimi B1 (stale duplicate snapshot undoes cancel): resolved for the reported path.** Duplicate receipts no
  longer write jobs; `test/assessment.test.mjs:451-484` proves the stale-read replay leaves the file and
  cancellation unchanged. B1 above is a different, receipt-write durability path.
- **kimi B2 (receipt marker not indexed, repeated growth): resolved.** `writeDelivery` updates the map, and
  `test/assessment.test.mjs:486-535` covers stable receipts and failed receipt reads.

## Checks performed

- `git diff --check bce1b9b 67fe4b2` — passed; only `src/assessment.mjs` and `test/assessment.test.mjs`
  changed.
- `node --check src/assessment.mjs` on an archive of exact head `67fe4b2` — passed.
- Brief verification on that exact head:
  `node --test test/assessment.test.mjs test/assessment-supervisor.test.mjs test/assessment-store.test.mjs`
  — **74/74 passed**, zero failed/skipped.
- `npm test` on that exact head — **1670/1670 passed**, zero failed/skipped.
- `gate-push -C <checkout> tasks/coordination-intake-once-fix.md bce1b9b 67fe4b2 --dry` — `dry-ok`; changed
  files were exactly the two permitted paths. The lead reports the full gate-push verdict as **accept**.
- Base and first-round regression overlays — results detailed under lead question 4.
- Custom temporary-store receipt-append failure probe — reproduced B1, ending at queued run 3 for e1.

## Unverified

- The live service, real assessment/coordination logs, and `~/.config/agent2mind/` were not read or touched.
- No dashboard or server was started on 7317/7417, and no external network call was made. The full
  network-dependent gate-push was therefore not rerun; only its offline dry scope check was run.
- The MCP transport was not exercised end to end; the named MCP-style test exercises `api.submit` with the
  MCP channel.
- No real power loss, disk-full condition, or filesystem failure was induced. B1 used an injected synchronous
  `EIO` for the receipt append with real job-store writes.
- No long-running soak or live operator compaction process was run; compaction coverage uses the brief's
  latest-record-per-job temporary-store format.
