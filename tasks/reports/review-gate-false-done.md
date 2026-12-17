# Review gate false completion

Hermes checks the dispatched review worktree for the expected verdict before recording a successful review. Gate reviews use the verdict path derived from `reviewOf.reportPath`. Standalone reviews use the `.verdict.json` file declared in `Files:`. A verdict can enter verification even when it is uncommitted, and the review gate still validates its contents separately.

A zero-exit review without a verdict goes through failure classification with the worker's log. The CodeBuddy message classifies as `credits`, so Hermes marks the lane dry, notifies once, and queues the next eligible reviewer under the existing slot budget. For a short reported rate-limit reset, Hermes waits for the reported interval plus the existing one-minute grace period, then retries the same reviewer. Unknown failures and possible committed reviews with model errors go to the orchestrator.

`reviewVerdictWaitMs` defaults to 30 minutes. The overdue check skips reviews with a recorded verdict and reviews whose implementation has left `verifying`. Eligible reviews share one Git worktree listing per project per tick. A missing branch or worktree directory leaves the review pending for the next tick. When the worktree is available and the verdict is missing after the wait, the review moves to `awaiting-orchestrator` with an `unknown` failure and the branch and wait in the evidence. The current review and parent state are checked again before writing the hold. When that review is the only reason the parent is held, the orchestrator can retry or reassign it through the gate.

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

All eight follow-up cases failed against an archive of the previous head (`13722c7`, with the same source as `37f4537`). The original nine passed in that comparison.

| Follow-up regression | Result on the previous head |
| --- | --- |
| Accepted parent and recorded verdict, with the review worktree pruned | Review moved to `awaiting-orchestrator`. |
| Accepted parent and legacy review with a pruned worktree | Review moved to `awaiting-orchestrator`. |
| 200 qualified jobs and 50 overdue reviews with recorded verdicts | 50 Git calls in one tick. |
| Legacy reviews sharing one project | Five worktree listings in one tick. |
| Overdue gate review can be reassigned | Parent held before the timeout, without a gate recovery slot for the missing verdict. |
| Failed worktree lookup is inconclusive | Review moved to `awaiting-orchestrator`. |
| Five-minute reset retries the same reviewer | No reviewer dispatched after the wait with only the original lane available. |
| Credits wording in a Markdown blockquote | Classified as `credits`. |

## Supervisor tick cost

At 200 qualified jobs, the median tick took **5.577 ms on `main` and 5.557 ms with the patch**. Median CPU time was 5.585 ms and 5.565 ms. A control run sharing the unchanged store and fleet readers measured 5.493 ms and 5.494 ms wall time.

Each run used Node v22.23.3, 20 fixture agents, four lanes, an on-disk fleet, a temporary journal, and 1,000 interleaved ticks per version after 100 warm-up ticks. Both versions performed zero eligibility checks, worker status reads, or Git lookups for this workload. Completion polling reuses the dispatched jobs collected during the terminal-event scan on ticks without pending terminal emissions.

The follow-up benchmark used the same 200 qualified jobs, an accepted implementation, and 50 overdue reviews with recorded verdicts and real Git worktrees. The added reviews cost **0.023 ms per tick** on the fixed version, with zero Git calls.

| Version | Median with 200 qualified jobs | Median with 50 reviews added | Git calls per loaded tick |
| --- | ---: | ---: | ---: |
| Previous head (`13722c7`) | 13.164 ms | 412.390 ms | 50 |
| This fix | 7.075 ms | 7.098 ms | 0 |

Each version alternated baseline and loaded ticks in one Node v22.23.3 process. The previous head used 35 samples per workload after 10 warm-up ticks. The fixed version used 1,000 samples per workload after 100 warm-up ticks. These timings compare each loaded workload with its own baseline.

## Verification

| Check | Result |
| --- | --- |
| `node --check src/assessment.mjs && node --check src/delegation.mjs` | Passed |
| `node --test test/assessment-review-gate-false-done.test.mjs` | 17 passed |
| `node --test test/assessment-*.test.mjs test/delegation.test.mjs test/completion.test.mjs` | 360 passed |
| Related suite with `test/review-gate*.test.mjs` added | 574 passed |
| `bash -lc 'npm test'` | 2,988 passed |

The related and full suites ran with subprocess access after the sandbox returned `EPERM` for existing tests that spawn Git or Node. The project exposes no lint script.

## Known limits

Markdown blockquotes are skipped by the credits matcher. Unquoted prose such as “no credits” can still classify as `credits`. A quoted HTTP 429 can still match the existing rate-limit classifier.
