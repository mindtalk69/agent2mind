# Task: R1 decision profiles, fix 3: recovery path and the double-failure result (role-profiles R1)

Type: core

## Goal
These are the independent review findings on `agent/goose/rp-r1-decision-profiles-fix2`, from pi
(reject) and opencode (accept with should-fix). Both reviewers flagged the same defects. The suite
is green on your branch (2363 pass, 0 fail). Keep it that way.

- **B1 (blocking).** The implicit-profile bypass covers the assignment check (around
  `src/assessment.mjs:1552`), but **not the failure-recovery check** (around
  `src/assessment.mjs:1928`), which still passes the implicit profile to `deps.jev`. Apply the same
  rule there: pass `profile` only when `!profile.implicit`.
- **B2 (blocking).** In `assessWithProfile` (`src/assessor.mjs` around lines 62–75), when every
  route is unavailable, the aggregation:
  - puts the JEV result in `primary` even when JEV was a fallback;
  - labels an earlier route's error as the last route's;
  - prints the provider label twice in `detail`.

  Fix: `primary` is always the **profile's primary provider** and its own failure detail. Record
  each route's failure once, in order, for example
  `detail: "<provider>: <detail>; <fallback1>: <detail>"`. Keep `fallbackDetail` as the last
  fallback's detail.
- **S3 (should-fix).** The test "implicit decision profile leaves deps.jev called without profile"
  passes on the pre-fix code, so it proves nothing.
  - Make it fail on the old behaviour: assert that `deps.jev` received **no `profile` argument**,
    for both the assignment path and the recovery path (B1).
  - Then add a test showing that an explicit profile **is** passed on both paths.
- **Tests for B2:** with an explicit profile `{provider:'mai-decision', fallback:['jev']}` where both
  fail, `primary.provider === 'mai-decision'` carries MS Decision's detail, and `detail` names each
  provider once.
- **N2:** the acceptance "no removed lines" counted one test-helper signature line you extended in
  `test/assessment-jev-policy.test.mjs:10`. That one line is accepted. Do not remove anything else.

Files:
- src/assessor.mjs
- src/assessment.mjs
- test/assessor-fallback.test.mjs
- test/assessment-jev-policy.test.mjs

## Context
- Skills to load: none.
- Run `npm test` on the branch **and** merged onto current main
  (`git merge --no-commit --no-ff main && npm test; git merge --abort`) before reporting.
- Commit after each finding.
- Never use the real `~/.config` in tests.

## Classification and review
- Required capabilities, tools, permissions and environment: core; Node ≥20.
- Complexity and ambiguity: low to moderate.
- Incorrect-result impact: high. Every routing and recovery assessment goes through this path.
- Review depth: high-impact. An independent reviewer through Hermes, plus an orchestrator line
  review.
- Base: `agent/goose/rp-r1-decision-profiles-fix2`.

## Acceptance criteria
- [ ] B1, B2 and S3 are addressed, each with a test that fails on the fix2 head.
- [ ] `npm test` gives 0 fail on the branch and merged onto main. Report both counts.
- [ ] `~/.config/agent2mind/env.sh` is unchanged by your test runs.

## How to verify
```bash
node --check src/assessor.mjs && node --check src/assessment.mjs
node --test test/assessment-jev-policy.test.mjs test/assessor-fallback.test.mjs test/decision-profile.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies; no unrelated refactors.
