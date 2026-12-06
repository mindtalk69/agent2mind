# Task: test the CLI policy command's GEMINI.md and owner handling (PPO follow-up F)

Type: tests

## Goal
PPO T6 fix 2 made `node src/cli.mjs policy <project> --yes` (`src/cli.mjs` around line 934):
- pass the project owner to AGENTS.md and CLAUDE.md;
- create GEMINI.md for an agy owner.

Neither has a direct test. Add `test/cli-policy-owner.test.mjs`, which runs the CLI as a child
process with `AGENT2MIND_AGENT_HOME` and `AGENT2MIND_STATE` pointing at a temp dir. In that temp
dir, add a scratch project in a project root via `AGENT2MIND_PROJECT_ROOTS`, whose fleet.json has
`policy.orchestrator: 'gemini-lead'`, and a roles.json that defines `gemini-lead` (agent agy).

Assert:
- `policy <project> --yes` creates GEMINI.md, and its contract block names gemini-lead;
- with no orchestrator configured, no GEMINI.md is created, and the AGENTS.md contract block equals
  `orchestratorBlock()`.

Copy the child-process pattern from an existing CLI test in `test/`.

Files:
- test/cli-policy-owner.test.mjs

## Scope
- In scope: the new test file only. If the test finds a real bug, report it; do not fix `src/`.
- Out of scope - do NOT touch: `src/` and other tests.

## Classification and review
- Required capabilities, tools, permissions and environment: tests; Node ≥20.
- Complexity and ambiguity: low to moderate.
- Incorrect-result impact: low.
- Review depth: routine.
- Base: main.

## Acceptance criteria
- [ ] The new file passes; `npm test` gives 0 fail; it never reads the real `~/.config`.

## How to verify
```bash
node --test test/cli-policy-owner.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1.
