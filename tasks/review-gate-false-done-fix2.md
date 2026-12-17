# Fix 2: review-gate false-done, agy round 2 findings (reject)

Base: branch `agent/codex/review-gate-false-done-fix` (round 1 fix plus the review 2 brief). Same worker. High-impact core, independent re-review follows.
Verdict with line numbers: `tasks/reviews/review-gate-false-done-fix-agy-review-2026-12-17.verdict.json`. Keep everything agy confirmed fixed (B1 false hold, per-tick cost, same-agent retry, blockquote, reopenable overdue hold) and all 17 tests that pass today, except the two noted below.
Files: src/assessment.mjs, src/delegation.mjs, test/assessment-review-gate-false-done.test.mjs, tasks/reports/review-gate-false-done.md

Round 1 brief error to correct: it said "a failed worktree lookup (undefined worktree) must stay inconclusive". That merged two cases. Keep them apart:
- **Lookup failed** (the `git worktree list` call threw, timed out, or the stat failed with anything but "not found"): inconclusive. Retry next tick, never a hold.
- **Lookup succeeded and confirms the review has no verdict**: the listing answered and the branch has no worktree entry, or its directory is gone (`ENOENT`), or the directory exists without the verdict file. This is a confirmed "no verdict" and must not wait forever.

## B2 (blocking): a verifying review whose worktree is gone hangs forever
`reviewVerdictOnDisk` (around lines 188 to 200) returns `undefined` for both cases above. `reportOverdueReview` needs `=== false` and the gate's `readyVerdicts` filter skips anything not `true`, so a legacy or overdue verifying review whose worktree was pruned stays `verifying` with its parent, no alert, no hold. agy reproduced it: one review (silent hang, `inbox=0` after 5 hours), a two-review gate where Review 1 has a valid blocking reject verdict (never read because `readyVerdicts.length !== reviewJobs.length`), and a standalone review. This is the original codebuddy defect (worktree cleaned, no verdict ever) coming back through the new code.
Fix:
- `reviewVerdictOnDisk` returns `true`, `false`, or `undefined` as defined above: `false` for a confirmed missing worktree or directory (still requires the parent to be `verifying`, as now, so an accepted or merged review is never flagged).
- A still-verifying review that is past `reviewVerdictWaitMs` with confirmed `false` is reported once (existing report, existing `failure` record), then the gate sees it as failed and reads the sibling verdicts, so Review 1's reject is read within one tick of the report. A review not yet past the wait stays `verifying` as today, so the hang is bounded by `reviewVerdictWaitMs` plus one tick.
- Do not report on `undefined`.

## S2 (should-fix): rejected listing is cached for the whole tick
`listReviewWorktrees` caches `Promise.resolve().then(() => exec(...))` per project root and keeps a rejected promise. A transient failure during the overdue check (swallowed there) is then reused by `readGateVerdicts` for another review of the same project in the same tick, which holds that parent with "cannot read review files". Evict the cache entry when the promise rejects so the next consumer retries once. Keep one successful listing per project per tick.

## S3 (should-fix): injected readVerdicts is skipped
`readyVerdicts` calls `checkReviewVerdict` (git plus stat) before it calls `overrides.readVerdicts`, so a caller or test that injects `overrides.readVerdicts` for a legacy or overdue verifying review gets 0 calls. When `overrides.readVerdicts` is provided, do not pre-filter through the worktree check: all verifying and failed-with-output reviews are ready candidates, as on `main`.

## Tests (the new ones must fail on the current branch head)
1. Replace test 13 and test 15, which assert the hang: a legacy or overdue verifying review whose listing succeeded and shows no worktree, or whose directory is gone: before the wait it stays `verifying`, after the wait it is reported exactly once and its parent can be reassigned.
2. Keep a lookup that throws: no report and no hold, retried next tick (the existing inconclusive test stays).
3. Two-review gate: Review 1 has a valid blocking reject verdict (`reviewVerdict: true`), Review 2 is legacy with a missing worktree: within `reviewVerdictWaitMs` plus one tick the reject is read and the parent holds on it; Review 1 is never ignored longer than that.
4. Standalone review (no `reviewOf`) with a confirmed missing worktree: reported once after the wait.
5. S2: a listing that rejects once and then succeeds in the same tick: the second consumer retries and succeeds (exec called twice), no hold from the first failure.
6. S3: `overrides.readVerdicts` injected, legacy verifying review: it is called.
7. A review whose parent is `accepted` with a missing worktree: still untouched (B1 stays fixed). Per-tick cost with 200 jobs plus 50 reviews: unchanged from the current numbers (within about 1 ms).
Update the report: what changed, the lookup-failed versus confirmed-missing rule, the new numbers, known limits (unquoted prose, anything left).

## Scope guard
These are three bounded changes in the code codex wrote. If a fix needs a change outside `reviewVerdictOnDisk`, the `readyVerdicts` filter, `listReviewWorktrees` and the overdue report, stop, describe it in the report and leave it a known limit instead of widening the diff.

## How to verify
```bash
node --check src/assessment.mjs && node --check src/delegation.mjs
node --test test/assessment-review-gate-false-done.test.mjs
node --test test/assessment-*.test.mjs test/delegation.test.mjs test/completion.test.mjs
bash -lc 'npm test'
```
The new tests must fail on the current head; say which ones do.
