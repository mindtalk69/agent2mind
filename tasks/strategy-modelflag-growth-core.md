# Task: stop an agent's flag string from doubling on every Apply (aider)

Type: core

## Goal
The live strategy has `aider` with `modelFlag: "gpt-5.5"` (it must be `--model`) and a `baseFlags`
of about 570 characters, `gpt-5.5 azure/gpt-5.5 gpt-5.5 azure/gpt-5.5 ...`. `env.sh` then holds
`export AIDER_FLAGS="${AIDER_FLAGS-<that string>}"`. The dispatcher runs
`aider ... ${AIDER_FLAGS:-} --message "$prompt"`, so every word becomes a positional file argument.
Reproduced 2026-12-17 (aider 0.86.2): `aider --model openai/gpt-5.5 gpt-5.5 azure/gpt-5.5 ...`
prints "Creating empty file gpt-5.5" and "Creating empty file azure/gpt-5.5" in the working
directory. The dispatcher commits with `git add -A`, so a dispatched aider run would commit junk files.

The loop: `compose` (`src/strategy.mjs` ~line 224) appends `${modelFlag} ${model}` to `baseFlags`; env.sh
carries the result; the next scan reads it back as `observedFlags` (`src/scan.mjs` line ~580,
`baseFlags = stripModel(observedFlags)`); `stripModel` only removes `--model X` or `-m X` pairs, so a
model token that follows a bad `modelFlag` survives into `baseFlags`; `loadStrategy` (~line 91-95) then
refreshes `a.baseFlags = seen.baseFlags` for every agent whose `baseFlagsEdited` is not set; the next
`compose` appends the pair again. Each cycle doubles the string.

Find the origin of the bad `modelFlag` too (`defaultStrategy` takes `modelFlag: a.flag` from the scan,
where `def.flag` is `--model`; something stored `gpt-5.5`; look at the Settings save path in
`public/` and the merge code in `src/strategy.mjs` before assuming), report what you find in your
final message, and fix it only if it is inside the allowlist.

Files:
- src/strategy.mjs
- src/scan.mjs
- test/strategy.test.mjs
- test/scan.test.mjs

## Classification and review
- Required capabilities, tools, permissions and environment: node, core
- Skills to load: none
- Complexity and ambiguity: moderate
- Incorrect-result impact: moderate (a wrong flag line affects every dispatched run of an agent)
- Review depth: orchestrator line by line plus an independent reviewer
- Independent reviewer: separate session, any assigned review lane except the implementer
- Base: main
- Head or immutable artifact: fill at review handoff

## Scope
- In scope (write the failing test first):
  - `src/scan.mjs`: when deriving `baseFlags` from `observedFlags`, also drop the pair the current
    strategy would add, so `compose` output read back is stable. Do it by giving the scan the agent's
    configured `modelFlag` and `model` (or by making the refresh in `loadStrategy` strip
    `${modelFlag} ${model}` from `seen.baseFlags`), whichever keeps one owner for the rule.
  - `src/strategy.mjs`: `validateStrategy` rejects a non-empty `modelFlag` that does not start with
    `-`; `loadStrategy` repairs an invalid stored `modelFlag` to the roster default (`def.flag`) and
    records that in the returned strategy's `note` for that agent. The same rule applies to every
    agent, not aider only.
  - Tests: (1) idempotence: for an agent with a good `modelFlag`, `compose` -> observed env -> scan ->
    `loadStrategy` -> `compose` yields the same string over three cycles; (2) the same cycle with a
    corrupted `modelFlag` of `gpt-5.5` no longer grows after the repair; (3) `validateStrategy` rejects
    `modelFlag: "gpt-5.5"` and accepts `--model`, `-m` and empty; (4) an existing `--model X`
    in `baseFlags` is still stripped (existing behaviour).
- Out of scope - do NOT touch:
  - the live `data/strategy.json` and `~/.config/agent2mind/env.sh` (the operator clears the stored
    `baseFlags` in Settings after this merges), `src/provider-adapters.mjs`, `src/provider-registry.mjs`, `bin/`

## Acceptance criteria
- [ ] Over three compose/scan/load cycles an agent's flags string is identical, with a good or a repaired `modelFlag`
- [ ] `validateStrategy` rejects a `modelFlag` that does not start with `-`
- [ ] A stored `modelFlag: "gpt-5.5"` is repaired to `--model` on load, with a note
- [ ] Existing flag, scan and strategy tests pass unchanged except where they assert the old growth

## How to verify
```bash
node --test test/strategy.test.mjs test/scan.test.mjs test/strategy-store.test.mjs test/env-default-flags.test.mjs
node --check src/strategy.mjs src/scan.mjs
npm test
```

## Review evidence
- Actual test results: fill at handoff
- Dependencies, assumptions and known limitations:
  - The repair does not shorten an already-bloated stored `baseFlags`; the operator clears it in Settings (or with `baseFlagsEdited` unset it is refreshed from the machine on the next load).
  - Sequence with T3 (goose endpoint, also touches `src/strategy.mjs`): do not run both at once.
- Reviewers inspect the diff and surrounding context directly; report blocking findings, nonblocking suggestions, checks performed, and unverified areas. Do not modify implementation files.
- Every review also writes the structured verdict file `tasks/reviews/<name>.verdict.json`.

## Recovery
- Budget: project default from docs/agents/fleet.json policy.recovery
- Unknown cause with no commits: reassign (project default)
