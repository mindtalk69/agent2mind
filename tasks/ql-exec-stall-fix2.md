# Task: fix 2 — the timeout must still bound the wait (ql-exec-stall)

Type: core

## Goal
Reviews of `agent/codex/ql-exec-stall-fix` (2e6321d), gate passed:

- **pi: reject, B1 blocking.** `execFileAsync`'s timeout only calls `child.kill()`, and the promise
  settles only on `close`. If the direct child has exited but a descendant still holds
  stdout/stderr, `close` waits for that descendant, possibly forever. Native `execFile` rejects at
  the timeout (it destroys the streams). Reproduced by pi on Node v22.23.3: a child that spawns a
  descendant holding fd 1/2 (`setTimeout(() => {}, 1500)`, `unref()`), writes `parent-output`,
  sets `process.exitCode = 7`; with `timeout: 200`, `promisify(execFile)` rejected after ~205 ms,
  `execFileAsync` waited for the descendant.
- opencode: accept, notes. Note 3 is taken here (below); notes 1, 2 and 4 are follow-ups.

Change `src/exec-file.mjs` so both properties hold:

1. **Keep output on a late timer** (the original fix): when the timer fires after the child has
   already exited 0, the result is the full output.
2. **Bounded wait** (B1): once the timeout has fired, the promise settles within a short grace
   period even if `close` never comes:
   - listen to `exit` as well as `close` and record the exit code/signal;
   - when the timeout fires: send `killSignal`, mark `killed`, and start a grace timer
     (`GRACE_MS = 1000`, exported for tests);
   - if `close` arrives first, settle as now;
   - if the grace timer fires first: destroy `stdout`/`stderr`, then settle with what was
     collected. If `exit` was recorded with `code === 0 && signal === null`, resolve. Otherwise
     reject with `killed: true` and `code`/`signal` from `exit`, or `code: null` and
     `signal: killSignal` if the child never exited.
   - clear every timer on settle; settle exactly once.
   With no timeout set, behaviour stays as now (wait for `close`, as native).

Tests (`test/exec-file.test.mjs`):
- pi's reproduction: rejects within `timeout + GRACE_MS + 500` ms, `killed: true`, `code: 7`, with
  `stdout` containing `parent-output`.
- The stall test still resolves the real hash with `execFileAsync`. Per opencode note 3, **do not
  assert Node's buggy native result**: log it, or assert it only as "empty or the hash", with a
  comment explaining the Node behaviour the helper protects against.
- All earlier exec-file cases still pass.

Files:
- src/exec-file.mjs
- test/exec-file.test.mjs

## Context
- Continue on the existing branch `agent/codex/ql-exec-stall-fix`; base is main.
- `tasks/ql-exec-stall.md` and `tasks/ql-exec-stall-fix.md` still apply.

## Acceptance criteria
- [ ] The two behaviours above, with the tests listed.
- [ ] `node --test test/exec-file.test.mjs test/scan-async.test.mjs test/startup-responsive.test.mjs test/quality-gate.test.mjs test/review-gate.test.mjs` passes; `npm test` 0 fail.
- [ ] No file outside `Files:` changes.

## How to verify
```bash
node --check src/exec-file.mjs
node --test test/exec-file.test.mjs test/scan-async.test.mjs test/startup-responsive.test.mjs test/quality-gate.test.mjs test/review-gate.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 2.

## Constraints
- No new dependency. Do not touch `data/*.json`.
