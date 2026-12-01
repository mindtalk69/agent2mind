# Second independent review: assessment requeue loop follow-up

**Verdict: ACCEPT**

- Base: `5be93e9`
- Head: `7f24c48`
- Brief: `tasks/assessment-requeue-loop-followup.md`
- Reviewer: `kimi/unknown` (the CLI did not expose a more specific model identifier)
- Impact: high (scheduler and terminal dispatch handling)

The diff is surgical: three files, 123 insertions and 3 deletions. It changes only the run/terminal store guard, the eligible-only capacity trigger, and the two brief-listed test files. It follows the brief and the karpathy guidelines: the production changes are minimal and each is tied to a regression test.

## Findings

No blocking, should-fix, or note findings.

## Run-scoped writer analysis

`src/assessment.mjs:284-290` now rejects a run-scoped write when the stored job has a different `run`, as well as when it is cancelled or superseded. All `runJob` stage/report writes are covered: `saveRun` at `src/assessment.mjs:777-778` routes them through `save`, whose only assessment-store write is `store.put(next, options)` at `src/assessment.mjs:701-704`. `api.run` converts `AssessmentRunStopped` into a successful return of the latest stored job at `src/assessment.mjs:1052-1056`.

I found no legitimate same-run refusal in the inspected flows:

- A write with no stored current job is still allowed. In the actual runner, `store.claim` persists the claimed run before the first run-scoped stage (`src/assessment.mjs:775-786`), so the first stage also has a matching stored run.
- Same-run, nonterminal writes retain equal run numbers. `authorize` requeues without changing the run (`src/assessment.mjs:1181-1194`); `cancel` preserves it (`src/assessment.mjs:1195`). `reassess` deliberately writes a replacement with `run + 1` through `store.submit` (`src/assessment.mjs:320-329`, `src/assessment.mjs:1196`), which is exactly the stale-old-run case the new guard must stop.
- `retry`/`reassign` supersede the old job and submit a new assessment id (`src/assessment.mjs:1197-1214`), so they do not create a legitimate old-id write after the run changes.
- No non-run production writer passes `duringRun`. The shared non-run `jobWriters(save)` is used for decisions and completion processing (`src/assessment.mjs:736-755`); only `runJob` constructs writers with `duringRun: true`.
- `acknowledgeDispatchAfterCancel` remains a separate, lock-serialized terminal writer and requires both the old run number and a `requested`/`acknowledged` dispatch (`src/assessment.mjs:292-301`). On a run mismatch it returns null, the old run stops through `api.run`, and the replacement is not annotated with the old dispatch.

The new reassessment test exercises both a queued replacement and a cancelled replacement already inside its own dispatch. It checks the returned/stored replacement run, unchanged store bytes and event count, and an empty inbox. Thus the old run cannot persist an acknowledgment, report, or event into either replacement state.

## Eligible-only capacity trigger

The change at `src/assessment.mjs:1427` is the requested `status === 'eligible'`. `localEligibility` returns `blocked` for an unreadable fleet, missing/stale capabilities, or no eligible lane (`src/assessment.mjs:429-444`, `src/assessment.mjs:510`), so those states no longer masquerade as freed capacity. The fleet/capability/registry change and expiry triggers remain ahead of this branch at `src/assessment.mjs:1423-1426`.

A blocked interval does not disqualify the job permanently. Step 2 continues to scan every `qualified` job on every tick (`src/assessment.mjs:1417-1419`), and the capacity-qualified job keeps both its state and `requires: ['capacity']`. When a later evaluation returns `eligible`, the same branch submits the reassessment (`src/assessment.mjs:1439-1440`). A direct smoke run of `queue -> blocked -> eligible` confirmed no reassessment while blocked, followed by exactly one `capacity freed` reassessment and one dispatch after capabilities returned and the lane became idle. No qualifying job is left without a future eligibility check; if the blockage persists, the unchanged expiry path can still reassess it.

## Test and base-replay assessment

- The blocked-capacity test at `test/assessment-supervisor.test.mjs:111-127` first establishes a genuinely capacity-qualified job, then makes capabilities unavailable and asserts three ticks produce no records, no triggers, and no job change. On the base it fails with record count `10 !== 5`, proving the old `!== 'queue'` branch wrongly reassessed a blocked job.
- The existing idle-lane and conflict-cleared tests still pass on the head, covering the two positive `capacity freed` outcomes required by the brief.
- The reassignment guard test at `test/assessment-decide-guards.test.mjs:248-271` asserts `superseded`, `acknowledged-after-cancel`, the returned branch, exactly one Orchestrator report with `data.state === 'superseded'`, and one matching inbox entry.
- The post-acknowledgment cancellation test at `test/assessment-decide-guards.test.mjs:273-304` stages `dispatch.acknowledged` before cancelling, then asserts the terminal state/branch, exactly one orphan report, and no completion polling or stored-state change after a tick. This covers the required no-live-ingestion outcome.
- The reassessment test at `test/assessment-decide-guards.test.mjs:306-348` asserts the run increment, old-run suppression, replacement integrity, and no report/inbox output for both replacement states.
- On the base, the two new standalone terminal-dispatch tests (reassignment and post-acknowledgment cancellation) pass: they add coverage for existing guards and did not require a production change. The queued-replacement reassessment subtest fails with returned run `1 !== 2`; the already-cancelled replacement subtest passes because the older terminal guard already protected it. The reassessment parent therefore fails on the base as required for the newly exposed run-mismatch bug.

## Checks performed

- `git diff --check 5be93e9 7f24c48` — clean.
- `node --check src/assessment.mjs` — passed.
- `node --test test/assessment-supervisor.test.mjs test/assessment-decide-guards.test.mjs` — **41 tests, 41 passed, 0 failed** (39 top-level tests plus 2 nested subtests).
- `npm test` — **1,584 tests, 1,584 passed, 0 failed**, 0 cancelled/skipped/todo.
- Temporary base archive of `5be93e9`, overlaid only with the two head test files — **41 tests, 38 passed, 3 failed**. The three counted failures are the blocked-capacity test, the queued-replacement reassessment subtest, and its parent test. No worktree branch or implementation/test file was changed for this replay.
- Direct in-memory/mocked dependency smoke test of `queue -> blocked -> eligible` — passed, with no blocked reassessment and one later reassessment/dispatch.
- No linter script is defined in `package.json`; the available syntax check and full test suite were run instead.

## Unverified areas

- I did not launch a real dispatcher, worker, provider, server, or external network call; dispatch and coordination were mocked as in the tests.
- I did not stress the lock with separate operating-system processes. The tests use distinct store instances for decision and run writers, but true multiprocess contention remains outside this review's verification.
- Long-running supervisor timer/file-watcher behavior was not exercised beyond the repository's test suite; the recovery smoke test called `tick()` directly.
