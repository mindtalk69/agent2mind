# Independent review — codex t4-followups

- task: t4-followups
- reviewer: codebuddy/hy3
- base: `5a51141` · head: `f6c877a`
- brief: `tasks/agent-codex-t4-followups.md` (committed on main)
- verdict: **accept** (0 blocking, 0 should-fix, 2 notes)

## Scope and diff inspected

`git diff --stat 5a51141 f6c877a` reports 4 files, +180/−6:
`src/assessment.mjs`, `src/plan.mjs`, `test/plan-intake-wiring.test.mjs`,
`test/review-gate.test.mjs`. All four are on the brief's `Files:` allowlist;
out-of-scope files (`src/plan-intake.mjs`, `src/notices.mjs`, `public/`,
`src/server.mjs`, `data/`) are untouched. `git status --short data/` printed
nothing. Per the review constraints I wrote only the two report files.

## What the diff changes, against the brief

1. **Intake error notice** (`src/assessment.mjs:1206-1217`). After the intake
   block, `planIntake.error` is compared with `previousPlanIntakeError`, a
   closure variable declared at `src/assessment.mjs:654` inside
   `createAssessor`. A changed error emits exactly one `supervision.report`
   event through `deps.inbox(...)` with the exact shape the brief prescribes
   (`status: 'blocked'`, `severity: 'high'`, `data.source: 'plan-intake'`,
   `detail: 'Plan intake failed: ' + error.slice(0,300)`, random UUID, ISO now).
   The comparison covers both failure sources: a thrown import/scan
   (`catch` at `:1202-1204`) and the helper-reported scan failure read from the
   null/null `skipped` entry at `:1199-1201`. `src/notices.mjs` is unchanged, as required.

2. **Injectable import** (`src/assessment.mjs:627`, `:1192`). The deps block now
   has `importPlanIntake: overrides.importPlanIntake || (() => import('./plan-intake.mjs'))`,
   and `tick` calls `await deps.importPlanIntake()`. The default is byte-for-byte
   the original dynamic import, so production behavior is unchanged.

3. **Stale review attempt** (`src/plan.mjs:992-994`, `src/assessment.mjs:697-698`,
   `:1164`, `:1181`). `markDispatched` now also clears `failure`,
   `revalidationRequired` and `previousState` on the reviewer-gate task it
   resets to `queued`. A new `supersedeStaleReview` helper calls
   `report(job, 'superseded', ...)`; it is invoked at the two completion-loop
   sites that surface a `stale-attempt`:
   - `src/assessment.mjs:1164` — `markVerifying` via `updatePlan`
     (`:1154-1162`, stale check at `:1157`), the success/completion branch;
   - `src/assessment.mjs:1181` — `api.failure`
     (`:1175-1178`, stale check at `src/assessment.mjs:1050`), the failure
     ingestion branch.
   Both are guarded by `taskType === 'review'`, and both leave
   `task-not-active` and other errors on the existing `block(...,
   'awaiting-orchestrator')` path. Those are the only two completion-loop
   branches that return `stale-attempt`; the third stale check at
   `src/assessment.mjs:1124` lives in `api.decide`, outside the loop.

## Lead-note checks

- **Dedupe**: `test/plan-intake-wiring.test.mjs:92-133` drives four ticks in
  order — error, same error, success, same error — and asserts inbox counts
  1/1/1/2 plus a distinct UUID on the second event; a fifth tick with a
  301-char error asserts the detail is truncated to 300. The `finally`-free
  closure reset is correct: `startAssessmentSupervisor` creates one assessor at
  `src/assessment.mjs:1420` and calls `a.tick()` repeatedly at `:1487`, so the
  remembered error survives across ticks. Verified by reading both call sites.
- **Injectable import default**: unchanged, as above.
- **`taskType === 'review'` guard**: see finding N1.
- **`report()` severity for `superseded`**: `src/assessment.mjs:686` assigns
  `'info'` because `superseded` is not in the high-severity list; both new tests
  assert `{status:'superseded', severity:'info'}`.
- **`markDispatched` resets**: `src/plan.mjs:992-994`; the new
  `test/review-gate.test.mjs:200-220` first drives a review task through
  `recordFailure` + `authorizeRecovery` to set all three flags, then asserts
  they are `null`/`false`/`null` after the implementation is redispatched.
