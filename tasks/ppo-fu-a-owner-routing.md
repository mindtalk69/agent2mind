# Task: owner routing follow-ups in assessment.mjs (PPO follow-up A)

Type: core

## Goal
These are follow-ups from the per-project orchestrator plan (`tasks/per-project-orchestrator.plan.md`).
1. **`by: 'human'` is never a mismatch.** In `decide()` (`src/assessment.mjs`, around line 1950),
   `byMismatch` is set whenever `by !== owner.agent`. An operator decision (`by: 'human'`) currently
   records `(by-mismatch: owner is claude)`. Exempt `'human'`.
2. **Credit and auto-recovery notices go to the owner.** `markCreditFailure` (around line 1254) and
   the auto-recovered report (around line 1315) emit `supervision.report` with `to: 'claude'`. Use
   the project owner (`projectOwner(job)`) and add `data.ownerProfile`, as `emitReport` does.
3. **A no-eligible-lane hold names each lane's reason.** The block at line 958 reports only
   `capacity exhausted for …`. On 2026-12-06, PPO T6-fix was held because codex's model was
   reported unavailable, but the hold said only "capacity exhausted for dsh, kimi, grok". Append
   one reason entry per ineligible lane, `<agent>: <first reason>`, capped at 6 entries. Keep the
   existing first reason string unchanged, because tests and notices match it.

Files:
- src/assessment.mjs
- test/orchestrator-routing.test.mjs
- test/assessment.test.mjs

## Scope
- In scope: the three changes above, plus tests:
  - `by: 'human'` on a codex-owned project gives no `byMismatch`; `by: 'claude'` still does;
  - a credit-failure report for a codex-owned project is addressed `to: 'codex'`;
  - a blocked local check lists `codex: model … is not available` when that is codex's reason.
- Out of scope - do NOT touch: other files; decision logic beyond the three changes; existing
  assertions.

## Classification and review
- Required capabilities, tools, permissions and environment: core; Node ≥20.
- Complexity and ambiguity: low.
- Incorrect-result impact: moderate. Notice addressing and diagnostics only.
- Review depth: moderate. Independent reviewer chosen by Hermes.
- Base: main.

## Acceptance criteria
- [ ] The new cases pass; `npm test` gives 0 fail.

## How to verify
```bash
node --check src/assessment.mjs
node --test test/orchestrator-routing.test.mjs test/assessment.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1.
