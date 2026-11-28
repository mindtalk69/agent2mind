# Review: plan-backed recovery (codex, branch `agent/codex/plan-recovery`)

- **Verdict: ACCEPT** (no blocking findings; one should-fix, three notes)
- Reviewed: base `f9ee34a67d17081c7555170779e74c30a531f7ad` → head `a0a93e226669720491ca92d9f33bbaa54e28ab39` (head's direct parent; 4 files, +308/−16).
- Reviewer: codebuddy/hy3, independent of implementer. Read-only review; only this report was written.
- Brief provenance: `tasks/agent-codex-plan-recovery.md` is absent from this worktree **and from every tree in `git rev-list --all`** (the only path matching `plan-recovery` in any tree is the head's `test/assessment-plan-recovery.test.mjs`). I used the head commit's task title — "plan-backed recovery dispatches the replacement; accepted jobs carry their review reference (PRD T19 + T18 S-1)" — the PRD T19/T18 rows (`docs/prd/2026-11-27-autonomous-loop.md:107-108`), the loop review's B2 finding (`tasks/reviews/loop-review-2026-11-27.md:36-56`), the round-1 reliability review's S-1 (`tasks/reviews/assessment-reliability-review-2026-11-28.md:21-22`), and the task prompt's lead notes as the authoritative brief. This is the same provenance limitation as the prior review.

## What the change does

Closes the T19 dead end: `failure()` now records the worker failure on the linked plan task through `planStore.update()` (`src/assessment.mjs:872-884`), and both the automatic (`failure()`/`tick()` step 0) and orchestrator (`decide('retry'|'reassign')`) recovery paths call `authorizeRecovery` on that plan (`src/assessment.mjs:935-943`, `:957-965`). The replacement job's `runJob` records a `recordRevalidation` assessment only when `t.recovery.failedAttempt === task.dispatch.attemptId`, then clears `revalidationRequired` only via a valid current-revision assessment (`src/assessment.mjs:717-733`; `src/plan.mjs:1118-1129`). Guards added: `recordFailure` rejects non-active tasks (`src/plan.mjs:1048`), `authorizeRecovery` recognises an already-persisted decision and rejects stale attempts (`src/plan.mjs:1081-1089`), and `decide()` short-circuits a repeated recovery to the existing replacement job (`src/assessment.mjs:931-932`). T18 S-1 is closed by persisting `acceptedBy`/`reviewRef` on accepted jobs (`src/assessment.mjs:912-914`).

## Findings

### Blocking

None.

### Should-fix

- **S-1 — an auto recovery whose `decide()` fails is reported as "auto-recovered" and permanently stranded.** `src/assessment.mjs:960` marks `scheduled.done = true` **before** calling `decide()` at `:962`; `:964` calls `notifyAutoRecovery()` unconditionally, including when `r.ok === false`; `:965` only records a trigger on success. The same false-positive exists in the immediate auto path at `:890-892`.
  **Scenario (reproduced):** a routine plan-backed task fails with `network ECONNRESET`; Hermes schedules the same-agent retry in 2 min and sets `state: 'awaiting-retry'`. An operator amends the plan before the tick (`amendPlan` bumps revision to 2, state `needs-revision`). At the tick, `updatePlan` returns `{ ok: false, error: 'stale-revision' }` so `decide()` creates no replacement, but `tick()` has already written `done: true` and emits a `supervision.report` with `status: 'auto-recovered', severity: 'info'`. Observed in a local reproduction: `triggered=0, ran=0, auto-recovered events=1, assessment.blocked events=0, job state=awaiting-retry, scheduled.done=true, total dispatched=1`; a second tick triggers and runs nothing. The orchestrator is told recovery succeeded when nothing was dispatched, no `awaiting-orchestrator` block is raised, and no later tick retries. The plan task is `needs-revision`, so a human is likely already involved, which is why this is should-fix rather than blocking. Fix: only write `done: true` and notify after `r.ok && r.job`; on failure, reschedule or `block()` the job with `['orchestrator-decision']` and emit the real error.

### Notes

- **N-1 — "fresh" revalidation can be satisfied by a cached JEV policy.** `src/plan.mjs:1122-1128` delegates validity to `validTaskAssessment()`, which accepts `outcome: 'accept'` with `via: 'policy'`/`policyRef` (`src/plan.mjs:440-450`); `runJob` reuses a TTL-valid policy for routine, non-high-impact work (`src/assessment.mjs:663-673`). **Scenario:** a routine same-agent retry can clear `revalidationRequired` without a new JEV call, using the policy cached by the failed attempt's assessment. This matches existing policy semantics and the brief's "valid current-revision assessment", but it is narrower than a literal "fresh JEV assessment"; record it if the lead intends revalidation to force a new JEV verdict.
- **N-2 — duplicate `failure()` reports on plan-backed jobs return a raw plan error.** `src/assessment.mjs:880` returns `failed` directly, e.g. `{ ok: false, error: 'task-not-active', plan, detail }`, rather than the assessor's usual `{ ok: true|false, recommendation, job }` shape. **Scenario:** a dispatcher resends a failure webhook for the same assessment; the second call returns the plan-store error with no `job` or `recommendation`. Safe (no second dispatch), but callers that read `result.job` need to tolerate the different shape.
- **N-3 — `decide('retry'|'reassign')` still has no job-state guard for non-plan work.** `src/assessment.mjs:900-946` validates state only through `authorizeRecovery` when `job.task.planId` is set (`:935-943`); a non-plan `accepted` or `qualified` job can still be reopened by a repeated decision. **Scenario:** `decide({ assessmentId: <accepted non-plan job>, decision: 'reassign' })` submits a replacement because the `existing` check at `:931` only keys on `failedAttempt`. Out of this brief's plan-backed scope; note only.

## Lead-note checks

1. **Exactly one real second dispatch, never two.** Auto path: `failure()` either calls `decide()` immediately (`:888-893`) or schedules it (`:885`, `:895`); `tick()` step 0 consumes the scheduled decision once (`:957-966`), and step 3 re-reads `store.list()` so the new queued replacement is picked up (`:996-1000`). Orchestrator path: `decide()` short-circuits repeated decisions to the existing replacement (`:931-932`), and `authorizeRecovery`'s duplicate branch (`src/plan.mjs:1081-1086`) covers the interrupted-submission case. `dispatchGate` (`src/plan.mjs:868-878`) and `markDispatched` (`src/plan.mjs:951-953`) provide a second no-double-execution layer. Tests assert `['codex','codex','pi']` for a network retry→reassign and `['codex', decision]` for orchestrator retry/reassign, with `s.store.list().length === 2`.
2. **Third failure returns to the orchestrator.** `auto = allowed > 0 && prior < allowed && …` (`src/assessment.mjs:854`); with `maxAttempts: 2`, `prior = 2` yields auto false, `block(..., 'awaiting-orchestrator', …)` with `recovery budget used (2/2)` (`:896-897`), and a following tick adds no fourth dispatch (test 1).
3. **Revalidation clears only on a valid fresh assessment.** `runJob` gates `recordRevalidation` on `t.recovery.failedAttempt === task.dispatch.attemptId` (`src/assessment.mjs:719-722`); `recordRevalidation` rejects null, stale-revision and invalid assessments (`src/plan.mjs:1122-1127`). Tests 5 and 7-8 cover a JEV-held replacement, an unrelated job, and null/`escalate`/wrong-revision assessments.
4. **Idempotency when the same recovery arrives twice.** Covered by the `existing` replacement scan (`:931-932`), `authorizeRecovery`'s duplicate branch (`src/plan.mjs:1081-1086`), the `recordFailure` active-task guard (`src/plan.mjs:1048`) and the `stale-attempt` checks (`:876`, `:939`). Tests 3-4, 6 and 11-12 confirm repeated/stale decisions and cancelled/amended plans do not create a second job.
5. **T0 drain/kick and decide guards.** The base's sequential drain and `kick()` coalescing (`src/assessment.mjs:994-1000`, `:1015-1036`) are untouched; new recovery jobs created in step 0 are visible to step 3 because it re-reads the store. The T18 accept guards (`explicitAuthority` + review reference) remain, with matched reference now persisted. No new `decide()`/`tick()` interaction regressed the 12 decide-guard tests plus the 29-test focused run.
6. **acceptedBy/reviewRef persisted.** `src/assessment.mjs:912-914` stores `acceptedBy` and the matched `reviewRef` (null for explicit authority), verified by four assertions in `test/assessment-decide-guards.test.mjs`.
7. **Scope exclusions.** `git diff --name-only f9ee34a a0a93e2` is exactly `src/assessment.mjs`, `src/plan.mjs`, `test/assessment-decide-guards.test.mjs`, `test/assessment-plan-recovery.test.mjs`. No `src/server.mjs` or `mcp/` change; no implementation file was touched by this review.

Karpathy rule 10 (AGENTS.md:50-55): changes are surgical and traceable to T19/T18-S-1; `updatePlan`, `notifyAutoRecovery` and the duplicate branches are small, used closures rather than new abstractions; success criteria are executable. The one gap is S-1, where the "loop until verified" property is weakened for a failed recovery.

## Checks performed

| Check | Command | Result |
| --- | --- | --- |
| Syntax | `node --check src/assessment.mjs && node --check src/plan.mjs` | pass (`SYNTAX_OK`) |
| Focused tests (head) | `node --test test/assessment-plan-recovery.test.mjs test/assessment-decide-guards.test.mjs` | **29 tests, 29 pass, 0 fail** (447 ms) |
| Full suite (head) | `npm test` | **1081 tests, 1081 pass, 0 fail** (44.3 s) |
| Red check (base) | `git archive f9ee34a` into a temp dir, copy the two head test files in, `node --test …` | **29 tests, 12 pass, 17 fail** (366 ms) — all new recovery and review-ref assertions fail on base |
| Edge-case probe | local script `/tmp/pr-repro.mjs` driving a scheduled recovery against an amended plan | confirmed S-1 (1 false "auto-recovered", 0 blocks, 0 second dispatch, job stuck `awaiting-retry`) |
| Scope | `git diff --name-only f9ee34a a0a93e2` | 4 files; no `server.mjs`, no `mcp/`, no CLI/docs changes |

## Areas not verified

- The brief file itself does not exist in the worktree or any git tree; acceptance was judged from the commit title, PRD rows, prior reviews and the task prompt.
- No server was started by this review; ports 7317/7417 were already held by unrelated `node` processes before and after the review. No external network calls were made (no live JEV, dispatcher, Artificial Analysis or modelgrep); all verification used the brief's injected fakes.
- No real end-to-end worker failure through `hermes-cli`/MCP or a live 30 s supervisor timer; recovery was exercised with the injected clock and dispatch fake.
- No multi-process race against one `jobs.jsonl`/`plans.jsonl` with two live supervisors; idempotency was reviewed statically and with single-process tests.
- No verification of how downstream consumers render the new `acceptedBy`/`reviewRef` fields or the `supervision.report` `auto-recovered` event (no consumer found in `public/` for the latter beyond the inbox).
- `/tmp/pr-repro.mjs` and the red-check temp dir are outside the repo; the temp dir was removed and no repository file was modified except this report.