- **No deadlock with plan-intake final states**: `src/plan-intake.mjs:7` puts
  `superseded` in `FINAL_JOB_STATES`, and `:13` excludes final jobs from the
  active-job map that gates resubmission (`:113`, `:120-126`). The wired test
  at `test/plan-intake-wiring.test.mjs:150-175` asserts the stale job is
  `superseded` and the next tick triggers a fresh job with reason
  `'plan intake'`; the reviewer-gate variant at `test/review-gate.test.mjs:253-267`
  asserts the same for a successful stale attempt and that a fresh review is queued.

## Checks performed

- `node --check src/assessment.mjs`: exit 0.
- `node --check src/plan.mjs`: exit 0.
- `node --test test/plan-intake-wiring.test.mjs test/review-gate.test.mjs`:
  63 tests, 63 pass, 0 fail, 0 cancelled, 0 skipped.
- `npm test`: 1441 tests, 1441 pass, 0 fail, 0 cancelled, 0 skipped
  (numbered subtests `1..1438`), matching the implementer's 1441/1441 claim.
- `git status --short data/`: empty output.
- Karpathy guidelines (AGENTS.md rule 10, `.agents/skills/karpathy-guidelines/SKILL.md`):
  the diff is surgical (four allowlisted files), adds no abstraction beyond the
  one `supersedeStaleReview` helper used twice, no config knobs, and every change
  has a test. No adjacent formatting or unrelated code was touched.

## Findings

### N1 — Supersede is limited to `taskType === 'review'`; stale implementation attempts still block (note)

`src/assessment.mjs:1164` and `src/assessment.mjs:1181` both require
`taskType === 'review'` before superseding. The brief says "For the
`stale-attempt` case ONLY (not `task-not-active`, not revision errors)" — that
qualifier is about the error class, and the brief's item 3 is explicitly about
a stale *review* attempt, so the taskType guard is a faithful reading of scope.
**Concrete scenario outside that scope:** if an implementation plan task's
`dispatch.attemptId` were replaced while its earlier assessment job was still
`dispatched`, that job's completion would hit `stale-attempt` but fall through
to `block(..., 'awaiting-orchestrator')`; because `awaiting-orchestrator` is not
in `FINAL_JOB_STATES` (`src/plan-intake.mjs:7`), a fresh submission for that
plan task would be skipped as `previous attempt still active`. This is not
reached in the normal recovery path: `api.decide` sets the old job to
`superseded` at `src/assessment.mjs:1129` before submitting the replacement, so
it never enters the completion loop. Recorded as a scope judgment for the lead,
not a defect.

### N2 — The `reviewOf` failure branch has no stale-attempt check (note)

`src/assessment.mjs:1172-1173` handles a non-success completion of a job with
`reviewOf` by calling `report(job, 'awaiting-orchestrator', ...)`, with no
attempt-ID check. **Concrete scenario:** a review-gate job (which always carries
`reviewOf`, `src/review-gate.mjs:66`) whose plan review task was redispatched
fails with a nonzero exit; it lands in `awaiting-orchestrator`, a non-final
state, so it is not superseded. This does not deadlock resubmission: review-gate
jobs carry no `planId` (`src/review-gate.mjs:60-68`), so plan-intake ignores them
(`src/plan-intake.mjs:21` excludes `origin === 'reviewer-gate'`), and a fresh
review gets a new task id derived from the new implementation attempt
(`src/review-gate.mjs:39-41`). The brief also asks only for branches that
"return `stale-attempt`" — this branch returns none. Non-blocking observation.

## Unverified

- Live dispatch and services: no servers on 7317/7417, no external network.
  All job completions were simulated with injected `readRunStatus`/`record`;
  real worker status reads, JEV calls and lane eligibility were not exercised.
- Long-running supervisor behavior: only consecutive in-memory ticks were
  tested; a real coordination-inbox write (`writeInbox`,
  `src/assessment.mjs:601-607`) was not exercised, only an injected `inbox`.
- The multi-process/concurrent-claim case (two assessors completing the same
  stale review job) was not reproduced; reasoning is from the store claim guard
  at `src/assessment.mjs:1149` and `api.failure:1039-1043`.
- gate-push and JEV were not run (no tool/network in this review); scope was
  confirmed by direct `git diff` against the brief's allowlist.
