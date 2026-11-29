# Task: T4 wiring - review fixes (round 2)

Type: core

## Goal
Round 1 of `agent/codex/t4-wire-review-rule` (head a5a49e3): dsh accept, codebuddy reject.
- codebuddy B1 (blocking) / dsh N1: high-impact under `advisory` is now gated. **Orchestrator decision 2026-11-29: this
  is intended** - one rule (`requiresReview` / `effectiveReviewPolicy`: high-impact work never drops below automatic
  review), matching the plan gate. My brief's "advisory still reviews without gating" applies to routine work only.
  Lock it in with a test and a comment; no behaviour change.
- codebuddy S1 / dsh S1: the lazy `await import('./plan-intake.mjs')` is outside try/catch; a failed import aborts the
  rest of the tick (review gate, recovery, dispatch).
- dsh N2: with `planIntake` on by default, tick tests that do not inject `planStore` read the operator's real plan
  store (`AGENT2MIND_PLANS` / ~/.config/agent2mind/plans.jsonl); a ready plan there breaks 2 tests.

Files:
- src/assessment.mjs
- test/plan-intake-wiring.test.mjs
- test/review-gate.test.mjs

## Scope
- In scope:
  1. Wrap the import + `submitReadyPlanTasks` call in try/catch; on error record `planIntake.error` (message only) and
     continue the tick.
  2. Default: `planIntake: overrides.planIntake ?? !overrides.store` - on for the real assessor (default store), off
     when a test or caller injects its own `store` unless it opts in. Comment why. Existing tests then never touch the
     real plan store; the wiring tests opt in explicitly.
  3. Tests: high-impact under `advisory` → gated (review job created, clean verdict accepts); routine under
     `advisory` → reviewed but not gated (unchanged); a failing intake (inject a planStore whose `list` throws, or a
     module that fails) → tick still runs the review loop and returns `planIntake.error`; an assessor built with an
     injected store and no `planIntake` flag does not read the default plan store.
- Out of scope - do NOT touch: src/plan.mjs, src/plan-intake.mjs, every other file.

## Acceptance criteria
- [ ] Tests above pass; existing tests pass, including with a ready authorized plan present in the real plan store
      (simulate via `AGENT2MIND_PLANS` pointing at a temp file with one ready plan while running
      test/assessment-supervisor.test.mjs and test/assessment-recovery-budget.test.mjs).
- [ ] `npm test` green; `node --check src/assessment.mjs`.

## How to verify
```bash
node --check src/assessment.mjs
node --test test/plan-intake-wiring.test.mjs test/review-gate.test.mjs
npm test
```

## Constraints
No new dependencies. No real dispatch. Follow `.agents/skills/karpathy-guidelines/SKILL.md`. Reviewers: dsh + codebuddy.
