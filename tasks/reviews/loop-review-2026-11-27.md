# Risk review: orchestration loop modules (PRD T15)

Date: 2026-11-27 · Base: `2fa36d1` · Type: review (read-only) · Reviewer: CodeBuddy (`hy3`)

Scope: `src/plan.mjs`, `src/assessment.mjs`, `src/delegation.mjs`, `src/coordination.mjs`.
Reference direction: `AGENTS.md:17-63` ("Current direction"), `docs/prd/2026-11-27-autonomous-loop.md`,
`docs/orchestration-policy.md`. No implementation file was changed.

Verdict: **not safe to wire the autonomous loop on top as-is**. There are five blocking defects:
three ways to accept/stall without a review, one way to accept any result with no review gate, and
one off-by-one that stops automatic recovery one attempt early. The ~4.3k lines are well factored and
the existing tests all pass, but the tests cover single-runner, happy-path sequencing; the risks below
are in the composition of the modules and in paths with no callers.

---

## Blocking findings

### B1 — Routine tasks are accepted with no reviewer at all (review bypass)
- Evidence: `src/plan.mjs:532-541` (`reviewError`: `if (task.impact !== 'high') return null;`),
  `src/plan.mjs:1002-1015` (`markTaskAccepted` gates only on `reviewError`),
  `src/plan.mjs:967-978` (review task `review:<id>` created only for `impact === 'high'`),
  `src/cli.mjs:607-613` (`accept-task` calls `markTaskAccepted` with default `reviewerPolicy`).
- Scenario: a routine task is dispatched, the worker reports done, the loop calls `workplan accept-task`.
  `reviewError` returns `null` before checking anything, so `markTaskAccepted` sets `state = 'accepted'`
  even with `reviewer` absent, with a recorded `reject`, with the implementer as reviewer, with
  unresolved blocking findings, and even when the configured policy is `mandatory` (human approval
  required). No review task is ever created for the work. This contradicts `AGENTS.md:32-34`
  ("Every task result is reviewed ... accepts on a clean reviewer verdict"), `PRD:18,71-74` (R4) and
  `docs/orchestration-policy.md:462,465`.
- Suggested fix: remove the `impact !== 'high'` short-circuit and apply the reviewer gate to every task
  unless the effective policy is explicitly `disabled`/`advisory`; create a review task for every
  dispatched task; source the reviewer from `data/roles.json` as PRD T2 intends. Add tests for
  routine-task reject, implementer-as-reviewer and `mandatory` without human approval.

### B2 — Plan-backed automatic recovery can never dispatch (state-machine dead end)
- Evidence: `src/assessment.mjs:763-779` (`recordFailure(plan, …)` is called only for a failed
  *dispatch*), `src/assessment.mjs:804-868` (`failure()` touches only the assessment store),
  `src/assessment.mjs:887-892` (`decide('retry'|'reassign')` only supersedes the job and re-submits a
  task package; no plan call), `src/plan.mjs:876-878` (gate blocks `awaiting-orchestrator` and
  `revalidationRequired`), `src/plan.mjs:868-873` (gate reports `already-dispatched` for a still-`dispatched`
  task), `src/plan.mjs:1106-1113` (`recordRevalidation` — the only clearer of `revalidationRequired` —
  has no callers; `authorizeRecovery` at `src/plan.mjs:1070-1104` also has no callers).
- Scenario: a plan task is dispatched and its worker fails. `failure()` may auto-`reassign` inside the
  pre-authorized budget, but the plan task stays `dispatched`. The replacement job reaches
  `dispatchGate` (`src/assessment.mjs:718`) and gets `duplicate: true` → job is reported `superseded`
  at `src/assessment.mjs:720-722`; **no worker is dispatched**. If the original failure was a dispatch
  failure, `recordFailure` instead left the task `awaiting-orchestrator` and the gate blocks
  `task-awaiting-decision`. If someone manually calls `authorizeRecovery`, the task becomes `ready`
  with `revalidationRequired = true`, and `recordTaskAssessment` (`src/assessment.mjs:706-713`) does
  not clear that flag, so the gate blocks `revalidation-pending` forever. Result: PRD R2 recovery is
  inert for plan-backed work — the task is stuck.
