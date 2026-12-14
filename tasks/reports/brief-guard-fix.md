# Brief-committed guard fix (T30)

## Scope
- `src/assessment.mjs`
- `src/brief-precheck.mjs` (guard behavior retained)
- `test/brief-committed.test.mjs`

## Change
The committed-brief exemption is private provenance, not caller package data. `normalizeTaskPackage()` drops `generatedBrief` for every input channel. Only `submitGateReview()` can pass the separate internal `generatedBrief` option to `api.submit()` after it has written the review brief in Hermes' private store directory with mode `600`; that option is persisted on the stored job so genuine review recovery can use it.

The public CLI, direct API callers, MCP, and coordination all submit task JSON through normalisation, so a `generatedBrief` field in caller data never reaches the stored task. `decide` reassess, retry, and reassign now read provenance only from `job.task.generatedBrief` on the stored job and pass it back through the private `api.submit` option. Genuine gate reviews retain the exemption; forged public packages never gain it.

The `tick` fleet-change reassessment loop is unchanged from main: it calls `store.submit(job.task, { now, reassess: reason, ...(carry ? { carry } : {}) })` directly. It therefore retains the stored marker without re-normalising paths or emitting `objective.submitted`; `carry` remains internal to `store.submit` and is not a public `api.submit` option.

## Routes traced
- **Private writer:** `submitGateReview()` → internal `api.submit(..., { generatedBrief: true })` → stored review job.
- **Public package routes:** CLI/local, package-declared or omitted channels, coordination, and MCP → `normalizeTaskPackage()` → no provenance marker.
- **Recovery routes traced:** `decide` reassess, retry, and reassign pass the private marker only when the stored job has it; scheduled reassessment reuses the stored task directly through `store.submit`; automatic recovery reaches `decide`; gate replacement creates a fresh private brief through `submitGateReview()`; plan intake submits normal package data and cannot grant provenance.
- **Synthetic guard coverage.** The focused tests retain the outside-root submission, `decide`, and fleet-change cases that supply the marker through the trusted option. The fleet-change case checks that tick emits no `objective.submitted` event and that the forged core task remains blocked without a stored marker.
- **Other route coverage.** Scheduled auto-recovery and plan intake are covered by their existing route tests.

## Fix 4 producer regression

The lifecycle test starts with a completed implementation in a temporary Git repo and uses the real `briefCommitted` guard. `tick()` writes and dispatches the review brief. The test checks the outside-project path, mode `0600`, stored `generatedBrief` marker, and `reviewOf` linkage to the implementation attempt and Git refs.

The same lifecycle exercises `decide` reassessment, then supplies a failed worker status and checks that the parent gate records the failure and registers the replacement. It checks dispatch with the marker retained for both `retry` and `reassign`. A busy reviewer leaves the next assessment qualified. Changing the on-disk fleet assignment makes `tick()` reassess and dispatch it with the marker retained.

### Mutation proof

In an isolated temporary copy of the source and focused tests, the only source change removed `generatedBrief: true` from `submitGateReview()`'s `api.submit()` options. `node --test test/brief-committed.test.mjs` exited 1 with 14 passes, 1 failure, and 0 skips. The only failure was `the gate-review lifecycle dispatches producer-written briefs with the real guard`. Its first producer-written review was `blocked` instead of `dispatched`, with the guard reporting `brief is outside projectRoot`. The temporary copy was removed after the run.

## Verification
Run:

```bash
node --check src/assessment.mjs && node --check src/brief-precheck.mjs
node --test test/brief-committed.test.mjs
bash -lc 'npm test'
```

Both syntax checks passed. The focused tests passed 15 of 15, and the full suite passed 2,764 of 2,764 with zero skips. `git diff main -- src` matched the Fix 3 baseline.
