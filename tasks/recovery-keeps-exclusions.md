# Task: RX1 — a recovery attempt keeps the task's existing excluded agents

Type: core

## Goal
2026-12-03: GW6 (`a2a-client-tenant`) was submitted with `recovery.excludeAgents: ["kimi","grok"]`
(operator exclusions). goose failed; Hermes auto-reassigned and the replacement task had
`excludeAgents: ["goose"]` only, so it went to grok (out of credits, operator-excluded) and failed.
Cause: `decide` retry/reassign builds `recovery.excludeAgents` from the `excludeAgents` argument alone
(src/assessment.mjs ~1630), and the failure path computes `excluded = [agent]` (~1498) and checks
eligibility with only that list (~1500), ignoring `job.task.recovery.excludeAgents`.

Files:
- src/assessment.mjs
- test/assessment-recovery-budget.test.mjs

## Classification and review
- Incorrect-result impact: high (an operator exclusion is silently dropped; work goes to an agent the operator removed).
- Review depth: high-impact; two independent reviewers.
- Base: main.

## Spec
1. In `decide` retry/reassign, the new `recovery.excludeAgents` is the de-duplicated union of
   `job.task.recovery?.excludeAgents`, the `excludeAgents` argument, and (for `reassign` with no argument)
   the failed agent. Order: previous entries first.
2. In the failure path, the eligibility check and the `excluded` list start from
   `job.task.recovery?.excludeAgents` plus the failed agent, so a forward never proposes a previously
   excluded agent, and "no eligible fallback" is reported when only excluded agents remain.
3. Route `same` (retry the same worker) keeps the previous exclusions too (the failed agent is not added).
4. `retriedSame` (~1483) must not change meaning: compute it from whether the failed attempt's own
   recovery added the failed agent, not from the inherited list. Keep the existing tests for it green.
5. The plan-backed path (`authorizeRecovery`) receives the same union.

## Acceptance criteria
- [ ] Test (fails on main): task with excludeAgents [A]; worker B fails (credits) → replacement excludes [A, B] and is never A.
- [ ] Test: only A and B are eligible, A excluded, B fails → held with "no eligible fallback", no dispatch to A.
- [ ] Test: route `same` retry keeps [A] and does not add B.
- [ ] Test: manual `decide reassign` with `excludeAgents: [C]` on a task excluding [A] → [A, C, ...] per rule 1.
- [ ] Existing tests pass unchanged; `npm test` green.

## How to verify
```bash
node --check src/assessment.mjs
node --test test/assessment-recovery-budget.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files.
