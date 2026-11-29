# Independent review — codex t4-wire-review-rule-fix (round 2)

- task: t4-wire-review-rule-fix
- reviewer: codebuddy/hy3
- base: `a5a49e3` · head: `e123d22`
- cumulative base: `4e531c1` (from `/srv/orca/briefs/agent2mind/codex-t4-wire-review-rule.base`)
- brief: `tasks/agent-codex-t4-wire-review-rule-fix.md` (committed on main)
- verdict: **accept** (0 blocking, 0 should-fix, 2 notes)

## Scope and diff inspected

`git diff --name-status a5a49e3 e123d22` shows exactly three modifications, all on
the brief's `Files:` allowlist (`src/assessment.mjs`, `test/plan-intake-wiring.test.mjs`,
`test/review-gate.test.mjs`); `git diff --stat` reports +59/−17. No file outside the
allowlist was touched in this round: `src/plan.mjs` and `src/plan-intake.mjs` are
unchanged between these two refs. `git diff 4e531c1 HEAD` is cumulative and adds only
the round-1 `export` of `requiresReview` in `src/plan.mjs` (one line, from `a5a49e3`),
so this round is surgical. Per the review constraints I wrote only the two report files.

### What the fix changes

1. **`planIntake` default** (`src/assessment.mjs:624-625`): `overrides.planIntake ??
   !overrides.store` with a comment. Intake stays on for the real assessor (no store
   override) and defaults off for a caller that injects its own store unless it opts in.
2. **Guarded intake** (`src/assessment.mjs:1179-1196`): the `await import('./plan-intake.mjs')`
   and `submitReadyPlanTasks(...)` call are inside `try/catch`; either an exception or a
   helper-reported scan-level failure (`skipped` entry with `planId === null &&
   taskId === null`, produced only by `src/plan-intake.mjs:133-135`) sets
   `planIntake.error`, and the tick continues to the review loop below.
3. **Review-gate rule locked** (`src/assessment.mjs:1202`): a comment records that the
   plan gate keeps high-impact work at automatic review or above. The test at
   `test/review-gate.test.mjs:144` pins the behavior (two reviewers created under
   `advisory` + `high`, both must finish, clean verdicts accept with `reviewRef`), and
   the policy matrix at `test/review-gate.test.mjs:125` pins the same case. This matches
   `effectiveReviewPolicy` / `requiresReview` at `src/plan.mjs:525-536`. Per the lead
   decision this is intended behavior and is **not re-raised as blocking**.
4. **Tests** (`test/plan-intake-wiring.test.mjs:65-81`, `test/review-gate.test.mjs:178-198`):
   default-off with an injected store, routine-advisory rejection stays non-blocking,
   and a failing intake still produces review jobs and reports `planIntake.error`.

## Findings

### N1 — Failing-intake test covers the helper path, not the import `try/catch` (note)

`test/review-gate.test.mjs:189` injects a `planStore` whose `list()` throws. That error
is swallowed inside `submitReadyPlanTasks` (`src/plan-intake.mjs:133-135`) and surfaced
through the null/null `skipped` entry the new code reads at `src/assessment.mjs:1190-1192`;
the outer `catch` at `src/assessment.mjs:1193-1195` is not executed by this test.
**Concrete scenario:** if the dynamic import itself rejected (module syntax/load error),
the `catch` would still set `planIntake.error` and let the review loop run, but no test
pins that path. Non-blocking: the brief explicitly allows "a `planStore` whose `list`
throws, or a module that fails", and the guard is present in code.

### N2 — Injected-store callers must now opt in to intake explicitly (note)

`src/assessment.mjs:625` derives the default from `!overrides.store`. **Concrete
scenario:** a future refactor passes a custom store to `startAssessmentSupervisor` for
isolation but omits `planIntake: true`; ready plans in `AGENT2MIND_PLANS` would stop
being submitted with no error or log. This is the brief's chosen tradeoff — the
production path (`src/server.mjs:414` → `startAssessmentSupervisor` → `createAssessor()`
with no store override) keeps intake on, which I confirmed at runtime — recorded as an
operational consequence, not a defect in this diff.

