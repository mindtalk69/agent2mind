# Task: Server-spawning tests bind port 0 — remove the free-port race

Type: tests

## Goal
`test/geo.test.mjs` "setup and geo routes return cache-only snapshots behind the existing token gate" failed the
`ql-gate-cargo-tmp-debuginfo` gate on 2026-12-11 with `400 !== 401` after 0.5 s, and once more in that task's review
run. It passes alone. Cause: the test opens a listener on port 0, reads the port, **closes it**, then spawns
`src/server.mjs` with `PORT=<that port>`. Under full-suite parallelism another test can take the port in between;
our server fails to bind (`EADDRINUSE`, invisible because `stdio: 'ignore'`) and the test's requests reach the other
server. Ten more test files spawn the server the same way.

Fix: the server reports the port it actually bound, and tests start it with `PORT=0` through one shared helper that
reads that port and fails loudly if the server exits.

<!-- gate-push reads the bullets under "Files:" to prove the diff stayed in scope.
     The label must sit at column 0, and no comment may sit between it and the bullets. -->
Files:
- src/server.mjs
- test/helpers/server.mjs
- test/geo.test.mjs
- test/architecture-view.test.mjs
- test/coordination-live-cache.test.mjs
- test/notices.test.mjs
- test/project-role-policy.test.mjs
- test/workbuddy-key-route.test.mjs
- test/startup-responsive.test.mjs
- test/profile-routes.test.mjs
- test/roles-routes.test.mjs
- test/scan-async.test.mjs
- test/server-origin-guard.test.mjs

## Classification and review
- Required capabilities, tools, permissions and environment: Node ESM, `node --test`; loopback only, no network.
- Skills to load: none
- Complexity and ambiguity: moderate; mechanical but touches 11 test files.
- Incorrect-result impact: moderate (a test could silently stop checking what it checked; the server log line must
  stay correct for the live services on 7317/7417).
- Review depth: standard; check every converted test keeps its assertions, env and preload, and that the server
  change only affects the printed port.
- Independent reviewer: pending, Hermes picks a separate session and task; exclude the implementer
- Base: the commit that adds this brief
- Head or immutable artifact: <fill at review handoff>

## Scope
1. `src/server.mjs` line ~1946, inside the `server.listen(PORT, HOST, ...)` callback: print the bound port,
   `server.address().port`, instead of `PORT`. The rest of the line is unchanged, so with a fixed `PORT` the output
   is byte-identical (`agent2mind  http://<host>:<port>  (token required)` / `(loopback only, no token)`).
   `PORT=0` already parses (`Number('0')`). No other server change.
2. New `test/helpers/server.mjs` (no `test()` calls in it):
   ```js
   export async function startServer({ env = {}, args = [], cwd, timeoutMs = 20000 } = {})
   // -> { base, port, child, output: () => string, stop: async () => void }
   ```
   - spawns `process.execPath` with `[...args, 'src/server.mjs']` (args carries `--import <preload>` where tests use
     one), `cwd` default = repo root (`new URL('../..', import.meta.url)`), env `{ ...process.env, HOST: '127.0.0.1', ...env, PORT: '0' }`,
     `stdio: ['ignore', 'pipe', 'pipe']`;
   - collects stdout+stderr; resolves when stdout has a line matching `/^agent2mind\s+http:\/\/[^\s:]+:(\d+)/m`,
     with `base = http://127.0.0.1:<port>`;
   - rejects with the collected output if the child exits first or `timeoutMs` passes (and kills it);
   - `stop()` kills the child and awaits its exit (no-op if already exited).
3. In each of the 11 test files, replace the "listen on 0, read port, close, spawn with PORT, poll until fetch works"
   sequence with `const server = await startServer({ env: {...same env minus PORT/HOST...}, args: [...same preload args...] })`
   and `server.base`, with `t.after(() => server.stop())` or the existing `finally`. Keep every assertion, env
   variable, preload file, fixture and timeout as they are. Tests that read the child's stderr today (e.g.
   `startup-responsive.test.mjs` ~line 350) use `server.output()` instead. If a test needs something the helper
   cannot express, extend the helper's options rather than keeping the old pattern.
4. No test file keeps a pre-picked port: today exactly these 11 files pass `PORT: String(port)`; after the change none
   does (the verify greps for it). `test/run-template.test.mjs` already uses `PORT: '0'` and is out of scope.

## Acceptance criteria
- [ ] the server's startup line prints the bound port; identical output for a fixed `PORT`
- [ ] all 11 files start the server through `startServer` with `PORT=0`; assertions unchanged
- [ ] a server that fails to start makes the test fail with the server's own output
- [ ] full suite green 5 runs in a row

## How to verify
```bash
node --check src/server.mjs test/helpers/server.mjs && ! grep -nE "PORT: ?String\(port\)" test/*.test.mjs && node --test test/geo.test.mjs test/architecture-view.test.mjs test/coordination-live-cache.test.mjs test/notices.test.mjs test/project-role-policy.test.mjs test/workbuddy-key-route.test.mjs test/startup-responsive.test.mjs test/profile-routes.test.mjs test/roles-routes.test.mjs test/scan-async.test.mjs test/server-origin-guard.test.mjs && for i in 1 2 3 4 5; do npm test >/dev/null 2>&1 || { echo "run $i failed"; exit 1; }; done
```