- Suggested fix: call `recordFailure(plan, …)` from `failure()` for worker failures; make both the auto
  and orchestrator recovery paths update the linked plan through `planStore.update()` (apply
  `authorizeRecovery`, then clear revalidation only when a fresh valid assessment is recorded); add
  a regression test that drives a plan-backed worker failure through auto-reassign to a second dispatch.

### B3 — The reviewer-gate task is unreachable: no caller of `markVerifying`
- Evidence: `src/plan.mjs:967-978` (review task has `dependsOn: [task.id]`, `origin: 'reviewer-gate'`),
  `src/plan.mjs:881-886` (gate accepts a dependency only if `accepted`, or `verifying` *and* the
  consumer has `origin === 'reviewer-gate'`), `src/plan.mjs:993-999` (`markVerifying`),
  `src/plan.mjs:1002-1007` (high-impact acceptance requires a recorded reviewer verdict).
  `grep` confirms `markVerifying` has no production caller (`test/plan.test.mjs:328` is the only
  exercise); PRD:51 also records this gap.
- Scenario: a high-impact task is dispatched and its worker finishes. Nothing transitions it to
  `verifying`, so it stays `dispatched`. The generated review task `review:T` is blocked by
  `dependency-pending`, so no reviewer runs and no verdict is recorded. `workplan accept-task T` then
  fails `review-required`. The task cannot progress without an operator manually recording a verdict —
  a silent dead end in unattended mode.
- Suggested fix: wire completion ingestion (`worker_done` → verify → `markVerifying`) as PRD T6; until
  then, allow the review task to dispatch when the implementer is `dispatched` with verification
  evidence, and make the review result update the implementer's `reviewer` field explicitly.

### B4 — `decide('accept')` accepts any job in any state with no review evidence
- Evidence: `src/assessment.mjs:870-874` — `decide` emits the decision, then
  `if (decision === 'accept') return … save(job, { state: 'accepted', … })` with no state check, no
  reviewer field, and no authority check; `src/hermes-cli.mjs:74-77` exposes it as a CLI with
  `--by` defaulting to `claude`.
- Scenario: `hermes-cli decide asm-x --decision accept --by anyone` on a `queued`, `qualified`,
  `dispatch-unknown` or already-`accepted` job flips it to `accepted` and writes a
  `orchestrator.decision` event. A loop implementing PRD R4/R6 by calling `decide('accept')` after a
  worker report accepts un-reviewed, possibly never-dispatched work. Repeating the call re-accepts and
  re-emits, so acceptance is not idempotent. Same absence of state guards applies to `cancel`,
  `reassess`, `retry`, `reassign` (`src/assessment.mjs:885-892`); the only identity check anywhere is
  `/^hermes/i.test(by)` for `authorize` (`:879`), which a CLI caller trivially bypasses.
- Suggested fix: require a terminal completion state plus a recorded reviewer verdict ref before
  `accept`; make each decision validate allowed source states and be idempotent; take `by` from a
  trusted caller context rather than a free-form string; emit the event only after a successful write.

### B5 — Recovery budget is off by one: the second failure returns to the orchestrator
- Evidence: `src/assessment.mjs:834` passes `evidence: { attempts: prior + 1 }` to `planRecovery`,
  `src/assessment.mjs:837-838` computes `auto = allowed > 0 && prior < allowed && … && plan.action !== 'blocked'`,
  `src/delegation.mjs:388-390` blocks when `attempts >= budget`, budget from
  `src/delegation.mjs:52-58` / `docs/agents/fleet.json:26-29` (`maxAttempts: 2`).
  Verified read-only: `planRecovery({ evidence: { attempts: 2 }, … })` → `{action:'blocked'}`.
- Scenario: first `network` failure → `prior = 0`, `attempts = 1`, auto-retry on the same lane.
  Second `network` failure on the retry → `prior = 1`, route is correctly `other`, but `planRecovery`
  sees `attempts = 2 >= 2` and returns `blocked`, so `auto` becomes false and the job goes to
  `awaiting-orchestrator`. Only **one** automatic recovery happens with `maxAttempts: 2`, while
  `AGENTS.md:35-37` and `PRD:67-69` require "a second failure switches to the next untried capable
  lane" inside the budget. Autonomous runs stall on the orchestrator instead of following R2.
