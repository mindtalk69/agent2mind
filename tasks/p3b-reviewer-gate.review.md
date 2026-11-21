# Review: P3b — reviewer gate

Type: review

## Goal
Independently review branch `agent/codex/p3b-reviewer-gate` (commit `19c6496`, merged at `9a33629`) against the P3b brief. Report blocking findings, nonblocking suggestions, checks performed and unverified areas. Do not modify implementation files.

Base: `main` after P1b merge (`93694cd`)
Head: `agent/codex/p3b-reviewer-gate` (`19c6496`)
Implementer: codex / gpt-6.1-sol
Reviewer: agy / gemini-4-argon (different model family)

Files:
- src/plan.mjs
- src/assessment.mjs
- src/cli.mjs
- test/reviewer-gate.test.mjs

## What P3b had to deliver
- Auto-created reviewer task (`review:<taskId>`) when a high-impact task is marked dispatched: `taskType: 'review'`, `capabilities: ['review']`, `impact: 'routine'`, `dependsOn: [<taskId>]`, `origin: 'reviewer-gate'`, idempotent, never spawns a review of a review
- `recordReview(plan, {taskId, agent, outcome, findings, at})` storing `task.reviewer = {agent, outcome, findings, at}` (`accept | reject`)
- `markTaskAccepted` enforcement for `impact === 'high'`:
  - missing `task.reviewer` → `review-required`
  - `reviewer.agent === task.dispatch.agent` → `reviewer-not-independent`
  - `reviewer.outcome !== 'accept'` → `review-rejected`
  - any finding with `severity: 'blocking'` and `resolved !== true` → `review-findings-unresolved`
- Routine tasks accept without a reviewer
- `validatePlan` surfaces a missing or failing review on a dispatched high-impact task as a blocking finding
- CLI: `workplan task-review <plan-id> --task <id> --agent <reviewer> --outcome accept|reject [--finding "text" ...] [--json]`

## How to verify
```bash
cd /home/orca/projects/.worktrees/providers-tooling-foundation
git diff 93694cd...19c6496
node --test test/reviewer-gate.test.mjs test/plan.test.mjs
```

## Specific questions
1. Does `markTaskDispatched` create `review:<taskId>` idempotently for `impact === 'high'`, and does `normalizePlan` preserve `origin: 'reviewer-gate'` and `task.reviewer` without creating recursive review tasks?
2. Can `review:<taskId>` be dispatched while the implementation task is in `verifying` (before `accepted`), without being blocked by the dependency check that requires ordinary tasks to wait for `accepted`?
3. Does `markTaskAccepted` enforce all four rejection codes (`review-required`, `reviewer-not-independent`, `review-rejected`, `review-findings-unresolved`) for high-impact tasks?
4. Does `workplan task-review` support multiple `--finding` flags and persist the review record cleanly?
5. Was the out-of-scope `package-lock.json` removed before merge (`19c6496`)?

## Scope boundary
In scope: only `src/plan.mjs`, `src/assessment.mjs`, `src/cli.mjs`, `test/reviewer-gate.test.mjs`. Anything else in `93694cd...19c6496` is a scope finding.

## Acceptance criteria for the review
- [ ] Findings labelled blocking/nonblocking with file and line
- [ ] Exact test command and real output included
- [ ] Unverified areas stated
- [ ] No implementation file modified

## Constraints
- Read-only: do not edit, commit or push anything

## Recorded review outcome (2026-11-21)
- **Reviewer:** `agy` (`gemini-4-argon`, independent session)
- **Outcome:** `accept` (0 blocking findings, 3 nonblocking observations)
- **Diff verified:** `git diff --stat 93694cd...19c6496` (`src/assessment.mjs` +13/-2, `src/cli.mjs` +17/-1, `src/plan.mjs` +42/-1, `test/reviewer-gate.test.mjs` +84; generated `package-lock.json` dropped in `19c6496`)
- **Tests verified:** `node --check src/plan.mjs src/cli.mjs src/assessment.mjs` (ok); `node --test test/reviewer-gate.test.mjs test/plan.test.mjs` (22/22 pass)
- **Nonblocking notes:**
  - `n1`: Re-dispatching a recovered high-impact task clears `task.reviewer` (`src/plan.mjs:926`), while an already-created `review:<taskId>` row keeps its prior task state unless reset.
  - `n2`: `amendPlan` (`src/plan.mjs:1122-1142`) carries over `state`/`result`/`dispatch`/`attempt`/`failure`/`recovery` from `prior` without explicitly copying `prior.reviewer` or `prior.origin` when omitted from `patch.tasks`.
  - `n3`: `workplan task-review` CLI parser (`src/cli.mjs:581-582`) skips a `--finding` argument if the finding text itself starts with `--`.
