# Task: Q3 follow-up: keep the failing rung's identity, and gate the hermes-cli assessor too

Type: core

## Goal
Q3 is merged (gate runner, codex). Both reviewers accepted it with one shared should-fix, plus a
note:

- **S1 (opencode and pi):** in `runQualityGate` (`src/quality-gate.mjs` around line 154), any
  error thrown inside `runRungs()` is recorded as rung `setup` with `cmd: null`. That includes a
  verify or suite timeout, an exec buffer overflow, and an invalid `testCountPattern`, so the hold
  loses which rung and command failed.
  - Fix: track the current rung (id and cmd) while `runRungs()` runs. An error thrown while a rung
    runs is recorded on **that** rung (`ok: false`, its `cmd`, `exitCode: null`, the elapsed `ms`,
    and a tail that says "timed out after <ms> ms" for a timeout).
  - Only errors before the first rung (config, refs, temp dir, worktree creation) stay `setup`.
- **S2 (opencode):** `src/hermes-cli.mjs:98` builds `createAssessor()` without the gate, so a job
  ticked through `hermes run`/`tick` skips it. Pass `{ runQualityGate }` there (the same import as
  `startAssessmentSupervisor`). Leave the `approveProposal` call at line 83 as it is: it does not
  tick verifying jobs.

Tests (add to `test/quality-gate.test.mjs`; never edit existing assertions):
- a verify rung whose exec throws a timeout error is recorded as rung `verify` with its cmd and
  "timed out";
- a suite rung whose exec throws is recorded as `suite-head`, not `setup`;
- a worktree-creation failure is still `setup`.

Files:
- src/quality-gate.mjs
- src/hermes-cli.mjs
- test/quality-gate.test.mjs

## Context
- Skills to load: none.
- Never run a real suite in a test.
- Run `npm test` before reporting.

## Classification and review
- Required capabilities: core; Node ≥20.
- Complexity: low. Impact: moderate (hold messages; the gate already holds in both cases).
- Review: an independent reviewer through Hermes.
- Base: main.

## Acceptance criteria
- [ ] The three tests pass. `git diff main -- test/` has no removed lines.
- [ ] `npm test` gives 0 fail. Report the counts.

## How to verify
```bash
node --check src/quality-gate.mjs && node --check src/hermes-cli.mjs
node --test test/quality-gate.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1.
