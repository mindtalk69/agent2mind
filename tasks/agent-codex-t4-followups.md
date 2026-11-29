# Task: T4+ follow-ups - intake errors reach the notice bell; a stale review attempt never deadlocks the plan

Type: core

## Goal
Three follow-ups from the T2/T4 reviews (PRD T4, merged 42f06ea).

1. **Intake error notice (T4+).** `src/assessment.mjs` `tick()` (~line 1179) sets `planIntake.error` when
   `submitReadyPlanTasks` reports a scan failure or throws, but it only lands in the tick result. When the error
   text is new (differs from the previous tick's error; keep the last one in the supervisor closure), write ONE
   inbox event through `deps.inbox(...)` shaped like `report()` events so `src/notices.mjs` `inboxNotices` shows it:
   `{ type: 'supervision.report', id: <randomUUID>, at: <iso now>, to: 'claude', actor: 'hermes', from: 'hermes',
   status: 'blocked', severity: 'high', project: null, agent: null, detail: 'Plan intake failed: <error, max 300 chars>',
   requires: ['orchestrator-decision'], data: { source: 'plan-intake' } }`. Same error on later ticks → no new event.
   When a tick succeeds again, reset the remembered error (no event). No `deps.record` call is needed (no job).
2. **Import failure is testable.** Replace the inline `await import('./plan-intake.mjs')` with an injectable
   `deps.importPlanIntake` (default `() => import('./plan-intake.mjs')`, set in the deps block near line 625).
3. **Stale review attempt (dsh N2/N3 on the T2 follow-ups).** `src/plan.mjs` `markDispatched` (~line 987) resets
   an existing reviewer-gate task to queued when its implementation task is dispatched again. (a) It must also clear
   `failure` (null), `revalidationRequired` (false) and `previousState` on that review task. (b) An older review job
   that was already dispatched keeps running; when it completes, the completion path in `assessment.mjs`
   (~line 1150, `task?.dispatch?.attemptId !== job.id` → `stale-attempt`) currently blocks it as
   `awaiting-orchestrator`, a non-final state, so plan intake (`src/plan-intake.mjs` blocks resubmission while any
   attempt is non-final) never submits the fresh review: a deadlock. For the `stale-attempt` case ONLY (not
   `task-not-active`, not revision errors), save the job as `superseded` (final) and send an `info` report
   (`report(job, 'superseded', 'Hermes superseded <taskId>: the plan task was dispatched again; this attempt is
   stale', ...)` or equivalent) instead of blocking. Apply the same rule to the other completion branches in that
   loop that return `stale-attempt` (failure ingestion) if they exist; list which ones in the report.

Files:
- src/assessment.mjs
- src/plan.mjs
- test/plan-intake-wiring.test.mjs
- test/review-gate.test.mjs

## Scope
- In scope: the three items above.
- Out of scope - do NOT touch: src/plan-intake.mjs, src/notices.mjs, public/, src/server.mjs, any other file,
  the real data/ directory or the real coordination inbox (tests inject `inbox`, `store`, `planStore`).

## Acceptance criteria
- [ ] Test (plan-intake-wiring): `importPlanIntake` that rejects → tick result has `planIntake.error`, one inbox
      event with `status: 'blocked'`, `severity: 'high'`, `data.source: 'plan-intake'`; a second failing tick with the
      same error adds no event; a succeeding tick then a failing tick adds one again. `inboxNotices([event])` from
      src/notices.mjs returns one `failure` notice for it.
- [ ] Test (review-gate): reset clears `failure`/`revalidationRequired`/`previousState` on the review task.
- [ ] Test (review-gate or plan-intake-wiring): a review job whose plan task was re-dispatched completes → job state
      `superseded`, no `awaiting-orchestrator`, and the next intake pass can submit the fresh review task.
- [ ] Existing tests unchanged and green; `npm test` green; `node --check` on changed files.

## How to verify
```bash
node --check src/assessment.mjs && node --check src/plan.mjs
node --test test/plan-intake-wiring.test.mjs test/review-gate.test.mjs
npm test
git status --short data/   # must print nothing
```

## Constraints
No new dependencies. Do not start servers on 7317/7417; tests that spawn `src/server.mjs` pass
`A2M_FLEET_AUDIT: 'off'`. Follow `.agents/skills/karpathy-guidelines/SKILL.md`. Budget: project default.
Reviewers: dsh + codebuddy.
