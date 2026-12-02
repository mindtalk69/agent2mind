# Review — CI1 independent re-review (round 3)

**Verdict: reject** (1 blocking, 1 should-fix, 2 notes).

**Scope:** `git diff bce1b9b 7204fa3` (only `src/assessment.mjs`, `test/assessment.test.mjs`), the
surrounding `createAssessmentStore` `readAll`/`submit` code, the intake loop at
`src/assessment.mjs:1566`, the original brief `tasks/coordination-intake-once.md`, the fix briefs
`tasks/coordination-intake-once-fix.md` / `-fix2.md`, and `AGENTS.md` "Current direction"
(karpathy-guidelines). I formed and reproduced my findings before opening any earlier review of
this work; no other re-review report of `7204fa3` was read (none exists under `tasks/reviews`),
and the r1/r2 reports were read only afterwards, as the task asks.

The fix round is a real improvement: receipts left the job records, so job-store compaction and
stale job caches cannot drop them; the receipt is appended before the job so a failed receipt
write leaves no job; and every duplicate path writes no job snapshot. The blocking problem is at
the deploy boundary: a pre-deploy job has **no receipt**, and the legacy
`[correlationId, taskId]` key is not durable once a deliberate same-revision resubmission replaces
the lineage's `correlationId`. A replay of the old event then queues a new run and the
Orchestrator's cancel does not stick.

## Findings

### B1 (blocking) — the legacy key is overwritten by a resubmission, so replaying a pre-deploy event reopens a cancelled lineage

`src/assessment.mjs:377` is the only protection for a job created before this change: it matches
`[correlationId, taskId]` over the **current** job records, before the revision check. But a
same-revision resubmission writes a fresh run whose `correlationId` is the new event's
correlation (`src/assessment.mjs:393`), and nothing ever writes a receipt for the legacy event
(the legacy branch at `:377-379` returns without calling `writeDelivery`). The old identity is
therefore lost as soon as the Orchestrator deliberately resubmits, and the next replay of the old
event treats the cancelled revision as resubmittable (`:387` false, `:391-409` new run).

Concrete probe against exact head `7204fa3` (real store, no injected faults; project fixture and
mocked assessor deps, as in the suite):

1. Job `L` was delivered before this change: `store.submit(task(c-1), {channel:'coordination'})`,
   no `sourceEventId`, no receipt. Orchestrator cancels it.
2. `readEvents = [e-1/c-1, e-2/c-2]` (both still inside the 500-event window) and tick:
   `e-1` matches the legacy key and is skipped without a receipt; `e-2` creates run 2 with
   `correlationId: c-2`, `sourceEventId: e-2`.
3. Orchestrator cancels run 2.
4. Next tick replays `e-1/c-1`: no receipt, the legacy loop misses (`c-1` != `c-2`), the revision
   is cancelled, and a run 3 is queued.

Probe output (trimmed):

```
tick [e1,e2] triggered [{"id":"asm-t1-...","reason":"task received"}]          # e2 only
job after tick      [['asm-t1-...', 'queued', 2, 'c-2', 'e-2']]
next tick after cancel triggered [{"id":"asm-t1-...","reason":"task received"}]
final job           [['asm-t1-...', 'queued', 3, 'c-1', 'e-1']]
receipts            ['e-2', 'e-1']
```

Expected: the replay is a duplicate and the job stays `cancelled` at run 2. Actual: queued run 3,
which re-enters JEV and dispatch. This is the original CI1 failure (cancel undone, old work
re-dispatched) reproduced through the deploy-transition path the brief explicitly covers
("for jobs created before this change"). It also violates the brief's goal that a coordination
event "must create at most one job lineage" and that a cancel decision "must stick"
(`tasks/coordination-intake-once.md:19-20`).

