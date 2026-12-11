# Task: stall fix 7 — fix 6: equivalence test compares connection state only

Type: core

## Goal
On branch `agent/goose/ql-perf-live-feed-payload-fix5` (head 8d0f936), the new equivalence test fails
in the gate at `assert.deepEqual(a.connection, b.connection)` (~line 58): `at`, `since` and
`detail` differ.

The orchestrator checked this:
- The same test fails identically against **main's** feed code.
- Store B's connection metadata comes from the client itself. `LS.applySnapshot` stamps
  `detail: 'authoritative snapshot'` and the time the snapshot was applied.
- With connection compared by `state`, which is what the brief asked for, the test passes on both
  main and this branch. Tasks, agents, counts, review and coordination are all equal.

So the wire change is safe, and the assertion is over-specified.

## Change (test only)
- Replace `assert.deepEqual(a.connection, b.connection)` with
  `assert.equal(a.connection.state, b.connection.state)`.
- Add a comment explaining that `at`, `since` and `detail` are stamped by the client when it
  applies a snapshot, so they are client-local.
- Add one sentence to the report: the client-equivalence test passes; connection metadata is
  client-local.

Files: test/live-feed-payload.test.mjs, tasks/reports/ql-perf-live-feed-payload.md

## How to verify
```bash
node --test test/live-feed-payload.test.mjs test/live-store.test.mjs && grep -q 'LIVE_STATE' test/live-feed-payload.test.mjs && npm test
```
