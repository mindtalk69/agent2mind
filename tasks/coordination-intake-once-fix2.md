# Task: CI1 fix round 2: write the delivery receipt before the job (CI1-fix2)

Type: core

## Goal
Branch `agent/codex/coordination-intake-once-fix-raad78325da8cd562` (head 67fe4b2). Re-reviews: muse accept (N1, N2
notes), kimi **reject** (`agent/kimi/review-coordination-intake-once-r2-a`, read with `git show`): **B1** in
`store.submit` (~407) the job append precedes the receipt append. If the receipt write for e1/c1 fails (EIO), a later
deliberate resubmission e2/c2 replaces the lineage's `correlationId`; after it is cancelled, replaying e1 misses both
the receipt check and the legacy correlation check and queues run 3. Kimi reproduced it with an injected receipt EIO.

Files:
- src/assessment.mjs
- test/assessment.test.mjs

## Spec
1. In `store.submit` for a coordination delivery, append the receipt **before** writing the job. If the receipt append
   throws, write no job and rethrow (the intake loop already catches and retries next tick).
2. A receipt whose `jobId` is not in the store (job write failed after the receipt, or an out-of-band edit) is treated
   as received: return `{ duplicate: true, job: null }` and let intake skip it. Document that in a one-line comment.
3. Add one line to the store header comment (from fix round 1) that `assessment-deliveries.jsonl` is backup-critical:
   losing it can let replay reopen a lineage whose correlation was later replaced (muse N1).
4. No other change.

## Acceptance criteria
- [ ] Test (fails on 67fe4b2): kimi's scenario with an injected receipt-append error: e1 delivery fails with no job
      created; the next tick's retry creates the job once with a receipt; e2/c2 resubmission and cancel; replaying e1
      creates no new run.
- [ ] Test: a receipt pointing to a missing job makes replay a no-op (no job created, no throw in the intake loop).
- [ ] Existing tests pass; `node --check src/assessment.mjs`; `npm test` green.

## How to verify
```bash
node --test test/assessment.test.mjs test/assessment-supervisor.test.mjs test/assessment-store.test.mjs && npm test
```

## Constraints
- Only the files above. No new dependency. Tests use temp dirs; do not touch `~/.config/agent2mind/`.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
