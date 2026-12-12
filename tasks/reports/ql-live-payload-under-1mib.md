# Live feed payload measurement — under 1 MiB (Orca plugin disconnected)

## Method

On 2026-12-12, measured the committed head `13cdf91` against base `e4bdec7` using fresh `git archive` exports extracted into a temporary directory. Each scratch server ran on `127.0.0.1:7319` with `0444` read-only copies of `~/.config/agent2mind/*.jsonl` and `/home/orca/projects/agent2mind/data/coordination.jsonl` (as `AGENT2MIND_SHARED_COORDINATION_LOG`) in the temp directory (`A2M_TOKEN=""`, `A2M_ASSESSMENTS=off`, `A2M_FLEET_AUDIT=off`, `A2M_GEO_REFRESH=off`, `A2M_CAPABILITY_REGISTRY=off`, `OPENROUTER_API_KEY=""`). Neither the original log files nor live ports `7317` / `7417` were touched.

## Results

| Endpoint | Base (`e4bdec7`) | Head (`13cdf91`) | Delta | Guard / Contract |
|---|---:|---:|---:|---|
| `/api/live/state?source=orca` | 1,273,087 B | 714,085 B | -559,002 B (-43.9%) | Under 900,000 B guard (`714,085 < 900,000`) and under 1 MiB |
| `/api/coordination` | 1,341,549 B | 1,341,549 B | 0 B | Keeps full `events` on all 110 handoffs |

In the `13cdf91` `/api/live/state?source=orca` snapshot:
- `handoffs` count: 110 (`0` with `events` property in `coordination.handoffs`, `0` in `coordination.projects[*].handoffs`).
- In `/api/coordination`: `110` of `110` handoffs retain their `events` array.
- Coordination section sizes in `head` `/api/live/state?source=orca`:
  `projects`: 290,011 B, `recent`: 208,330 B, `handoffs`: 124,457 B, `assessments`: 52,877 B, `notifications`: 34,607 B, `jev`: 581 B, `hermes`: 427 B, `plan`: 287 B, `counts`: 179 B, `claude`: 128 B, `collaboration`: 74 B, `generatedAt`: 26 B, `schemaVersion`/`project`/`observed`/`warnings`: 36 B total.

## Raw curl output

```text
base /api/live/state?source=orca status=200 size_download=1273087
base /api/coordination status=200 size_download=1341549
head /api/live/state?source=orca status=200 size_download=714085
head /api/coordination status=200 size_download=1341549
```

## Verification

- `node --check src/server.mjs && node --check src/live-state.mjs`
- `node --test test/live-feed-payload.test.mjs test/live-state.test.mjs test/live-store.test.mjs test/coordination.test.mjs`
- `grep -q 'liveCoordinationView' src/server.mjs`
- `npm test` (2,681 tests passing)

## Node 20 test fix (review B1 / N1)

- Split the server test in `test/live-feed-payload.test.mjs` into:
  1. HTTP stripping check against `/api/live/state?source=orca` and `/api/coordination` with no `node:module` hooks (runs on Node >= 20, using a stub `ORCA_CLI_COMMAND`).
  2. `registerHooks` cache-reuse trace check guarded by `{ skip: typeof (await import('node:module')).registerHooks !== 'function' && 'registerHooks needs Node >= 22.15' }`, with defensive `import * as nodeModule from 'node:module'` in the preload and back-to-back polls within `LIVE_TTL_MS`.
- Re-verified on Node `v22.23.3`: `node --test test/live-feed-payload.test.mjs` (11 passing), `! grep -n "^import { registerHooks }" test/live-feed-payload.test.mjs`, and `npm test` (2,682 tests passing, 0 skipped).
