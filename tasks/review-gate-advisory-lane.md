# Task: AR1 — advisory review lanes: reviewed, recorded, never blocking

Type: core

## Goal
Operator decision 2026-12-05: add the A2A pilot reviewer (Google ADK on gemini-4-hydrogen, bearer-authenticated, see
`tasks/reviews/a2a-pilot-comparison-2026-12.md`) as an **advisory third reviewer**. It runs on every gate and its verdict
is recorded next to the CLI reviewers, but it **never blocks, delays or holds a merge**: hydrogen is often unavailable
(provider 503).

A fleet lane opts in with `"advisory": true` (plus `capabilities` containing `review`). Today any lane with `review`
capability can be picked as a blocking gate reviewer, so the lane is added only after this task merges.

Files:
- src/review-policy.mjs
- src/review-gate.mjs
- src/assessment.mjs
- test/review-policy.test.mjs
- test/review-gate-advisory.test.mjs (new)
- docs/HERMES.md

## Classification and review
- Incorrect-result impact: high. It changes the merge gate. Two reviewers.
- Base: main.

## Scope
1. **`src/review-policy.mjs`**
   - `eligibleReviewers` skips lanes with `advisory === true`, so they never enter the blocking pool or count toward
     `needed`.
   - Export `advisoryReviewers(lanes, implementer)`. It returns `[{ agent, model, why: 'advisory' }]` for lanes with
     `advisory === true`, the same enabled/ready/`review` capability checks, not the implementer, and one per agent.
2. **`src/review-gate.mjs` `reviewersFor`**: also return `advisory: advisoryReviewers(lanes, implementer)`.
   `reviewTaskFor(job, reviewer, { advisory } = {})` adds `advisory: true` to `reviewOf` when asked. Ids and report
   paths stay as today.
3. **`src/assessment.mjs`**, review gate (~2135-2220):
   - When the gate is created, store `advisory` (the reviewer list) and `advisoryJobs: []` on `reviewGate`.
   - Submit one review job per advisory reviewer, the same way as the blocking ones (`reviewTaskFor(job, r, { advisory: true })`
     → `submitGateReview`), with ids saved in `gate.advisoryJobs`. Never add them to `gate.jobs` or `gate.reviewers`.
   - Every existing decision uses only `gate.jobs`: `finished`, `failed`, `reasons`, acceptance, replacements and
     failure holds. An advisory job never adds a reason, is never replaced, and never moves the parent to
     `awaiting-orchestrator`.
   - Before the gate decides, read advisory verdicts that are ready (`state === 'verifying'`) with `deps.readVerdicts`
     and store them as `gate.advisoryVerdicts` (same shape as `verdicts`). An unreadable or invalid advisory verdict is
     stored with its errors, not raised.
   - When the parent leaves `verifying` (accepted, held or cancelled), cancel each advisory job that is still queued
     or held (`queued`, `awaiting-orchestrator`, `blocked`, `needs-clarification`) through `api.decide(... 'cancel')`
     with by `hermes (review gate)` and note `advisory review not needed after gate decision`. A running advisory job is
     left alone.
   - The `assignment`/gate summary event names the advisory verdicts, e.g. `advisory: adk-pilot accept`, without
     findings text.
4. **`docs/HERMES.md`**: one paragraph in the review gate section on advisory lanes. They are recorded only, never
   blocking, never replaced, and cancelled when the gate decides first.

## Acceptance criteria
- [ ] `pickReviewers` never returns an advisory lane, even when it is the only `review` lane (shortfall reported as today).
- [ ] `advisoryReviewers` returns advisory lanes only and excludes the implementer and disabled or not-ready lanes.
- [ ] Gate with one blocking and one advisory lane: two review jobs are submitted, `gate.jobs` has 1 and
      `gate.advisoryJobs` has 1.
- [ ] Blocking accept + advisory reject → parent accepted; `gate.advisoryVerdicts[0].verdict.verdict === 'reject'`.
- [ ] Blocking accept + advisory still running → parent accepted without waiting.
- [ ] Blocking accept + advisory job held (`awaiting-orchestrator`) → parent accepted, and the advisory job is cancelled.
- [ ] Advisory invalid verdict → no reason added; parent accepted when the blocking reviewers accept.
- [ ] Blocking reject → parent held exactly as today (regression).
- [ ] No advisory lanes → gate behaviour and stored fields unchanged except `advisory: []`, `advisoryJobs: []`.
- [ ] Existing review-gate tests keep their assertions; `npm test` green.

Copy the gate test harness from `test/review-gate-replacement.test.mjs` (store, fake readVerdicts, fleet with lanes).

## How to verify
```bash
node --check src/review-policy.mjs && node --check src/review-gate.mjs && node --check src/assessment.mjs
node --test test/review-policy.test.mjs test/review-gate-advisory.test.mjs test/review-gate-replacement.test.mjs test/review-gate.test.mjs
npm test
```

## Out of scope
- The fleet lane itself, `data/runtimes.json`, the pilot server, the dashboard, JEV.

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files.
