# Task: move the last native execFile callers to execFileAsync (ql-exec-stall follow-up)

Type: core

## Goal
`src/exec-file.mjs` `execFileAsync` (spawn-based; keeps stdout when the child exited 0 even if the
event loop was blocked past the timeout; bounds the wait with `GRACE_MS`) replaced native
`execFile` everywhere except two callers that can still lose output under a stalled loop:

1. `src/runtimes/a2a.mjs`: `const execFileAsync = promisify(execFile);` (around line 50), used by
   `execGit` for every git command except `show`. Import `execFileAsync` from `../exec-file.mjs`
   instead and drop the `promisify(execFile)` local; keep the `show` spawn path unchanged.
2. `src/orca-monitor.mjs` `orcaExec` (around line 32): callback `execFile(bin, [...args, '--json'],
   { timeout, maxBuffer: 8 << 20, encoding: 'utf8' }, cb)`. Rewrite with `execFileAsync`, keeping the
   exact result contract: `{ ok, json, error }`, JSON parsed from stdout even when the command exits
   non-zero (the helper's rejection carries `stdout`/`stderr` like Node's — check `src/exec-file.mjs`
   and use what it provides), error text from stderr or the error message, redacted, last 300 chars.

Files:
- src/runtimes/a2a.mjs
- src/orca-monitor.mjs
- test/exec-callers.test.mjs

## Context
- Pattern: earlier swaps in `src/capacity.mjs`, `src/scan.mjs` (ql-exec-stall); tests that fake
  child processes in `test/scan-async.test.mjs`. Existing a2a and orca-monitor tests must pass
  unchanged.

## Classification and review
- Capabilities: core. Complexity: routine. Incorrect-result impact: moderate.
- Review: independent reviewer through Hermes. Base: main.

## Acceptance criteria
- [ ] No `execFile(` call or `promisify(execFile)` left in the two files.
- [ ] Test: `orcaExec` returns parsed JSON for exit 0, parsed JSON with `ok:false` handling for a
      non-zero exit that printed JSON, and a redacted error when no JSON (use a tiny node script as
      the fake `bin`, not a mock of child_process).
- [ ] `npm test` green; `node --check` both files; no file outside `Files:`.

## How to verify
```bash
node --check src/runtimes/a2a.mjs && node --check src/orca-monitor.mjs
node --test test/exec-callers.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 2.

## Constraints
- No behaviour change beyond the exec mechanism. No new dependency.
