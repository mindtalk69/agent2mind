# Task: wire plan intake into the supervisor tick; one review rule in the Hermes loop (T4 wiring + T2 follow-up)

Type: core

## Goal
Two merged pieces need connecting in src/assessment.mjs:
1. **T4** `src/plan-intake.mjs` (`submitReadyPlanTasks`) is merged but nothing calls it, so authorized plan tasks
   still need a manual `hermes submit`.
2. **T2 follow-up** (dsh N2, codebuddy N1 on T2): the review loop (~1178-1184) re-encodes the review rule and skips
   every job when `reviewerPolicy === 'disabled'`, while the plan gate (`requiresReview`, src/plan.mjs:533) upgrades a
   high-impact task to `automatic` even under disabled/advisory. One rule must decide both.

Files:
- src/assessment.mjs
- src/plan.mjs
- test/plan-intake-wiring.test.mjs (new file)
- test/review-gate.test.mjs

## Scope
- In scope:
  1. `tick()` (src/assessment.mjs ~1129): at the start of each tick, after consuming completions, call
     `submitReadyPlanTasks({ planStore: deps.planStore, store, submit: (pkg, opts) => api.submit(pkg, opts),
     briefDir: path.join(path.dirname(store.file), 'plan-briefs'), now: deps.now })`. Newly submitted job ids go into
     `triggered` with reason `plan intake`; `skipped` entries go into the tick result as `planIntake.skipped` (do not
     log brief contents). Import `src/plan-intake.mjs` lazily inside tick (`await import(...)`) or otherwise avoid a
     top-level ESM cycle (plan-intake imports `normalizeTaskPackage` from assessment.mjs) - say which you chose.
     Add `planIntake: overrides.planIntake ?? true` to deps so tests and operators can switch it off.
  2. Export `requiresReview(task, policy)` from src/plan.mjs (no behaviour change there) and use it in the review loop
     instead of the inline rule: a job is gated when `requiresReview(job.task, reviewerPolicy)`; `advisory` still
     reviews without gating as today; the `disabled` early `continue` must no longer skip a high-impact task (it is
     upgraded to automatic, so it is gated). Review jobs themselves stay exempt (requiresReview already returns false).
  3. Tests: (a) an authorized plan in a temp plan store with one ready task → one `tick()` submits exactly one job
     (`triggered` reason `plan intake`), a second tick submits nothing; `planIntake: false` → nothing; (b) review loop:
     high-impact job under `disabled` → gated (a review job is created); routine under `disabled` → nothing; routine
     under `mandatory` → gated; security under `automatic` → gated; existing review-gate tests pass.
- Out of scope - do NOT touch: src/plan-intake.mjs, startAssessmentSupervisor, src/review-*.mjs, every other file.

## Acceptance criteria
- [ ] Tests above pass; existing tests pass.
- [ ] `grep -n "reviewerPolicy === 'mandatory' ||" src/assessment.mjs` prints nothing (the inline rule is gone).
- [ ] `npm test` green; `node --check` on changed JS.

## How to verify
```bash
node --check src/assessment.mjs && node --check src/plan.mjs
node --test test/plan-intake-wiring.test.mjs test/review-gate.test.mjs
grep -n "reviewerPolicy === 'mandatory' ||" src/assessment.mjs
npm test
```

## Constraints
No new dependencies. No real dispatch in tests (inject `dispatch`). Do not start servers on 7317/7417; tests that spawn
`src/server.mjs` pass `A2M_FLEET_AUDIT: 'off'`. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
Reviewers: dsh + codebuddy.
