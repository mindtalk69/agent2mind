# Task: AR4 — a failed advisory review is recorded as unavailable, never escalated

Type: core

## Goal
Advisory review lanes (AR1) never block a gate. When an advisory review **fails**, though, it is handled like
a blocking review: `failure()` in `src/assessment.mjs` (~lines 1748-1767, the `job.task.reviewOf && stopped`
branch) reports it `awaiting-orchestrator` with `requires: ['orchestrator-decision']`. The Orchestrator then
gets a decision request for a review that can never be retried or replaced ("advisory reviews are never
replaced", ~line 1966), and the gate summary says nothing about it.

The trigger is real: the A2A advisory reviewer (adk-pilot, gemini-4-hydrogen) hit provider 503 "high demand" on
about 5 of 8 calls on 2026-12-05. The remote agent now retries 503s itself; this task covers what happens when
it still fails.

Change:
1. In `failure()`, when the job is an advisory review (`advisoryReview(job)`) and `stopped` is true:
   - do **not** report `awaiting-orchestrator` and do not add `orchestrator-decision`;
   - move the job to `cancelled` with `requires: []` and a summary that starts with
     `advisory review unavailable (<failureClass>)`. Include the agent and the failure signal, cut to 300
     characters;
   - store `failure: { at, agent, summary, evidence, failureClass, signal, advisoryUnavailable: true }` on
     the job;
   - keep the credits handling before it (`markCreditFailure`); a 402 is still capacity evidence.
   Blocking (non-advisory) reviews keep their current path unchanged.
2. In the review gate loop (~lines 2235-2265, where `readyAdvisories` is built), also pick advisory jobs that
   are `cancelled` with `failure.advisoryUnavailable === true` and have no entry in `advisoryVerdicts` yet.
   For each, append `{ jobId, ok: false, verdict: null, unavailable: true, failureClass, errors: [<summary>] }`
   **without** calling `readVerdicts`. Use the existing `sameGate`/`saveGate` guard. Advisory jobs that were
   cancelled because the gate already decided (`cancelAdvisory`) get no entry.
3. `advisorySummary` (~line 1253): an `unavailable` entry renders as `<agent> unavailable (<failureClass>)`.
   Invalid verdicts keep the `invalid` label and valid ones keep their verdict.
4. `docs/HERMES.md`: in the advisory paragraph (~lines 62-65), add one sentence saying that a failed advisory
   review is recorded as unavailable on the gate and never comes to the Orchestrator.

Files:
- src/assessment.mjs
- test/review-gate-advisory.test.mjs
- docs/HERMES.md

## Classification and review
- Incorrect-result impact: high (failure routing and the review gate; a wrong change could hide a blocking
  review's failure or stall a gate). Two reviewers.
- Base: main.

## Acceptance criteria (each one a test in test/review-gate-advisory.test.mjs)
- [ ] An advisory review that fails with a log containing `503 UNAVAILABLE ... high demand` ends `cancelled`,
      has `requires` empty, has `failure.advisoryUnavailable === true` and failureClass `network`, and creates no
      `orchestrator-decision` report.
- [ ] After that failure, the parent's gate `advisoryVerdicts` holds one `unavailable: true` entry for it,
      and the gate decision detail contains `adk-pilot unavailable (network)` (or the test's agent id).
- [ ] The parent gate decides from the blocking reviewers alone; the failed advisory neither delays nor
      blocks it.
- [ ] A blocking (non-advisory) review failure still goes to `awaiting-orchestrator` with
      `orchestrator-decision` (regression guard).
- [ ] An advisory review failing with a 402 still records the credit failure for its agent.
- [ ] An advisory job cancelled by `cancelAdvisory` after the gate decided gets no `advisoryVerdicts` entry.
- [ ] Existing tests keep their assertions; `npm test` green.

## How to verify
```bash
node --check src/assessment.mjs
node --test test/review-gate-advisory.test.mjs
npm test
```

## Out of scope
- Retrying advisory reviews, the A2A adapter, failure classification rules (`src/delegation.mjs`; 503 is
  already `network`), dispatch-time holds on advisory jobs, the dashboard.

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files. Temp state only in tests; no network, no real vault.
