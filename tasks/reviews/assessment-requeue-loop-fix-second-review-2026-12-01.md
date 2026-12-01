# Second re-review (fix round): assessment-requeue-loop-fix (RQ1-fix)

- branch: `agent/codex/assessment-requeue-loop-fix`, head `8950220`, base `1749a63` (RQ1 base `fd5e253`)
- briefs: [tasks/assessment-requeue-loop.md](../../assessment-requeue-loop.md),
  `tasks/assessment-requeue-loop-fix.md` (brief commit `3a60097`)
- prior round: `tasks/reviews/assessment-requeue-loop-second-review-2026-12-01.*`
  on `agent/muse/review-rq1-second-r6fbe2c0cd63f458c` (muse, reject: B1 blocking, S1 should-fix, N1 note)
- reviewer: muse/muse-spark (independent re-review; the parallel codebuddy/hy3 report was not read)
- verdict: **ACCEPT** — B1, S1 and N1 are closed with tests; one new note (N2). No blocking finding.

## What the fix round changes

`git diff fd5e253 8950220`: `src/assessment.mjs` (+87/−29 in effect),
`test/assessment-decide-guards.test.mjs`, `test/assessment-supervisor.test.mjs`.
`git diff 1749a63 8950220` touches the same three files (310 insertions, 29 deletions).

1. Tick step 2 no longer hand-checks lane busyness. The `capacity` branch calls
   `checkLocalEligibility(job.task, caps, fleet)` and reassesses with `capacity freed`
   only when its status is not `queue` (`src/assessment.mjs:1427`).
   `checkLocalEligibility` (`:719-725`) reuses the exact arguments `runJob` passes
   (plan-derived implementer exclusion, `activeWork()`, `deps.now()`, `deps.config`),
   so the tick now owns no copy of any queue rule. `laneBusy` (`:425`) survives only
   inside `localEligibility` (`:484`).
2. Cancel/supersede during `await deps.dispatch`: the acknowledged stage write throws
   `AssessmentRunStopped`; the catch records the launched branch via
   `store.acknowledgeDispatchAfterCancel` (`:292-302`, called at `:995`), which is the
   only write allowed on a terminal job, then emits one `supervision.report`
   (`requires: ['orchestrator-decision']`, branch named, `:997-998`). The
   `dispatch.acknowledged` event moved to after the acknowledged-stage write (`:991`),
   so a cancelled run no longer emits an acknowledgement for a dispatch it disowns.
3. Run-scoped writers persist first and emit after (`:742-750`): `report` persists
   (throwing on a terminal job before any emit), then emits `assessment.blocked`
   (if `blockedDetail`) and `supervision.report`. A dropped write emits nothing.
   Non-run writers keep the old emit-then-persist order.

## Earlier-finding status

### B1 (was blocking) — CLOSED

A conflict-queued job with idle lanes and a free slot is no longer reassessed while the
conflict lasts, and is reassessed exactly once after it ends. Evidence: the new test
`capacity reassessment waits for conflicting work to end even with idle lanes`
(`test/assessment-supervisor.test.mjs:111`) submits `holder` + `waiter` on
`src/shared.mjs`, asserts `waiter` is `qualified`/`requires: ['capacity']` with a free
slot and a non-busy shortlist lane, ticks 3 times with zero new store records, then
after the holder is accepted observes exactly one `capacity freed` trigger, one
further tick with no trigger, `run` bumped by exactly 1, and dispatches `[holder,
waiter]`. It passes here, as does the pre-existing busy-lane test (`:83`).
`runJob` still queues every `local.status === 'queue'` (conflict included) with
`requires: ['capacity']` (`:836-838`), and the tick re-derives the same verdict from
the same inputs, so "reassess only when the queue cause has cleared" now holds for
every queue cause, not just busyness.

Cost and side effects of calling `localEligibility` from the tick, as the brief
requires: `localEligibility` (`:429-524`) is pure and synchronous — no writes, no
events, no inbox, no dispatch. Per capacity-queued qualified job per tick the tick
already paid `readFleet` (file read, pre-existing at `:1421`) and `activeWork()`
(full store read, pre-existing in the old lane check); the fix adds one
`planStore.get` (read-only lookup, `:719`) plus the lane/ranking compute over at most
20 ranked lanes. No new scaling class: at incident scale the per-job `store.list()`
parse already existed. No state change means a tick-time `localEligibility` call
cannot feed the store-watch → `requestTick` cycle (`:1534-1542`).

### S1 (was should-fix) — CLOSED

A cancel recorded while `deps.dispatch` is in flight now leaves the job `cancelled`,
records `steps.dispatch.status === 'acknowledged-after-cancel'` with the branch, emits
exactly one Orchestrator report, and completion ingestion ignores the branch. Evidence:
test at `test/assessment-decide-guards.test.mjs:211` (paused stub dispatch, mid-flight
`decide cancel`) asserts final state `cancelled`, `deepEqual` between returned and
stored job, exactly one appended store line, `tick()` polling zero branches
(`polled == []`, so `claimCompletion` at `:345-349` — which requires state
`dispatched` plus branch match — never fires), exactly one `supervision.report`
addressed to `claude` with `requires: ['orchestrator-decision']` naming the branch,
and `inbox` equal to the emitted reports. It passes. The N2 tests also pass: cancel
and reassign during a paused JEV keep the job terminal with zero dispatches and zero
further bytes (`:113-170` loop), and a cancel landing after JEV accept but before the
requested-stage write prevents the dispatch call entirely (`:172`).

