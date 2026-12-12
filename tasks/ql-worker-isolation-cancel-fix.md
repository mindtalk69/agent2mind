# Task: worker isolation — fix (review B1, B2, S1)

Type: core · Impact: high

## Goal
Branch `agent/agy/ql-worker-isolation-cancel-r6e869b45dd62ecd6` (head 2c221e8). opencode
accepted it; codebuddy rejected it with two blocking findings. Both reproduce and both are valid.

### B1 — the fallback decides from stderr text
`isScopeFailure` retries without a scope only when stderr matches `/systemd|Failed to connect/`. It
misses `Access denied`, a spawn ENOENT with empty stderr, and unit-name collisions. It also cannot
tell "systemd-run could not create the scope" from "agent-project ran inside the scope and failed",
which may already have launched work. A blind retry could dispatch twice.

**Change:** decide about the scope **before** dispatching, not after.
- Add `export function probeWorkerScope({ spawn, env, now })`. It runs
  `systemd-run --user --scope --quiet --collect --unit a2m-probe-<pid>-<ms>.scope -- true` with the
  scope env and a 10 s timeout, and returns `{ ok, reason }`. Cache the result in the module for
  10 minutes; the cache is injectable or resettable for tests.
- In `defaultDispatch`, use the scope only when `workerScope(...)` is non-null **and** the probe is
  ok. Otherwise run unscoped and return `isolation: 'none', reason`.
- When the scoped spawn **itself** fails before any process runs (`run.error` such as ENOENT, with
  no stdout), run unscoped once and return `isolation: 'none'`. That case cannot have launched
  work.
- A non-zero exit of the scoped run is otherwise the launcher's own result. Return it as-is, with
  **no retry**. Remove `isScopeFailure` and `scopeFailureReason`.
- Collisions: make the unit name unique per dispatch. Append `-<job.run>-<6 hex of sha(job.id + Date.now())>`
  to the slug, within the 200-character cap.

### B2 — a worker acknowledged after cancel is never stopped
If `decide cancel` runs while the dispatch is still `requested` (no runtime or scope yet), the late
acknowledgment path (`acknowledgeDispatchAfterCancel`, around `src/assessment.mjs:1854`) records
the scope but never stops the worker.

**Change:**
- In `decide cancel`: if `steps.dispatch.status` is `requested` (no ack yet), do **not** call an
  adapter. Record `steps.cancelStop = { ok: false, pending: true, detail: 'dispatch pending; worker is stopped when the dispatch is acknowledged', at }`.
- In the late-acknowledgment path, after `acknowledgeDispatchAfterCancel` returns the terminal job,
  call the acknowledged runtime's adapter `cancel({ task, ref, branch, job: terminal })`, sync or
  async exactly like the cancel branch, and record `steps.cancelStop` with `pending: false`.
- Extract the shared "call adapter cancel and persist the result" code into one helper used by both
  paths. No duplicated logic.

### S1
`cancelDispatch` with an invalid scope name returns `{ ok: false, error: 'invalid_scope', detail }`.

Files: src/runtimes/agent-dispatch.mjs, src/assessment.mjs, test/worker-isolation.test.mjs, test/runtime-adapter.test.mjs

## Tests (no real systemd unit; inject spawn)
- Probe fails → unscoped, `isolation: 'none'`, and systemd-run is never used for the real dispatch.
- Probe ok and the scoped launcher exits 1 → returns `exit_1`, called **once** (no unscoped retry).
- Probe ok and the scoped spawn hits ENOENT with no stdout → one unscoped run, `isolation: 'none'`.
- Two dispatches of the same branch get different unit names.
- Cancel during a `requested` dispatch, then a late ack → the adapter cancel is called exactly once,
  `cancelStop.pending` goes true → false, and the scope is passed.
- `invalid_scope` error code.

## How to verify
```bash
node --check src/runtimes/agent-dispatch.mjs && node --check src/assessment.mjs && node --test test/worker-isolation.test.mjs test/runtime-adapter.test.mjs test/assessment-decide-guards.test.mjs && ! grep -n "isScopeFailure" src/runtimes/agent-dispatch.mjs && npm test
```
