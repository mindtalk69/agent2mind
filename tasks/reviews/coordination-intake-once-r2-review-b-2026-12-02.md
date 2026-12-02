# Review B (r2) — CI1 coordination intake once, fix round

**Verdict: accept.** No blocking findings.

**Scope:** `git diff bce1b9b 67fe4b2` (only `src/assessment.mjs`, `test/assessment.test.mjs`),
the surrounding `createAssessmentStore` `readAll`/`submit` code, and the intake loop at
`src/assessment.mjs:1564`. Briefs: `tasks/coordination-intake-once.md`,
`tasks/coordination-intake-once-fix.md`. I did not open any other r2 review report. I read the
two r1 reject reports only after forming my own findings, to map B1–B3 against this revision.

The fix answers both r1 rejects structurally instead of patching around them: receipts left the
job records entirely and now live in a separate append-only `assessment-deliveries.jsonl`, so
store compaction and stale job caches cannot affect them, and no duplicate path writes a job
record at all.

## Findings

### N1 (note): losing the receipts file can reopen a lineage whose correlation was overwritten — `src/assessment.mjs:368`

Receipts are now load-bearing state with no redundant copy. The legacy `[correlationId, taskId]`
backstop catches a replay only while the job still carries the old correlation, and a resubmission
after cancel overwrites it: `e1/c1` creates run 1, cancel, `e2/c2` creates run 2
(`correlationId: task.correlationId`, `src/assessment.mjs:398`), cancel. If
`assessment-deliveries.jsonl` is then lost (deletion, rotation; the header note at
`src/assessment.mjs:171` forbids compacting it but nothing recreates it), replaying `e1` misses
the receipts index, misses the legacy loop (`c1` != `c2`), finds the revision `existing` cancelled,
and queues run 3 — the cancel is undone. Compacting the receipts file drops the same way. This
needs operator-level file loss against an explicit note, and receipt durability is on the same
footing as job writes (plain `appendFileSync`, no fsync either side), so it is a note, not a
block: consider documenting the receipts file as backup-critical next to the store.

### N2 (note): a receipt pointing at a job missing from the store returns `job: undefined` — `src/assessment.mjs:371`

`received` returns `{ job: structuredClone(readAll().get(received.jobId)), duplicate: true }`. If
the store was edited outside compaction so the job id is gone (compaction itself keeps every job
id, so this needs out-of-band surgery), `Map.get` yields `undefined` and `structuredClone`
passes it through. The intake is safe — it only touches `r.job.id` when `!r.duplicate`
(`src/assessment.mjs:1566`) — so the replay is still swallowed, but a direct `api.submit` caller
gets `duplicate: true` with no job. Fail-closed direction, unreachable through any in-repo path;
noted only because it is the one remaining way `deliveries` and `jobs` can disagree.

## Lead questions

1. **Legacy replay / wrong swallowing.** No. A legacy replay (same event, same correlation) hits
   the legacy `[correlationId, taskId]` loop (`src/assessment.mjs:373-377`), which scans every
   revision, before any state logic — a cancelled/superseded legacy job stays untouched and a
   finished job is not re-created after a revision-formula change (the loop runs before the
   revision id is even computed). A deliberate resubmission (new event, new correlation) misses
   both the receipts index and the legacy loop and proceeds to the revision check, where a
   cancelled/superseded `existing` correctly starts a new run. Gate review, retry, reassess and
   reassign never pass `sourceEventId` (only the intake at `:1564` does; reassess at `:1336`,
   retry/reassign at `:1354`, local at `:1489`, qualified-resubmit at `:1605` all omit it), so they
   skip both checks exactly as the brief requires. Same-correlation/new-event replays are swallowed
   by design — that is the specified legacy key, and the fix brief's resubmission case uses a new
   correlation. Id-less events cannot slip through either: `readCoordination` drops events without
   an `id` (`src/coordination.mjs:224`) and `recordCoordination` always assigns one (`:145`).
2. **Delivery-index correctness.** Incremental reads re-parse only new bytes and are idempotent
   (`deliveries.set` keyed by `eventId`); a full reload (inode change, truncation) replaces the map
   instead of merging; the provisional last line is kept out of the map in `trailingDelivery` and
   matched explicitly, so a torn write can neither poison the index nor be lost silently
   (`parseRecord` returns null on malformed JSON and the key functions skip nulls). A failed
   `readDeliveries` returns the error without touching the cached maps, and submit then either
   serves a known event from the stale cache with zero writes or throws fail-closed for an unknown
   one (`cannot read assessment deliveries`). The one residual disagree-path is N1; the other is
   N2. `writeDelivery`'s `\n` separator cannot emit blank lines in practice: every call site
   re-reads deliveries first, refreshing the snapshot, so the stale-snapshot branch is unreachable
   through `submit`.
