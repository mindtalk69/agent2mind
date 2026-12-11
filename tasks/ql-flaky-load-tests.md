# Task: make five load-sensitive tests robust under gate load

Type: tests

## Goal
On a machine with 24 cores and load above 70, the gate has failed nine times this week on tests
that pass when run alone. Each time the orchestrator had to rerun the gate by hand (see
`tasks/ROUTING-LOG.md` lines 526, 536, 538, 549, 556, 558 and 561). The earlier exec-file and
startup-responsive fix (`tasks/ql-flaky-timing-tests.md`, merged 2026-12-10) is the pattern to
copy: widen wall-clock budgets while keeping a check that still catches the real regression.

| Test | Failure seen under load | Change |
|---|---|---|
| `test/coordination-index.test.mjs` ~line 147 | `warm < cold / 5` wall-time ratio (warm 45.2 ms vs cold/5 44.9 ms) | Keep the structural assertion `warmRead.bytes <= selectedBytes + 8 KiB` at line 146, which proves that no full re-parse happens. Turn the wall-time ratio into a `t.diagnostic` line, not an assertion. |
| `test/notices.test.mjs` ~line 224 | `'dashboard server started'`: the server did not start before the test timeout | Raise the test timeout from 30000 to 90000. Pass `timeoutMs: 60000` to `startServer`. |
| `test/server-origin-guard.test.mjs` | `AbortSignal.timeout(2000)` on requests (line 22): the IPv6 subtest timed out | Raise the request timeout to 15000 and the test timeouts (lines 45 and 78) to 90000. Pass `timeoutMs: 60000` to `startServer`. |
| `test/a2a-gateway-service.test.mjs` ~line 78 | The loopback and SIGTERM test timed out | Raise the test timeout from 10000 to 60000, the card fetch `AbortSignal.timeout` from 2000 to 10000, the socket `timeout` from 1000 to 5000, and the `spawnSync` `timeout` from 5000 to 20000. Keep every assertion. |
| `test/geo.test.mjs` ~line 155 | `'server started'` failed under load | Raise the test timeout from 30000 to 90000. Pass `timeoutMs: 60000` to `startServer`. |

`test/helpers/server.mjs` keeps its default `timeoutMs` of 20000. The callers above pass a larger value.

## Acceptance
- No assertion is removed or weakened, apart from the coordination-index ratio becoming a
  diagnostic. No `.skip` or `todo`, and no deleted test.
- The verify command below passes. It runs the five files three times while 24 busy-loop
  processes load the CPU.
- `npm test` is green.

## Constraints
- Test files only. No change under `src/`. No new dependency. Never read or write
  `~/.config/agent2mind`.

Files: test/coordination-index.test.mjs, test/notices.test.mjs, test/server-origin-guard.test.mjs, test/a2a-gateway-service.test.mjs, test/geo.test.mjs

## How to verify
```bash
pids=""; for i in $(seq 24); do timeout 240 node -e 'for(;;){}' & pids="$pids $!"; done
ok=0; for r in 1 2 3; do node --test test/coordination-index.test.mjs test/notices.test.mjs test/server-origin-guard.test.mjs test/a2a-gateway-service.test.mjs test/geo.test.mjs || ok=1; done
kill $pids 2>/dev/null; [ $ok -eq 0 ] && npm test
```
