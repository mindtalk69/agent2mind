# Task: AR6 — advisory reviews are never held for an Orchestrator decision

Type: core

## Goal
Advisory reviews (AR1) never affect a gate, and AR4 already records an advisory that fails after it ran as
`unavailable`. Two paths before that still hold an advisory review for an Orchestrator decision, so it does
not run:

1. **JEV hold** (`src/assessment.mjs` ~lines 1541-1545). When JEV does not accept (outcome `escalate`, or
   `unavailable`), the job is blocked `awaiting-orchestrator` with `orchestrator-decision`. On 2026-12-05 JEV
   rated adk-pilot "unsure" (p=0.43) on AR5 and RP1, so it never reviewed, and the held job was cancelled
   when the gate decided.
2. **Dispatch failure** (~lines 1683-1684). A failed dispatch goes to `awaiting-orchestrator`
   (AR4 gate note N2).

Change, for advisory review jobs only (`advisoryReview(job)`):

1. JEV outcome not `accept` and `jevClass` **not** `objects` (unsure, unavailable or no answer): proceed to
   dispatch. Record `verification = { ...verification, outcome: 'accept', via: 'advisory-review',
   jevOutcome: <original outcome> }`. Emit `assignment.verified` with a detail that states the JEV result and
   the words "advisory review: JEV does not hold advisory reviews", the same way the `policy-unsure` branch
   does (~lines 1531-1538). Do not write a routing policy for it.
2. JEV `jevClass === 'objects'`: do not dispatch. Cancel the job the way AR4 does in `failure()` (state
   `cancelled`, `requires: []`, summary `advisory review unavailable (jev-objects): <agent>`,
   `failure: { at, agent, summary, failureClass: 'jev-objects', advisoryUnavailable: true }`). The existing
   gate loop then records it as `unavailable` on the parent.
3. Dispatch failure: cancel the same way with failureClass `dispatch` and the dispatch error as the
   signal, instead of `awaiting-orchestrator`. Keep the `stage(job, 'dispatch', { status: 'failed', ... })`
   record.

Blocking (non-advisory) jobs keep every current path unchanged. `docs/HERMES.md`: extend the advisory sentence
AR4 added (~line 65) to say that advisory reviews are not held for JEV or dispatch failures either.

Files:
- src/assessment.mjs
- test/review-gate-advisory.test.mjs
- docs/HERMES.md

## Classification and review
- Incorrect-result impact: high. The change touches the JEV gate; a wrong condition could let a
  **blocking** review or a worker task skip JEV. Two reviewers.
- Base: main.

## Acceptance criteria (each a test in test/review-gate-advisory.test.mjs)
- [ ] Advisory review, JEV escalate with jevClass `unsure` → dispatched; `steps.jev.via === 'advisory-review'`,
      `jevOutcome === 'escalate'`; no `orchestrator-decision`.
- [ ] Advisory review, JEV unavailable (error) → dispatched the same way, `jevOutcome === 'unavailable'`.
- [ ] Advisory review, JEV jevClass `objects` → not dispatched; `cancelled` with `advisoryUnavailable`,
      failureClass `jev-objects`; the parent gate records an `unavailable` entry.
- [ ] Advisory dispatch failure → `cancelled` with failureClass `dispatch`; the parent records `unavailable`.
      The existing test "an advisory dispatch failure stays on the advisory job" (~line 197) is updated to this
      expectation; that is the only existing assertion this task may change.
- [ ] Regression guards: a **blocking** review and a normal worker task with JEV `unsure` on high impact
      are still held `awaiting-orchestrator`; a blocking review's dispatch failure still goes to
      `awaiting-orchestrator`.
- [ ] `npm test` green.

## How to verify
```bash
node --check src/assessment.mjs
node --test test/review-gate-advisory.test.mjs
npm test
```

## Out of scope
- The JEV model and classes, `unsurePolicy`, routing policies, the adapter, retries, the dashboard.

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files. Temp state only in tests; no network, no real vault.
