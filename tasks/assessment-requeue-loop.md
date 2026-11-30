# Task: stop the "capacity freed" requeue loop and keep a cancel from being overwritten (RQ1)

Type: core

## Goal
2026-11-30, job `asm-review-gate-no-findings-prose-49f12fbe691af0c1` (RG1): from 08:49Z to 11:34Z the store took
over 11,000 records for this one job (run counter 2356), and `~/.config/agent2mind/assessments.jsonl` grew to 241 MB.
The cycle is qualified, then queued ("capacity freed"), running, and qualified again ("every eligible lane is busy"),
about every 5 s. Two defects cause it:

1. **Requeue on the wrong signal.** `startAssessmentSupervisor` step 2 (`src/assessment.mjs` ~1350) reassesses a
   `requires: ['capacity']` job when the project's `activeWork()` count is below `local.maxConcurrent`. But the job
   was queued because every shortlisted lane is busy machine-wide (`localEligibility` ~454:
   `agent.capacity.status === 'busy' || activeOnLane`; codex counts interactive codex processes in other projects).
   Project slots are free, so the reassess fires every tick. Each store write triggers another debounced tick
   (`requestTick`), and both dashboards (7317 and 7417) supervise the same store, so the cycle feeds itself.
2. **A cancel is lost.** `decide cancel` (~1119) saves `cancelled` while a run of the same job is in flight. The run's
   later `report`/`save` writes `qualified` over it. Six cancels were overwritten, including with one supervisor stopped.

Files:
- src/assessment.mjs
- test/assessment-supervisor.test.mjs
- test/assessment-decide-guards.test.mjs

## Spec
1. Step 2, "capacity freed": reassess only when the queue cause has cleared. That means at least one lane on
   `job.steps.local.shortlist` is no longer busy by the same busy signal `localEligibility` uses, and the project has
   a free slot. Keep the project-slot condition; add the lane condition. Reuse the existing busy computation; do not
   write a second copy of it.
2. A run must not overwrite a terminal decision. When `api.run` saves (`save`/`report`/`block` during a run), it
   re-reads the stored job first. If that job is now `cancelled` or `superseded`, drop the write and end the run.
   It must not dispatch and must not change the state.
3. No other behavior changes: fleet/caps/registry/expiry reassess reasons, leases, JEV and the dispatch gate stay as
   they are.

## Acceptance criteria
- [ ] Test: a qualified job with `requires: ['capacity']`, a free project slot, and every shortlisted agent still busy
      gives no reassessment across 3 supervisor ticks (store record count unchanged). Fails on base.
- [ ] Test: the same job after one shortlisted agent becomes idle is reassessed once, with reason `capacity freed`.
- [ ] Test: a cancel recorded while `api.run` is awaiting (stub the assessor/JEV step to pause) is still `cancelled`
      after the run returns, and no dispatch happens. Fails on base.
- [ ] Existing assessment tests unchanged and green; `node --check src/assessment.mjs`; `npm test` green.

## How to verify
```bash
node --test test/assessment-supervisor.test.mjs test/assessment-decide-guards.test.mjs && npm test
```

## Constraints
- Only the files above. No new dependency. Do not edit or compact `~/.config/agent2mind/assessments.jsonl`.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