- Suggested fix: pass `prior` (completed recoveries) to `planRecovery` and let both gates use the same
  count, or change the budget check in `planRecovery` to `attempts > budget`. Add a test that performs
  two automatic recoveries at `maxAttempts: 2` and a third that returns to the orchestrator.

---

## Should-fix findings

### S1 — Duplicate dispatch: gate and mark operate on a stale in-memory plan (TOCTOU)
- Evidence: `src/assessment.mjs:702-718` reads the plan, appends an assessment, then calls
  `dispatchGate` on that in-memory copy; `:733-743` calls `markDispatched` on the same copy and
  appends it. `src/plan.mjs:944-953` detects duplicates only on the copy passed in, and
  `src/plan.mjs:1298-1311` (`put`) appends without a version precondition.
- Scenario: two runners with different assessment IDs for the same `planTaskId` both pass the gate
  before either appends; both see `markDispatched(...).duplicate === false` and both call
  `deps.dispatch` (`src/assessment.mjs:755`) → two workers on the same task. The plan-level conflict
  check (`src/plan.mjs:888-897`) only sees tasks already in `dispatched`/`running`/`verifying`, and
  `activeWork()` (`src/assessment.mjs:534-536`) counts only `dispatched` jobs, so two `running` jobs
  on the same lane also both pass. `docs/orchestration-policy.md:827-830` requires atomic claims.
- Suggested fix: perform gate + mark inside one `planStore.update(id, fn)` (read, re-check, mark under
  the lock) and abort unless `changed === true`; reserve lane capacity atomically; add a two-runner
  regression test.

### S2 — Lease expiry lets a second runner take over a live job
- Evidence: `src/assessment.mjs:221-229` (`claim` allows `state === 'running'` as soon as the lease
  expires), `:938-943` (tick resumes expired leases), `:658-680,755` (JEV and dispatch calls can run
  for minutes), `ASSESSMENT_DEFAULTS.leaseMs = 5 min` at `:42`, `defaultDispatch` timeout 120 s at
  `:470`. `docs/orchestration-policy.md:845` forbids retrying just because output is quiet.
- Scenario: a JEV call or external evidence lookup hangs past 5 minutes; the lease expires; the next
  tick claims the same job for another runner. Both runners work from the same stage snapshot, both
  can reach `deps.dispatch` and both keep appending stage rows — duplicate worker, duplicate model
  call, interleaved state. The dispatch-requested guard at `:693-696` is read from the claim-time
  snapshot, so it does not stop the second runner if neither has reached that stage yet.
- Suggested fix: refresh the lease during long stages or use a fencing token that every stage write
  and the dispatch call must present; test overlapping runners with a slow JEV stub.

### S3 — Every queue reason is reported as "capacity", so workspace conflicts re-tick forever
- Evidence: `src/assessment.mjs:621-623` reports all queued jobs with `requires: ['capacity']`,
  including the workspace-conflict and "every lane busy" cases from `localEligibility`
  (`:376-379`); tick step 2 (`:922-935`) re-submits a qualified job only when
  `activeWork().filter(project).length < local.maxConcurrent`.
- Scenario: task B is queued solely because its files overlap active task A. The project has 8 ready
  lanes and only 1 active job, so the tick's capacity condition is true, re-submits B every 30 s, B
  re-queues for the same conflict, and the cycle repeats with new run/event rows for as long as A
  runs. No progress signal distinguishes it from a real capacity queue; log and event volume grows.
- Suggested fix: persist the concrete `queued` reasons on the job and re-trigger only when the
  matching reason clears (capacity vs. workspace vs. busy-lane); coalesce repeated resubmissions.

### S4 — Coordination-delivered task packages can be silently lost after 500 events
- Evidence: `src/assessment.mjs:505` (`readEvents` default `readCoordination({ limit: 500 })`),
  `:913-919` (the only ingestion path for `objective.submitted` task packages),
  `src/coordination.mjs:75-77,227` (`slice(-limit)` over the *global* event stream).
- Scenario: about 50 tasks' worth of events (10 events each) accumulate before a tick — easily
  reached with multiple projects or a slow JEV call. An older `objective.submitted` carrying a
  `taskPackage` is outside the last 500 events, so `submit` is never called and the task is never
  queued. No warning is emitted; the orchestrator sees the event in its own log but Hermes never acts.
