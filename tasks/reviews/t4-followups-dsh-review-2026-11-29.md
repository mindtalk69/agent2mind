# Independent review: T4+ follow-ups — base 5a51141, head f6c877a

Verdict: **accept**. No blocking findings. One should-fix (N1) and one test-coverage note
(N2); neither blocks merge under the brief's acceptance criteria.

## Classification and scope

- Reviewer: dsh/deepseek-flash. Read-only review; only this report and the verdict JSON were
  written. No implementation file touched, no server started on 7317/7417, no external network.
- Brief: `tasks/agent-codex-t4-followups.md` (committed on main). AGENTS.md "Current direction"
  rule 10 / `.agents/skills/karpathy-guidelines/SKILL.md` checked as well.
- Base `5a51141`, head `f6c877a` (single commit `f6c877a`, `agent(codex):
  agent/codex/t4-followups`). `git log 5a51141..f6c877a` shows exactly that commit.
- `git diff --stat 5a51141 f6c877a`: 4 files, +180/−6. `--name-only` is exactly the brief's
  `Files:` allowlist: `src/assessment.mjs`, `src/plan.mjs`, `test/plan-intake-wiring.test.mjs`,
  `test/review-gate.test.mjs`. No package/lockfile change, no new dependency, no out-of-scope
  implementation file. `git diff --check` clean; `git status --short data/` empty.
- Karpathy rule 10: the change is surgical (one injectable dep, one remembered-error field, one
  notice block, one supersede helper, one reset block, tests), adds no abstraction beyond the
  requested seam, and every changed line maps to brief items 1–3.

## What the change does (brief conformance)

1. **Intake notice (brief item 1).** `src/assessment.mjs:1206-1215` compares the current
   `planIntake.error` against the closure variable `previousPlanIntakeError` (`:654`), sends one
   `supervision.report` event shaped exactly as the brief requires only when the text changes
   (`status: 'blocked'`, `severity: 'high'`, `data.source: 'plan-intake'`, detail prefix + 300
   chars), sends nothing on a repeated error, and clears the remembered value on a successful
   tick. `src/notices.mjs:121-126` maps `blocked` to a `failure` notice, and the new test asserts
   that through `inboxNotices`.
2. **Injectable import (brief item 2).** `deps.importPlanIntake` is added at
   `src/assessment.mjs:627` with the exact default `() => import('./plan-intake.mjs')`; the tick
   call site (`:1192`) now awaits the dep inside the existing try. The default path is unchanged
   and the existing intake tests still pass.
3. **Stale review attempt (brief item 3).** `src/plan.mjs:992-994` clears `failure` (null),
   `revalidationRequired` (false) and `previousState` (null) on the reviewer-gate task when its
   implementation is re-dispatched. `src/assessment.mjs:697-698` adds
   `supersedeStaleReview()` using `report(job, 'superseded', ...)`; `report()` classifies
   `superseded` as `info` (`:683-691`). The successful-completion branch (`:1163-1166`) and the
   failure-ingestion branch (`:1179-1183`) both supersede instead of blocking for a stale
   review. A superseded job is final for intake (`src/plan-intake.mjs:7`), so the next intake pass
   can submit a replacement for an intake-eligible task; for the reviewer-gate task itself,
   `src/plan-intake.mjs:20-21` excludes it and the review gate queues the fresh review.
4. **Tests.** Five regression tests were added: the exact intake event plus dedupe/reset, a scan
   failure reaching the bell, a stale failed review releasing intake, the `markDispatched` flag
   reset, and a stale successful reviewer-gate attempt superseded with a fresh review queued.

## Findings

### N1 — stale-attempt supersede is narrower than the brief: non-review attempts still block (should-fix)

`src/assessment.mjs:1164` and `src/assessment.mjs:1181` both gate the new final-state path on
`job.task.taskType === 'review'`. The brief's item 3 conditions the rule on the error code only:
"For the `stale-attempt` case ONLY (not `task-not-active`, not revision errors), save the job as
`superseded` (final)". Concrete scenario: plan task `T1` (`taskType: 'core'`) is dispatched as job
A; `recordFailure` → `authorizeRecovery` → `markDispatched` gives `T1` a new attempt B while A is
still `dispatched` (the plan functions permit this order: `src/plan.mjs:1088-1132`,
`:952-1000`). A then completes; `updatePlan` returns `stale-attempt`
(`src/assessment.mjs:1157`), but because `T1` is not a review task the code calls
`block(..., 'awaiting-orchestrator')` (`:1165`) instead of superseding. A is now non-final, and
`src/plan-intake.mjs:13` treats it as an active attempt, so a later queued/ready recovery of `T1`
would be skipped. I reproduced the state transition with the real plan/assessment exports: the old job
ended `awaiting-orchestrator` with summary "worker completed but plan could not enter
verification: stale-attempt".

