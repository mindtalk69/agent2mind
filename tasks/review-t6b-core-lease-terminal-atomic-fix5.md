# Review: T6b core — narrowed scope (round 5)

Independent review only. Do not edit implementation files.

## Objective
T6b was rejected twice (round 3: R1/R2; round 4: R1/R3/S2) because the failure transition spans several durable writes and each
round found another crash window. The operator narrowed the scope on 2026-12-14: do **not** make the failure transition
crash-recoverable. Round 5 starts from the round-3 head, puts `api.failure()` back to main's behavior (only the deterministic id
`<jobId>:<run>:result.reported` is kept), keeps the success-path pending `worker.done` with the restored owner report and inbox
notice, keeps idempotency over all indexed history, and requires `rec?.ok === true` to acknowledge a terminal event.
The report lists the known limits (failure transition not crash-recoverable, no carry across `reassess`, owner-notice loss window,
no cross-process lock, simulated boundaries only). Judge the change **against that scope**, not against full crash recovery.
This brief is committed on the branch because the automatic gate reviews are held by the brief-committed guard.

## Exact range
- base: `0f6a00b` (merge base with main)
- head: `edec18c` (branch `agent/agy/t6b-core-lease-terminal-atomic-fix5-r68682b917c07654a`; later commits only add task briefs)
Review `git diff base...head` for `src/assessment.mjs`, `src/coordination.mjs`, `test/assessment-terminal-emit.test.mjs`,
`tasks/reports/t6b-core.md`. Ignore `tasks/*.md` brief commits.

## Check
1. `api.failure()` is behaviorally the same as on main apart from the id: compare against main line by line (state, `block()`,
   `decide()`, scheduled recovery, emit order, the `duplicate` early returns). Any leftover failure-side marker, state change or
   changed guard is a finding. The 9 tests regressed in round 2 (`test/completion.test.mjs`, `test/assessment-orphaned-run.test.mjs`)
   pass unchanged.
2. Success path: one locked append writes `verifying` and the pending `worker.done`; restart replays it once; the owner
   `supervision.report` and `deps.inbox` notice are delivered once on the happy path. Is the report's description of the owner-notice
   loss window accurate?
3. Acknowledgement requires `rec?.ok === true`: confirm `recordCoordination` returns `ok: true` on every successful path (including
   the `duplicate: true` path) so a successful or duplicate record is acknowledged and nothing stays pending forever; confirm
   `{ ok: false }` and `{ disabled: true }` leave it pending.
4. Idempotency over all history: `recordCoordination` finds an old id through `readIndex` for both the shared and local files, the
   `limit: Infinity` change to `readCoordination` has no unintended effect on other callers, and a replay of an id older than 2000
   newer records appends no raw JSONL line.
5. The deleted failure-outbox tests are the ones listed in the report and no other test was weakened; no `.skip`/`.only`; the new
   tests fail on main's source (the orchestrator saw 6 of 7 fail there).
6. The report claims only what was run and lists the known limits.

## Verify (run, report exact output)
`node --check src/assessment.mjs && node --check src/coordination.mjs && node --test test/assessment-terminal-emit.test.mjs test/completion.test.mjs test/assessment-orphaned-run.test.mjs && bash -lc 'npm test'`
Run `npm test` in the background and poll; do not hold one shell call past 50 s. Expected total: 2754 passing.

## Deliverable
`tasks/reviews/t6b-core-lease-terminal-atomic-fix5-<reviewer>-review-<date>.verdict.json` with verdict accept|reject, findings (id,
severity blocking|should-fix|nit, file, line, summary, details), checks performed, unverified areas. A crash window that the report
lists as a known limit is **not** a finding unless the report misdescribes it.

Files: tasks/reviews/
