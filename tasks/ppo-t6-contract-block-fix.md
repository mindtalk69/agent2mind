# Task: fix the PPO T6 test regression (test/strategy.test.mjs home isolation)

Type: core

## Goal
This is the orchestrator review of PPO T6 (branch `agent/codex/ppo-t6-contract-block-r4422c5454a475e80`).
Merged onto main, three tests in `test/strategy.test.mjs` fail:
- `compose keeps a bare Pi model when settings are absent`
- `plan ignores timestamp-only env.sh drift, but catches a real edit`
- `plan ignores fleet.json timestamp drift, but catches a real edit`

The T6 base alone passes all 24.

**Cause.** `test/strategy.test.mjs:7` statically imports `../src/orchestrator.mjs` *before* it sets
`AGENT2MIND_AGENT_HOME`/`AGENT2MIND_STATE`. Its own comment at line 9 says `paths.mjs` reads them at
import time. T6 made `orchestrator.mjs` import `orchestrator-owner.mjs` → `role-config.mjs` →
`paths.mjs`, so `paths.mjs` now binds the real HOME and the tests read the real `~/.pi` settings and
env.sh.

**Fix.** Load `orchestrator.mjs` after the env setup, as the test file already does for
`strategy.mjs`. Replace the static `import { ORCHESTRATOR_START } from '../src/orchestrator.mjs';`
with `const { ORCHESTRATOR_START } = await import('../src/orchestrator.mjs');`, placed after the
`process.env` lines.

Files:
- test/strategy.test.mjs

## Classification and review
- Required capabilities, tools, permissions and environment: core; Node ≥20.
- Complexity and ambiguity: low; the fix is specified.
- Incorrect-result impact: moderate. Without it the suite is red, and the tests would read real
  user config.
- Review depth: routine. The orchestrator re-reviews the combined T6 branch.
- Base: the T6 branch above, so the fix lands on it.

## Scope
- In scope: the one import change above in `test/strategy.test.mjs`. No assertion changes.
- Out of scope - do NOT touch: every other file, including `src/`.

## Acceptance criteria
- [ ] `node --test test/strategy.test.mjs` gives 24 pass, 0 fail.
- [ ] `npm test` gives 0 fail on the branch.
- [ ] With the branch merged onto current main locally (do not push or merge), `npm test` gives
      0 fail; report the counts.

## How to verify
```bash
node --test test/strategy.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1.

## Constraints
- One import line moved; nothing else.
