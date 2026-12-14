# Fix 3: revert the unnecessary tick-loop change from the previous round

Type: core · Impact: high · Base: `agent/goose/review-brief-guard-fix-fix2`

Files: src/assessment.mjs, test/brief-committed.test.mjs, tasks/reports/brief-guard-fix.md

## State
The previous round is right on `decide` reassess (~2364) and retry/reassign (~2427): the private option is derived from the **stored job**
(`job.task.generatedBrief === true`) and the new decide-path test fails on the earlier head. Keep those two hunks and that test.

## What to change
The third hunk is wrong. In `tick` (the fleet-change reassessment loop, ~line 2915) the original code was
`const r = store.submit(job.task, { now, reassess: reason, ...(carry ? { carry } : {}) });` and `job.task` already carries the stored marker,
so that call never lost the exemption. Replacing it with `api.submit({ ...job.task, correlationId }, { reassess, channel, generatedBrief, ... })` is unnecessary and changes behaviour:
1. `api.submit` re-runs `normalizeTaskPackage` and, for untrusted/legacy channels, `checkTaskPaths`; a rejected package returns `{ ok: false }` with no `job`, and the next line `r.job.id` then throws a TypeError inside `tick`. The original never rejected.
2. `api.submit` emits an `objective.submitted` coordination event for every non-duplicate submit; the tick loop did not emit one before, so every fleet-change reassessment would now add an event.
3. It adds the `carry` option to the public `api.submit` signature, widening a public entry point for an internal need.

Do this:
- Restore the tick-loop call to `store.submit(job.task, { now, reassess: reason, ...(carry ? { carry } : {}) })` exactly as on main.
- Remove the `carry` parameter you added to `api.submit` (and from its `store.submit` call) unless a remaining caller needs it; if you keep it, say who and why.
- Add a test that a fleet-change reassessment through `tick` of a genuine generated review (brief outside projectRoot) still dispatches, emits no `objective.submitted` event, and does not run path checks; and that the same reassessment for a forged `core` package (marker absent in the stored task) stays blocked. Trigger the reassessment the way the existing fleet-change tick tests do.

## Acceptance
- `bash -lc 'npm test'` has 0 failures; the previous round's tests still pass; no skips; no existing assertion edited.
- Report: state that the tick loop is unchanged from main and which tests cover it.

## How to verify
```
node --check src/assessment.mjs && node --check src/brief-precheck.mjs
node --test test/brief-committed.test.mjs
bash -lc 'npm test'
```