3. **`lastDuplicateSourceEventId`.** Gone (`grep -c` is 0 on the head). Nothing writes a job record
   on any duplicate path — both early returns precede all writes — so there is no per-tick growth
   (the receipts test asserts byte-identical files across three replay ticks) and nothing that can
   race a running job or trip `AssessmentRunStopped`/the stale-run guard. The one receipts-file
   write on the duplicate-revision path (new event id, same open revision) maps the new event to
   the existing job exactly once and is idempotent thereafter.
4. **Scope check on the generic duplicate rule.** There is no behavior change: base already defined
   `stoppedDuringRun` as cancelled-or-superseded (`bce1b9b:183`), and old
   `!reassess && state ∉ {cancelled, superseded}` ≡ new `!stoppedDuringRun(existing)`, while the
   reassess arms are textually identical (`reassess ? ACTIVE_STATES.has(...)`). MCP/local submits,
   retry, reassign, reassess and gate reviews behave exactly as on base for every state.
5. **Tests.** The suite covers cancel-stick, revision-change-after-accept, MCP-style resubmit after
   cancel (via `api.submit` with `{channel:'mcp'}` and no `sourceEventId`, the same shape as
   `mcp/capabilities.mjs:329`), superseded-legacy replay, and two distinct events for one task
   (post-cancel resubmit in the compaction test; queued duplicate in the receipts test). Failing
   on `bce1b9b` for the right reason: with the head test file over base code, 7 fail — cancel and
   revision-change replays re-trigger (`triggered: [{id, reason: 'task received'}]`), the modified
   intake test misses `sourceEventId`, compaction/superseded/receipt-file tests fail on the absent
   mechanism — while the MCP-resubmit test passes on both, as specified. The 4 receipt-file tests
   fail on `cec1130`, and the two key ones reproduce the r1 bugs precisely (compaction re-triggers
   `task received`; the stale read leaves the job `queued` instead of `cancelled`).

## First-round rejects, resolved

- **dsh B1 (blocking, compaction drops receipts):** resolved by construction — receipts are no
  longer derivable from job history, so latest-record-per-job compaction cannot drop them — and by
  the new compaction test, which replays the exact B1 scenario (`e1` create+cancel, `e2`
  resubmit+cancel, compact, restart, replay both → stays `cancelled`, run 2).
- **dsh B2 (should-fix, no compaction test):** resolved; the test above fails on `cec1130`.
- **dsh B3 (note, MCP/superseded naming):** resolved; both now have named tests.
- **kimi B1 (blocking, stale snapshot write undoes cancel):** resolved; duplicate paths perform
  zero job writes, and the stale-cache test asserts the store file is byte-identical after a
  failed-read replay.
- **kimi B2 (should-fix, index not updated, repeats every tick):** resolved; `writeDelivery`
  updates the in-memory map in the same step and replays are write-free by assertion.

## Checks performed

- `git diff bce1b9b 67fe4b2 --stat`: only `src/assessment.mjs`, `test/assessment.test.mjs`.
- `node --check src/assessment.mjs` on head: clean; `git diff --check`: clean.
- Focused on head (temp worktree): `node --test test/assessment.test.mjs
  test/assessment-supervisor.test.mjs test/assessment-store.test.mjs` → **74/74 pass**.
- Full on head: `npm test` → **1670/1670 pass**.
- `gate-push -C <head worktree> tasks/coordination-intake-once-fix.md bce1b9b 67fe4b2` →
  **accept** (tests 0.92).
- Head test file over `bce1b9b` code: 40 pass / 7 fail, failures are reopen/re-trigger plus the
  absent-receipts mechanism; MCP-resubmit passes on both.
- Four receipt-file tests over `cec1130` code: 0/4 pass; compaction and stale-cache failures match
  the r1 B1 reports line for line.
- `readCoordination` id-less handling, MCP `assessment_submit` call shape, and
  `lastDuplicateSourceEventId` absence verified by direct read at the head revision.

## Unverified

- The live systemd service and the real `~/.config/agent2mind/` files were not read or touched.
- No live MCP round trip or dashboard check (no servers on 7317/7417); the MCP path was verified
  by code shape only.
- No long-running soak beyond the suite; durability of the receipts file under disk-full or crash
  mid-append was reasoned about, not fault-injected (N1).
- The operator's exact compaction tooling was not inspected; the compaction test implements the
  ST1-described latest-record-per-job form.
