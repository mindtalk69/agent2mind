# Task: stall fix 7 — fix 4: test the production memo, not a copy (review B1)

Type: core

## Goal
Branch `agent/goose/ql-perf-live-feed-payload-fix3` (head 8732c2e). The code and the measurement
are accepted: opencode accepted, and pi agrees on everything except one point. pi's blocking
finding: the identity test in `test/live-feed-payload.test.mjs` (~lines 10–23) implements its own
`memoize` and tests that copy. Reverting the memo in `src/server.mjs` would leave the test passing.

## Change
- In `src/live-state.mjs`, export a pure factory:
  `export function createCoordinationWithClaudeMemo() { … return (coordination, claude) => value; }`.
  It holds the last `coordination` reference, `JSON.stringify(claude)`, and the combined
  `{ ...coordination, claude }`. It returns the same object while both inputs are unchanged.
- `src/server.mjs` `collectCoordinationWithClaude` uses it:
  ```js
  const memo = createCoordinationWithClaudeMemo();
  // ...
  return memo(collectCoordinationLive(), CLAUDE.summary());
  ```
  Remove `COORDINATION_WITH_CLAUDE_CACHE`.
- In the test, import the factory from `../src/live-state.mjs`, delete the local copy, and assert:
  - same reference for unchanged inputs;
  - a new reference when the coordination reference changes;
  - a new reference when the claude summary content changes;
  - `coordinationSignature` is called once for repeated unchanged polls. Use the WeakMap path:
    pass the memo output to `coordinationSignature` twice and check that both calls return the
    identical string. A spy or counter is optional.
- No other change. Keep the report. A note in the report that the memo moved is enough; do not
  run a new measurement, because the behaviour is unchanged.

Files: src/live-state.mjs, src/server.mjs, test/live-feed-payload.test.mjs, tasks/reports/ql-perf-live-feed-payload.md

## How to verify
```bash
node --check src/live-state.mjs && node --check src/server.mjs && node --test test/live-feed-payload.test.mjs test/live-state.test.mjs test/live-store.test.mjs && ! grep -q 'COORDINATION_WITH_CLAUDE_CACHE' src/server.mjs && grep -q 'createCoordinationWithClaudeMemo' test/live-feed-payload.test.mjs && npm test
```
