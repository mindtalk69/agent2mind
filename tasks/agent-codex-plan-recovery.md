# Task: plan-backed recovery dispatches the replacement; accepted jobs carry their review reference (PRD T19 + T18 S-1)

Type: core

## Goal
Loop review `tasks/reviews/loop-review-2026-11-27.md` L-B2: when a plan-backed task's worker fails, `failure()`
updates only the assessment store. The plan task stays `dispatched`, so the replacement job reaches
`dispatchGate` and is superseded as a duplicate: automatic recovery (AGENTS.md rule 5) never dispatches.
`authorizeRecovery` / `recordRevalidation` in src/plan.mjs have no callers. Also (T0 review S-1,
`tasks/reviews/assessment-reliability-review-2026-11-28.md`): `decide('accept')` checks the review reference in
`note` but does not persist it on the job.

Files:
- src/assessment.mjs
- src/plan.mjs
- test/assessment-plan-recovery.test.mjs
- test/assessment-decide-guards.test.mjs

## Classification and review
- Required capabilities: core. No network, no new dependency.
- Incorrect-result impact: high: wrong fixes double-dispatch or lose a task. Review depth: high.
- Independent reviewer: codebuddy/hy3, separate task. Base: f9ee34a

## Evidence (verify file:line yourself)
- `src/assessment.mjs` `failure()` (~804-868) and `decide('retry'|'reassign')` (~887-892) never touch the linked plan.
- `src/plan.mjs` gate blocks `already-dispatched` (~868-873), `awaiting-orchestrator` / `revalidationRequired` (~876-878);
  `authorizeRecovery` (~1070-1104) and `recordRevalidation` (~1106-1113) have no callers;
  `recordTaskAssessment` (assessment ~706-713) does not clear `revalidationRequired`.

## Scope
- In scope:
  1. On a worker failure of a plan-backed job, record it on the plan task (`recordFailure`); when the recovery is
     authorized (automatic within budget, or an orchestrator `retry`/`reassign`), apply `authorizeRecovery` through
     the plan store, and clear revalidation only when the replacement job records a fresh valid assessment
     (`recordRevalidation`). The replacement must reach a real second dispatch, exactly once.
  2. `decide('accept')` persists `acceptedBy` and the matched review reference (`reviewRef`) on the job.
- Out of scope - do NOT touch: src/server.mjs, mcp/, src/assessor.mjs, src/scan.mjs, UI, completion ingestion (T6).

## Acceptance criteria
- [ ] Regression test: plan-backed task, worker fails (network), budget 2 → automatic reassign → a second dispatch happens
      (fake dispatcher records 2 calls, not superseded); a third failure returns to the orchestrator. Red on base, green after.
- [ ] Orchestrator `reassign` on a plan-backed failure also reaches a second dispatch.
- [ ] No double dispatch when the same recovery is requested twice.
- [ ] Accepted job has `acceptedBy` and `reviewRef`.
- [ ] `npm test` green; `node --check` on both files.

## How to verify
```bash
node --check src/assessment.mjs && node --check src/plan.mjs
node --test test/assessment-plan-recovery.test.mjs test/assessment-decide-guards.test.mjs
npm test
```

## Recovery
- Budget: project default (maxAttempts 2). Unknown cause with no commits: reassign.

## Constraints
- No new dependencies; keep exported signatures. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
- If something is ambiguous, choose the simplest option and note it at the end.

<!-- agent2mind: agent=codex branch=agent/codex/plan-recovery base=f9ee34a -->
