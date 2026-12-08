# Task: R1 decision profiles, fix 3b: land the verified fix 3 commit and report (role-profiles R1)

Type: core

## Goal
Your fix 3 run (`agent/goose/rp-r1-decision-profiles-fix3`) timed out with one commit, `a9f8e06`.
The orchestrator verified that commit:
- it addresses B1 (recovery path skips the implicit profile), B2 (double-failure primary) and S3
  (the implicit-profile test now fails on the old code);
- merged onto main, `npm test` gives 2369 pass, 0 fail.

The automatic retry started again from fix2 without that commit (a known recovery bug, being fixed
separately). This task only lands the commit and reports, so the independent review can run.

1. `git cherry-pick a9f8e06`. It applies cleanly onto `agent/goose/rp-r1-decision-profiles-fix2`.
2. Run the verify commands below on the branch, then merged onto main
   (`git merge --no-commit --no-ff main && npm test; git merge --abort`).
3. Report both counts. **Change nothing else.** If a check fails, report it instead of fixing it.

Files:
- src/assessor.mjs
- src/assessment.mjs
- test/assessor-fallback.test.mjs
- test/assessment-jev-policy.test.mjs

## Classification and review
- Required capabilities: core; Node ≥20.
- Complexity: low. Impact: high (every routing and recovery assessment).
- Review: an independent reviewer through Hermes; the diff under review is fix2..head, which is the
  whole fix 3.
- Base: `agent/goose/rp-r1-decision-profiles-fix2`.

## Acceptance criteria
- [ ] The branch head contains the change from `a9f8e06` and nothing else.
- [ ] `npm test` gives 0 fail on the branch and merged onto main. Report both counts.

## How to verify
```bash
node --check src/assessor.mjs && node --check src/assessment.mjs
node --test test/assessment-jev-policy.test.mjs test/assessor-fallback.test.mjs test/decision-profile.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No edits beyond the cherry-pick.
