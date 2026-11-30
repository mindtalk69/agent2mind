# Independent review — assessment-requeue-loop-fix (codebuddy/hy3)

- **task**: `assessment-requeue-loop-fix`
- **brief title**: RQ1 fix round — requeue only when localEligibility no longer queues (B1), record/report a worker launched after a cancel (S1), persist before emitting run-scoped reports (N1), superseded/pre-dispatch cancel tests (N2)
- **base**: `fd5e253c0d72472d42c90230fe2699b5f87f723e` — **head**: `8950220603d5bd1036cc69fa7c56656cc74ac72f` (branch `agent/codex/assessment-requeue-loop-fix`)
- **files changed**: `src/assessment.mjs`, `test/assessment-supervisor.test.mjs`, `test/assessment-decide-guards.test.mjs` (only these three)
- **verdict**: **accept** — no blocking findings; F1 is should-fix, F2 is a note

## Summary

All four workstreams of the brief are implemented and every acceptance criterion is covered by a
test that demonstrably fails on the base:

- **B1** — tick step 2 no longer uses the stale stored `local.maxConcurrent`/`shortlist` pair. It
  calls the extracted `checkLocalEligibility()` (`src/assessment.mjs:719-725`), which rebuilds
  `activeWork()` and re-runs the full eligibility computation including workspace-overlap detection
  (`src/assessment.mjs:518`). The new supervisor test puts two jobs on the same file with three idle
  lanes; on base the old `projectActive.length < maxConcurrent && some(lane !busy)` test fires
  `capacity freed` on every tick despite the conflict, and on head it stays quiet until the holder is
  accepted.
- **S1** — `store.acknowledgeDispatchAfterCancel()` (`src/assessment.mjs:292-302`) records the
  launched branch under the terminal state without reopening it; the dispatch success path catches
  `AssessmentRunStopped`, calls it, and emits exactly one `supervision.report` with
  `requires: ['orchestrator-decision']` (`src/assessment.mjs:987-1000`). The job stays cancelled, so
  tick's completion poll (which only looks at `state === 'dispatched'`) never ingests the worker.
- **N1** — `jobWriters()` (`src/assessment.mjs:736-754`) now persists the report *before* emitting
  when `duringRun: true`, and emits from the saved job. A terminal guard that rejects the write
  therefore produces no `assessment.blocked`, no `supervision.report`, and no inbox entry.
- **N2** — the parameterized JEV-pending test covers both `cancel → cancelled` and
  `reassign → superseded`, and a separate test cancels on `dispatch.requested` and asserts zero
  `deps.dispatch` calls.

The extraction of `checkLocalEligibility` is faithful to the inlined code it replaces (same plan
task lookup via `task.planTaskId || task.id`, same implementer exclusion), and all existing
`report()`/`block()` call sites pass only options the new destructured signature supports. Scope is
clean: no other files were touched, no dependencies added.

Two non-blocking observations are recorded below.

## Findings

### F1 — New terminal-dispatch guard branches have no test coverage (should-fix)

`acknowledgeDispatchAfterCancel()` (`src/assessment.mjs:292-302`) deliberately handles four cases:
`cancelled` *and* `superseded`, each with dispatch status `requested` *or* `acknowledged`, plus a
`current.run !== run` bail-out. The only new test that reaches it
(`test/assessment-decide-guards.test.mjs:213-244`) pauses `deps.dispatch` and cancels while the
stored dispatch status is `requested`. None of the other branches are exercised:

- a `reassign`/supersede while a worker is launching — the code path is identical but the recorded
  state is `superseded`, and the report's `data.state` comes from `terminal.state`;
- cancel *after* `stage(job, 'dispatch', { status: 'acknowledged', ... })` succeeds but before the
  final `report()` persist — this is the only way dispatch status `acknowledged` enters the guard,
  and it also emits `dispatch.acknowledged` first, so the "exactly one orchestrator report" claim is
  unverified for that ordering;
