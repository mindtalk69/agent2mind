# Task: keep child output across event-loop stalls (gate setup error root cause)

Type: core

## Goal
The quality-gate setup error "cannot resolve reviewed implementation commit: git rev-parse exited 0:
stdout 0 bytes, stderr 0 bytes" (seen several times since 2026-12-06, latest on
`rp-r5-3-decision-profiles-ui` 2026-12-10 02:31 WIB on 7317) is not git. It is Node's
`child_process.execFile` with a `timeout` when the service's event loop is blocked for longer than
that timeout:

1. git starts, prints its hash and exits 0 while the loop is blocked;
2. when the loop resumes, the timer phase runs before the poll phase, so execFile's timeout fires
   first: its `kill()` **destroys the stdout/stderr streams (dropping the unread hash)** and signals
   an already-exited child;
3. the exit is then processed as code 0, signal null, so execFile **resolves successfully with
   empty stdout**.

Reproduction (orchestrator, 2026-12-10):

```js
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const p = promisify(execFile)('git', ['rev-parse', '--verify', 'HEAD^{commit}'], { encoding: 'utf8', timeout: 1000 });
const t = Date.now(); while (Date.now() - t < 1500) {}       // block the loop past the timeout
console.log(await p);                                          // { stdout: '', stderr: '' }
```

Fix it at the root: one shared helper, used everywhere the code does `promisify(execFile)`.

1. New `src/exec-file.mjs`:
   ```js
   export function execFileAsync(file, args = [], options = {}) -> Promise<{ stdout, stderr }>
   ```
   - Same contract as `promisify(execFile)` for callers: resolves `{ stdout, stderr }` (strings with
     `encoding` 'utf8', the default, or Buffers with `encoding: 'buffer'`); rejects an `Error` with
     `code` (exit code, or the spawn error code such as 'ENOENT'), `killed`, `signal`, `cmd`,
     `stdout`, `stderr`, as Node does.
   - Built on `spawn` (no shell). Honour `cwd`, `env`, `timeout`, `killSignal` (default
     'SIGTERM'), `maxBuffer` (default 1024*1024, per stream, as Node), `encoding`, `input` is not
     needed.
   - On timeout, **send the signal but never destroy or stop reading the streams**; settle on the
     child's `close`. If the child exited with `code === 0 && signal === null`, resolve with the full
     collected output even if the timer fired (the timer fired late, the child had finished). Only a
     child that actually died from the signal or exited nonzero rejects; mark `killed: true` when
     the timeout sent the signal.
   - maxBuffer overflow: kill and reject with `code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'`, as Node.
2. Replace each `promisify(execFile)` with `execFileAsync`:
   `src/capacity.mjs:9`, `src/quality-gate.mjs:8`, `src/review-gate.mjs:10`, `src/activity.mjs:8`,
   `src/scan.mjs:17`, `src/artifact-commit.mjs:10`, `src/completion.mjs:6`, `src/geo.mjs:13`,
   `src/assessment.mjs:150` and `src/assessment.mjs:1079`. Change nothing else at those sites
   (callers, options, `exec` injection points for tests stay as they are). Drop an unused
   `promisify`/`execFile` import only where it becomes unused.

Files:
- src/exec-file.mjs
- src/capacity.mjs
- src/quality-gate.mjs
- src/review-gate.mjs
- src/activity.mjs
- src/scan.mjs
- src/artifact-commit.mjs
- src/completion.mjs
- src/geo.mjs
- src/assessment.mjs
- test/exec-file.test.mjs

## Context
- Keep `reviewedRefsFor`'s retry and its error text as they are; with the helper the stall no
  longer produces empty output, and the retry stays for anything else.
- `src/quality-gate.mjs` `execute()` already uses its own `spawn` path for `bash`; only its
  `execGit` (non-bash) changes.
- No new dependency.

## Classification and review
- Capabilities: core. Complexity: moderate. Incorrect-result impact: **high** (every gate,
  review-ref and scan exec goes through it).
- Review: independent reviewer through Hermes; orchestrator line-by-line review before merge.
- Base: main.

## Acceptance criteria
- [ ] `test/exec-file.test.mjs`:
  - the reproduction above with `execFileAsync` resolves the real hash (blocking the loop 1500 ms
    with timeout 1000 ms) — and the same test with `promisify(execFile)` documents Node's empty
    stdout (assert it, so the test explains why the helper exists);
  - a child that really outlives its timeout (`node -e "setTimeout(()=>{},5000)"`, timeout 200)
    rejects with `killed: true`, `signal: 'SIGTERM'`;
  - nonzero exit rejects with `code` = the exit code and the collected `stdout`/`stderr`;
  - missing binary rejects with `code: 'ENOENT'`;
  - output over `maxBuffer` rejects with `ERR_CHILD_PROCESS_STDIO_MAXBUFFER`;
  - `encoding: 'buffer'` resolves Buffers.
- [ ] `grep -n "promisify(execFile)" src/*.mjs` prints nothing.
- [ ] `npm test` green; `node --check` on every changed file; no file outside `Files:` changes.

## How to verify
```bash
for f in src/exec-file.mjs src/capacity.mjs src/quality-gate.mjs src/review-gate.mjs src/activity.mjs src/scan.mjs src/artifact-commit.mjs src/completion.mjs src/geo.mjs src/assessment.mjs; do node --check "$f"; done
node --test test/exec-file.test.mjs test/quality-gate.test.mjs test/review-gate.test.mjs
! grep -n "promisify(execFile)" src/*.mjs
npm test
```

## Recovery
- Budget: maxAttempts 2.

## Constraints
- No behaviour change for callers except that a late-firing timeout no longer drops the output of
  a child that exited 0. No new dependency. Do not touch `data/*.json`.

## Follow-up (not this task)
- Find what blocks the service's event loop for over 5 s (first gate after a restart or a
  `worker.done`); measure with `monitorEventLoopDelay` before changing anything.
