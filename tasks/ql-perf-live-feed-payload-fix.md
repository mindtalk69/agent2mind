# Task: stall fix 7 — fix the two failing payload tests (gate failure)

Type: core

## Goal
Branch `agent/goose/ql-perf-live-feed-payload-r4369b728f68816d3` (head 353ed8e) failed the quality
gate. Two of its own new tests fail every time; the orchestrator reproduced it 3 out of 3 times in
the worktree:

1. `coordination ignores ageMs until refresh…` (`test/live-feed-payload.test.mjs:22`,
   `assert.ok(patch.coordination)`).
   - Cause: `COORDINATION_REFRESH_MS` is read from `process.env` once, when the module loads
     (`src/live-state.mjs`, top of file). The test never sets it, so the 30 s default applies and
     the 230 ms wait never triggers the refresh.
   - Fix:
     - Add a `coordinationRefreshMs` option to `createLiveFeed`. Its default is
       `Number(process.env.A2M_LIVE_COORDINATION_REFRESH_MS) || 30000`, read when the feed is
       created, not when the module loads.
     - Use `now()` (the injectable clock) instead of `Date.now()` for `coordinationSentAt` and
       the refresh check.
     - The test passes `coordinationRefreshMs: 200`.
2. `task-only patches omit unchanged sections…` (`:42`, `'agents' in patch` is true).
   - Cause: the test changes the task lifecycle from `queued` to `running`. Agent states and counts
     are derived from tasks, so they really change, and including them is correct.
   - Fix the **test**: change a field that does not feed `deriveAgentStates`,
     `countsFromTasks` or `reviewFromTasks` (for example `title` or `detail`). Then assert that
     `agents`, `review` and `counts` are absent. Keep the second half, where an availability
     change includes `agents`.
   - Also add a case where a lifecycle change includes `counts`.

Keep everything else on the branch as it is, and keep the report. Check that
`tasks/reports/ql-perf-live-feed-payload.md` has raw command output for every number. If the
10-minute before/after measurement was not run, run it now as the brief requires, with progress
printed every 60 s.

Files: src/live-state.mjs, test/live-feed-payload.test.mjs, tasks/reports/ql-perf-live-feed-payload.md

## How to verify
```bash
node --check src/live-state.mjs && node --test test/live-feed-payload.test.mjs test/live-state.test.mjs test/live-store.test.mjs && npm test
```