- Suggested fix: read from a durable per-consumer cursor or a dedicated task-package queue, or
  paginate `readCoordination` until all unprocessed `objective.submitted` events are seen; add a
  regression test with >500 interleaved events.

### S5 — Reviewer verdict event is rejected by the event schema and the error is swallowed
- Evidence: `src/cli.mjs:604` emits `plan.task.reviewed`; `src/coordination.mjs:28-63` does **not**
  list that type, `:130-133` rejects unknown types, and `src/cli.mjs:400-415` catches all errors and
  returns `null` while `task-review` still prints success (`:603-605`).
- Scenario: the reviewer records a verdict with `workplan task-review`; the CLI reports "review
  recorded" but no coordination event is written. `derivePlan` (`src/coordination.mjs:312-370`) has
  no case for it either, so the dashboard and any event-driven advance never learn that a review
  happened — R4/R6 cannot be driven from the event stream.
- Suggested fix: add `plan.task.reviewed` to `EVENT_TYPES` and to `derivePlan`, or emit an existing
  type with the reviewer in `data`; surface `recordCoordination` failures instead of swallowing them.

### S6 — Recurring stale conditions are never re-notified
- Evidence: `src/coordination.mjs:731` builds `existing` from **all** historical notification
  dedupe keys, `:751-757` skips any candidate whose key was ever seen. Key is
  `<correlationId>:<requires.join('+')>` (`:712`) with no task/generation component.
- Scenario: a handoff's dispatch is requested and stalls → one `dispatch-ack` notification. The
  operator unblocks it; later the same handoff requests a dispatch again (recovery/new revision) and
  stalls. The dedupe key is identical, so no notification is appended and the task sits stuck with no
  signal. `docs/orchestration-policy.md:850-856` requires unresolved blockers to be visible.
- Suggested fix: include the condition generation (e.g., dispatch attempt/last event id) in the key,
  or clear the dedupe entry when the condition resolves; test two stalls separated by a resolution.

### S7 — `markTaskAccepted` has no state guard and can resurrect cancelled or unexecuted tasks
- Evidence: `src/plan.mjs:1002-1015` never checks `task.state` or `task.dispatch`;
  `src/plan.mjs:1207-1213` (`cancelPlan`) leaves `reviewer` intact on non-accepted tasks;
  `src/plan.mjs:867-878` (the gate blocks those states for dispatch).
- Scenario: cancel a high-impact task that already has a recorded reviewer verdict, then call
  `accept-task`; it becomes `accepted` despite cancellation. Or a `queued` task with a crafted
  reviewer record is accepted without ever executing. This also makes final plan acceptance possible
  for work that never ran (`src/plan.mjs:1017-1027` only checks task states).
- Suggested fix: require `state` in `['dispatched','running','verifying']` plus `task.dispatch` with a
  matching revision; clear `reviewer` on cancel; add negative tests.

### S8 — Recovery authorization can reopen accepted work and clear the JEV gate without evidence
- Evidence: `src/plan.mjs:1070-1104` (`authorizeRecovery` has no precondition on current state;
  `retry`/`reassign` set `state = 'ready'`), `:1106-1113` (`recordRevalidation` clears
  `revalidationRequired = false` even when `assessment` is `null`), `:878` (gate blocks that flag).
- Scenario: a stale/duplicate recovery decision on an already-`accepted` task sets it back to `ready`;
  `markDispatched` (`src/plan.mjs:944-984`) sees a non-terminal state and dispatches the completed
  task again — duplicate execution of already-accepted work. Separately, calling `recordRevalidation`
  with no assessment clears the gate and lets the task dispatch on stale JEV evidence.
- Suggested fix: require `task.state === 'awaiting-orchestrator'` (and a matching `failure` record)
  before changing state; require a valid, current-revision assessment before clearing
  `revalidationRequired`; add tests for stale and duplicate recovery decisions.

### S9 — `decide` records a decision before validating it and has no per-decision state guards
- Evidence: `src/assessment.mjs:873` emits `orchestrator.decision` before any validation;
  `:885-892` (`cancel`, `reassess`, `retry`, `reassign` write state without checking the source state);
  `:879` (the only authority check is a `by` string prefix for `authorize`).
