# Task: an Orchestrator authorization survives an availability-only reassessment; project capacity ignores per-task exclusions (HQ1)

Type: core

## Goal
Two queue defects, seen repeatedly on 2026-12-01 (`dsh-base-url-default-fix2`, `review-jev-empty-evidence-b`,
`review-dsh-base-url-default-a`, `jev-empty-evidence-fix`, `RG2-fix`):

1. **Override lost on reassessment.** `assessment_decide authorize` stores `steps.jev = { outcome: 'accept', via:
   'orchestrator-override', ... }` and queues the job (`src/assessment.mjs` ~1193). If it then waits as `qualified`
   (capacity), the supervisor's step 2 (~1418-1441) resubmits it with `store.submit(job.task, { reassess: reason })`
   for `capacity freed`, `model availability or capabilities changed`, `capability evidence changed` or `assessment
   expired`. The new run calls JEV again, JEV escalates again, and the job is held: the Orchestrator's decision is lost
   although only availability changed. Evidence: `asm-dsh-base-url-default-fix2-65332933d37a53a9` run 2
   (`orchestrator-override`, `qualified`) → run 3 (`escalate`, `awaiting-orchestrator`) at 14:46Z.
   CLAUDE.md: "If only availability changed, adjust scheduling; if scope, approach or required capability materially
   changed, return the affected task to the Orchestrator."
2. **Project capacity shrinks with exclusions.** In `localEligibility` (~452-517) `readyLanes` only collects lanes that
   pass every check for this task, including `excluded by the recovery decision` and `routing policy does not allow
   it for <type>`; the project's effective `maxConcurrent` is then `readyLanes.length`. A same-worker fix round (all
   lanes but one excluded) gets a project limit of 1 and queues behind any unrelated running job ("effective
   maxConcurrent (2/1)"). Project capacity is a project fact, not a per-task one.

Files:
- src/assessment.mjs
- test/assessment-supervisor.test.mjs

## Spec
1. When step 2 reassesses a `qualified` job whose `steps.jev.via === 'orchestrator-override'` for an availability
   reason (`capacity freed`, `model availability or capabilities changed`, `capability evidence changed`,
   `assessment expired`), carry the override into the new run: if the new local proposal is the **same agent and
   model** the override named, record `steps.jev` as the carried override (`via: 'orchestrator-override'`,
   `carriedFromRun: <old run>`, same `overriddenBy`/`note`, new `at`) and skip the JEV call; the job proceeds to
   dispatch/queue as an authorized job would. If the proposal changed (different agent or model), or the reason is
   `fleet assignment changed`, do not carry it: the new run asks JEV as today.
2. In `localEligibility`, compute the project's effective `maxConcurrent` from lanes that are ready for the project
   (enabled, ready, dispatchable, model available, not excluded by project policy), **without** the per-task reasons
   (`excluded by the recovery decision`, `routing policy does not allow it for <type>`, missing task permissions).
   The task's own shortlist and every other check stay unchanged.
3. No other change. A policy-reuse (`via: 'policy'`) job is not affected by item 1.

## Acceptance criteria
- [ ] Test (fails on main): authorize a JEV-escalated job, keep it `qualified` on capacity, free capacity: the next
      tick dispatches it with `steps.jev.via === 'orchestrator-override'` and `carriedFromRun` set, and the JEV stub is
      not called again.
- [ ] Test: same, but the freed capacity makes a different agent the proposal → JEV is called (override not carried).
- [ ] Test: same, but `fleet assignment changed` → JEV is called.
- [ ] Test (fails on main): a project with 3 ready lanes, one running job on lane A, and a task whose recovery excludes
      every lane but B: the task is dispatched to B (not queued at "effective maxConcurrent (1/1)").
- [ ] `node --check src/assessment.mjs`; existing assessment tests pass; `npm test` green.

## How to verify
```bash
node --test test/assessment-supervisor.test.mjs test/assessment.test.mjs && npm test
```

## Constraints
- Only the files above. No new dependency. Do not edit `~/.config/agent2mind/assessments.jsonl`.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
