# Task: R3 reviewer profiles b: land the finished commit and report

Type: core

## Goal
Your R3 run (`agent/codex/rp-r3-reviewer-profiles`, commit `8d6bf3f`) finished. The live quality
gate then held it because of a race between two supervisors (fix in `ql-q3-gate-lease`). The
orchestrator ran the gate once by hand on that commit, and all rungs passed (2397 → 2410 tests).
A failed gate cannot be re-run yet, so this task lands the commit again for the review.

1. `git cherry-pick 8d6bf3f` onto `main`.
2. Run the verify commands. Report the counts.
3. **Change nothing else.** If a check fails, report it.

Files:
- src/reviewer-profile.mjs
- src/role-config.mjs
- src/review-gate.mjs
- src/assessment.mjs
- test/reviewer-profile.test.mjs
- test/review-gate.test.mjs

## Classification and review
- Required capabilities: core; Node ≥20. Complexity: low. Impact: high (every gate review).
- Review: an independent reviewer through Hermes; the diff is main..head (the whole of R3).
- Base: main.

## Acceptance criteria
- [ ] The head contains exactly the change from `8d6bf3f`.
- [ ] `npm test` gives 0 fail.

## How to verify
```bash
for f in src/reviewer-profile.mjs src/role-config.mjs src/review-gate.mjs src/assessment.mjs; do node --check $f || exit 1; done
node --test test/reviewer-profile.test.mjs test/review-gate.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1.
