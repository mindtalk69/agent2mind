# Task: P3b — reviewer gate

Type: core

## Goal
Make the independent review a first-class step in the plan: high-impact work gets a reviewer task with a different agent than the implementer, and a high-impact task cannot be accepted until that reviewer recorded `accept` with no unresolved blocking findings. Routine work skips the gate.

Files:
- src/plan.mjs
- src/assessment.mjs
- src/cli.mjs
- test/reviewer-gate.test.mjs

## Classification and review
- Complexity: moderate; state machine plus one CLI action.
- Incorrect-result impact: high — a broken gate either blocks all work or lets unreviewed work through.
- Review depth: high-impact; independent reviewer from a different family than codex.
- Base: `main` after P1b merge

## Note on scope
The plan's file list omitted `src/cli.mjs`, but the gate needs a way to record a reviewer outcome. `workplan task-review` is added there; the file is listed above accordingly.

## Behavior
- **Auto-created reviewer task**: when a high-impact task is marked dispatched, add `review:<taskId>` with `taskType: 'review'`, `capabilities: ['review']`, `impact: 'routine'`, `dependsOn: [<taskId>]`, and `origin: 'reviewer-gate'`. It must not itself require a reviewer.
- **Recording**: `recordReview(plan, {taskId, agent, outcome, findings, at})` stores `task.reviewer = {agent, outcome, findings, at}`. `outcome` is `accept | reject`.
- **Enforcement** in `markTaskAccepted`: for `impact === 'high'`:
  - no `task.reviewer` → refuse with `review-required`
  - `reviewer.agent === task.dispatch.agent` → refuse with `reviewer-not-independent`
  - `reviewer.outcome !== 'accept'` → refuse with `review-rejected`
  - any reviewer finding with `severity: 'blocking'` and `resolved !== true` → refuse with `review-findings-unresolved`
- **Routine tasks**: accepted without a reviewer.
- **CLI**: `workplan task-review <plan-id> --task <id> --agent <reviewer> --outcome accept|reject [--finding "text" ...] [--json]`.
- A high-impact task whose reviewer task is created but never recorded shows as blocking in `validatePlan` (an advisory is not enough).

## Acceptance criteria
- [ ] dispatching a high-impact task creates exactly one `review:<taskId>` task, idempotently
- [ ] accepting a high-impact task without a reviewer is refused with `review-required`
- [ ] a reviewer with the same agent as the implementer is refused with `reviewer-not-independent`
- [ ] a blocking, unresolved finding is refused with `review-findings-unresolved`
- [ ] an accept with only resolved/nonblocking findings allows acceptance
- [ ] routine tasks accept without a reviewer
- [ ] `validatePlan` surfaces a missing review for high-impact work
- [ ] Existing tests and lint still pass

## How to verify
```bash
npm test
node --check src/plan.mjs src/cli.mjs
```

## Review evidence
- Actual test results: ...
- Known limitations to state: the gate cannot verify that the reviewer actually read the diff; it enforces independence and a recorded outcome, not diligence.
- Reviewers inspect the diff and surrounding context directly.

## Constraints
- No new dependencies
- Do not change provider/apply code
- Match existing style; no unrelated refactors
- If something is ambiguous, choose the simplest option and note it at the end
