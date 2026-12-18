# Review gate: a review that fails at launch must be recoverable (revision 2)

> **Revision 2 (2026-12-18).** The first run (codex, branch `agent/codex/review-gate-launch-failure-core-r4973265845ad2df7-run-2`)
> stopped and wrote only a report, because test 3 of the first brief contradicted its own constraint: after one automatic
> replacement the slot budget is spent, so a manual `retry` or `reassign` from that second hold returns
> "review slot replacement limit reached", and the existing tests in `test/review-gate-replacement.test.mjs` (line ~166)
> require exactly that. The replacement limit stays unchanged. Tests 3 and 4 below are rewritten to match. The two source
> edits are the same as in revision 1; codex measured that they make the revision 1 tests 1, 2, 4 and 5 pass.
> Read the first report with:
> `git show agent/codex/review-gate-launch-failure-core-r4973265845ad2df7-run-2:tasks/review-gate-launch-failure-core-report.md`

Lane: core implementation. Impact: **high** (the review gate decides what gets accepted; a wrong change can let unreviewed
work through or strand work). An independent reviewer is mandatory and must not be the implementer.
Branch: `agent/<worker>/review-gate-launch-failure-core`, base `main`.

## What went wrong

On 2026-12-18 palette fix 3 was held because kilocode's gate review failed to launch (`spawn_error`; the model and lane were
healthy). Nothing in `decide()` could re-run it: `retry` answered "gate review must be replaced through the gate", and
`regate` answered "regate requires a failed quality gate hold". The same class of failure had earlier left a lane held busy
and a submission dropped. A launch failure is infrastructure, and the policy says infrastructure failures are retried or
redirected, not parked.

## Root cause (read these before changing anything)

All in `src/assessment.mjs`:

1. **Line ~2133**, the end of the dispatch-failure path in `runJob`. For a gating review (`job.task.reviewOf` set, not
   advisory) it only calls `report(job, 'awaiting-orchestrator', "... Dispatch status: failed (<error>) ...")`. It stores
   **no `failure` record**. The advisory path just above (line ~2129, `advisoryUnavailablePatch`) does record one.
2. **Line ~138**, `gateWorkerFailure(job)` requires `job.failure?.stopped && job.steps.dispatch?.branch && !job.failure.reviewOutput`.
   A launch failure has no failure record and no branch, so it is false.
3. **Line ~140**, `pendingReviewHold(job)` requires `job.steps.dispatch == null && job.failure == null`. A launch failure
   has a dispatch step (`status: 'failed'`), so it is false too.
4. In the gate loop (lines ~2955 to ~2993) such a review has no failure class, so `mayReplace` is false and the parent is
   held with `failureHold: null`. In `decide()` (line ~2484 to ~2513) a manual `retry` or `reassign` then falls through to
   "gate review must be replaced through the gate", because neither `pendingReviewHold` nor `gate.failureHold === job.id` holds.

## Files

Files: src/assessment.mjs, test/review-gate-launch-failure.test.mjs, docs/HANDOFF.md, tasks/review-gate-launch-failure-core-r2-report.md

`docs/HANDOFF.md`: one line in the review-gate section, if there is one, saying a launch failure of a gate reviewer is
recorded as a `dispatch` failure and replaced (or held) like any other reviewer failure. If there is no such section, skip it.

Do not touch any other file. Do not edit or delete any existing test; if an existing test fails after your change, stop and
report which one and why, instead of changing it.

## What to change

1. **Record the failure.** At line ~2133, when the job is a gating review (`job.task.reviewOf` and not `isAdvisory`), save
   a failure record on the review before reporting, in the same shape as the worker-failure record at line ~1592:
   ```js
   failure: { at: iso(deps.now()), agent: local.proposed.agent, summary: `dispatch failed: ${dispatchError}`, stopped: true,
     reviewOutput: false, evidence: { dispatch: { status: 'failed', error: dispatchError } },
     recommendation: { failureClass: 'dispatch', route: 'other', signal: dispatchError } }
   ```
   Use whatever patch mechanism `report` or `reportGate` already offers (see how line ~1589 passes `patch`). Every other job
   (an implementation task, an advisory review) must behave exactly as today.
