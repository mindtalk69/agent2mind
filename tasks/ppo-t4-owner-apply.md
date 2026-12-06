# Task: Apply carries the project owner into fleet.json, writes the owner's model, prints the launch command

Type: core

## Goal
This is task T4 of the per-project orchestrator plan (`tasks/per-project-orchestrator.plan.md`), on
top of T1, T2 and T6 (T6 also edits `src/strategy.mjs`, so this task starts after T6 merged), and
using T0 (`docs/research/agy-instructions.md`).

Today Apply rebuilds each project's fleet policy (`src/strategy.mjs` around lines 436-441 and
531-537) and **drops `policy.orchestrator`**, so the read-time owner derivation would never see a
selection. After this task:
- Apply writes `strategy.projects[name].policy.orchestrator` and `allowOwnerLane` into the fleet
  policy, and preserves an existing value when the strategy has none;
- Apply writes a Claude owner's model into that project's `.claude/settings.json`;
- a CLI command prints the exact launch command for the project's orchestrator session.

Codex and agy get no config file: their model is a launch flag (T0: `agy --model`; `codex -m`).

Files:
- src/strategy.mjs
- src/role-apply.mjs
- src/cli.mjs
- test/strategy.test.mjs
- test/role-apply.test.mjs
- test/orchestrator-launch.test.mjs

## Classification and review
- Required capabilities, tools, permissions and environment: core; Node ≥20.
- Complexity and ambiguity: moderate.
- Incorrect-result impact: high. It writes project settings files and fleet policy; a wrong merge
  drops a selection or overwrites user settings.
- Review depth: high-impact.
- Independent reviewer: a separate session chosen by Hermes, plus an orchestrator line review.
- Base: main after T6 merged.

## Scope
- In scope:
  1. **`src/strategy.mjs`, fleet policy generation (around line 436).** When
     `cfg.policy?.orchestrator` is a non-empty string, set `policy.orchestrator` to it. When
     `cfg.policy?.allowOwnerLane === true`, set `policy.allowOwnerLane = true`.
  2. **`src/strategy.mjs`, merge with the old fleet (around line 531).** PPO T6 already added the
     carry-over for `orchestrator` in `mergeFleet`, so an old value survives when the generated
     policy lacks it. Add the same carry-over for `allowOwnerLane`.

     An explicit strategy-side clear must win: when `cfg.policy.orchestrator === null` (the
     PPO T3 fix stores `null` on clear), the merged fleet policy must **not** contain
     `orchestrator`. The same applies to `allowOwnerLane === false`.

     Thread a marker from generation to `mergeFleet`, for example
     `generated.policy.orchestrator = null`, which `mergeFleet` then deletes. Test the full chain:
     select, Apply, clear, Apply leaves no `orchestrator` in fleet.json.
  3. **`src/role-apply.mjs`.**
     - `writeClaudeRole(cfg, { home, backup, file })`: an optional `file` overrides
       `claudeSettingsPath(home)`. Everything else is unchanged, including the anthropic-only
       fallback guard and the backup.
     - New `applyProjectOwner(projectDir, owner, { backup = true })`:
       - `owner.agent === 'claude'`: call `writeClaudeRole({ model, effort: reasoningEffort, fallback }, { file: <projectDir>/.claude/settings.json, backup })`;
       - any other agent: return `{ ok:true, skipped:'launch-flag', agent }`;
       - never throws.
  4. **Apply flow (`src/strategy.mjs`, where Apply writes each project).** After writing
     fleet.json, when the project's fleet policy has `orchestrator`, resolve it with
     `resolveOwner(policy)`. When ok, call `applyProjectOwner(proj.dir, owner)` and include the
     result in the apply report. An owner that is not ok is reported, not thrown.
  5. **`src/cli.mjs`.** A new command `orchestrator <project>`. It reads the project's fleet
     policy, resolves the owner, and prints:
     - claude: `cd <dir> && A2M_ORCHESTRATOR_AGENT=claude claude`;
     - codex: `cd <dir> && A2M_ORCHESTRATOR_AGENT=codex codex -m <model>`;
     - agy: `cd <dir> && A2M_ORCHESTRATOR_AGENT=agy agy --model <model>`.

     Also print the profile name. Exit 2 with the error for an unknown project or profile.
     Implement the command builder as an exported pure function
     `orchestratorLaunchCommand(owner, dir)` in `src/role-apply.mjs`, so it can be tested.
  6. **Tests.**
     - `test/strategy.test.mjs`: a selection is carried into fleet policy; an old value survives
       an Apply with no strategy value; `null` clears it; `allowOwnerLane` is carried.
     - `test/role-apply.test.mjs`: the `file` option writes the given path with a backup;
       `applyProjectOwner` for claude writes the project settings and leaves `~/.claude`
       untouched (use temp dirs); codex and agy are skipped.
     - New `test/orchestrator-launch.test.mjs`: the command for each agent, and paths with spaces
       are quoted.
- Out of scope - do NOT touch: the global `~/.claude/settings.json` path behaviour, `role-validate`,
  `orchestrator-owner`, `server.mjs`, `public/`, and existing test assertions.

## Acceptance criteria
- [ ] All the cases above pass; existing tests unchanged and green; `npm test` is green.
- [ ] A project without `policy.orchestrator` gets byte-identical fleet.json and settings from Apply.
- [ ] Every existing file written gets a `.agent2mind.bak.<ts>` backup, mode 600 (existing helper).

## How to verify
```bash
for f in src/strategy.mjs src/role-apply.mjs src/cli.mjs; do node --check $f || exit 1; done
node --test test/strategy.test.mjs test/role-apply.test.mjs test/orchestrator-launch.test.mjs
npm test
```

## Review evidence
- Actual test results: fill at handoff.
- Reviewers inspect the diff and surrounding context; report blocking findings, nonblocking
  suggestions, checks performed, and unverified areas. Do not modify implementation files. Write
  `tasks/reviews/<name>.verdict.json`.

## Recovery
- Budget: maxAttempts 1. High-impact task failures return to the Orchestrator.

## Constraints
- No new dependencies. Match existing style; no unrelated refactors.
