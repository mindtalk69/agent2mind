# Task: Q3 follow-up b: land the finished commit and report

Type: core

## Goal
Your Q3 follow-up run (`agent/codex/ql-q3-followup`, commit `0d79040`) finished. The live quality
gate then held it with `quality gate error: setup: cannot resolve reviewed implementation commit`.
That was a transient failure: the same lookup succeeds now, and a failed gate cannot be re-run
(a separate gap). This task only lands the commit again, so the gate and the review run.

1. `git cherry-pick 0d79040` onto `main`.
2. Run the verify commands. Report the counts.
3. **Change nothing else.** If a check fails, report it.

Files:
- src/quality-gate.mjs
- src/hermes-cli.mjs
- test/quality-gate.test.mjs

## Classification and review
- Required capabilities: core; Node ≥20. Complexity: low. Impact: moderate.
- Review: an independent reviewer through Hermes. The diff is main..head (the whole follow-up).
- Base: main.

## Acceptance criteria
- [ ] The head contains exactly the change from `0d79040`.
- [ ] `npm test` gives 0 fail.

## How to verify
```bash
node --check src/quality-gate.mjs && node --check src/hermes-cli.mjs
node --test test/quality-gate.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1.
