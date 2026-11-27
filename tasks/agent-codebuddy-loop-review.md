# Task: risk review of the orchestration loop modules (PRD T15)

Type: review

## Goal
These modules will run without the operator (PRD `docs/prd/2026-11-27-autonomous-loop.md`). Find the
places where they could dispatch twice, lose a task, accept without review, loop forever, or leave a
task stuck, before the autonomous loop is wired on top of them.

Files:
- tasks/reviews/loop-review-2026-11-27.md

## Classification and review
- Required capabilities: review (read code, run tests read-only). No code changes.
- Incorrect-result impact: high if a real defect is missed; findings feed fix tasks.
- Base: 2fa36d1

## Scope
- In scope, with file:line evidence:
  - src/plan.mjs (lifecycle, dispatch gate, reviewer-gate, markTaskAccepted)
  - src/assessment.mjs (store, leases, tick, runJob, failure/recovery, policy reuse)
  - src/delegation.mjs (evaluateAssignment, planRecovery, evaluateIntegration)
  - src/coordination.mjs (event log, derivePlan, inbox)
  - Look for: duplicate dispatch, races between tick and API calls, idempotency of submit/decide,
    lease expiry edge cases, state-machine dead ends, unbounded retries, review bypass, and
    behavior that contradicts AGENTS.md "Current direction".
- Out of scope - do NOT touch:
  - Any implementation file. Write only the report file above.

## Acceptance criteria
- [ ] Each finding: severity (blocking / should-fix / note), file:line, concrete scenario (inputs →
      wrong outcome), suggested fix.
- [ ] Checks performed and areas not verified.
- [ ] No implementation file changed.

## How to verify
```bash
git diff --stat 2fa36d1 -- . ':!tasks/reviews/loop-review-2026-11-27.md' | tail -1
test -s tasks/reviews/loop-review-2026-11-27.md
```

## Recovery
- Budget: project default (maxAttempts 2). Unknown cause with no commits: reassign.

## Constraints
- Read-only; do not start servers; no external network calls.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=codebuddy branch=agent/codebuddy/loop-review base=2fa36d1 -->