Fix direction: when the legacy key matches, append the event's receipt (backfill) before
returning duplicate, so the pre-deploy event's identity is recorded durably on its first
post-deploy replay; the legacy branch is the only duplicate path that writes nothing. This needs
a one-line amendment to `tasks/coordination-intake-once-fix.md` §2, which currently says the
legacy duplicate returns "without writing anything" (that clause was aimed at job snapshots, not
at a delivery receipt, but it is the reason the hole exists). A `sourceEventId`-based fallback
that preserves the old event id on the resubmitted job record would also cover the case, but the
receipt backfill is the smaller change and keeps the deliveries file the source of truth.

### B2 (should-fix) — the legacy fallback also runs for jobs created after this change, so a resubmission that reuses the objective correlation is silently swallowed

The loop at `src/assessment.mjs:375-380` has no `!job.sourceEventId` guard: it applies the
`[correlationId, taskId]` rule to every job, including one that already has a receipt. Its duplicate
return writes no receipt for the new event. The project protocol says "Use one correlationId per
objective"
(`mcp/capabilities.mjs:237`), so an Orchestrator resubmission that keeps the objective's
correlation (new event id, same `c-1`) matches an old job and is dropped: no run, no receipt, and
it stays dropped on every later replay.

Probe against `7204fa3`: `e-1/c-1` is delivered by tick (run 1, receipt e-1), cancelled; then
`e-2/c-1` (same objective correlation, new event) is added and ticked:

```
after e2 (same c-1) triggered []
job      [['asm-t1-...', 'cancelled', 1, 'c-1', 'e-1']]
receipts ['e-1']                    # e-2 was never recorded
```

