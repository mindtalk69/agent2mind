# Review: recovery-report-fix (codex) — 2026-11-28

- task: recovery-report-fix
- implementer: codex, branch `agent/codex/recovery-report-fix`
- base: 289541a, head: bd1e614
- brief: `tasks/agent-codex-recovery-report-fix.md` (base a47bc56 in brief; reviewed range 289541a..bd1e614 contains exactly this fix)
- reviewer: muse/muse-spark-1.3 (independent session/task)
- verdict: **accept**

## What the brief asked

`tick()` step 0 marked `scheduled.done = true` before `decide()`, and `notifyAutoRecovery()` ran even when
`decide()` returned `ok: false`; the immediate auto path had the same false positive. Fix: write `done: true`
and notify only after `r.ok && r.job`; on failure block the job `awaiting-orchestrator` with
`['orchestrator-decision']` and the real error; add the reviewer's stale-revision scenario as a regression test.

## What the diff does

`src/assessment.mjs`, two hunks, nothing else touched:

1. Immediate path (~888-897): `decide()` now runs before the `done: true` save. On `!r.ok || !r.job` it
   returns `{ ok: false, error, recommendation, job: block(...) }` with summary
   `automatic recovery failed: <real error>`, requires `['orchestrator-decision']`, state
   `awaiting-orchestrator` — and `notifyAutoRecovery()` is never reached. On success it saves `done: true`,
   notifies with `next: r.job.id`, and returns the recovery record. Matches the brief exactly.
2. Scheduled path (~961-973): same reorder. On failure it `block()`s the fresh `store.get(job.id)` with the
   real error and `continue`s without notifying and without pushing to `triggered`. On success it saves
   `done: true`, notifies, and pushes to `triggered`. Matches the brief exactly.

`test/assessment-plan-recovery.test.mjs`: parameterized regression test (`immediate`/`scheduled`) reproducing
the reviewer's scenario — plan amended before the scheduled retry (or between failure-record and
immediate-recovery via a wrapped `record`) so `decide()` fails with `stale-revision`. It asserts the job lands
in `awaiting-orchestrator` with `requires == ['orchestrator-decision']`, summary matching `/stale-revision/`,
`failure.scheduled.done == false`, empty `triggered`/`ran`, no new dispatch or job, a second tick dispatching
nothing, zero `auto-recovered` events, and the blocked event carrying the real error. Two pre-existing tests
gain `superseded` / `done == true` assertions pinning the success path. All in-scope files.

## Checks performed (all observed this session)

- `git diff 289541a bd1e614` read in full; surrounding code read (`src/assessment.mjs` failure paths,
  `decide()`, `block()`, `notifyAutoRecovery()`); no other behaviour in `assessment.mjs` changed, and
  `plan.mjs` / `server.mjs` / `mcp/` are untouched.
- `node --check src/assessment.mjs` → OK.
- `node --test test/assessment-plan-recovery.test.mjs` → 14/14 pass (includes the 2 new regression tests).
- `npm test` → 1083/1083 pass, 0 fail.

## Karpathy-guidelines (AGENTS.md rule 10)

- Simplicity first: minimal branching reusing the existing `block()` helper; the `!r.job` guard covers a
  defensive case without new abstraction.
- Surgical: every changed line traces to the brief; no adjacent refactors, no formatting churn.
- Goal-driven: reviewer's exact stale-revision scenario is now an executable regression test, green after
  the fix; full suite green.

## Finding

- N1 (note) — `test/assessment-plan-recovery.test.mjs:119`: the new regression test pins the failure contract
  (`awaiting-orchestrator`, real `stale-revision` error surfaced, no `auto-recovered` event, later ticks
  idle). Concrete scenario: plan `plan-recovery` amended (new scope) after failure is recorded but before the
  scheduled retry fires (or before immediate recovery authorizes), so `decide()` → `authorizeRecovery()`
  returns `stale-attempt`/`stale-revision`. Verified green on head; red-on-base established by code
  inspection of the removed lines (unconditional `done: true` + unconditional notify), not by executing the
  test against base.

## Unverified

- The new test was not executed against base a47bc56/289541a in this session (read-only review; branch not
  checked out). Red-on-base follows from the diff (old code unconditionally saved `done: true` and notified),
  but was not observed as a failing run.
- No live dispatch or server behaviour exercised (no servers on 7317/7417 per constraints); verification is
  via the offline fixture harness only.
