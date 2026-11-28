# Completion ingestion independent review (dsh) — PRD T6

- Date: 2026-11-28
- Type: independent read-only review of `agent/codex/completion-ingest`; no implementation file was changed, no server was started (7317/7417 untouched), no external network.
- Base: `64eae64` (main, `docs(tasks): T6 completion ingestion brief (codex)`). Head: `cb3dd4e` (`agent/codex/completion-ingest`, `agent(codex): agent/codex/completion-ingest`).
- Diff reviewed: `git diff 64eae64 cb3dd4e` in full — `src/assessment.mjs` (+59/−3), `src/completion.mjs` (+46), `test/completion.test.mjs` (+191). Only the brief's three Files.
- Brief: `tasks/agent-codex-completion-ingest.md`; AGENTS.md § "Current direction" rule 10 (karpathy-guidelines); lead notes.

## Verdict

**REJECT.** The normal completion path does advance jobs and plan tasks to `verifying`, failures are reported once with the log tail, and the focused/full suites pass. However, the required `worker.done` coordination event is not a registered event type: the production recorder rejects it and the test's fake recorder hides that. One blocking finding. A separate crash window after the completion claim can also strand a dispatched job (should-fix).

Karpathy-guidelines/scope check: the diff is surgical (only the brief's three Files), adds no dependency or speculative API, and tests the added branches; the blocking finding is an integration omission, not overengineering.

## Findings

### Blocking

**B1 — `worker.done` is silently dropped by the production coordination recorder.** `src/assessment.mjs:1031` emits `type: 'worker.done'`, but `EVENT_TYPES` (`src/coordination.mjs:28-62`) contains no `worker.done`; `normalizeCoordinationEvent` returns `{ ok: false, error: 'unknown coordination event type: worker.done' }` (`src/coordination.mjs:132`) and `emit` discards that result. Scenario: any successful completion (`done`, exit 0, commits > 0) reaches `report(... 'verifying')` and then `emit(... 'worker.done')`; the `supervision.report` is recorded, the required event is not, so no `worker.done` appears in the coordination log or inbox. A default-recorder tick probe on a successful completion wrote only `objective.submitted` and `supervision.report` to the temporary coordination log, no `worker.done`. The completion test cannot catch this because it injects `record: (e) => { events.push(e); return {}; }` (`test/completion.test.mjs:41`) and asserts that array (`:112`). I confirmed `normalizeCoordinationEvent({ type: 'worker.done' })` rejects and `{ type: 'plan.task.verifying' }` accepts. Fix: register `worker.done` in `EVENT_TYPES` (a scope change to `src/coordination.mjs`, which is not in the brief's Files) and check the recorder result, or return to the orchestrator to choose an existing registered type. If added to `EVENT_TYPES`, note that `HANDOFF_TYPES` (`src/coordination.mjs:67`) derives from it and would treat `worker.done` as a handoff type; decide whether to exclude it or handle it in `deriveCoordination`.

### Should-fix

**S1 — a crash between the completion claim and the outcome strands the job.** `claimCompletion` persists `steps.completion` (`src/assessment.mjs:1011`, store method `:237-243`) before `report`/`api.failure` records the outcome. If the supervisor is restarted or killed in that window (the awaited `api.failure` path includes the JEV call at `src/assessment.mjs:896`), the job remains `state: 'dispatched'` with `steps.completion`; every later tick skips it at `:1005`, so no `worker.done`/`result.reported` is ever emitted and `activeWork()` (`:563-565`) keeps counting it as active work. A probe of the post-claim state left the job dispatched, with no report. Fix: make the claim a lease/re-drive a completion-marked dispatched job on startup, or persist the intended outcome with the claim and make the re-drive idempotent.

**S2 — the completion tests never exercise the real coordination event type.** The test fake at `test/completion.test.mjs:41` accepts every event type, so the suite passes even though B1's event is unregistered. Add at least one test using `recordCoordination`/`normalizeCoordinationEvent` (or assert every type the tick emits is in `EVENT_TYPES`) so this class of event-contract regression is caught.

**S3 — the motivating 429 → `rate_limit` case is not pinned.** The failure loop writes generic `worker could not complete` log text (`test/completion.test.mjs:132`) and only asserts the log is passed. The real case today (codebuddy `state=done exit=0 commits=0` with a 429 in `.agent.log`) is not asserted to classify as `rate_limit`. A `/tmp` probe confirms the implementation currently does classify it as `rate_limit` and routes `other`; add that regression assertion so a tail/classification regression is caught.

### Notes

**N1 — the log tail is read for running jobs too.** `readRunStatus` always reads the last 16 KiB / 100 lines of `.agent.log` (`src/completion.mjs:22-31,44`), and `tick` discards the result for `running` statuses at `src/assessment.mjs:1008`. Extra I/O per dispatched job per tick; not a correctness issue.

**N2 — T19 same-agent retry meets the dispatcher's existing-worktree guard.** `defaultDispatch` reuses `agent/<agent>/<slug(task.id)>` (`src/assessment.mjs:480`); `agent-dispatch run` refuses an existing worktree or branch (`/usr/local/bin/agent-dispatch:129-131`), and the recovery path has no cleanup. This is pre-existing T19/dispatcher behavior, not changed by this diff and not exercised end to end; T6's automatic failures can now trigger such retries, which would land as `dispatch.failed` → `awaiting-orchestrator`.

## Checks performed

- Read the full diff and the surrounding `src/assessment.mjs` code (`withLock`/store, `claimCompletion`, `failure`, `decide`, `tick`), `src/completion.mjs`, and `src/plan.mjs` (`markVerifying`, `recordFailure`, `updatePlan` revision/attempt/cancelled guards).
- `node --check src/completion.mjs && node --check src/assessment.mjs && node --check test/completion.test.mjs` → pass.
- `node --test test/completion.test.mjs` → **15 tests, 15 pass, 0 fail**.
- `npm test` → **1147 tests, 1147 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo**.
- `git diff --check 64eae64 cb3dd4e` → clean; `git diff --name-only` → exactly the three allowed Files.
- Live `readRunStatus` probe against the repo's worktrees: `agent/codex/completion-ingest` → `done`, exit 0, commits 1, finished timestamp; `agent/dsh/review-completion-ingest` → `running` with null exit/commits.
- 429 probe: `state=done exit=0 commits=0` with `HTTP 429 Too Many Requests` in `.agent.log` → one `result.reported`, `failureClass: rate_limit`, route `other`, job `awaiting-orchestrator`.
- Concurrent-supervisor probe: two `createAssessor` instances sharing one store, with a delayed `failure` wrapper → one failure call, one `steps.completion`, one `result.reported`.
- Stranded-claim probe: a dispatched job carrying `steps.completion` → tick leaves it dispatched, no `worker.done`, no supervision report.
- `normalizeCoordinationEvent` probe: `worker.done` rejected with `unknown coordination event type`; `plan.task.verifying` accepted.
- Default-recorder tick probe on a successful completion (temp coordination log): job → `verifying`; recorded types were only `objective.submitted` and `supervision.report`; no `worker.done`.
- Interaction checks: the completion loop (`:1003-1043`) runs before the qualified/capacity reassessment (`:1067-1082`) and the queued run (`:1083-1092`); moving a job to `verifying` frees `activeWork()` (`:563-565`), so T0's capacity recheck sees the freed slot. The completion path itself does not add a `triggered` entry; the coordination events carry the state.
- Decide/accept guards: the done path rejects stale attempts (`:1019`) and cancelled/inactive plan tasks (`:1020-1021`); failure uses the existing `recordFailure` guards (`src/plan.mjs:1044-1048`), and no review dispatch or accept call was added (test asserts no `dispatch.requested`, `test/completion.test.mjs:119`).
- Running/unknown/missing status leaves a job unchanged (`test/completion.test.mjs:151-164`; code `:1008`); repeated tick and stale plan revision/attempt/cancelled are covered by the focused tests (`:110-111`, `:166-174`, `:176-191`).
- Read the `agent-dispatch` status writer (`:153`, `:174-187`) and worktree guard (`:129-131`); the real `.agent-status` line matches `parseStatus`. `src/completion.mjs` uses async `execFile`; no sync child process was added.

## Areas not verified

- No live agent dispatch/worker execution; no server on 7317/7417; no external network; no live JEV/provider call (fixtures/stubs only). The 429, concurrency and stranded-claim probes are synthetic.
- No real plan-backed job created through `runJob` + `defaultDispatch` end to end. The plan path was exercised with a fixture plan and by reading `markDispatched`/`markVerifying`; existing plan tests ran under `npm test`, but no live dispatcher was spawned.
- T19 same-agent retry versus the existing worktree/branch was inferred from code, not exercised.
- T27's consumer of `worker.done` does not exist yet; downstream use is unverified.
- Windows paths, multi-account `AGENT2MIND_AGENT_HOME`, remote project roots, and `.agent.log` symlink/FIFO edge cases were not exercised.