2. **Teach the gate about it.** Add `const launchFailed = (job) => job.steps?.dispatch?.status === 'failed' && !job.steps.dispatch.branch;`
   next to `gateWorkerFailure`, and change `gateWorkerFailure` to accept `(job.steps.dispatch?.branch || launchFailed(job))`.
   Nothing else in the predicate changes.

That is the whole change. With it, the existing machinery does the rest: the automatic replacement at lines ~2966 to ~2987
picks another reviewer (the failed agent is excluded because `retry` is false), the replacement budget stays at 1 for a
non-pre-dispatch class (`reviewReplacementLimit`, line ~212), a second launch failure holds the parent with
`failureHold` set to that review, and a manual `retry` or `reassign` works through `decide()` because
`gate.failureHold === failed.id && gateWorkerFailure(failed)` is now true.

If you find the change needs more than this, stop and write the reason in a report file instead of widening it.

## Tests (write them first; the first four must FAIL on the unmodified code)

New file `test/review-gate-launch-failure.test.mjs`. Copy the `setup(t, ...)` helper and the `createTestAssessor` pattern from
`test/review-gate-replacement.test.mjs` (lines 1 to ~95); make the stubbed `dispatch` return `{ ok: false, error: 'spawn_error' }`
for the review of a chosen agent. Cover:

1. **Automatic reassign.** A gating review fails to launch and a fallback reviewer exists: the failed review has
   `failure.recommendation.failureClass === 'dispatch'` and `failure.stopped === true`; the parent stays `verifying`; a
   replacement review is submitted for a different agent; the parent's `reviewGate.replaced[0].class` is not a
   `pre-dispatch-*` class; the orchestrator is notified of the auto-recovery.
2. **Budget and hold.** The replacement also fails to launch: the parent becomes `awaiting-orchestrator`, its
   `reviewGate.failureHold` equals the second review's id, and no third review is created.
3. **Exhausted budget stays exhausted.** From the hold in test 2, `decide` with `retry` and with `reassign` both return
   `ok: false` with `review slot replacement limit reached`, and the parent stays held on the second review. This pins
   that the limit is unchanged. On the unmodified code the error is "gate review must be replaced through the gate", so
   this test fails before the fix.
4. **Manual recovery with budget left.** A launch failure when no replacement reviewer is eligible (no fallback lane): the
   parent is held with `failureHold` equal to the failed review's id. Then `decide({ decision: 'retry', by: 'claude' })`
   succeeds (`ok: true`, a new review job on the same agent), and a separate run with `reassign` (a second eligible
   reviewer enabled before the decision) succeeds on another agent. Neither returns "gate review must be replaced
   through the gate".
5. **Unchanged paths.** (a) An advisory review that fails to launch still produces an `advisoryVerdicts` entry with
   `unavailable` and holds nothing. (b) An implementation (non-review) dispatch failure still ends in
   `awaiting-orchestrator` with a summary containing `Dispatch status: failed (spawn_error)` and **no** `failure` record
   written by this path.

Before changing `src/assessment.mjs`, run the new file once and record that tests 1 to 4 fail. After the change they pass.

## Acceptance

- `node --test test/review-gate-launch-failure.test.mjs` passes; at least 6 tests; tests 1 to 4 shown failing before the fix.
- `node --test test/review-gate-replacement.test.mjs test/assessment-review-gate-false-done.test.mjs test/brief-committed.test.mjs` unchanged and passing.
- `npm test` passes with `# fail 0` and a `# tests` count at least 6 above the base.
- `git diff --stat main...HEAD` lists only the four files above.
- `src/assessment.mjs` changes by no more than about 25 lines.

## How to verify

```bash
node --check src/assessment.mjs
node --test test/review-gate-launch-failure.test.mjs
node --test test/review-gate-replacement.test.mjs test/assessment-review-gate-false-done.test.mjs test/brief-committed.test.mjs
npm test 2>&1 | grep -E "^# (tests|pass|fail)"
git diff --stat main...HEAD
```

## Constraints

- No new dependency. No change to JEV logic, the advisory path, plan-task failure recording (`recordPlanDispatchFailure`),
  replacement limits, or any `decide()` branch.
- No `.skip` or `.todo`, no weakened assertions, no secrets in logs or fixtures.
- Report in `tasks/review-gate-launch-failure-core-r2-report.md`: the failing-before output for tests 1 to 4, the final test
  counts, and anything surprising.