- Scenario: `decide('cancel')` on an `accepted` job emits a decision event and overwrites acceptance;
  `decide('retry')` on a `dispatched` job supersedes it and spawns a second worker; an invalid
  `authorize` still leaves a decision event in the log. The event stream, which the dashboard and
  inbox treat as authoritative, then disagrees with the job store.
- Suggested fix: validate first, emit only on success; whitelist allowed source states per decision;
  make repeated identical decisions no-ops; test invalid and duplicate decisions.

### S10 — Double worker-failure reports produce duplicate automatic recoveries
- Evidence: `src/assessment.mjs:804-868` — `failure()` checks only the `stopped` flag, not job state
  or an already-recorded failure; `:856-863` saves the failure and calls `api.decide` immediately.
- Scenario: a worker (or a retried webhook/CLI command) reports the same failure twice. Both calls
  compute `prior = 0`, both set `auto = true`, both emit `orchestrator.decision` and two
  `auto-recovered` inbox notifications; the second `decide` acts on an already-superseded job.
  `submit`'s idempotency prevents a third *job*, but the operator is told recovery happened twice and
  the decision log is polluted.
- Suggested fix: require a dispatch/awaiting state and no existing `job.failure` (or an attempt-scoped
  idempotency key) before acting; make `failure()` idempotent for a repeated report.

### S11 — MS Decision is not used when JEV gives no verdict (contradicts current direction)
- Evidence: `src/assessor.mjs:8-13` switches provider only when configured (`mai-decision`, `all`,
  `both`, shadow); with default `jev`, an error becomes `outcome: 'unavailable'` at `:28-38`.
  `src/assessment.mjs:677-689` then blocks the job as `awaiting-orchestrator` — no fallback call.
  `AGENTS.md:30-31` and `PRD:18,47` require "JEV first; MS Decision only when JEV gives no verdict".
- Scenario: no JEV key, timeout or API error on a routine task → the assessment is held for the
  orchestrator instead of asking MS Decision and recording which provider decided. In an unattended
  loop this is a hard stop on R5.
- Suggested fix: implement PRD T1 in `assessor.mjs`/`runJob`: on JEV `unavailable`, call the MS Decision
  adapter once, record `provider`/`via`, and only escalate if that also fails; add a fallback test.

### S12 — The dispatch gate does not validate the lane actually used when `workers` is omitted
- Evidence: `src/plan.mjs:904-921` uses `task.assignment` from the plan when `workers` is not passed
  (no fresh capability, busy or staleness check); `src/assessment.mjs:718` calls `dispatchGate` with
  only `{taskId, revision}`, then dispatches `local.proposed.agent` from the fresh local check
  (`:734-735,755`).
- Scenario: the plan's recorded assignment names a lane that has since become disabled/stale; the
  fresh `localEligibility` proposes a different, valid lane. The gate passes on the stale assignment
  and the dispatch goes to a lane the gate never checked (or, conversely, a valid fresh lane is
  blocked by a stale plan assignment). The "single gate every dispatch path must call" is therefore
  caller-dependent.
- Suggested fix: pass the current workers/proposed lane into `dispatchGate` from `runJob`, and have
  `markDispatched` record exactly the agent the gate approved; test a fleet change between validation
  and dispatch.

### S13 — Ticks are dropped and serialized at 30 s, contradicting the fast hand-on requirement
- Evidence: `src/assessment.mjs:963-964` (`if (running || stopped) return; // never overlapping`),
  `:897` (`tick({ maxRuns = 1 })`), `:970` (30 s interval). `PRD:54,79-82` and `AGENTS.md:38-39`
  require a queued re-tick and dispatch of the next ready task in seconds.
- Scenario: a reviewer accept at t=0 produces no event-driven tick; the next ready task waits up to
  30 s, and if a tick is already running the request is dropped entirely. With several ready tasks
  they are dispatched one per tick even when many lanes are free.
- Suggested fix: queue a pending re-tick on overlap instead of dropping it; trigger `tick()` from
  worker-done/review/accepted/capacity-freed events; scale `maxRuns` to ready dispatchable lanes
  (no fleet-wide cap, `AGENTS.md:45-49`); add a latency test.