- a reassess during the in-flight dispatch, where the id is reused with `run + 1` and the guard
  returns `null`, causing `AssessmentRunStopped` to propagate to `api.run`.

These are cheap to test with the existing `onRecord` hook (cancel on `dispatch.acknowledged`, reassign
on `dispatch.requested`) and they protect the exact new guard logic. Not blocking: the primary
acceptance case is covered and the guards fail safe (no state is reopened).

### F2 — Any non-queue local status is labelled `capacity freed` (note)

`src/assessment.mjs:1427` sets `reason = 'capacity freed'` whenever
`checkLocalEligibility(...).status !== 'queue'`. The function returns three statuses: `eligible`,
`queue`, and `blocked` (`src/assessment.mjs:510`, `:521-523`). So a fleet that becomes unreadable,
a missing/stale capability snapshot, or a loss of all eligible lanes also triggers a reassessment
with the reason `capacity freed` and a matching `triggered` entry. The subsequent run recomputes
eligibility and correctly ends in `blocked`, so there is no requeue loop; but the orchestrator-facing
reason is wrong and an unnecessary write/run is produced during a fleet or capability outage.
Restricting the condition to `status === 'eligible'` (and handling `blocked` explicitly if desired)
would make the reason truthful.

## Checks performed

- `git diff --stat fd5e253 8950220` — exactly the three allowed files; 218 insertions, 58 deletions.
- `node --check src/assessment.mjs`, `node --check test/assessment-supervisor.test.mjs`,
  `node --check test/assessment-decide-guards.test.mjs` → `NODE_CHECK_OK`.
- `node --test test/assessment-supervisor.test.mjs test/assessment-decide-guards.test.mjs` → **35 tests, 35 pass, 0 fail** (351 ms).
- `npm test` → **1578 tests, 1578 pass, 0 fail**, 0 skipped (51.6 s).
- Regression meaningfulness: extracted the base tree with `git archive fd5e253` into a temp dir,
  copied the head versions of the two test files into it, and ran the same targeted command →
  **31 pass, 4 fail**. The four failures are exactly the intended regressions:
  `capacity reassessment waits for conflicting work to end even with idle lanes`,
  `a dispatch acknowledged after cancellation records the branch and reports it once without ingesting completion`,
  `a terminal guard dropping a run-scoped report leaves no report event or inbox entry`, and
  `a successful run-scoped report sees the persisted state`. The temp dir was removed afterwards.
- Manual trace of the ordering guarantees: `report()` persists first only in the run-scoped writer
  (`src/assessment.mjs:744`), while `api.run` converts a thrown `AssessmentRunStopped` into
  `{ ok: true, job: e.job }` (`src/assessment.mjs:1052-1057`); the run-scoped report test asserts
  `persistedState === 'qualified'` on a success and no report on a dropped write.
- Karpathy guidelines: the change is surgical, reuses one small `checkLocalEligibility` helper and
  one `emitReport` helper for genuinely repeated work, and defines success in executable tests
  rather than prose.

## Unverified

- No live `agent-dispatch`/worker was launched; `deps.dispatch`, `deps.readRunStatus`, and
  `deps.inbox` are fakes in the tests. The claim that a worker launched after cancel is safe to leave
  for orchestrator cleanup rests on the recorded branch and the single report, not on an observed
  worktree cleanup.
- Cross-process races beyond the in-process `onRecord` hooks (two runners cancelling/dispatching the
  same id simultaneously, or a crash between `acknowledgeDispatchAfterCancel`'s write and
  `emitReport`) were not exercised.
- Whether downstream consumers of `supervision.report` treat `status: 'blocked'` with
  `data.state: 'cancelled'/'superseded'` as expected was not checked against `src/coordination.mjs`
  rendering or `src/notices.mjs` routing beyond confirming both consume the event by type.
- No external provider, network endpoint, or provider key was touched.