## Checks performed (actual output)

| Command | Result |
|---|---|
| `git diff --name-status a5a49e3 e123d22` | 3 files, all on the brief Files allowlist |
| `git diff --stat 4e531c1 HEAD` | 4 files, +146/−14 (the extra `src/plan.mjs` line is round 1) |
| `node --check src/assessment.mjs` | exit 0 (`SYNTAX_OK`) |
| `node --test test/plan-intake-wiring.test.mjs test/review-gate.test.mjs` | 58 tests, 58 pass, 0 fail, 0 skipped |
| `npm test` | 1436 tests, 1436 pass, 0 fail, 0 skipped |
| `AGENT2MIND_PLANS=<temp plan> node --test test/assessment-supervisor.test.mjs test/assessment-recovery-budget.test.mjs` | 17 tests, 17 pass, 0 fail, 0 skipped |

**Lead-noted fixes verified (not new findings):**

- The high-impact-under-advisory gate is locked by both the dedicated test
  (`test/review-gate.test.mjs:144`) and the comment (`src/assessment.mjs:1202`); the
  routine-under-advisory case remains reviewed but ungated
  (`test/review-gate.test.mjs:178`). Not re-raised, per the orchestrator decision.
- S1: intake import and call are inside `try/catch` (`src/assessment.mjs:1181-1195`);
  `planIntake.error` is reported at `src/assessment.mjs:1192` / `:1194` and returned at
  `:1347`; the review loop at `:1197+` still runs. The test at
  `test/review-gate.test.mjs:189` asserts the error and that `triggered` is exactly the
  review-gate job (no intake job), so the tick did not abort.
- dsh N2: `src/assessment.mjs:625` defaults intake off when a store is injected; the new
  test (`test/plan-intake-wiring.test.mjs:65`) mocks `fs.readFileSync` and confirms no
  read targets the default plan file. Running the two named tests with
  `AGENT2MIND_PLANS` pointing at a temp `plans.jsonl` holding one ready authorized plan
  (id `ready-plan`, `state: authorized`, `authorization.by: claude`, one `core` task T1)
  gave 17/17 pass — existing tick tests no longer read the real plan store.
- Real server assessor: with `AGENT2MIND_STATE` in a temp dir, `AGENT2MIND_PLANS` on the
  same ready plan, and `createAssessor({...})` given no `store` override, one tick
  returned `triggered: [{ id: 'asm-t1-...', reason: 'plan intake' }]` and
  `planIntake: { skipped: [] }` — intake still runs on the production path.
- Karpathy guidelines (AGENTS.md rule 10) checked: changes are surgical to the three
  allowlisted files, the error channel reuses the helper's existing `skipped` reason
  instead of adding a new mechanism, and each change has a test and a verify step.

## Unverified

- Live dispatch and services: constraints forbid servers on 7317/7417 and external
  network. All submissions used fake dispatch and temp stores; real Hermes dispatch,
  lane eligibility and JEV were not exercised.
- The outer dynamic-import failure branch is not covered by an automated test (N1);
  only the helper's internal scan-failure path is asserted.
- Full `npm test` was run without a ready plan in `AGENT2MIND_PLANS`; only the two named
  tests were run under that env, exactly as the lead requested.
- Long-running supervisor behavior with a continuously growing real plan store (only
  two consecutive ticks exercised in `plan-intake-wiring.test.mjs`).
- `gate-push` and JEV were not run (no tool/network in this review); scope was confirmed
  by direct `git diff` against the allowlist.
- The cumulative round-1 diff (`4e531c1..a5a49e3`) was inspected for file scope only;
  its behavior was reviewed in round 1 and is not re-reviewed here.
