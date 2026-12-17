# Review gate false completion

Hermes checks the dispatched review worktree for the expected verdict before recording a successful review. Gate reviews use the verdict path derived from `reviewOf.reportPath`. Standalone reviews use the `.verdict.json` file declared in `Files:`. A verdict can enter verification even when it is uncommitted, and the review gate still validates its contents separately.

A zero-exit review without a verdict goes through failure classification with the worker's log. The CodeBuddy message now classifies as `credits`, so Hermes marks the lane dry, notifies once, and queues the next eligible reviewer under the existing slot budget. A short reported rate-limit reset delays the replacement. Unknown failures go to the orchestrator. A possible committed review with a model error still holds for the orchestrator, preserving the gate's handling of that case.

`reviewVerdictWaitMs` defaults to 30 minutes. An overdue review still in `verifying` without a verdict moves to `awaiting-orchestrator` with the branch and wait in the summary. That state change is conditional on the current record, so concurrent ticks report the hold once.

The `commits=` count comes from the shared `agent-dispatch` script and was not changed. Implementation completion still uses that count. Credit recovery from a successful review requires persisted evidence that its verdict was found.

## Regression tests

| Test | Result against `main` (`218ea37`) |
| --- | --- |
| CodeBuddy credits exhaustion takes precedence over HTTP 429 at either exit code | Failed. Classified as `rate_limit`. |
| a zero-exit review with inherited commits and no verdict marks CodeBuddy dry and queues a replacement | Failed. Stayed in `verifying`. |
| a zero-exit review with a verdict enters verification | Passed. |
| an uncommitted standalone verdict is enough to enter verification | Failed. Moved to `awaiting-orchestrator`. |
| a Markdown report alone leaves the review on hold with an unknown failure | Failed. Entered `verifying`. |
| a zero-exit review with a short rate limit waits for the reset before replacement | Failed. Recorded no failure. |
| an overdue review without a verdict reports once while a review with a verdict stays verifying | Failed. No timeout report. |
| a zero-exit implementation with commits still enters verification | Passed. |
| ordinary rate limits and quoted test output do not classify as credits exhaustion | Passed. |

The baseline ran the new file against a temporary archive of `main` without switching branches.

## Supervisor tick cost

At 200 qualified jobs, the median tick took **5.577 ms on `main` and 5.557 ms with the patch**. Median CPU time was 5.585 ms and 5.565 ms. A control run sharing the unchanged store and fleet readers measured 5.493 ms and 5.494 ms wall time.

Each run used Node v22.23.3, 20 fixture agents, four lanes, an on-disk fleet, a temporary journal, and 1,000 interleaved ticks per version after 100 warm-up ticks. Both versions performed zero eligibility checks, worker status reads, or Git lookups for this workload. Completion polling reuses the dispatched jobs collected during the terminal-event scan on ticks without pending terminal emissions.

## Verification

| Check | Result |
| --- | --- |
| `node --check src/assessment.mjs && node --check src/delegation.mjs` | Passed |
| `node --test test/assessment-review-gate-false-done.test.mjs` | 9 passed |
| `node --test test/assessment-*.test.mjs test/delegation.test.mjs test/completion.test.mjs` | 352 passed |
| `bash -lc 'npm test'` | 2,980 passed |

The focused and full suites needed subprocess access after the sandbox returned `EPERM` for existing tests that spawn Git or Node. The project exposes no lint script.
