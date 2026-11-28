# Task: re-verify a lane from run evidence when the scan cannot list the model (PRD T10d, part c)

Type: core

## Goal
`node src/cli.mjs lane <project> --lane <name> --agent <id> --reverify` records `laneRunModel(lane, agent)`
(src/lane.mjs:102): the pin only when the agent advertises it, else the agent's configured model. Copilot does
not list its models to the scan, so re-verifying the agent2mind copilot lane would replace the operator's pin
`mai-code-2` with `fusion`, although the lane flags pass `--model mai-code-2` and the last copilot run in this
project used `mai-code-2` (copilot session log, read by `dispatchRuns` in src/fleet-audit.mjs). Operator
decision 2026-11-28: keep the pin; accept run evidence instead.

Files:
- src/cli.mjs
- src/lane.mjs
- test/lane-reverify.test.mjs (new file)

## Scope
- In scope:
  1. `src/lane.mjs`: `export function pinRunEvidence(lane, runs, { flagsChangedAt = null } = {})` → the newest
     run in `runs` (shape of `dispatchRuns` results: `{ agent, branch, at, used }`) for `lane.agent` whose `used`
     equals `lane.model` and whose `at` is at or after `flagsChangedAt` (when given); returns
     `{ branch, at, used }` or `null`.
  2. `src/cli.mjs` `lane --reverify` (lines 148-158): when the agent does NOT advertise the pin and the lane flags
     contain `--model <pin>` (or `-m <pin>`), call `dispatchRuns` for that agent (same worktree root and home the
     `audit` command uses; reuse its computation, do not copy-paste - extract a small helper inside cli.mjs if
     needed) and `pinRunEvidence`. With evidence: keep `lane.model` unchanged, set `verifiedAt` now and
     `verifiedBy: "run <branch> <at>"`, delete `staleReason`, back up and write as today, and print
     `verified from run evidence: <branch> <at> used <pin>`. Without evidence: exit 2 with
     `lane: cannot reverify: <agent> does not list <pin> and no run since <flagsChangedAt|ever> used it`
     and write nothing. The advertised-pin path and the no-pin path stay exactly as today.
- Out of scope - do NOT touch: src/fleet-audit.mjs, src/capacity.mjs, any fleet.json in this repo or others
  (tests use temp dirs), the audit, other commands.

## Acceptance criteria
- [ ] Tests (`pinRunEvidence` + the CLI on a temp project with a fake fleet and fake runs/agents injected the way
      existing lane tests do it, or by testing an exported helper): unadvertised pin + matching run after flag
      change → pin kept, verifiedAt + verifiedBy set, backup written; matching run older than flagsChangedAt →
      refused, file unchanged; no flag for the pin → old behaviour; advertised pin → old behaviour.
- [ ] Dry proof on this host without writing: show (in the report) what `pinRunEvidence` returns for the agent2mind
      copilot lane with the real `dispatchRuns` output. Do NOT run `--reverify` on the real fleet.json.
- [ ] `npm test` green; `node --check` on changed files.

## How to verify
```bash
node --check src/cli.mjs && node --check src/lane.mjs
node --test test/lane-reverify.test.mjs
npm test
```

## Constraints
No new dependencies. No writes to real fleet.json files. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
Budget: project default. Reviewers: codebuddy + muse.
