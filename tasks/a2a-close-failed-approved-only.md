# Task: GW4b — "close failed" applies to approved proposals only; FAILED wins over SUBMITTED

Type: core

## Goal
GW4 merged (d0617fe). opencode's accepted review, S1
(`agent/opencode/review-1fe49a70d37f480c-opencode:tasks/reviews/a2a-gateway-service-opencode-review-2026-12-03-1fe49a70d37f480c.md`):
`hermes proposal <id> --close-failed` sets `{ reason, closed: 'failed' }` and leaves `state: 'proposed'`.
In `src/a2a-gateway.mjs` the status mapping returns SUBMITTED for `case 'proposed'` (line ~233) before the
`closed === 'failed'` check (line ~242), and the open-proposal cap (line ~437) counts the proposal, so
dead proposals look SUBMITTED and fill the caller's 20 slots.

Files:
- src/a2a-approval.mjs
- src/a2a-gateway.mjs
- test/a2a-proposals.test.mjs
- test/a2a-gateway.test.mjs

## Classification and review
- Incorrect-result impact: moderate. One independent reviewer. Base: main.

## Scope
1. `setProposalText({ closeFailed })` refuses a proposal whose state is not `approved`, with the error
   "close-failed applies to approved proposals; use reject for a proposal that was never approved".
   Nothing is written on refusal.
2. The status mapping checks `closed === 'failed'` (with a nonempty reason) before any state case, so a
   closed proposal always answers FAILED.
3. The open-proposal cap counts only proposals with `state === 'proposed'` and no `closed` value.
4. `approveProposal` refuses a proposal that has `closed` set.

## Acceptance criteria (each a test that fails without the change)
- [ ] `--close-failed` on a `proposed` proposal → error, proposal unchanged.
- [ ] Approved + close-failed → GetTask FAILED with the reason, whatever the assessment state.
- [ ] A legacy record `{ state:'proposed', closed:'failed', reason }` → FAILED, not counted by the cap (20 such + 1 new SendMessage → SUBMITTED, not 429).
- [ ] `npm test` green.

## How to verify
```bash
node --check src/a2a-approval.mjs && node --check src/a2a-gateway.mjs
node --test test/a2a-proposals.test.mjs test/a2a-gateway.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files.
