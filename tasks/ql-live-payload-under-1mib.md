# Task: live feed payload under 1 MiB (the Orca plugin is disconnected)

Type: core · Impact: high (the Orca panel shows no live state)

## Problem
Inside Orca the plugin cannot open an EventSource (`agent2mind-orca/src/bridge.js:21`). It polls
`GET /api/live/state?source=orca` through the `agent2mind.proxy` panel handler, and the Orca host
refuses any handler answer over 1 MiB. The panel shows:
"Disconnected … (agent2mind.proxy answered with more than 1 MiB)".

Measured on 7417 (2026-12-12):

| Payload | Size |
|---|---|
| `/api/live/state?source=orca` | 1,254,229 B |
| `/api/live/state?source=dispatch` | 1,266,835 B |
| `snapshot.coordination` | 1,251,983 B (everything else is < 20 KB) |
| `coordination.handoffs` (118 handoffs) | 411,897 B, of which each handoff's `events` array is 282 KB |
| `coordination.projects` (per-project copies of handoffs, assessments, notifications) | 589,015 B, of which handoff `events` are 282 KB |

**No dashboard code reads `handoff.events`.** Checked: `public/*.js` and the vendored Orca copy.
The client uses `eventCount`, `lastType`, `lastDetail`, `lastAt` and the timestamps.

## Change
1. `src/server.mjs` `collectCoordinationLive()` builds the value the live feed sends. Produce the
   **live view** without `events` on any handoff: in `fleet.handoffs` and in every
   `projects[p].handoffs`. Keep `eventCount` and every other field.
   - Do it once per cache fill, inside the same `COORDINATION_CACHE` entry, so the value keeps a
     stable reference between polls. The `createCoordinationWithClaudeMemo` identity and the
     `coordinationSignature` WeakMap hit depend on that.
   - Put the stripping in an exported pure helper in `src/live-state.mjs`:
     `export function liveCoordinationView(coordination)`. It returns a new object and never mutates
     its input.
2. `GET /api/coordination` (`src/server.mjs` ~line 581) **keeps** the full handoff events. MCP tools
   and tests may read them. The full value and the live view may share the cache entry; only the
   live feed uses the view.
3. Byte guard: the live snapshot must stay under **900,000 bytes** of serialized JSON for today's
   data. Add no truncation logic beyond the stripping. If the stripped payload is still over
   900 KB, stop and report the per-section sizes.

Files: src/server.mjs, src/live-state.mjs, test/live-feed-payload.test.mjs, tasks/reports/ql-live-payload-under-1mib.md

## Tests (in `test/live-feed-payload.test.mjs`)
- `liveCoordinationView` removes `events` from top-level and per-project handoffs, keeps
  `eventCount`/`lastType`/`lastAt`, and leaves its input unchanged (`structuredClone` before/after
  deep-equal).
- Calling it twice on the same input gives deep-equal output, and the server path caches the view
  per cache fill. Assert identity through an exported memo, or assert that the server calls the
  helper once per fill; either is acceptable if the test fails when the caching is removed.

## Measurement (report)
- Start a scratch server on `127.0.0.1:7319` from a `git archive` of your **committed** head, with
  read-only copies of `~/.config/agent2mind/*.jsonl` in a temp dir. Never write the originals and
  never contact 7317 or 7417.
- Record the byte size of `/api/live/state?source=orca` and `/api/coordination`, before (base) and
  after (your head).
- Paste the raw `curl -w '%{size_download}'` lines.

## How to verify
```bash
node --check src/server.mjs && node --check src/live-state.mjs && node --test test/live-feed-payload.test.mjs test/live-state.test.mjs test/live-store.test.mjs test/coordination.test.mjs && grep -q 'liveCoordinationView' src/server.mjs && npm test
```

## Continuation (2026-12-12)
goose hit a rate limit after commit `e4bdec7`, which adds `liveCoordinationView` to
`src/live-state.mjs`. Your base is that commit. Review the helper, keep it if it is correct, and
finish the rest: server wiring with a cached view per fill, tests, and the measurement report.
