# Task: a timeout retry continues from the worker's branch (recovery bug)

Type: core

## Goal
When a worker times out after committing, `recoveryForFailure` (`src/delegation.mjs:775`) returns
`{ route: 'same', continueFromBranch: true }`, and the hold says "continue from the worker's
branch". **Nothing reads `continueFromBranch`.** The `retry` decision in `src/assessment.mjs`
(around lines 2057–2111) resubmits `job.task` unchanged, so the new run starts from the original
`task.base`, and the worker's commits are dropped. It happened on 2026-12-08: retrying
`rp-r1-decision-profiles-fix3` started from fix2 without commit `a9f8e06`, and goose redid the
work from scratch.

Change:
1. **Task field.** Add `continueFrom` (a branch name or null) to the normalized task
   (`src/assessment.mjs` around line 227, beside `base`). Validate it with `dispatchArgErrors`, the
   same way as `base` (line 269); an option-looking value is refused.
2. **Retry sets it.** In the `retry` path, when the failed attempt's failure is `timeout`, its
   commits are > 0, and the decision is `retry` (same agent), set
   `continueFrom: job.steps.dispatch.branch` on the resubmitted task. A `reassign` never sets it,
   and a later retry of a run that already had `continueFrom` uses the newest failed branch.
   Also apply it on the automatic recovery path that produces the same `retry` (around line 1325),
   if that path builds the task separately.
3. **Dispatch uses it.** `src/runtimes/agent-dispatch.mjs`: pass
   `--base task.continueFrom || task.base`, in both the synchronous and the asynchronous runner.
4. **Review is unchanged.** `src/review-gate.mjs` keeps reviewing from `task.base`. Because the
   continued branch descends from it, the review covers all the work, both attempts. Add a test that
   proves it.

Tests (new; do not edit existing assertions):
- a timeout with 1 commit, then `retry`: the new task has `continueFrom` equal to the failed
  branch, and the dispatch argv has `--base <failed branch>`;
- a timeout with 0 commits, then `retry`: no `continueFrom`;
- a `reassign` after a timeout with commits: no `continueFrom`;
- an option-looking `continueFrom` (`--foo`) is refused;
- the review range base for a continued run is the merge-base with `task.base`, not the failed
  branch.

Files:
- src/assessment.mjs
- src/runtimes/agent-dispatch.mjs
- test/assessment-plan-recovery.test.mjs
- test/runtime-adapter.test.mjs
- test/review-gate.test.mjs

## Context
- Skills to load: none.
- Commit after each numbered change.
- Never use the real `~/.config` in tests.
- `src/assessment.mjs` is also touched by role-profiles R1 (a separate branch). Keep the changes
  local to the lines named here; the orchestrator will merge them in order.

## Classification and review
- Required capabilities: core; Node ≥20.
- Complexity: moderate. Impact: high (every recovery dispatch).
- Review: an independent reviewer through Hermes, plus an orchestrator line review.
- Base: main.

## Acceptance criteria
- [ ] The five tests above pass, and each fails on main.
- [ ] `npm test` gives 0 fail. Report the counts.
- [ ] `~/.config/agent2mind/env.sh` is unchanged by your test runs.

## How to verify
```bash
node --check src/assessment.mjs && node --check src/runtimes/agent-dispatch.mjs
node --test test/assessment-plan-recovery.test.mjs test/runtime-adapter.test.mjs test/review-gate.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies; no unrelated refactors.
