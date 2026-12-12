# Fix round 3: ql-worker-isolation-cancel (same worker, agy)

Base: `agent/agy/ql-worker-isolation-cancel-fix2` (06ebc3a). Both reviewers (opencode S1, codebuddy B1,
2026-12-13) found one blocking issue. Everything else in fix2 was accepted.

## B1 (blocking), `src/assessment.mjs` about line 1913–1925
The new `AssessmentRunStopped` catch, for a dispatch that failed after a cancel, returns
`{ ok: true, job: stopped }` **before** the `if (plan) { recordFailure(plan, { stopped: true, … }) }`
block runs. A plan-backed task then stays in plan state `dispatched`, pointing at a cancelled
attempt:
- `markDispatched` treats a resubmit as a duplicate;
- `authorizeRecovery` requires `awaiting-orchestrator`;

so the task is stuck until someone repairs the plan by hand.

Fix: in that branch, record the plan-task failure before returning. Do it the same way the normal
failed-dispatch path does: `recordFailure(plan, { taskId: planTaskId, agent, stopped: true,
summary: 'dispatch failed after cancel; no worker started', evidence: [job.id, …] })`. Then return
the cancelled job. Keep the existing behavior for non-plan jobs.

## Test (add to `test/worker-isolation.test.mjs`)
For a plan-backed job: cancel while the dispatch is in flight, then fail the dispatch. The plan task
leaves `dispatched` and lands in the same state the normal failed-dispatch path produces (with
`plan.task.failed` recorded), and a recovery decision is possible. Also assert that a
non-plan job is unchanged.

Files: src/assessment.mjs, test/worker-isolation.test.mjs

## How to verify
```bash
node --check src/assessment.mjs && node --test test/worker-isolation.test.mjs test/runtime-adapter.test.mjs test/completion.test.mjs test/assessment-plan-recovery.test.mjs && npm test
```
