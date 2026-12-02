# Task: CI1 fix round 3 (final): backfill receipts for pre-deploy jobs; fallback only for jobs without a receipt (CI1-fix3)

Type: core

## Goal
Branch `agent/codex/coordination-intake-once-fix2-r61d611f05257e6a0` (head 7204fa3). Re-review (dsh,
`agent/dsh/review-coordination-intake-once-r3b`, read with `git show`) rejects:
- **B1:** a job created before CI1 has no receipt and relies only on the legacy `[correlationId, taskId]` match. A
  same-revision resubmission overwrites its `correlationId` (~393) and the legacy branch writes no receipt, so after a
  cancel, replaying the original event reopens it.
- **B2:** the legacy fallback also runs for jobs that already have receipts, so a deliberate second submission that
  reuses the objective's correlation (allowed by the protocol, `mcp/capabilities.mjs:237`) is silently swallowed.
- N1 (note, include): `readDeliveries` detects file replacement only by device/inode/size; use the same last-4KB
  fingerprint check as `readAll`.
Operator decision 2026-12-02: one final scoped round, then one re-review.

Files:
- src/assessment.mjs
- test/assessment.test.mjs

## Spec
1. **Backfill once.** When the intake loop runs and the deliveries file does not exist yet, before submitting anything:
   for each `objective.submitted` event in the replay window whose `correlationId` + package `taskId` matches an
   existing job, append a receipt `{ eventId, correlationId, taskId, jobId, at, backfill: true }`. Events with no
   matching job get no receipt (they are new and are submitted normally). After the backfill the file exists, so it
   never runs again.
2. **Fallback only without a receipt.** The legacy `[correlationId, taskId]` duplicate check applies only to jobs that
   have no receipt in the deliveries index (pre-deploy jobs missed by the backfill). A job that has a receipt is matched
   only by event id, so a distinct event that reuses its correlation is taken in.
3. **Fingerprint.** `readDeliveries` also compares a fingerprint of the last 4 KB (as `readAll` does) and reloads from
   offset 0 when it changed.
4. N2 (receipt before job, package lost on a failed job write) stays as specified in fix round 2; no change.
5. No other change.

## Acceptance criteria
- [ ] Test (fails on 7204fa3): pre-deploy store with legacy job L (correlation c-1, cancelled) and its event e-1 in the
      log; start with no deliveries file → backfill writes a receipt for e-1; then resubmit e-2/c-2, cancel; replay e-1
      and e-2 for several ticks → no new run.
- [ ] Test (fails on 7204fa3): a job with a receipt for e-1/c-1; a distinct event e-3 reusing c-1 for the same task →
      taken in (new run or duplicate-revision receipt per the existing rule), not silently swallowed.
- [ ] Test: deliveries file rewritten in place with the same inode and size ≥ snapshot but different content → reload
      from offset 0, the new receipt is honoured.
- [ ] Test: backfill runs once (second runner start adds no backfill lines).
- [ ] Existing tests pass; `node --check src/assessment.mjs`; `npm test` green.

## How to verify
```bash
node --test test/assessment.test.mjs test/assessment-supervisor.test.mjs test/assessment-store.test.mjs && npm test
```

## Constraints
- Only the files above. No new dependency. Tests use temp dirs; do not touch `~/.config/agent2mind/`.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
