# Task: CI1 fix round: delivery receipts in their own append-only file, never job snapshots (CI1-fix)

Type: core

## Goal
Branch `agent/codex/coordination-intake-once` (head cec1130). Both reviews **reject** (read with `git show`):
- dsh (`agent/dsh/review-coordination-intake-once-b`): **B1** receipts are rebuilt from job records; the operator's
  compaction (latest record per job, see ST1) drops earlier receipts, so replays reopen jobs again. **B2** tests never
  compact. **B3** MCP resubmit and superseded-legacy cases have no named test.
- kimi (`agent/kimi/review-coordination-intake-once-a`): **B1** the duplicate-receipt path writes a full job snapshot
  (`lastDuplicateSourceEventId`); after a failed read the cached snapshot is stale and that write undoes a cancel.
  **B2** that write does not update the in-memory index, so it repeats every tick.

Design change: receipts are not job state. Keep them in a separate append-only file next to the store, so job writes,
compaction and stale caches cannot affect them.

Files:
- src/assessment.mjs
- test/assessment.test.mjs

## Spec
1. Add `<store dir>/assessment-deliveries.jsonl` (same directory as the store file, mode 600): one JSON line per
   received coordination event: `{ eventId, correlationId, taskId, jobId, at }`. Read it with the same line-wise
   approach as the store (incremental by size; a read error keeps the previous index, ENOENT is empty).
2. Intake (`submit` with `sourceEventId`): under the store lock, re-read the deliveries file; if `eventId` is present,
   or (legacy) a job exists with the same `correlationId` and `taskId`, return duplicate **without writing anything**.
   Otherwise submit as today and append one receipt line for the event (for both a new job and a duplicate revision).
   Update the in-memory index in the same step.
3. Remove `lastDuplicateSourceEventId` and every job-snapshot write made only to record a receipt. Keep `sourceEventId`
   on a newly created job (informational).
4. Compaction note: add one line to the store's header comment that `assessment-deliveries.jsonl` must not be
   compacted together with the store (it is small: one line per submitted task).

## Acceptance criteria
- [ ] Test (fails on cec1130): deliver e1, cancel, then rewrite the store file as latest-record-per-job (compaction),
      new runner, replay e1 for several ticks → job stays `cancelled`, no run increment.
- [ ] Test (fails on cec1130): with a stale cache (inject a failed read after cancel), replay of a recorded event
      writes no job record (store line count unchanged) and the job stays `cancelled`.
- [ ] Test: replaying the same recorded event across ticks appends no further receipt lines.
- [ ] Test: MCP-style `api.submit` (no `sourceEventId`) after a cancel creates a new run; a superseded legacy job is not
      reopened by replay.
- [ ] Existing tests pass; `node --check src/assessment.mjs`; `npm test` green.

## How to verify
```bash
node --test test/assessment.test.mjs test/assessment-supervisor.test.mjs test/assessment-store.test.mjs && npm test
```

## Constraints
- Only the files above. No new dependency. Tests use temp dirs; do not touch `~/.config/agent2mind/`.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
