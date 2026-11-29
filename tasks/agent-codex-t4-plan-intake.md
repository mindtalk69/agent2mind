# Task: authorized plan tasks become Hermes jobs (PRD T4)

Type: core

## Goal
A plan (src/plan.mjs, store `createPlanStore`) goes draft → validated → authorized, but nothing turns its ready tasks
into Hermes assessment jobs: the orchestrator still hands each task over by hand (`node src/cli.mjs hermes submit`).
Build the intake as its own module; the orchestrator wires it into the supervisor tick after review (do not edit
src/assessment.mjs).

Files:
- src/plan-intake.mjs (new file)
- test/plan-intake.test.mjs (new file)

## Scope
- In scope: `src/plan-intake.mjs` exporting
  1. `readyPlanTasks(plan, jobs)` (pure) → plan tasks to submit now. A plan qualifies only when `dispatchGate`
     (src/plan.mjs ~854) would let its current revision dispatch: state in `ready|authorized|executing|verifying`,
     `authorization.revision === revision`, no unresolved blocking finding (call `dispatchGate(plan, { taskId })`
     per task rather than re-implementing it). A task qualifies when its state is `queued` or `ready` (see `PLAN_TASK_STATES`, src/plan.mjs:39),
     every `dependsOn` task is `accepted`, it is not a reviewer-gate task (`origin === 'reviewer-gate'` - the review gate
     submits those), and no job in `jobs` already has the same `planId` + `planTaskId` + `planRevision` in a non-final
     state (dedupe; a `cancelled`/`superseded` job does not block).
  2. `planTaskPackage(plan, task, { briefDir })` → the Hermes task package `normalizeTask` (src/assessment.mjs ~70-150)
     accepts: `project`/`projectRoot` from the plan, `objective`, `deliverable`, `acceptance`, `files`, `verify`,
     `taskType`, `capabilities`, `dependsOn`, `impact`, `routine`, `planId`, `planRevision: plan.revision`,
     `planTaskId: task.id`, `authorization: { by: plan.authorization.by, dispatch: true, at: plan.authorization.at,
     note: 'plan <id> r<rev>' }`, `brief`: a file written to `<briefDir>/<planId>-<taskId>-r<rev>.md` (mode 600, dir
     700) rendered from the task (Goal = objective, `Files:` list, acceptance checklist, `## How to verify` with the
     verify command) - follow the shape of `tasks/TEMPLATE.md`. A task missing a field `normalizeTask` requires is NOT
     guessed: return `{ ok: false, missing }`.
  3. `submitReadyPlanTasks({ planStore, store, submit, briefDir, now })` → `{ submitted: [ids], skipped: [{ planId,
     taskId, reason }] }`: for every plan in the store, every ready task, `submit(package, { channel: 'local' })`;
     a submit error or missing fields goes into `skipped` (never throws).
- Out of scope - do NOT touch: src/plan.mjs, src/assessment.mjs, src/cli.mjs, every other file.

## Acceptance criteria
- [ ] Tests (temp plan store via `createPlanStore({ file })`, fake `submit`): an authorized plan with A, B(dependsOn A)
      → only A; after A is `accepted` → B; a draft / needs-revision / stale-authorization plan → nothing; an existing
      active job for A → not resubmitted, a cancelled one → resubmitted; reviewer-gate task skipped; a task without
      `verify` → skipped with `missing`; the brief file exists with mode 600 and contains the Files list and verify
      command; the package passes `normalizeTask` with no `missing`.
- [ ] `npm test` green; `node --check src/plan-intake.mjs`.

## How to verify
```bash
node --check src/plan-intake.mjs
node --test test/plan-intake.test.mjs
npm test
```

## Constraints
No new dependencies. No real dispatch; tests use temp dirs. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
Reviewers: codebuddy + muse.
