# Fix round 2: R2 test speed (O1), same worker (goose)

Base: `agent/goose/ql-perf-live-poll-coalesce-fix` (dc14808). B2 and S1 are done there. The
measurement (B1) is now a **separate task**: do not measure here.

## O1: remove the 30 s test wait
`test/coordination-live-cache.test.mjs` waits `delay(30500)` for the coordination cache to expire.
- Start that test's server with `env: { A2M_COORDINATION_TTL_MS: '2000' }`. `startServer` in the
  test helpers takes `env`.
- Change the delay back to a short wait just past 2000 ms (for example `delay(2500)`).
- Optional: in `test/live-feed-payload.test.mjs`, start the server with `A2M_LIVE_POLL_FRESH_MS: '0'`
  and drop the 1100 ms wait, if the assertions still hold.

Keep each shell command under 60 s. Run `npm test` last; it is long, so run it in the background,
send its output to a file, and poll the file.

Files: test/coordination-live-cache.test.mjs, test/live-feed-payload.test.mjs

## How to verify
```bash
! grep -n "delay(30500)" test/coordination-live-cache.test.mjs && node --test test/coordination-live-cache.test.mjs test/live-feed-payload.test.mjs test/live-poll-coalesce.test.mjs && npm test
```
