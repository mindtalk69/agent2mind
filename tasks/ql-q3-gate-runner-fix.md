# Task: quality-ladder Q3 fix: the gate is wired only into the production supervisor

Type: core

## Goal
Independent review of `agent/codex/ql-q3-gate-runner-c` (your commit b705016): **both reviewers
rejected it** (opencode, pi).

- **B1 (blocking):** `npm test` gives **143 failures** across 5 existing test files. The gate now
  runs inside every `createAssessor()`, including the review-gate fixtures, which then run real git
  and suites. Existing tests must pass **unchanged**.

  Fix: make the gate an injected dependency.
  - `createAssessor(overrides)` reads `overrides.runQualityGate` into `deps.runQualityGate`, with
    **default `null`**. When it is `null`, the `reviewGate:` loop behaves exactly as on main: no
    `qualityGate` step is written, and nothing is skipped or held.
  - `startAssessmentSupervisor` (`src/assessment.mjs` around line 2620) is the production entry. When
    no `assessor` is passed, it builds `createAssessor({ runQualityGate })`, using the real function
    from `src/quality-gate.mjs`. That is the only place the real gate is wired.
  - Your new tests pass a fake `runQualityGate` through `createAssessor`.
- **S1:** `qualityConfig` must not fall back to `process.cwd()`. Detect the suite from
  `job.task.projectRoot` (pass it in). With no root, `suite` is `null`, and the suite rungs are
  skipped with `skipped: 'no suite'`.
- **S2:** an infrastructure or configuration error (refs, worktree creation, a thrown exception) is
  recorded as rung `setup`, not `verify`. The hold reads `quality gate error: setup: <reason>`, so
  it is distinguishable from a real verify failure. It still holds.
- **S3:** a worktree-removal failure is recorded as `warnings: [...]` on the result. It does not
  fail the gate.
- **S4:** move `qualityGateRuns` into the `createAssessor` closure (one Map per assessor instance).

Files:
- src/quality-gate.mjs
- src/assessment.mjs
- test/quality-gate.test.mjs

## Context
- Skills to load: none.
- **Run the full suite before reporting.** `npm test` must give 0 fail. The previous attempt
  reported without it.
- Commit after B1, then after S1–S4.
- Never use the real `~/.config` in tests, and never run a real suite in a test.

## Classification and review
- Required capabilities: core; Node ≥20.
- Complexity: moderate. Impact: high (every gate).
- Review: an independent reviewer through Hermes, plus an orchestrator line review.
- Base: `agent/codex/ql-q3-gate-runner-c`.

## Acceptance criteria
- [ ] `npm test` gives 0 fail. Report the counts. `git diff main -- test/` changes only
      `test/quality-gate.test.mjs`.
- [ ] A test shows that `createAssessor()` with no `runQualityGate` writes no `qualityGate` step.
- [ ] A test shows a `setup` error holds with the `quality gate error: setup:` reason.
- [ ] A test shows a cleanup failure gives `ok: true` with a warning.

## How to verify
```bash
node --check src/quality-gate.mjs && node --check src/assessment.mjs
node --test test/quality-gate.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies; no unrelated refactors.
