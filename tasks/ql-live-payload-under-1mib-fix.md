# Task: live payload under 1 MiB — fix: test must run on Node 20 (review B1)

Type: core

## Goal
Branch `agent/agy/ql-live-payload-under-1mib-cont-r058b8c5d30af1032` (head 0479dfc). The code and
the measurement are accepted (live state 1,273,087 → 714,085 bytes).

pi's blocking finding: the new integration test's preload imports `registerHooks` from
`node:module` (around line 282). That API exists only from Node 22.15, while `package.json` declares
`engines.node >= 20`. On Node 20 the child server fails to start, and `npm test` fails.

## Change (test only)
- Split the test in two:
  1. **Stripping over HTTP** (Node ≥ 20, no module hooks). Start the scratch server and GET
     `/api/live/state?source=orca` and `/api/coordination`. Assert that the live handoffs (top-level
     and per-project) carry no `events` and keep `eventCount`, and that `/api/coordination` still
     carries `events`.
  2. **Cache-reuse trace assertions** (the `registerHooks` preload). Guard them with
     `{ skip: typeof (await import('node:module')).registerHooks !== 'function' && 'registerHooks needs Node >= 22.15' }`.
     Also make the preload import `registerHooks` defensively, so that loading it never throws.
- Review N1 (nonblocking): if the cache-reuse assertion depends on 3 polls finishing within the 5 s
  `LIVE_TTL_MS`, poll back to back and add a comment saying why. Do not add sleeps.
- No change under `src/`.

Files: test/live-feed-payload.test.mjs, tasks/reports/ql-live-payload-under-1mib.md

## How to verify
```bash
node --test test/live-feed-payload.test.mjs && ! grep -n "^import { registerHooks }" test/live-feed-payload.test.mjs && npm test
```
