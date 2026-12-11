# Task: test-server-port-race fix 1 — restore the unauthenticated /api/geo 401 check

Type: tests

## Goal
Independent review (opencode, `asm-review-437edda02d9ceed9`) rejected `agent/omp/test-server-port-race` (`7f4def9` head
on base `48b84c8`) with one blocking finding:

- **B1:** in `test/geo.test.mjs`, "setup and geo routes return cache-only snapshots behind the existing token gate",
  the assertion `assert.equal((await fetch(base + '/api/geo')).status, 401);` was dropped. It is the only test of
  the `/api/geo` token gate, and the brief required every assertion to stay. The orchestrator confirmed it passes
  5/5 on this branch when restored.

Everything else in the branch was accepted (11 files on `startServer`, 5 green full-suite runs). Do not change it.

<!-- gate-push reads the bullets under "Files:" to prove the diff stayed in scope.
     The label must sit at column 0, and no comment may sit between it and the bullets. -->
Files:
- test/geo.test.mjs

## Classification and review
- Required capabilities, tools, permissions and environment: Node ESM, `node --test`; loopback only.
- Skills to load: none
- Complexity and ambiguity: low; one line.
- Incorrect-result impact: low.
- Review depth: light; confirm the line is back and nothing else changed.
- Independent reviewer: pending, Hermes picks a separate session and task; exclude the implementer
- Base: agent/omp/test-server-port-race
- Head or immutable artifact: <fill at review handoff>

## Scope
In `test/geo.test.mjs`, directly after `assert.ok(server.port > 0, 'server started');` add back:
```js
    assert.equal((await fetch(base + '/api/geo')).status, 401);
```
(before the `headers` line). No other change in any file.

## Acceptance criteria
- [ ] the unauthenticated `/api/geo` request is asserted to return 401 again
- [ ] no other change; full suite green 5 runs in a row

## How to verify
```bash
grep -q "fetch(base + '/api/geo')).status, 401" test/geo.test.mjs && node --test test/geo.test.mjs && for i in 1 2 3 4 5; do npm test >/dev/null 2>&1 || { echo "run $i failed"; exit 1; }; done
```
