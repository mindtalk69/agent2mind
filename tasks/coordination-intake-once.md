# Task: a coordination task package is taken in once; a decided job is never reopened by replay (CI1)

Type: core

## Goal
The supervisor's intake (`src/assessment.mjs` ~1504-1510) replays the last 500 coordination events every tick and calls
`api.submit({...taskPackage, correlationId, fromCoordination: true})` for each `objective.submitted`. Duplicates are
caught only by the job id (`asm-<task>-<revision>`), and `store.submit` (~313) treats an existing **cancelled** or
**superseded** job as resubmittable. Two live failures on 2026-12-02:

1. **Cancels are undone.** The Orchestrator cancels a job submitted through the coordination log; on the next tick the
   same event is replayed, the cancelled job is resubmitted as a new run, and it runs JEV again (e.g.
   `asm-jev-unsure-policy-1fedb3a19ced0b90` run 3, `asm-jev-escalation-research-fix-70a6c1bca184aa16` run 2). With
   JEV-P1 live, a reopened low/moderate task can now dispatch without any decision.
2. **A revision-formula change re-creates old tasks.** JEV-P1 added `impactLevel: 'low'` to `taskRevision`; after a
   service restart the replay produced new ids for two already-finished low-impact submissions and dispatched them again
   (`asm-jev-escalation-research-fix3-e2cc0e6081730402`, `asm-review-jev-escalation-research-r4-9dd5357fa16f39ba`).

A coordination event is a one-time delivery. It must create at most one job lineage, and an Orchestrator decision on
that lineage (cancel, accept, supersede) must stick.

Files:
- src/assessment.mjs
- test/assessment.test.mjs

## Spec
1. Record the source event on the job: when intake submits from a coordination event, store `sourceEventId: e.id` on
   the job (top level, next to `correlationId`).
2. Before submitting, intake skips an event when **any** stored job (any state, any revision) has that
   `sourceEventId`, or, for jobs created before this change, has the same `correlationId` **and** `taskId`.
3. `store.submit` behaviour for the other channels (MCP `assessment_submit`, local, `reassess`, retry/reassign) is
   unchanged: an explicit resubmission after a cancel still works there.
4. No change to the event log format or to `recordCoordination`.

## Acceptance criteria
- [ ] Test (fails on main): submit a task via a coordination event, tick (job created), cancel it via `decide`, tick
      several times: the job stays `cancelled` and no new run or job is created.
- [ ] Test (fails on main): a coordination-delivered job that reached `accepted`, then a change that alters its
      revision id (e.g. stub `taskRevision` input or an added `impactLevel: 'low'`): replay creates no new job.
- [ ] Test: an MCP/local `submit` of the same task after a cancel still creates a new run (unchanged).
- [ ] Test: two distinct `objective.submitted` events (different ids/correlations) for the same task id are both taken
      in (the Orchestrator's deliberate resubmission still works through the log).
- [ ] Existing assessment tests pass; `node --check src/assessment.mjs`; `npm test` green.

## How to verify
```bash
node --test test/assessment.test.mjs test/assessment-supervisor.test.mjs && npm test
```

## Constraints
- Only the files above. No new dependency. Do not edit `~/.config/agent2mind/assessments.jsonl` or `coordination.jsonl`.
- Dispatch/authorization path: two reviewers.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
