# Task: stall fix 7 — fix 5: client-equivalence test (acceptance (e) of the original brief)

Type: core

## Goal
Branch `agent/goose/ql-perf-live-feed-payload-fix4` was accepted by opencode and pi. Acceptance (e)
of `tasks/ql-perf-live-feed-payload.md`, client equivalence, was never implemented:
`test/live-feed-payload.test.mjs` never loads `public/live-store.js`. The series changes the wire
format, and the Orca plugin's vendored client consumes it. Patches now leave out `tasks`,
`removed`, `agents`, `review`, `counts`, `connection` and `coordination` when unchanged. This test
is the guard that the omission is safe.

## Change (test only)
Add one test to `test/live-feed-payload.test.mjs`:
- Load the client the way `test/live-store.test.mjs` does:
  `import '../public/live-store.js'; const LS = globalThis.LIVE_STATE;`. Create a store the way
  that file does.
- Build a `createLiveFeed` with a scripted fake `collect` and an injected clock, over **at least
  30 polls**. Cover:
  - a task lifecycle change;
  - a title-only change;
  - a task removed and a task added;
  - availability changes;
  - a coordination event change;
  - a `generatedAt` / `evidenceAgeMs`-only change;
  - a coordination refresh after `coordinationRefreshMs`;
  - one collect error followed by a recovery (a reconnect snapshot).
- Subscribe, and apply the first snapshot and then every emitted message to store A with
  `LS.applySnapshot` / `LS.applyServerMessage`.
- After the last poll, apply `feed.snapshot()` to a fresh store B.
- Assert that A and B are deep-equal on:
  - the task set: ids, lifecycle, state and title;
  - the agent records;
  - `meta.counts` and `meta.review`;
  - `coordination` (compare with `coordinationSignature`, so `generatedAt` and `*AgeMs` are
    ignored);
  - connection state.
- Exclude only client-local history (events and attempts) if it differs by design, and say why in
  a comment.

No change under `src/` or `public/`. If the test reveals a real mismatch, **stop and report it in
the report**, with the failing field. Do not change the client.

Files: test/live-feed-payload.test.mjs, tasks/reports/ql-perf-live-feed-payload.md

## How to verify
```bash
node --test test/live-feed-payload.test.mjs test/live-store.test.mjs && grep -q 'LIVE_STATE' test/live-feed-payload.test.mjs && npm test
```
