# Task: run each worker in its own systemd user scope; cancel stops it

Type: core · Impact: high (dispatch path for every worker)

## Problem (incident 2026-12-12)
- `src/runtimes/agent-dispatch.mjs` `defaultDispatch` runs `bin/agent-project … --bg`. That path
  `nohup`s `agent-dispatch` (`/usr/local/bin/agent-dispatch` ~line 150) from inside the dashboard
  process, so every worker lives in **`agent2mind.service`'s cgroup**. When 7317 stopped at 19:12
  (killed by a worker's `pkill`), systemd stopped every worker with it.
- The adapter's `cancel()` returns `not_supported`, and `decide cancel` (`src/assessment.mjs` ~2196)
  only marks the job cancelled. **The worker keeps running.**

## Verified on this host (orchestrator, 2026-12-12)
```bash
env -u DBUS_SESSION_BUS_ADDRESS XDG_RUNTIME_DIR=/run/user/999 \
  systemd-run --user --scope --quiet --unit=a2m-probe-$$ --collect -- sh -c 'cat /proc/self/cgroup'
# -> 0::/user.slice/user-999.slice/user@999.service/app.slice/a2m-probe-<pid>.scope
```
orca has `Linger=yes`, so the user manager runs without a login.

## Change
1. **`src/runtimes/agent-dispatch.mjs`**
   - Add an exported pure helper:
     `export function workerScope({ branch, uid = process.getuid(), runtimeDir = …, which = … })`.
     It returns `{ unit, argv: ['systemd-run','--user','--scope','--quiet','--collect','--unit',unit,'--'], env: { XDG_RUNTIME_DIR } }`,
     or `null` when `systemd-run` is not on PATH or `/run/user/<uid>` does not exist.
     - Unit name: `a2m-worker-<slug>.scope`. The slug is the branch with every character outside
       `[A-Za-z0-9_.-]` replaced by `-`, cut to 200 characters.
   - `defaultDispatch` prefixes its argv with the helper's argv when the helper returns a scope, and
     merges `env`, keeping `A2M_ASSESSMENT_ID`. Both the synchronous and the `exec` paths do this.
     Return `{ …, scope: unit }`.
     - If the scoped spawn fails before the worker starts (non-zero exit, with stderr mentioning
       `systemd` or `Failed to connect`), retry once **without** the scope. Return
       `isolation: 'none'` and a one-line reason. A worker must never fail to start because of
       isolation.
   - `cancel({ job })`: when `job.steps.dispatch.scope` is set, run
     `systemctl --user stop <scope>` with the same env, and return `{ ok, detail }`. Without a scope,
     keep today's `not_supported` answer.
2. **`src/assessment.mjs` `decide()` cancel branch**
   - After saving the cancelled state, if the job was `dispatched`, `running` or `verifying`, call the
     runtime adapter's `cancel` for its lane, through the existing adapter registry
     (`src/runtime-adapter.mjs`).
   - Record `steps.cancelStop = { ok, detail, at }` on the job.
   - Never turn a successful cancel decision into a failure because stopping the worker failed. Keep
     the `assessment_changed` handling as it is.
   - Store `scope` from the dispatch result in `steps.dispatch.scope`, next to `branch`. Find where
     the dispatch result is saved.
3. Do **not** change `/usr/local/bin/agent-dispatch` or `bin/agent-project`. The scope wraps them from
   outside.

Files: src/runtimes/agent-dispatch.mjs, src/assessment.mjs, test/runtime-adapter.test.mjs, test/worker-isolation.test.mjs

## Tests
Inject the spawn function or a `which`/`exists` fake. Never start a real systemd unit in tests.
- `workerScope` builds the documented argv, unit name and env, and returns `null` when `systemd-run`
  or the runtime dir is missing. Slug cases: `/`, spaces, length cap.
- `defaultDispatch` prefixes the argv when a scope exists, and falls back once with
  `isolation: 'none'` when the scoped spawn fails with a systemd error.
- `cancel` calls `systemctl --user stop <scope>` when a scope is recorded, and answers
  `not_supported` without one.
- `decide cancel` on a running job calls the adapter cancel once and records `steps.cancelStop`. A
  failing stop still yields `ok: true`, `state: 'cancelled'`.
- Rule 15 of `AGENTS.md` applies to your own scratch processes: stop them only by PID.

## How to verify
```bash
node --check src/runtimes/agent-dispatch.mjs && node --check src/assessment.mjs && node --test test/worker-isolation.test.mjs test/runtime-adapter.test.mjs test/assessment-decide-guards.test.mjs && npm test
```