Is the ack write the only exception on a terminal job? Yes. `put(duringRun)` throws on
`cancelled`/`superseded` (`:284-290`); every other writer that touches a terminal job
either transitions *into* it (`decide cancel/retry/reassign`, `:1195-1214` — the
decision itself) or refuses it (`decide accept` on a terminal job errors, `:1173`;
`claim` requires queued/running, `:337`; `claimCompletion` requires `dispatched`,
`:348`; tick step 2 only visits `qualified`, `:1419`; `submit` on a terminal revision
opens a new run, `:310`). `acknowledgeDispatchAfterCancel` additionally narrows itself
to the same `run` and to dispatch status `requested`/`acknowledged` (`:296`), preserves
the terminal state, and touches only `steps.dispatch` + `updatedAt`. If it returns null
(run mismatch / status already moved on), the original `AssessmentRunStopped` is
re-thrown (`:996`) and `api.run` still returns the terminal job (`:1052-1058`) — the
state is never overwritten on that path either. The `dispatch.failed` path after a
cancel emits a `dispatch.failed` event but its subsequent `stage`/`report` go through
the run-scoped writers and throw, so the run still returns the terminal job with no
state change.

### N1 (was note) — CLOSED

A run-scoped write dropped by the terminal guard emits no report or inbox event.
Evidence: test at `test/assessment-decide-guards.test.mjs:187` cancels on
`assignment.verified`, runs to completion, and asserts zero `supervision.report`
events and an empty inbox; the companion test (`:202`) asserts a successful run-scoped
report emits exactly once, addressed with the persisted state. Both pass. Code order
confirms it: in `duringRun` mode `persistReport()` runs before either emit
(`:744-748`), so a throw happens before any event exists. The non-run path still
emits before persisting — unchanged, pre-existing, and out of this brief's scope
(spec item 3 explicitly scoped the reorder to run writers).

## New findings

### N2 (note) — transient caps outage parks a capacity-queued job as `blocked`
File: `src/assessment.mjs:1427`.

If `deps.readCaps()` returns null on a tick (capabilities file missing/unreadable),
`checkLocalEligibility` returns `blocked`, which is `!== 'queue'`, so every
capacity-queued qualified job is reassessed once with `capacity freed`; `runJob` then
sees `local.status === 'blocked'` and holds the job `blocked` awaiting
Orchestrator decision (`:812-814`). The old lane check would not have fired (a null
`caps` resolves every lane to non-busy → falsy). Consequence is bounded and visible:
one extra run, one held-as-`blocked` job with an Orchestrator report, recoverable via
`decide reassess`; `blocked` is open (`OPEN_STATES`, `:62`) but the tick only revisits
`qualified`, so the job waits for the Orchestrator rather than looping, stalling
silently, double-dispatching, or losing a decision. The same parking already happened
for any other reassessment trigger (fleet change, TTL) under a caps outage, so this
adds a trigger, not a new failure kind. No change requested; recording for awareness.

## Regression sweep (loop / stall / double-dispatch / lost decision)

- Loop: conflict-queue cycle from B1 is gone by test (`:111`, 3 ticks zero records);
  the store-watch → tick feeder (`:1534-1542`) now observes only terminal-safe no-op
  ticks for these jobs. The ack-after-cancel write appends one line and returns the
  terminal job; the following tick skips it (not `qualified`, not `dispatched`).
- Stall: busy-lane, conflict, fleet/caps/registry-change and TTL reassessment reasons
  are all intact (`:1423-1427`); a queued job whose cause clears is still reassessed.
  N2 parks rather than stalls (visible + recoverable).
- Double-dispatch: cross-dashboard concurrent resubmits return `duplicate` while the
  existing job is active (`:313`); the orphan branch is recorded once and never
  ingested (`claimCompletion` gate, test asserts zero polls). Post-ack dispatch status
  `acknowledged-after-cancel` is outside the `requested`/`acknowledged` guard, so the
  ack write cannot fire twice for one run.
- Lost decision: cancel/supersede survive the dispatch await (tests `:113-170`,
  `:211`); no run path overwrites a terminal state (S1 analysis above).

## Checks performed

- `node --check src/assessment.mjs` → ok.
- `node --test test/assessment-supervisor.test.mjs test/assessment-decide-guards.test.mjs`
  → 35 pass, 0 fail (includes the B1 conflict test, the S1 ack-after-cancel test, the
  N1 no-event-on-drop test, and both N2 tests).
- Focused reruns: `conflicting work` 1 pass / 0 fail; `acknowledged after
  cancellation` 1 pass / 0 fail.
- `npm test` → 1578 pass, 0 fail, 0 skipped.
- Read `git diff fd5e253 8950220` and `git diff 1749a63 8950220` in full; all
  production changes are in `src/assessment.mjs` as described above.
- Karpathy review: surgical — one shared eligibility call replacing a duplicated lane
  check, one narrow terminal-job write with an explicit guard, one emit reorder
  scoped to run writers, tests colocated. No new abstraction, no widened scope.

## Unverified

- Cross-process interleaving (two dashboards on one store): `withLock` serialization
  and the duplicate-resubmit guard reviewed by reading only; probes are single-process.
- Production tick rate / debounce timing and incident-scale store cost: analyzed from
  code (no new scaling class), not measured against an 11k-record store.
- The parallel codebuddy/hy3 second-review report: deliberately not read.
