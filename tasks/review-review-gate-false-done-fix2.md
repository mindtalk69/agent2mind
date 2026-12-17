# Review 3 (read-only): review-gate false-done fix, round 3 (high-impact core)

Type: review. You write only a verdict file under tasks/reviews/; do not edit implementation files.
Range: `0ed766e..9d85916` on branch `agent/codex/review-gate-false-done-fix2` (codex). Review the whole change against `main`; the new part since your round 2 is small: 16 changed lines in src/assessment.mjs (`reviewVerdictOnDisk`, the cache eviction in `listReviewWorktrees`, an injected-reader exemption in `reportOverdueReview`, and `!overrides.readVerdicts &&` in the `readyVerdicts` filter) plus tests 18 to 24 and the report.
Round 2 verdict: `tasks/reviews/review-gate-false-done-fix-agy-review-2026-12-17.verdict.json` (blocking B2, should-fix S2, S3). Fix brief: tasks/review-gate-false-done-fix2.md.
Files: tasks/reviews/review-gate-false-done-fix2-agy-review-2026-12-17.verdict.json

Orchestrator results: 24/24 new tests (8 fail on the round 2 sources, 16 of 24 on main), 581 related, 2995 full pass; report: 50 verdict-recorded reviews add about 0.007 ms/tick with 0 git calls; steady tick 5.15 ms vs 5.24 ms.
Hermes' own gate failed again on this work, so yours is the only independent review.

## First: re-run your own round 2 reproductions
Your three hang cases (single legacy review with a pruned worktree, standalone review, two-review gate with a valid blocking reject on Review 1), the rejected-listing case, and the injected-reader case. State for each: fixed, or the failing output.

## Then probe what the new return values can break
1. **Remote runtime reviews.** `reviewVerdictOnDisk` now returns `false` when the listing succeeds and the branch has no worktree entry. A review run by a remote runtime adapter (the completion path uses `worktree: remote ? undefined : status.worktree`) has no local worktree, so the verdict may live elsewhere. After `reviewVerdictWaitMs`, does such a review that finished with a verdict get falsely reported as having none and held for the orchestrator? Look at what the remote path records in `completion` (`reviewVerdict`) and whether `needsReviewVerdictCheck` lets it past. If it can, show the case; this was your unverified area in rounds 1 and 2.
2. **Early report.** Is there any window where a review that is still legitimately finishing (verifying, completion just written, worktree entry not yet visible or the verdict file just being written) is reported inside the wait? The report requires the wait, but check the clock the wait is measured from (`reportedAt`, `completion.completedAt`, `updatedAt`): can it be stale for a re-dispatched or replaced review so the wait is already over?
3. **Eviction.** The rejected promise is evicted in a `.catch` that rethrows. Do concurrent consumers awaiting the same rejected promise all fail (acceptable) while the next one retries? Is there any path where the entry is evicted but a later, different successful entry is deleted by a late rejection (race on `worktreeLists.delete(root)`)?
4. **Injected reader exemption.** `if (parentId && overrides.readVerdicts) return;` in the overdue report: production never injects `readVerdicts`, but confirm nothing in src/ passes it (grep), and that the exemption cannot hide a real hang in production.
5. **Two-review gate bound.** With Review 1 valid reject and Review 2 legacy missing worktree, how long until the parent holds on Review 1's reject? The brief allows the wait plus one tick; measure it with the test clock, and also with Review 2 already past the wait.
6. **Regression and cost.** Non-review tasks, reassess-loop S1 and M1 behaviour, credits classification; steady tick at 200 jobs and with 50 verifying reviews of each kind (verdict recorded, legacy no field with a worktree present, legacy missing worktree after the wait).
7. Judge whether any of tests 18 to 24 would pass by accident.

## Output
Verdict JSON: accept|reject, findings (blocking, should-fix, note), checks performed, unverified areas. If you reject, say whether the remaining issue is bounded enough for a known limit.
