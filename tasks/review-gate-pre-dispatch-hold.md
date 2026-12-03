# Task: RG6 — replace a gate reviewer held before dispatch; manual reassign uses the gate path

Type: core

## Goal
RG4 (merged ee8750d) replaces a gate reviewer that fails *while running*. A gate reviewer held *before
dispatch* (JEV escalation on the review assignment, e.g. muse with JEV `objects`) is "pending"
(`pendingHold`, src/assessment.mjs ~2030): the parent stays `verifying` and waits. Two gaps remain, hit on
SL1, SL2 and SL2b on 2026-12-03/04:

1. **Manual reassign takes the wrong path.** `decide reassign|retry` on a pending gate review goes through
   the generic reassign (~1818 only routes `gate.failureHold === job.id`, which is set for worker failures).
   The held review becomes `superseded`, counts as failed, the parent goes `awaiting-orchestrator`, and the new
   review is dropped as stale ("gate review dropped: … no longer verifying").
2. **JEV `objects` waits forever.** Nothing replaces a reviewer JEV objects to; the gate stalls until someone acts.

Files:
- src/assessment.mjs
- test/review-gate-replacement.test.mjs

## Classification and review
- Incorrect-result impact: high (review gate decides acceptance). Two independent reviewers.
- Base: main.

## Scope
1. **Manual path.** In `decide`, when `decision` is `reassign` or `retry` and the job is a gate review
   (`job.task.reviewOf`) whose parent is `verifying` on the same run, whose id is in `parent.steps.reviewGate.jobs`,
   and which is pending (state `awaiting-orchestrator`, no `steps.dispatch`, no `failure`), call
   `replaceGateReview(parent, job, { by, retry: decision === 'retry', excludeAgents: <new exclusions>, roles })`
   (the non-resume path). The parent stays `verifying`. The slot's id is swapped and `replaced` records
   `class: 'pre-dispatch-hold'`. `retry` keeps the same agent (re-assessment); `reassign` excludes it.
2. **Automatic path.** In the gate loop, a pending review whose `steps.jev.jevClass === 'objects'` is replaced
   automatically through the same function, with `by: 'hermes (review gate)'` and
   `class: 'pre-dispatch-objects'`. Notify with `notifyAutoRecovery` as RG4 does.
   JEV `unsure` stays pending for the Orchestrator, which is the existing behaviour.
   This follows JEV; it does not overrule it.
3. **Bound.** A slot may be replaced at most twice in total, counting RG4 worker-failure replacements and
   these. Today a replacement can never be replaced (`!gate.replaced?.some(replacement === review.id)`); allow a
   second replacement only when the earlier one was a pre-dispatch replacement. When the bound is reached or
   no reviewer is eligible, keep today's behaviour: the parent goes `awaiting-orchestrator` with a reason naming
   the slot.
4. **Exclusions** stay as RG4: the implementer, the other gate reviewers, and the held agent (for `reassign`
   and for automatic replacement), plus any `excludeAgents` from the request or the earlier review's recovery.
5. `decide cancel` on a pending gate review is unchanged (an explicit cancel still fails the gate).

## Acceptance criteria (each a test)
- [ ] Pending gate review (JEV unsure) + `decide reassign` → parent stays `verifying`; a new review with a different
      agent is registered in `reviewGate.jobs` and is not dropped; the old review is `superseded`.
- [ ] Same with `decide retry` → the same agent is re-assessed; the parent stays `verifying`.
- [ ] Pending gate review with JEV `objects` → replaced automatically on the next tick; the parent stays `verifying`;
      `replaced[].class === 'pre-dispatch-objects'`; a notification is emitted.
- [ ] JEV `unsure` → not replaced automatically; the parent stays `verifying` (regression).
- [ ] A slot replaced twice → a third hold puts the parent `awaiting-orchestrator` with the slot named.
- [ ] RG4 worker-failure replacement tests still pass; `npm test` green.

## How to verify
```bash
node --check src/assessment.mjs
node --test test/review-gate-replacement.test.mjs
npm test
```

## Out of scope
- Standalone (non-gate) review tasks staying `verifying` after they finish (separate follow-up).
- JEV policy itself; reviewer ranking.

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files. Keep every RG4 invariant: a parsed verdict is never
  replaced; registration happens under the store lock (`store.submit` with `gateReplacement`).
