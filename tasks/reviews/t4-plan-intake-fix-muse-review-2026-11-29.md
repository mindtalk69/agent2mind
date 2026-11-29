# Review: t4-plan-intake-fix (codex, round 2) — muse review 2026-11-29

- task: `t4-plan-intake-fix`
- brief: `tasks/agent-codex-t4-plan-intake-fix.md` (commit `251b259`, on main)
- base: `5d3224b` (round-1 head), head: `dd2e044`
- worker: codex; reviewer: muse/muse-spark-1.3
- verdict: **accept** (no blocking findings)

## What was reviewed

`git diff 5d3224b dd2e044` touches exactly the two brief-allowed files —
[src/plan-intake.mjs](/home/orca/projects/.worktrees/agent2mind/agent-muse-review-t4-plan-intake-fix/src/plan-intake.mjs)
(+28/−12 logic) and
[test/plan-intake.test.mjs](/home/orca/projects/.worktrees/agent2mind/agent-muse-review-t4-plan-intake-fix/test/plan-intake.test.mjs)
(+55/−12). Cumulative diff against the original T4 base
(`c4813997f1b3441fe3f3c5cc07a36fcf6751246b`, from
`/srv/orca/briefs/agent2mind/codex-t4-plan-intake.base`) also touches only
those two files. `src/assessment.mjs`, `src/plan.mjs`, and everything else are
untouched, as required.

## Findings

None. No blocking, should-fix, or note-worthy items. Rationale per lead-note
check, each traced to a file:line and a concrete scenario:

1. Cross-revision dedupe (`src/plan-intake.mjs:10-18`) — the old
   `task.planRevision === plan.revision` equality is gone; any job with the
   same `planId` + `planTaskId` in a non-final state now occupies
   `activeJobs`, regardless of revision. `FINAL_JOB_STATES` (line 7) is
   unchanged: `accepted`, `cancelled`, `superseded`. Concrete: plan r2 task A
   with the r1 job still `dispatched` is not resubmitted (locked by the new
   test, below).
2. Skip reason (`src/plan-intake.mjs:111-115`) — reports exactly the
   brief-mandated shape `previous attempt still active (<jobId>, <state>,
   r<rev>)`, e.g. r1 job `dispatched` blocks the r2 submission with
   `previous attempt still active (<id>, dispatched, r1)`. Lines 14-17 prefer
   citing a job from another revision when several active jobs exist, so the
   orchestrator sees the stale attempt, not its own revision's.
3. Same-revision silence preserved (`src/plan-intake.mjs:24`) — a
   same-revision active job drops the task with `return []`, i.e. no `skipped`
   entry, exactly as round 1 behaved. Only the cross-revision case (where the
   orchestrator must see *why* r2 did not go) produces the skip reason.
4. `readyPlanTasks` same rule (`src/plan-intake.mjs:31`) — filters on
   `!activeJob && gate.dispatch`, so it returns `[]` while any attempt is
   active and the amended plan's tasks once the r1 job is final.
5. Failure-state coverage (`test/plan-intake.test.mjs`, test
   `holds intake while the task has an active or held job`) — each of
   `blocked`, `needs-clarification`, `awaiting-orchestrator`,
   `dispatch-unknown`, `dispatched`, `verifying` (+ pre-existing
   `awaiting-retry`) blocks both `readyPlanTasks` and `submit()` for the same
   revision, and every one of them on the r1 job blocks the r2 submission with
   the skip reason. This closes codebuddy S1.
6. Release on final (`test/plan-intake.test.mjs`, test
   `submits the new revision after the previous job becomes final`) —
   subtests for `cancelled` / `superseded` / `accepted`: r1 `dispatched`
   blocks r2, then the final state lets r2 through with
   `next.task.planRevision === 2`. This closes muse N1 / codebuddy N2: at most
   one live attempt per task, so nobody can run two attempts of one task at
   once. (Stopping the superseded worker itself remains the orchestrator's
   job, as the brief scopes it.)
7. Existing-test discipline — 10 pre-existing tests untouched and passing;
   the only modified test is the revision-scoped dedupe assertion, renamed to
   `deduplicates live jobs by plan and task across revisions ...` with
   `{ planRevision: 2 }` moved out of the "treated as different" list into an
   explicit blocks-now assertion. The brief allowed exactly this update, and
   the worker states it via the rename.
8. Karpathy rule 10 — surgical: 2 files, ~15 lines of logic, no new
   dependency, no weakened assertion, tests added before/around the fix
   covering every brief-mandated state.

## Checks performed

- `node --check src/plan-intake.mjs` — OK.
- `node --test test/plan-intake.test.mjs` — 15 pass, 0 fail (12 top-level:
    10 pre-existing + 2 new; 3 subtests inside the final-state test).
- `npm test` — 1411 pass, 0 fail, 0 skipped.
- `git diff 5d3224b dd2e044 --name-only` — only `src/plan-intake.mjs`,
  `test/plan-intake.test.mjs`.
- Read `src/plan-intake.mjs` in full; traced every `checkPlanTasks` /
  `readyPlanTasks` / `submitReadyPlanTasks` path above.
- Read the round-2 brief from `main` (commit `251b259`); every scope item 1–2
  and acceptance bullet is covered.

## Areas not verified

- `gate-push` / JEV behavior (no network, out of scope by constraint).
- Live-service runtime: no servers started (ports 7317/7417 untouched); the
  r1-blocks-r2 / r2-goes-after-final sequencing is proven by the
  store-backed tests, not against a running dispatcher.
- The companion codebuddy review verdict was not consulted (this verdict is
  written from my own findings only, per the brief).
