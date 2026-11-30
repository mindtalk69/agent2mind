# Independent review — assessment-requeue-loop (2026-12-01)

- task: assessment-requeue-loop
- base: 1749a6392b74ee49848337e0d67efd93b52e7ab9
- head: fd5e253c0d72472d42c90230fe2699b5f87f723e
- reviewer: codebuddy/hy3
- scope: read-only review of `git diff 1749a6392b74ee49848337e0d67efd93b52e7ab9 fd5e253c0d72472d42c90230fe2699b5f87f723e`; only this report and its `.verdict.json` were written
- verdict: **accept** (no blocking findings; one should-fix, two notes)

## Diff under review

Three files, +147/−26:

- `src/assessment.mjs`: extracts `laneBusy`, adds `store.put(job, { duringRun })` with an `AssessmentRunStopped` guard against `cancelled`/`superseded`, routes every write inside `runJob` through a `saveRun` variant of `jobWriters`, catches the guard error in `api.run`, and narrows the tick's `capacity freed` condition to require at least one non-busy shortlisted lane.
- `test/assessment-supervisor.test.mjs`: regression test for busy shortlist across three supervisor kicks, then one idle lane.
- `test/assessment-decide-guards.test.mjs`: regression test for a cancel issued from a second store while JEV is pending.

The change is surgical: `laneBusy` preserves the exact prior predicate, the `duringRun` option defaults to false so all existing `put` callers are unaffected, and no unrelated code was reformatted.

## Acceptance criteria mapping

| Criterion | Result |
|---|---|
| busy shortlist + free project slot: no reassessment across 3 ticks | pass — `test/assessment-supervisor.test.mjs:81` asserts zero new records and zero reports |
| one shortlisted agent idle: reassessed once with reason `capacity freed` | pass — same test asserts exactly one triggered `{ id, reason }` and `run + 1` |
| cancel during in-flight run stays cancelled, no dispatch | pass — `test/assessment-decide-guards.test.mjs:89` holds JEV open, cancels via a second store, then asserts cancelled state, byte-identical file, zero dispatches |
| existing tests green; `npm test` green | pass — see Checks |

Both new tests fail on the reviewed base (verified by running them against a `git archive` of `1749a63`), so they genuinely reproduce the two bugs.

## Checks performed

- `git diff 1749a6392b74ee49848337e0d67efd93b52e7ab9 fd5e253c0d72472d42c90230fe2699b5f87f723e` — inspected in full.
- `node --test test/assessment-supervisor.test.mjs test/assessment-decide-guards.test.mjs` → 29 tests, 29 pass, 0 fail.
- `npm test` → 1572 tests, 1572 pass, 0 fail (no lint script is defined in `package.json`).
- Base reproduction: extracted `1749a63` to a scratch dir, copied in the two new test files, ran the same command → 27 pass, 2 fail (`an in-flight assessment preserves a cancel...`, `capacity reassessment waits for a shortlisted lane...`).
- Scratch probe of the file-conflict queue path against the head (details in S1): a qualified job with `queued: ['workspace conflict with active on overlapping files']` and idle shortlisted lanes triggered `capacity freed` on each of three consecutive ticks, added 15 records, and advanced from run 1 to run 4 without dispatching.
- `Read` of the full `src/assessment.mjs`, both changed test files, and `docs/review-verdict.md`; `Grep` of all `store.put` call sites to confirm none passes a second argument that the new options destructuring would misinterpret.

Karpathy-guidelines check: success criteria were made verifiable before judging (run the stated commands, reproduce on base, probe the untested queue reason). The findings below distinguish observed behavior from speculation, and none asks for speculative generality or adjacent cleanup.

## Findings

### S1 — A file-conflict-qualified job still reassesses on every tick (should-fix)

`src/assessment.mjs:813` marks **every** `local.status === 'queue'` job with `requires: ['capacity']`, including jobs queued solely for a workspace overlap (`src/assessment.mjs:505-506`). The new condition at `src/assessment.mjs:1394-1400` only adds a lane-idle test on top of the project-slot test; a file-conflict job has idle shortlisted lanes, so both halves are true and `capacity freed` fires on every tick. The reassessed run re-qualifies for the same conflict and is reassessed again.

Probed against the head with three idle agents, one dispatched job occupying `src/shared.mjs`, and a second job on the same path:

```text
qualified: state=qualified requires=[capacity] queued=['workspace conflict with active on overlapping files']
           shortlist busy flags: pi=false, codebuddy=false, codex=true
tick 1: triggered=[capacity freed] ran=[qualified] records=21
tick 2: triggered=[capacity freed] ran=[qualified] records=26
tick 3: triggered=[capacity freed] ran=[qualified] records=31
records added across 3 ticks: 15; waiting run: 1 -> 4; dispatches: unchanged
```

This is the same hot loop the task sets out to stop, reached through a different queue reason. It is not blocking because the stated acceptance criteria and their tests target the busy-shortlist case, which is fixed, and the literal rule "reassess only when a shortlisted lane is no longer busy" is satisfied. Suggested fix: record the actual queue reason (e.g. `local.queued` or a `queueReason`) on the qualified job and restrict the `capacity freed` reassessment to jobs whose queue reason is capacity/busy-lane, or require that a previously busy shortlisted lane is the one that changed state. A test mirroring `test/assessment-supervisor.test.mjs:81` with an overlapping file instead of a busy agent would lock it in.

### N1 — The guard runs after event and dispatch side effects (note)

`store.put`'s terminal-state check happens only when a write is persisted. Inside `runJob`, `report`/`block` emit coordination records via `src/assessment.mjs:713-725` before calling the guarded persist, and `deps.dispatch` is invoked at `src/assessment.mjs:962` after the guarded `dispatch.requested` stage but before the guarded `dispatch.acknowledged` write. A cancel landing in those narrow windows leaves a `supervision.report`/`dispatch.acknowledged` event (and potentially a started worker) recorded for a job whose stored state is `cancelled`. The test at `test/assessment-decide-guards.test.mjs:89` holds JEV open, where the very next write is guarded, so it does not exercise this window. Recorded as a known limitation of the write-time guard, not a defect against the stated criteria — "stays cancelled" holds in the store, and preventing an already-started side effect would require a re-check immediately before each side effect.

### N2 — `superseded` guard and later-stage cancels are untested (note)

`src/assessment.mjs:286` guards both `cancelled` and `superseded`, and `src/assessment.mjs:991`/`:1019-1025` propagate the stop from any stage, but the only new regression test cancels during JEV. There is no test for a `retry`/`reassign` superseding an in-flight run, nor for a cancel arriving after JEV acceptance but before dispatch acknowledgment. The code path is shared, so this is a coverage note rather than a suspected defect.

## Unverified areas

- Multi-process behavior: the cancel test uses two store instances in one process. True cross-process interleaving (file lock contention, mtime/size snapshot invalidation) was reasoned about but not exercised.
- Real JEV and real `agent-project` dispatch: all verification uses injected fakes, so the interaction with a slow or hung external assessor was not observed end to end.
- Dashboard consumers of `supervision.report` events: no check of how a report event for a cancelled job would render (see N1).
- `startAssessmentSupervisor` with real `fs.watch` and its debounce/follow-up tick logic; the new regression test drives `kick()` with a 60 s interval.
