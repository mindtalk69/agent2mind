# Task: quality-ladder Q1 fix: keep existing hold-based tests on the old policy

Type: core

## Goal
This is the review finding on `agent/codex/ql-q1-jev-advisory-routine-run-2`. codebuddy rejected
it; the orchestrator reproduced the result. The source change is correct (orchestrator line review
OK), but `npm test` gives **35 failures**. That was the orchestrator's brief mistake: it forbade
touching other tests.

The failing tests need a JEV **hold** as their setup. They are override, authorize, reassign and
recovery flows, plus the two old-policy tests 547 and 548 ("JEV unavailable … held", "JEV escalate
is not acceptance"). With `advisoryRoutine` defaulting to `true`, routine tasks no longer hold, so
those setups never reach the state they test.

Fix, with **no change to `src/`**:
- In each failing test's assessor setup, pin the old policy by passing
  `config: { assessor: { advisoryRoutine: false } }`, merged into whatever config the test or its
  helper already passes. Where a file has a shared helper that builds the assessor, add an option
  there and pass it from the affected tests only.
- Do **not** change any assertion, expected text, or test name.
- Tests 547 and 548 keep their assertions. Add `(advisoryRoutine: false)` to their names only if the
  file's naming style allows; otherwise leave the names unchanged.

Failing tests on the branch (`npm test`), by file:
- `test/assessment-override-agent.test.mjs` (around 405–425);
- `test/assessment-supervisor.test.mjs` (432 and 531–536, or wherever they live);
- `test/assessment.test.mjs` (547, 548);
- `test/assessor.test.mjs` (596);
- `test/assessment-plan-recovery.test.mjs` (618);
- `test/security-mcp-submit.test.mjs` (2171, 2172, 2174);
- `test/assessment-override-carry.test.mjs` (all 6 tests; found by the first fix attempt, which had no write tools and left its diff in `.agent.log`. Reuse that diff if it helps.)

Confirm each one with `grep -n "<test name>" test/*.mjs`. If a failing test lives in another file,
fix it the same way and name the file in your report.

Files:
- test/assessment-override-agent.test.mjs
- test/assessment-supervisor.test.mjs
- test/assessment.test.mjs
- test/assessor.test.mjs
- test/assessment-plan-recovery.test.mjs
- test/security-mcp-submit.test.mjs
- test/assessment-jev-policy.test.mjs
- test/assessment-override-carry.test.mjs

## Context
- Skills to load: none.
- The config key is read in `src/assessment.mjs` `createAssessor`:
  `advisoryRoutine: overrides.config?.assessor?.advisoryRoutine ?? true`.

## Classification and review
- Required capabilities, tools, permissions and environment: core and tests; Node ≥20.
- Complexity and ambiguity: low.
- Incorrect-result impact: high. These tests guard the override and authorization gates.
- Review depth: an independent re-review through Hermes, plus an orchestrator line review (setup
  lines only; no assertion changes).
- Base: `agent/codex/ql-q1-jev-advisory-routine-run-2`.

## Acceptance criteria
- [ ] `npm test` gives **0 fail** on the branch. Report the actual counts.
- [ ] `git diff <base>..HEAD -- src/` is empty. No assertion line changed: report
      `git diff <base>..HEAD | grep -E '^[-+].*assert'`, which must show only added lines in new code,
      if any.

## How to verify
```bash
npm test
git diff agent/codex/ql-q1-jev-advisory-routine-run-2..HEAD --stat -- src/
```

## Recovery
- Budget: maxAttempts 1.

## Constraints
- Tests only; no new dependencies.