---

## Notes

- **N1 — `evaluateIntegration` is not wired.** `src/delegation.mjs:476-512` correctly requires checks,
  an approved review, resolved conflicts and `authorization.authorized === true`, but `grep` finds no
  production caller in `src/`. With PRD D3 (autonomous merges to an integration branch), this gate is
  currently advisory only; whoever adds the merge step must call it with real evidence, not a literal
  `{authorized: true}`.
- **N2 — Delegation can be disabled by policy.** `src/delegation.mjs:93,264-272` honours
  `delegationFirst: false` and returns `orchestrator-exception` with `required: false` and no exception
  record. That is an explicit policy knob, not a defect, but it conflicts with `AGENTS.md:24-25`
  ("only agent2mind dispatches"; direct implementation is exception-only) if a project flips it.
- **N3 — `readAssignmentRecords` collapses identical rows.** `src/delegation.mjs:629-631` dedupes by
  full JSON equality, so two legitimate identical decisions recorded in the same millisecond are
  reported as one. Low impact on the loop, relevant for audit completeness.
- **N4 — Lock wait is short relative to the stale threshold.** `plan.mjs:1265-1280` and
  `assessment.mjs:150-166` treat a lock older than 30 s as dead but wait only ~2 s (100 × 20 ms)
  before throwing. Under a slow writer, `submit`/`put` fail rather than wait; callers report a blocked
  job. Low probability in a single-process supervisor, higher with multiple runners (see S1/S2).

---

## Checks performed

- Read `AGENTS.md:1-140` (Current direction), the autonomous-loop PRD, and the canonical
  `docs/orchestration-policy.md` sections on completion, failure return, atomic claims and stopping.
- Read all four in-scope modules in full (`plan.mjs` 1339 lines, `assessment.mjs` 973,
  `delegation.mjs` 702, `coordination.mjs` 809) and the surrounding callers in `src/cli.mjs`,
  `src/hermes-cli.mjs`, `src/assessor.mjs`, `src/server.mjs` (grep/trace only; no edits).
- `npm test`: **991 tests, 991 pass, 0 fail** (57.8 s). Targeted
  `node --test test/plan.test.mjs test/assessment.test.mjs test/delegation.test.mjs test/coordination.test.mjs`:
  **90 pass, 0 fail**. No lint script is defined in `package.json`.
- Read-only pure-function probe: `planRecovery({evidence:{attempts:1|2|3}, …})` returned
  `reassign | blocked | blocked` with `budget: 2`, confirming B5.
- Caller/absence checks via grep: `markVerifying`, `authorizeRecovery`, `recordRevalidation` have no
  production callers; `plan.task.reviewed` is emitted but not declared in `EVENT_TYPES`;
  `evaluateIntegration` has no production caller.
- `git diff --stat 2fa36d1 -- . ':!tasks/reviews/loop-review-2026-11-27.md'` is empty.

## Areas not verified

- No servers were started and no runtime adapters, worker process or JEV/MS Decision API was invoked;
  all scenarios are static traces with file:line evidence (plus the one pure-function probe).
- Concurrency findings (S1, S2) were not reproduced with a live multi-process stress test; they follow
  from the append-only stores and claim logic under the read-only constraint.
- No end-to-end reviewer path exists yet (T2/T6 are open), so B1/B3/B4 could not be exercised as a
  full loop; the evidence is the gate functions and their callers.
- `public/app.js` rendering, HTTP route/token security (PRD T14), the Orca runtime adapter (D1/T7) and
  `src/orchestrator.mjs`/`src/server.mjs` beyond the traced call sites are out of scope.
- Clock skew across hosts, filesystem permission failures on the shared coordination mirror, and
  behaviour of the external AA/modelgrep/JEV services were not tested.
- No implementation file was changed; only this report was created.

## Suggested order for fix tasks

1. B2, B3 (plan/review state-machine dead ends) and B4 (accept gate) — the loop cannot progress safely.
2. B1, B5 (review coverage and recovery budget) — correctness of unattended decisions.
3. S1, S2 (duplicate dispatch/lease) before enabling concurrency or multiple supervisor instances.
4. S3-S6 (stuck-work signalling and event loss), then S7-S13.
