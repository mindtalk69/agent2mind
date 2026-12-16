# Fix 1: supervisor reassess-loop, agy review findings (reject)

Base: branch `agent/codex/assessment-reassess-loop-run-2` (head `849ae9d`). Same worker. High-impact core, independent re-review follows.
Verdict with line numbers and repro: `tasks/reviews/assessment-reassess-loop-review-2026-12-16.verdict.json`. The loop is fixed (5 of 6 new tests fail on main, 258 assessment tests and 2867 full pass); two behaviours it must NOT lose are broken.

## B1 (blocking): the 5-minute cooldown hides a lane going down
`checkAvailability` is gated by `now - last >= reassessCooldownMs`. If a reassessment just ran and the PROPOSED lane then becomes unavailable (or every eligible lane becomes blocked) within 5 minutes,
`tick()` skips the eligibility check and the job stays `qualified` for up to 5 minutes instead of moving to a fallback or `blocked`.
Fix: the cooldown applies only to benign churn. A cheap O(1) test on the already-read snapshot decides whether to bypass it: the job's stored proposed agent/model is no longer `enabled && ready && dispatchable`
with the model available, or its agent is gone from the snapshot, or the stored eligible set has no member left. In those cases run the eligibility check and reassess at once, even inside the cooldown. Also for `requires: ['capacity']` jobs whose current status is `blocked`.

## B2 (blocking): a changed escalation reason is not reported
`waitReportKey(state, requires)` hashes only the state and requires, and `store.submit` copies `previousWait` onto every reassessment, so an `awaiting-orchestrator` or `blocked` job that is reassessed
and lands in the same state with a DIFFERENT reason (JEV escalating for goose instead of codex, another hold condition) suppresses `supervision.report` and the inbox notice.
Fix: include the proposed agent/model and a hash of the hold or escalation reason (summary/detail, JEV outcome and verdict) in the key, so only a truly identical wait is suppressed.

## S1 (should-fix): no re-ranking when status is queue
`rankLocalShortlist` runs only for `current.status === 'eligible'`; for `queue` (eligible lanes busy) the proposal order differs from the evidence-ranked one and an unrelated hash change triggers a spurious
reassessment that flips `requires` from dispatch-authorization to capacity. Re-rank whenever the shortlist is non-empty.

## S2 (should-fix): identity check in store.submit
`all.get(expected.id) !== expected` returns duplicate:true after any full journal reload (compaction, rotation, mtime change at constant size) even when the job did not change, delaying reassessment.
Compare by value of the fields that identify the record (`run`, `updatedAt`, `state`) instead of object identity; keep the race protection (two ticks must not both replace one record).

## N1 (cost): per-tick eligibility check
When snapshots diverge the hash stays different, so `checkLocalEligibility` runs every tick per qualified job: measured 4.9 ms to 21 ms at 10 jobs and 7.6 ms to 321 ms at 200 jobs on the event loop.
Memoize in the supervisor by (job id, capsHash): run the check once per distinct pair, not once per tick. Evict on job state change. State the new per-tick cost at 10/50/200 jobs in the report.

## Tests (each must fail on the current head)
(a) proposed lane down inside the cooldown reassesses at once; unrelated lane flapping still does not; (b) same wait state with a different escalation reason still reports and reaches the inbox; an identical one does not;
(c) queue-status job with an unrelated hash change makes no reassessment and keeps `requires`; (d) reassessment survives a forced full reload between `view()` and `submit()`, and two racing ticks still produce one record;
(e) the memo: N ticks with a stable divergent hash call `checkLocalEligibility` once per job. Keep the 6 existing tests; no existing assertion elsewhere changed.

## Acceptance
`node --check src/assessment.mjs && node --test test/assessment-reassess-loop.test.mjs test/assessment-*.test.mjs && bash -lc 'npm test'`. Files: `src/assessment.mjs`, `test/assessment-reassess-loop.test.mjs`, `tasks/reports/assessment-reassess-loop.md` (update with the new costs and the findings table).
