# Fix 1: review-gate false-done, agy review findings (reject)

Base: branch `agent/codex/review-gate-false-done` (head `37f4537` plus the review brief). Same worker. High-impact core, independent re-review follows.
Verdict with line numbers: `tasks/reviews/review-gate-false-done-agy-review-2026-12-17.verdict.json`. The credits wording, the verdict-file test for reviews and the exit-0 classification work (9 tests, 352 related, 2980 full pass; 6 of 9 fail on main). Keep all of that.
Files: src/assessment.mjs, src/delegation.mjs, test/assessment-review-gate-false-done.test.mjs, tasks/reports/review-gate-false-done.md

## B1 (blocking): reportOverdueReview acts on reviews that are already complete
Gate reviews stay in state `verifying` for good after their parent becomes `accepted` (around line 2891; plan-backed reviewer-gate tasks too, `src/plan.mjs` around line 898). `reportOverdueReview` (around lines 1558 to 1573, called around line 2736) examines EVERY `verifying` review older than `reviewVerdictWaitMs`, so:
1. Once an accepted or merged review's worktree is removed or pruned (and for old verifying reviews whose worktrees no longer exist), `reviewWorktree` is undefined, `hasReviewOutput` returns false without throwing, and the accepted review is moved to `awaiting-orchestrator` with a high-severity inbox alert. agy reproduced this with `completion.reviewVerdict === true`.
2. While worktrees exist it runs `git worktree list --porcelain -z` plus a stat on every tick for every such review: 38.65 ms/tick at 10 reviews, 376.57 ms/tick at 50 (baseline about 5.5 ms).
Fix:
- Do nothing for a review whose `completion.reviewVerdict === true`, and nothing when `reviewOf` references a parent that is no longer `verifying` (check the parent in the store view, no git call).
- Only a review that has no `reviewVerdict` field (legacy records) or `reviewVerdict === false`, and whose parent is still `verifying`, may reach the git check.
- For those, run `git worktree list` at most once per `projectRoot` per tick (cache it for the tick) and stat only what is needed.
- A failed worktree lookup (undefined worktree) must stay inconclusive, never a hold: today the missing worktree is treated as "no verdict".

## S1 (should-fix): the rate-limit wait then excludes the rate-limited agent
For a zero-exit rate-limited review (`recovery.route === 'same'`, short `delayMinutes`) the code waits until `failure.at + delayMinutes` and then calls `replaceGateReview(job, review, { by, roles, preDispatchClass })` without `retry: true`, so `replaceGateReview` excludes the failed agent (around line 1649). Waiting for the reset only to reassign to another lane defeats the wait (or fails with "no eligible replacement reviewer" when no other review lane exists). After the wait, retry the SAME agent (same `retry` semantics as the existing non-false-done same-route path). Also guard `recovery?.route` where it is read (around line 2910).

## N1 (cheap, do it): Markdown blockquote lines
`QUOTED_PROVIDER_LINE` does not skip Markdown `>` blockquote lines, so a worker that quotes "429 Credits exhausted" in a blockquote and exits without a verdict classifies as `credits`. Skip lines that start with `>` in the credits provider blocks. Unquoted prose such as "no credits" stays a known limit; record it in the report.

## N2 (small, do it or record it)
An overdue review moved to `awaiting-orchestrator` by `reportOverdueReview` has no `failure`, so `gateWorkerFailure(review)` is false, the parent holds with `failureHold: null`, and `decide({ decision: 'reassign' })` on that review answers "gate review must be replaced through the gate". Make the overdue hold reopenable (set a `failure` with class `unknown` and the no-verdict evidence, so the existing replace path applies) if it is a few lines; if it is not, say why in the report and leave it a known limit.

## Tests (add to the existing new test file; B1 tests and the S1 test must fail on the current head)
1. An accepted gate review with `reviewVerdict === true`, older than the wait, with its worktree removed: NOT moved, no inbox alert, state unchanged. Same with a parent that is `accepted`.
2. 50 verifying reviews with verdicts, past the wait, worktrees present: the number of `git` calls per tick is 0, and the per-tick cost at 200 qualified jobs plus 50 such reviews is within about 1 ms of baseline.
3. Several legacy overdue reviews (no `reviewVerdict`) of one project, parent still verifying: `git worktree list` runs once per tick for that project; one without a verdict is reported once; one with a verdict is not.
4. S1: a zero-exit rate-limited review with a 5 minute reset: no replacement before the reset; after it, the SAME agent is dispatched again (not excluded).
5. N1: a credits wording inside a `>` blockquote does not classify as `credits`; the exact codebuddy log still does.
6. All 9 earlier tests in the file still pass unchanged.
Update `tasks/reports/review-gate-false-done.md`: what changed, the new numbers, the known limits (unquoted prose, anything N2 you leave).

## How to verify
```bash
node --check src/assessment.mjs && node --check src/delegation.mjs
node --test test/assessment-review-gate-false-done.test.mjs
node --test test/assessment-*.test.mjs test/delegation.test.mjs test/completion.test.mjs
bash -lc 'npm test'
```
The new tests must fail on the previous head; say which ones do.