Expected: a distinct event is a deliberate resubmission and should start a new run (as it does
when it uses a new correlation, test at `test/assessment.test.mjs:416`). The brief's acceptance
test uses a new correlation (`e-2/c-2`), so this path is untested. Restrict the legacy fallback to
jobs without `sourceEventId` (the brief's "for jobs created before this change"), or scope it to
events whose receipt is provably older than the receipts file.

### N1 (note) — the deliveries reader has no content-fingerprint guard, so an in-place restore can leave the index stale

`readDeliveries` decides between append and reload from device/inode/size only
(`src/assessment.mjs:249`); unlike the job store's `readAll` it has no last-4KB fingerprint. An
out-of-band restore/rewrite that keeps the inode and leaves the file at least as large as the
cached snapshot is read from the old offset. If the restored prefix contains a receipt that the
stale index lacks, a cancelled lineage can be reopened.

Probe: `e-1` and `e-2` receipts are indexed, file size 240; the deliveries file is rewritten in
place to contain `e-9` plus padding (same inode, size 378); submitting `e-9` against the cancelled
revision returned `{duplicate:false, run:2, state:'queued'}` even though `e-9`'s receipt was on
disk. The header note forbids compacting this file, and normal restore tools usually truncate
(size < snapshot) or rename (new inode), both of which reload correctly, so this is a note rather
than a block. The same fingerprint check the store uses would close it.

### N2 (note) — receipt-before-job is the specified trade-off, but a post-receipt job-write failure consumes the delivery permanently

`writeDelivery` now precedes the supersede loop and the job write (`src/assessment.mjs:402-409`).
If the job write fails after the receipt (or after the old revision was superseded), the receipt
points at a job that does not exist. Replay then returns `{duplicate:true, job:null}`
(`:370-373`) and intake skips it, so the new package is never retried and the task can be left with
the old revision `superseded` and no open job. This is exactly what fix2 §2 asks for ("a receipt
whose `jobId` is not in the store ... is treated as received ... return `{ duplicate: true, job:
null }`"), so it is recorded for operators, not raised as a defect.

## Lead questions

1. **Legacy jobs, wrong swallowing, and non-coordination channels.** A replay cannot reopen a
   cancelled/superseded legacy job *while the lineage keeps its correlation*, and an accepted
   legacy job is not re-created after a revision-formula change (the legacy loop runs before the
   revision is computed; test at `test/assessment.test.mjs:360`). It **is** reopened after a
   same-revision resubmission replaces the correlation (B1). A deliberate resubmission with a new
   correlation is not swallowed by the key, but a resubmission that reuses the objective
   correlation is swallowed (B2). MCP/local submit, reassess, retry/reassign and gate-review
   submission pass no `sourceEventId` (`mcp/capabilities.mjs:329`, `src/assessment.mjs:1338`,
   `:1356`, `:1491`, `:1607`), so they bypass both the receipts and legacy checks and keep their
   base resubmission behavior for every state. An event without `id` cannot slip through:
   `readCoordination` drops it (`src/coordination.mjs:224`).

2. **Delivery index correctness.** Incremental reads, inode change/truncation, the provisional
   last line (`trailingDelivery`), and the failed-read "keep the old cache" rule behave as the fix
   briefly describes: complete records are merged by `eventId`, a replaced/truncated file reloads
   from zero, a valid trailing partial receipt is matched explicitly, a non-ENOENT read error keeps
   the previous index, and an unknown event then fails closed (`src/assessment.mjs:382`). The
   known-receipt path reads the job but writes nothing, so a stale job cache cannot be persisted.
   Disagreements that remain: a receipt without a job is intentional (N2); a legacy job without a
   receipt is B1/B2; and an in-place restore can leave the index stale (N1). Note `readAll({fresh})`
   does not force a reload — it only changes the error path from stale-cache to throw — but that is
   the needed behavior for coordination submits: a miss can no longer create a job from a
   stale read.

3. **`lastDuplicateSourceEventId` growth and races.** The field is gone (`grep` is empty at head).
   The distinct-event duplicate path writes only a receipt (`:388`), updates `deliveries` in the
   same step (`:274`), and returns before any job write; the next tick's receipt hit returns before
   `writeDelivery`. Three replay ticks leave the receipts file byte-identical (test at
   `test/assessment.test.mjs:548`). There is no race with a running job: the receipt append and
   `decide`/`put`/`claim` all hold the same `${file}.lock`, and the duplicate path never calls
   `put`, so it cannot trip `AssessmentRunStopped` or the run/terminal-state guard. The only growth
   mode is a repeatedly failing receipt append, which retries with no job lines.

4. **Regression tests.** With the head test file over `bce1b9b` source, 40 pass / 9 fail; the
   failures are the modified intake test (`sourceEventId` missing) and 8 of the new tests, all for
   the expected reasons (reopen/re-create, no receipts mechanism). The MCP-after-cancel control
   passes on both revisions as intended, and the stale-read test passes on `bce1b9b` only because
   the base has no receipts (it fails on `cec1130`, as r2 noted). With the head test file over
   `67fe4b2`, only the two fix2 tests fail — "a failed receipt append leaves no job..." and "a
   receipt for a missing job..." — for the reasons fix2 addresses. Coverage includes cancel-stick,
   revision-change-after-accept, MCP resubmission after cancel, superseded legacy replay,
   compaction/restart, two distinct events (post-cancel resubmit and queued duplicate), stale store
   read, receipt stability, failed receipt append, missing-job receipt and unreadable receipts. It
   does **not** cover B1 (pre-deploy event plus same-revision resubmission) or B2 (same-correlation
   new event).

5. **Scope of the generic duplicate rule.** No behavior change. `!stoppedDuringRun(existing)` is
   exactly the old `state !== 'cancelled' && state !== 'superseded'` (`stoppedDuringRun` is defined
   identically at `bce1b9b:183` and `7204fa3:185`); the `reassess` arm is the old `ACTIVE_STATES`
   test. For every channel, the states treated as duplicate vs resubmittable are unchanged:
   `cancelled` and `superseded` remain resubmittable, every other state is a duplicate (and only
   `queued`/`running` are duplicates under `reassess`). MCP/local submits, retry, reassign,
   reassess and gate-review submits see no new behavior; the only addition on a duplicate is
   `writeDelivery`, which is a no-op without `sourceEventId`. The moved supersede loop preserves
   the write order for non-coordination submits (the receipt call is a no-op). The karpathy
   simplicity check is acceptable: the change is limited to the two brief files, adds no
   dependency, and reuses one record parser; `readDeliveries` duplicates some of `readAll`'s
   snapshot logic rather than sharing it, but that is not a defect.

## Earlier findings, checked after my own

- **dsh r1 B1/B2 (receipts rebuilt from job history; no compaction test): resolved.** Receipts
  live in `assessment-deliveries.jsonl`, and the test at `test/assessment.test.mjs:416` compacts
  the job store to latest-record-per-job and replays both events. **dsh r1 B3 (MCP/superseded
  naming): resolved** by the tests at `:381` and `:396`.
- **kimi r1 B1 (stale duplicate snapshot overwrites a cancel): resolved.** Duplicate paths write
  no job; the stale-read test at `:513` asserts the store file is unchanged. **kimi r1 B2 (receipt
  marker not indexed, growth): resolved.** `writeDelivery` updates the map and the receipts test
  asserts byte-identical files across ticks.
- **kimi r2 B1 (job append before receipt; failed receipt append reopens): resolved for the
  reported path.** The receipt is written first and the test at `:451` covers the EIO. B1 here is
  the same end state reached without an append failure, through a pre-deploy event that never had
  a receipt.
- **muse r2 N1 (receipts file loss reopens a lineage whose correlation was overwritten):
  acknowledged.** The backup-critical header line was added; the residual file-loss risk is by
  design. B1 is the no-file-loss variant for legacy events. **muse r2 N2 (missing job returned
  `undefined`): fixed** by `?? null` (`src/assessment.mjs:373`), with the test at `:491`.

## Checks performed

- `git diff --stat bce1b9b 7204fa3`: only `src/assessment.mjs` and `test/assessment.test.mjs`.
- `git diff --check bce1b9b 7204fa3`: clean.
- `node --check src/assessment.mjs` at `7204fa3`: pass.
- Focused brief command at `7204fa3` (`assessment`, `assessment-supervisor`,
  `assessment-store`): **76/76 pass**, 0 fail.
- `npm test` at `7204fa3`: **1672/1672 pass**, 0 fail.
- `gate-push -C <head worktree> tasks/coordination-intake-once.md bce1b9b 7204fa3`: **accept**
  (criteria.tests 0.91).
- Head `test/assessment.test.mjs` over `bce1b9b` source: 40 pass / 9 fail for the expected
  reasons (reopen/re-create/no receipt mechanism); the MCP control passes on both.
- Head `test/assessment.test.mjs` over `67fe4b2` source: only the two fix2 tests fail (24, 25).
- Temp-store/intake probes at `7204fa3`: B1 legacy resubmit+cancel+replay -> queued run 3;
  B2 same-correlation distinct event -> no trigger, no receipt, run 1 cancelled; N1 in-place
  rewrite -> run 2 despite the receipt; MCP/local same-revision resubmit control -> run 2.
- Read `mcp/capabilities.mjs:329` (no `sourceEventId`), the reassess/retry/reassign/gate-review
  call sites, `readCoordination` ordering and 500-event window (`src/coordination.mjs:216-237`),
  and the "one correlationId per objective" guidance.

## Unverified

- The live systemd service, the real `assessment/coordination` logs, and `~/.config/agent2mind/`
  were not read or touched; B1/B2 are reproduced against temporary stores and the mocked
  assessor deps used by the suite.
- No live MCP server, dashboard, or server on 7317/7417 was started; the MCP path is inspected by
  code shape (`mcp/capabilities.mjs:329`) and the MCP-channel test, not exercised end to end.
- The exact operator compaction/restore tooling was not inspected; N1 assumes an in-place rewrite
  that keeps the inode and does not shrink the file.
- No real power loss, disk-full, or filesystem fault was induced; the receipt-append failures are
  the suite's injected `EIO`/directory cases, and my B1 uses normal writes.
- No long-running soak; whether a pre-deploy event is still inside the 500-event window at the
  moment of the resubmission depends on real log traffic and was reasoned, not observed live.
