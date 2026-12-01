# Second independent review: assessment-requeue-loop (RQ1)

- branch: `agent/codex/assessment-requeue-loop`, head `fd5e253`, base `1749a63`
- brief: [tasks/assessment-requeue-loop.md](../../assessment-requeue-loop.md)
- reviewer: muse/muse-spark (second review; the first reviewer's report was not read)
- verdict: **REJECT** — one blocking finding (B1). All brief acceptance criteria pass,
  but a residual requeue loop of the same class remains in the code the brief asked to fix.

## What the branch does

1. Extracts the busy computation into one shared `laneBusy` helper
   (`src/assessment.mjs:412`) used by both `localEligibility` (`:471`) and the
   supervisor tick step 2 (`:1398`). No second copy of the busy logic.
2. Guards every store write a run makes: `store.put(job, { duringRun: true })`
   re-reads the stored job inside the file lock and throws `AssessmentRunStopped`
   when it is now `cancelled`/`superseded` (`:282-289`). All run writes go through
   `jobWriters(saveRun)` (`:751-752`), and the run-error path's `block()` is the
   run-scoped one, so it throws too instead of overwriting; `api.run` converts the
   escape into `{ ok: true, job: <terminal job> }` (`:1019-1025`).
3. Tick step 2 only reports `capacity freed` when the project has a free slot AND
   some stored-shortlist lane resolves to a currently non-busy agent
   (`:1394-1400`). `decide`/`failure`/recovery/tick-completion writes keep the
   outer (non-`duringRun`) path, per spec section 3.

## Findings

### B1 (blocking) — `capacity freed` still fires for workspace-conflict queue causes: per-tick requeue loop
File: `src/assessment.mjs:1394`.

`runJob` queues with `requires: ['capacity']` for ALL queue reasons, including a
pure workspace conflict (`:813-814`; queued reasons built at `:504-507`). Tick
step 2 only checks project slot + lane busyness, never whether the recorded queue
cause cleared. Concrete scenario (reproduced with a scratch probe against this
head, temp store only): job `waiter` (files `src/shared.mjs`) queued solely with
`workspace conflict with holder on overlapping files`; holder `dispatched` on
`w1`; lanes `w1/w2/w3` idle; `maxConcurrent` 3, one active job. Every tick
reassesses `waiter` with reason `capacity freed`, step 3 runs it, it re-queues as
`qualified`. Observed over 3 ticks with a stubbed event source:

```text
tick0: records 7->12 run 1->2 triggered=["capacity freed"] ran=["qualified"]
tick1: records 12->17 run 2->3 triggered=["capacity freed"] ran=["qualified"]
tick2: records 17->22 run 3->4 triggered=["capacity freed"] ran=["qualified"]
```

+5 store records and +1 run per tick, unbounded while the conflicting worker
runs (each cycle re-reports, so `reportedAt` stays fresh and the TTL path at
`:1393` never bounds it). This is the same defect class as the incident (record
growth driven by requeue on the wrong signal), in the exact condition the brief
asked to fix ("reassess only when the queue cause has cleared"). Suggested fix,
same files: in the step-2 `capacity` branch, also require no unresolved
workspace conflict for this job — `activeWork()` and the module-scope `overlaps`
helper (`:410`) are already in scope — plus a regression test mirroring the
existing `capacity reassessment waits for a shortlisted lane to become idle`
test but with a conflicting dispatched holder and idle lanes (expect zero
records across 3 ticks).

### S1 (should-fix) — a cancel landing during the dispatch await still launches a worker
File: `src/assessment.mjs:960`.

Order is `stage(dispatch requested)` → `await deps.dispatch(...)`. A cancel that
lands after the requested-stage write but while dispatch is in flight cannot be
stopped by the `duringRun` guard: the worker is already started. Reproduced with
a paused stub dispatch + `decide cancel` mid-flight: `dispatches: 1`, run
returns `{ ok: true, job: <cancelled> }`, store stays `cancelled`, zero further
bytes written (the acknowledged-stage write correctly throws). State is
protected, but branch `agent/w1/x` was launched after cancel and tick completion
ingestion will ignore it forever (`claimCompletion` requires state
`dispatched`, `:335`). Pre-existing check-then-act shape, narrow window
(single-process JS cannot interleave between the stage write and the dispatch
call; only the await is exposed, mostly cross-process via the second
dashboard). Consider documenting the limitation or reconciling post-dispatch
(verify terminal state after `deps.dispatch` resolves, before the acknowledged
stage).

### N1 (note) — dropped run writes still emit their inbox event first
File: `src/assessment.mjs:713-721`.

In the run-scoped `report`, `emit(...supervision.report...)` runs before
`persist`, so when the write is dropped by the terminal-state guard, the inbox
already holds a report event for a transition that never persisted (e.g. a
`qualified` report for a job that stayed `cancelled`). Pre-existing
emit-before-write ordering, now more reachable. Code-reading only; not observed
with a capturing inbox.

## Lead-note answers

1. Requeue paths for a capacity-queued job while every shortlisted lane is busy:
   none found — `some(...)` over the stored shortlist with fresh `caps` agents
   and fresh `projectActive` via the shared `laneBusy` is false in all four
   cases (missing caps entry resolves to `agent === undefined` → lane
   contributes false; empty/missing shortlist → `?.some` is falsy; single-lane
   review shortlist reuses the same busy signal; file conflict does not bypass
   the lane check). Missing-caps / empty-shortlist / single-reviewer cases were
   verified by code reading, not probes. A queued job cannot get stuck forever:
   fleet/caps/registry-change reasons and the TTL path (`assessmentTtlMs`
   default 6h at `:48`, checked before the capacity branch at `:1393`,
   `reportedAt` set on every qualified report) remain intact — except that the
   B1 cycle itself keeps refreshing `reportedAt`, so TTL does not bound B1.
2. Cancel guard: the terminal check is inside `withLock` for every write the
   run makes (`stage`/`report`/`block` all route through `saveRun`, including
   the `catch` handler's `block`, which rethrows as `AssessmentRunStopped`
   instead of overwriting). No dispatch starts after a cancel recorded before
   the requested-stage write; S1 covers the remaining dispatch-await window.
   `AssessmentRunStopped` escapes only via `runJob` (`:991`) into `api.run`'s
   handler (`:1022`); it cannot leak from `failure`/recovery/tick because those
   use the outer writers. No lease is left behind (`decide cancel` clears the
   lease; the run's later writes throw before writing) and the job is not
   blocked (terminal states are never claimed or re-run: `:324`, `:1417`).
3. Outside-run semantics preserved: `decide` (`:1162`, `:1180`), `failure`
   (`:1102`, `:1111-1115`), scheduled-recovery (`:1371`) and tick completion
   ingestion all use the outer `save`/`report`/`block` with no `duringRun`
   option — verified by inspection.

## Checks performed

- `node --check src/assessment.mjs` → ok.
- `node --test test/assessment-supervisor.test.mjs` → 11 pass; `node --test
  test/assessment-decide-guards.test.mjs` → 18 pass (29 total, 0 fail),
  including the two new regression tests from this branch.
- `npm test` → 1572 pass, 0 fail.
- Scratch probes (in `/tmp`, temp stores only, repo untouched): conflict-loop
  probe (B1 numbers above) and dispatch-race probe
  (`dispatches: 1`, final state `cancelled`, file size unchanged).
- Karpathy review: the diff is surgical — one shared helper, one write-option,
  one widened condition, tests colocated. No speculative features.

## Unverified

- Cross-process interleaving (two dashboards on one store) — probes are
  single-process; the pre-requested-stage-write cancel path relies on
  `withLock` serialization, reviewed by reading only.
- Missing-caps-entry, empty-shortlist, and single-reviewer-shortlist tick
  behavior — code reading only, no dedicated probes.
- TTL-expiry reassessment — path intact by reading; not exercised (6h default).
- Supervisor debounce timing / tick rate in production — not measured; B1's
  per-tick cost (+5 records) is from direct `tick()` calls.
