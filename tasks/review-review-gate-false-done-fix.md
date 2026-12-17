# Review 2 (read-only): review-gate false-done fix, round 2 (high-impact core)

Type: review. You write only a verdict file under tasks/reviews/; do not edit implementation files.
Range: `b747a46..98f47cb` on branch `agent/codex/review-gate-false-done-fix` (codex). Round 1 you rejected: `tasks/reviews/review-gate-false-done-agy-review-2026-12-17.verdict.json` (blocking B1, should-fix S1, notes N1, N2). Brief for the fix: tasks/review-gate-false-done-fix.md. The branch holds the round 1 code plus the fix, so review the whole change against `main`.
Files: tasks/reviews/review-gate-false-done-fix-agy-review-2026-12-17.verdict.json

Orchestrator results: 17/17 new tests (8 follow-up tests fail on the round 1 head, 11 of 17 fail on main), 360 related, 2988 full pass; report says 50 overdue reviews with verdicts cost 0.023 ms/tick and 0 git calls (round 1: 412 ms, 50 calls).
Hermes' own gate on this branch failed again (codebuddy exit 0 in 4 seconds, opencode and pi failed), so yours is the only independent review.

## First: did each round 1 finding get fixed? Reproduce your own probes
B1 (false hold after worktree cleanup, git call per tick), S1 (same agent retried after the rate-limit wait), N1 (blockquote), N2 (overdue hold reopenable by reassign). Re-run your earlier `probe-accepted-cleanup.mjs` and `bench-overdue.mjs` against this head.

## Then judge the new code, which is larger than the fix
1. **Per-tick git cache.** `listReviewWorktrees` caches one promise per `args[1]` for the whole tick. Is `args[1]` really the project root in `reviewWorktreeArgs`? Can two projects share a key, or one project use two roots? A verdict written during the tick after the listing: any stale-true or stale-false that lasts beyond one tick? Is a rejected promise cached and reused (every check that tick fails the same way)?
2. **Silent hang.** `reviewVerdictOnDisk` returns `undefined` (inconclusive) when the worktree is not listed or the lookup throws, and `reportOverdueReview` then does nothing. Can a review whose worktree is gone but whose verdict never existed (the original codebuddy case after cleanup) stay `verifying` forever with no report? That is the defect the task exists to fix. Show a case or say none.
3. **Gate verdict reading.** `deps.readVerdicts` is replaced by `readGateVerdicts` wrapping the cached lister, and `readyVerdicts` is now built in a loop with a new condition `readyVerdicts.length && (failed.length || readyVerdicts.length === reviewJobs.length)`. Compare to main: when is a gate now evaluated that was not, or skipped that was? Probe a gate with two reviews where one has a verdict and one is still running, and one failed and one verifying. Any other caller of `deps.readVerdicts` or `overrides.readVerdicts` (tests inject it) that now behaves differently?
4. **Replacement exclusion.** `failure.evidence?.reviewVerdictWaitMs == null` prevents the gate from auto-replacing an overdue review. Intended (the orchestrator reassigns)? Check that reassign through the parent gate works as N2 claims, and that a credits or rate-limit failure of the same review is still auto-replaced.
5. **Legacy records.** A stored review with a completion that has no `reviewVerdict` field, in each of: verifying, awaiting-orchestrator, accepted parent. The new `needsReviewVerdictCheck` and the precedence in `(review.steps.completion || reviewVerdictOverdue(review, now)) && await checkReviewVerdict(review) !== true` (check the parentheses and the short-circuit order).
6. **Cost.** Re-measure the steady tick at 200 qualified jobs, and with 50 verifying reviews of each kind (verdict recorded, legacy no field, overdue without verdict).
7. **Regression.** Non-review tasks, reassess-loop S1 and M1 behaviour untouched; the 9 first-round tests still pass; judge whether any new test would pass by accident.

## Output
Verdict JSON: accept|reject, findings (blocking, should-fix, note), checks performed, unverified areas.
