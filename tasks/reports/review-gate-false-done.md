# Review gate false completion

Hermes checks the dispatched review worktree for the expected verdict before recording a successful review. Gate reviews use the verdict path derived from `reviewOf.reportPath`. Standalone reviews use the `.verdict.json` file declared in `Files:`. A verdict can enter verification even when it is uncommitted, and the review gate still validates its contents separately.

A zero-exit review without a verdict goes through failure classification with the worker's log. The CodeBuddy message classifies as `credits`, so Hermes marks the lane dry, notifies once, and queues the next eligible reviewer under the existing slot budget. For a short reported rate-limit reset, Hermes waits for the reported interval plus the existing one-minute grace period, then retries the same reviewer. Unknown failures and possible committed reviews with model errors go to the orchestrator.

`reviewVerdictWaitMs` defaults to 30 minutes. The overdue check skips reviews with a recorded verdict and reviews whose implementation has left `verifying`. A successful Git listing without an entry for the review branch, a deleted worktree directory, or an existing worktree without the verdict confirms missing output. A rejected or timed-out listing or a stat error other than `ENOENT` leaves the check inconclusive. The review stays pending and the supervisor tries again on the next tick.

After the wait, confirmed missing output moves the review to `awaiting-orchestrator` once, with an `unknown` failure and the branch and wait in the evidence. The current review and parent state are checked again before writing the hold. The gate then reads any ready sibling verdicts in the same tick, including blocking rejections. When the missing verdict is the only reason the parent is held, the orchestrator can retry or reassign the failed review through the gate. Standalone reviews receive the same overdue report.

The default reader and overdue checks share one successful worktree listing per project per tick. A rejected listing is evicted so the next consumer can retry within that tick. An injected `readVerdicts` supplies the gate's verdicts directly, including for overdue gate reviews whose worktrees are unavailable.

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
| Missing worktree during a legacy verdict lookup | Review moved to `awaiting-orchestrator`. |
| Five-minute reset retries the same reviewer | No reviewer dispatched after the wait with only the original lane available. |
| Credits wording in a Markdown blockquote | Classified as `credits`. |

Round two ran the updated 24-case file against an archive of the branch head (`2241040`). The following eight cases failed there and pass with this fix.

| Regression | Result on `2241040` |
| --- | --- |
| Shared listing across overdue legacy reviews (test 13) | Reviews with an absent or deleted worktree stayed `verifying`. |
| Missing gate worktree and reassignment (tests 15–16) | Both an absent listing entry and a deleted directory left the review `verifying` after the deadline. |
| Sibling blocking verdict (test 18) | The parent stayed `verifying` and the rejection went unread. |
| Standalone review with a missing worktree (test 19) | Stayed `verifying` without a report. |
| Failed listing followed by a second consumer in the same tick (test 20) | The parent was held with the cached listing error. |
| Injected reader before and after the deadline (tests 21–22) | The reader was called zero times. |

The 16 cases that passed on the original head also pass with this fix, including the throwing lookup, accepted-parent guards, and zero-Git test with 200 jobs and 50 recorded reviews.

## Supervisor tick cost

At 200 qualified jobs, the median tick took **5.577 ms on `main` and 5.557 ms with the patch**. Median CPU time was 5.585 ms and 5.565 ms. A control run sharing the unchanged store and fleet readers measured 5.493 ms and 5.494 ms wall time.

Each run used Node v22.23.3, 20 fixture agents, four lanes, an on-disk fleet, a temporary journal, and 1,000 interleaved ticks per version after 100 warm-up ticks. Both versions performed zero eligibility checks, worker status reads, or Git lookups for this workload. Completion polling reuses the dispatched jobs collected during the terminal-event scan on ticks without pending terminal emissions.

The follow-up benchmark used the same 200 qualified jobs, an accepted implementation, and 50 overdue reviews with recorded verdicts and real Git worktrees. The added reviews cost **0.023 ms per tick** on the fixed version, with zero Git calls.

| Version | Median with 200 qualified jobs | Median with 50 reviews added | Git calls per loaded tick |
| --- | ---: | ---: | ---: |
| Previous head (`13722c7`) | 13.164 ms | 412.390 ms | 50 |
| Round one follow-up | 7.075 ms | 7.098 ms | 0 |

Each version alternated baseline and loaded ticks in one Node v22.23.3 process. The previous head used 35 samples per workload after 10 warm-up ticks. The round one follow-up used 1,000 samples per workload after 100 warm-up ticks. These timings compare each loaded workload with its own baseline.

Round two repeated the workload in one Node v22.23.3 process, interleaving all four cases for 1,000 measured ticks each after 100 warm-up ticks. With all 50 reviews, the median fell by 0.098 ms. The added reviews cost about 0.007 ms per tick on this patch.

| Version | Median with 200 qualified jobs | Median with 50 reviews added | Git calls per loaded tick |
| --- | ---: | ---: | ---: |
| Original head (`2241040`) | 5.244 ms | 5.252 ms | 0 |
| Round two patch | 5.147 ms | 5.154 ms | 0 |

## Verification

| Check | Result |
| --- | --- |
| `node --check src/assessment.mjs && node --check src/delegation.mjs` | Passed |
| `node --test test/assessment-review-gate-false-done.test.mjs` | 24 passed |
| `node --test test/assessment-*.test.mjs test/delegation.test.mjs test/completion.test.mjs` | 367 passed |
| `bash -lc 'npm test'` | 2,995 passed |

The related and full suites ran with subprocess access after the sandbox returned `EPERM` for existing tests that spawn Git or Node. The project exposes no lint script.

## Known limits

Markdown blockquotes are skipped by the credits matcher. Unquoted prose such as “no credits” can still classify as `credits`. A quoted HTTP 429 can still match the existing rate-limit classifier.

An overdue check with a persistent lookup error or no recorded dispatch branch lacks evidence of a missing verdict. The default verdict reader can still hold a gate if validation fails on a review that already recorded a verdict.

## Known limits accepted at merge (2026-12-17, agy round 3 accepted)
- The remote runtime path (a2a/hermes) was verified with real git and `materializeArtifacts` and a mocked `readStatus`; no live run against a networked A2A server.
- Unquoted prose such as "no credits" can still classify as `credits`, and a quoted HTTP 429 line can still match the rate-limit classifier.
- The `commits=` count comes from the shared `agent-dispatch` script and was not changed.
