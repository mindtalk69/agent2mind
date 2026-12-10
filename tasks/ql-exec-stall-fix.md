# Task: fix — move two server tests' fakes from execFile to spawn (ql-exec-stall fix)

Type: core

## Goal
`agent/codex/ql-exec-stall` (5bcd6d4) failed its quality gate: `npm test` 2514 pass, **2 fail**:

- `test/scan-async.test.mjs` "server stays responsive during cold/refresh scans and shares one
  refresh" (timed out waiting for the cold scan and OpenRouter refresh);
- `test/startup-responsive.test.mjs` "cold /api/roles stays responsive while the first scan waits on
  a slow provider listing".

Both pass on main. Cause (orchestrator): each starts `src/server.mjs` with an `--import` preload
that replaces `cp.execFile` (and `cp.execFile[promisify.custom]`) to fake the `orca` / `a2m-fake*`
commands, then `syncBuiltinESMExports()`. `execFileAsync` now uses `spawn`, so the fake is never
called and the tests wait until they time out. **The helper is right; the tests mock the old seam.**

Change:
1. In both preloads, keep the existing `execFile`/`execFileSync` fakes and **also fake
   `cp.spawn`** for the same commands (`fake(command)`): return a child-like object (an
   `EventEmitter` with `stdout`/`stderr` `PassThrough` streams, `pid`, `killed`, `kill()`) that
   writes the same output (`'test-model\n'`) and emits `close` with `(0, null)` at the same moment
   the execFile fake calls back (after the release file for `orca`, `setImmediate` otherwise), and
   appends the same `async:<command>` marker line. Non-fake commands go to the real `spawn`.
   `syncBuiltinESMExports()` already runs after the patch.
2. `src/exec-file.mjs` must pick up a patched `spawn` at call time: import the module namespace
   (`import cp from 'node:child_process'` and call `cp.spawn(...)`), or keep the named import if it
   is a live binding updated by `syncBuiltinESMExports` (show in the report which, and that the
   tests prove it).
3. No assertion in either test changes; only the preload fakes.

Files:
- src/exec-file.mjs
- test/scan-async.test.mjs
- test/startup-responsive.test.mjs

## Context
- Continue on the existing branch `agent/codex/ql-exec-stall`; base is main.
- Everything else from `tasks/ql-exec-stall.md` stands.

## Acceptance criteria
- [ ] Both named tests pass; their assertions are unchanged (diff touches only the preload text).
- [ ] `test/exec-file.test.mjs` still passes.
- [ ] `npm test` green (0 fail); `node --check src/exec-file.mjs`.

## How to verify
```bash
node --test test/scan-async.test.mjs test/startup-responsive.test.mjs test/exec-file.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 2.

## Constraints
- No new dependency. Do not touch `data/*.json`.
