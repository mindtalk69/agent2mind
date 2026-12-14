# Review: T6b core — terminal save and coordination emit (final revision, after round 3)

Independent review only. Do not edit implementation files.

## Objective
Review the whole T6b core change. Round 1 (pi) REJECTED it with B1 (the failure path `result.reported` was not durable or
deterministic), B2 (the success-path owner `supervision.report` and inbox notice were dropped) and S1 (the idempotency lookup
only saw the newest 2000 events). The change was then fixed over three rounds; the last (agy) is the head below.
Why this review is a separate task: the automatic gate reviews are held by the new brief-committed guard because their
generated briefs live outside the project root, so this brief is committed on the branch instead.

## Exact range
- base: `5196da8c226d4f72ab3b314e66654d3a9ccb6baf` (5196da8, main when the branch was last rebased)
- head: `48102c8` (branch `agent/agy/t6b-core-lease-terminal-atomic-fix3-rdff65747b97480d2`; later commits there only add task briefs)
Review `git diff base...head` for `src/assessment.mjs`, `src/coordination.mjs`, `test/assessment-terminal-emit.test.mjs`,
`tasks/reports/t6b-core.md`. Ignore the `tasks/*.md` brief commits.

## Check
1. B1 closed: a worker failure persists its failure metadata, the state change and a pending `result.reported` marker in
   one locked append, with the deterministic id `<jobId>:<run>:result.reported`. Interrupt at both boundaries (after the
   append but before the emit; the emit throwing) and confirm exactly one event after restart ticks.
2. B2 closed: a normal successful worker still delivers the owner `supervision.report` and the `deps.inbox` notice, alongside
   `worker.done`. Judge the loss window the report documents (process dies between `markTerminalEmitPending` and
   `emitReport`): is it acceptable, and is the report's description of it accurate?
3. S1 closed: `recordCoordination` finds an old event id through the index over all history, not a bounded window; check the
   index handles the shared and local files and that lookup and append cannot race in one process.
4. The acknowledgement rule (`rec?.ok !== false`, so an `undefined` recorder result counts as recorded): is that safe in
   production, where `deps.record` can be disabled or fail? Could a disabled recorder silently drop a terminal event?
5. The state change inside `persistFailureTerminal` (`awaiting-orchestrator` or `awaiting-retry`): do recovery, retry
   scheduling and the block/reassign paths see the same states and `requires` as before?
6. The 9 previously regressed tests (`test/completion.test.mjs`, `test/assessment-orphaned-run.test.mjs`) pass unchanged; no
   existing assertion was edited, no `.skip`/`.only`.
7. The new tests would fail on main's source (the orchestrator saw 7 of 8 fail there).

## Verify (run, report exact output)
`node --check src/assessment.mjs && node --check src/coordination.mjs && node --test test/assessment-terminal-emit.test.mjs test/completion.test.mjs test/assessment-orphaned-run.test.mjs && bash -lc 'npm test'`
Run `npm test` in the background and poll; do not hold one shell call past 50 s. The expected total is 2755 passing.

## Deliverable
`tasks/reviews/t6b-core-lease-terminal-atomic-fix3-<reviewer>-review-<date>.verdict.json` with verdict accept|reject,
findings (id, severity blocking|should-fix|nit, file, line, summary, details), checks performed, unverified areas.

Files: tasks/reviews/