This is not the reachable review deadlock: in the normal supervisor path `api.decide()`
retry/reassign commits the old job as `superseded` before submitting the replacement
(`src/assessment.mjs:1129`), and `markDispatched` returns `duplicate` while the plan task is still
dispatched (`src/plan.mjs:959-961`). It is therefore not a blocking finding. It is still a
deviation from the brief's "stale-attempt only" wording and leaves an abnormal plan-mutation path
with the same non-final blocker the brief set out to remove. Broaden the condition to any
`stale-attempt` (and rename the helper to `supersedeStaleAttempt`), or record explicitly why
non-review attempts must stay held.

### N2 — the intake-side stale test does not exercise the re-dispatch reset path (note)

`test/plan-intake-wiring.test.mjs:147-175` is the only test that proves plan intake submits a
replacement after a stale job. It puts the plan task with no `dispatch` (`:149-150`) and never
calls `markDispatched`, so `stale-attempt` fires because `task.dispatch` is null, not because the
plan task was "dispatched again"; the test would still pass if the `markDispatched` reset were
reverted. The reset path is covered separately by `test/review-gate.test.mjs:222-262`, but that
test's fresh review comes from the review gate (`reason: 'review gate'`), not from plan intake.
Together the two tests cover the brief's acceptance criteria, but no single test runs
reset → stale completion → intake submission. A future regression in that sequence could pass both
tests. Non-blocking coverage note.

## Checks performed

| Check | Command / method | Result |
|---|---|---|
| Diff scope | `git diff --stat/--name-only 5a51141 f6c877a` | 4 files, +180/−6, all in the brief's `Files:` allowlist |
| Diff hygiene | `git diff --check 5a51141 f6c877a` | clean |
| Syntax | `node --check` on `src/assessment.mjs`, `src/plan.mjs`, both changed test files | all pass |
| Brief's targeted verify | `node --test test/plan-intake-wiring.test.mjs test/review-gate.test.mjs` | 63 tests, 63 pass, 0 fail |
| Full suite | `npm test` | 1441 tests, 1441 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo (~19.2 s), exit 0 |
| Red check (tests are real regressions) | `git archive 5a51141` to a temp tree, copy the two head test files in, run the same targeted command | 63 tests, 58 pass, **5 fail** — exactly the five new tests |
| Data isolation | `git status --short data/` before and after the suite | empty |
| Intake event shape | New test asserts the full event minus `id`, the UUID shape, the 300-char detail cap, one event for repeated identical text, a second event after a successful tick, and `inboxNotices` → one `failure` | pass |
| Import default | Read `src/assessment.mjs:627`; existing intake tests pass with no override | default unchanged |
| Stale-review final state | New tests assert old job `superseded`, no `awaiting-orchestrator`, `report` event `{status:'superseded', severity:'info'}` and a fresh queued review | pass |
| `markDispatched` resets | Read `src/plan.mjs:992-994`; new unit test asserts `failure === null`, `revalidationRequired === false`, `previousState === null` | pass |
| Intake final states | `src/plan-intake.mjs:7` is `accepted/cancelled/superseded`; old job is superseded, replacement is `queued` | pass |
| Severity mapping | `report()` high-severity list excludes `superseded` (`src/assessment.mjs:686`); `inboxNotices` maps `blocked` to high/failure (`src/notices.mjs:121-126`) | info for superseded, high/failure for the intake notice |
| Implementation-stale probe | Real plan/assessment exports: stale `core` job after `markDispatched` re-dispatch | ends `awaiting-orchestrator`, confirming N1 |
| Direction / skill | Read AGENTS.md "Current direction" rule 10 and `.agents/skills/karpathy-guidelines/SKILL.md` | surgical, no dependency, no scope widening beyond the briefed seam |

## Areas not verified

- No live supervisor/Hermes tick with a real worker process; completion and stale behavior were
  exercised through the store-backed tests and one real-export plan probe.
- No server was started on 7317/7417 and no dashboard/UI rendering was checked.
- No external network, JEV, `gate-push`, provider or model-evidence call was made.
- The real coordination inbox was not written; tests inject `inbox`, and `git status data/` is
  clean.
- The review gate's live end-to-end invalidation of an in-flight review was not run; the code
  paths at `src/assessment.mjs:1163-1183` and `:1240-1295` and the new tests were used instead.
- The implementation's own completion report was not available in the branch; this review is
  against the diff, the brief, the tests and the surrounding code.

Docs: no README/GUIDE/HANDOFF update was required; the change is internal and those files do not
describe plan intake or review-gate internals.
