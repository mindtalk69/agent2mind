# R2 live-poll coalescing

Date: 2026-12-13. Scope: `src/live-state.mjs` and `src/server.mjs`; R1 supervisor cloning remains out of scope.

## Change

- `LiveFeed.refresh({ maxAgeMs })` now shares an in-flight collection, records the injected-clock completion time only after a successful collection, and returns a cached success within the requested freshness window. `refresh()` without options remains forced.
- `/api/live/state` uses `A2M_LIVE_POLL_FRESH_MS` (default 1000 ms) for unsubscribed HTTP polls. Incremental `patches` responses now return before `snapshot()` is called.
- Coordination caching has its own `A2M_COORDINATION_TTL_MS` (default 30000 ms). Journal signatures still invalidate the shared `/api/coordination` and live-feed entry immediately on writes. Consequently, time-derived `ageMs` values in `/api/coordination` may be up to 30 seconds old when no journal write occurs.

## Verification

```text
node --check src/live-state.mjs
node --check src/server.mjs
node --test test/live-poll-coalesce.test.mjs test/live-feed-payload.test.mjs test/live-state.test.mjs
```

Passed locally. The added tests prove concurrent refresh coalescing, freshness behavior, failed-collect retry behavior, forced default refresh, and that an HTTP `patches` response does not invoke `snapshot()`.

## Measurement

The requested five-minute base/head A/B measurement requires a committed head and therefore cannot be run from this uncommitted task worktree without violating the task's committed-head method. Raw poller logs are consequently not present yet. After the task commit is available, run the specified `git archive` scratch setup on `127.0.0.1:7319`, preserving raw logs under `tasks/reports/ql-perf-live-poll-coalesce/`, and record `/proc` start/end tick lines, CPU, live-poll mean/p95 server time, and empty-patch counts for base/head A/B.
