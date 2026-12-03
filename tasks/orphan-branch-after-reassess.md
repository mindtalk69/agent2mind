# Task: report a worker branch launched while its assessment was reassessed (RQ1-N1)

Type: core

## Goal
codebuddy's RQ1 follow-up review, N1 (`tasks/reviews/assessment-requeue-loop-followup-codebuddy-review-2026-12-01-a6b34df57d206026.md`):
when `deps.dispatch` returns ok after the same assessment id was reassessed (stored `run` is now `run + 1`), the stale
run's `stage(..., 'dispatch', acknowledged)` throws `AssessmentRunStopped`, `store.acknowledgeDispatchAfterCancel`
returns `null` because the job is not terminal, and the error propagates (`src/assessment.mjs` ~1265-1290; `store.acknowledgeDispatchAfterCancel` ~412). The
launched worker branch is then recorded nowhere and nobody is told. A cancel or supersede in the same window does
report it (`acknowledged-after-cancel`). This task makes the reassess case visible too.

Files:
- src/assessment.mjs
- test/assessment-decide-guards.test.mjs

## Spec
1. In the dispatch-success catch (~1278): when `acknowledgeDispatchAfterCancel` returns `null` and the stored job has a
   newer `run`, emit exactly one Orchestrator report naming the launched branch, the stale run number and the current
   run, with `requires: ['orchestrator-decision']`, e.g. "Dispatcher launched <branch> for run <n> after assessment
   <id> was reassessed (now run <m>). Orchestrator decision needed for cleanup." Then end the stale run as today.
2. Do not write to the stored job: the newer run owns it (the stale-run guard in `store.put` stays). The report is an
   event/inbox entry only. Do not change the cancel/supersede path.
3. Completion ingestion must not treat that branch as live work for the newer run.

## Acceptance criteria
- [ ] Test (fails on main): reassess the job while `deps.dispatch` is pending (same pattern as the existing
      reassess-during-dispatch test); after dispatch returns ok, exactly one Orchestrator report names the branch and
      both run numbers; the stored job is the newer run, unchanged by the stale run.
- [ ] The existing cancel/supersede/reassess-during-dispatch tests still pass unchanged.
- [ ] `node --check src/assessment.mjs`; `npm test` green.

## How to verify
```bash
node --test test/assessment-decide-guards.test.mjs test/assessment-supervisor.test.mjs && npm test
```

## Constraints
- Only the files above. No new dependency. Do not edit `~/.config/agent2mind/assessments.jsonl`.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
