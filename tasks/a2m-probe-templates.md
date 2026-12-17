# a2m-probe-templates — probe argv for pi and copilot; record the model that actually ran

Lane: core (Node). Timeout: 15m. Base: `main`.

Files: src/headless.mjs, src/verify.mjs, src/lane.mjs, test/lane-probe.test.mjs

> You are the WORKER for this task. The orchestrator already dispatched you. The orchestration policy in AGENTS.md and CLAUDE.md is addressed to the orchestrator: do not look for JEV or Hermes tools, do not touch files outside the list, implement and commit.

## Why

`lane --probe` (merged in 023bbd5) calls `probeLane` -> `runTemplate(agent)`, which only kilocode and aider have, so `pi` and `copilot` fail with "no run template is configured". Do NOT add `run` to pi/copilot: `runTemplate` also drives dispatch (`src/scan.mjs:616`, `src/strategy.mjs:372`), and those agents dispatch through their own agent-dispatch branches. Add a probe-only argv instead.

Second problem: `probeLane` reports `used: lane.model`, but the probe runs `lane.flags`. A lane whose pin differs from its flag (pi: model `grok-4.7`, flags `--model azure/grok-4.7`) would be re-verified with a model that did not run.

## Decided interface (implement exactly)

1. `src/headless.mjs`: add an optional `probe` argv (array) to entries. Placeholders: the exact tokens `'{flags}'` and `'{prompt}'`.
   - `pi`: new entry or field `probe: ['pi', '-p']` (pi `-p/--print` is a switch; prompt is positional, so the default order works). If no `pi` entry exists, add one with only `helpArgs: ['--help']` and `probe`; no `run`.
   - `copilot`: add `probe: ['copilot', '-s', '--yolo', '{flags}', '-p', '{prompt}']` (copilot's `-p` takes the prompt as its value).
2. `src/verify.mjs` `liveCheck(run, flags, runLive)`: if `run` contains `'{flags}'` or `'{prompt}'`, substitute them (flags spliced in place of `'{flags}'`, the prompt string in place of `'{prompt}'`); otherwise keep today's `[...prefix, ...flags, prompt]`. A template with `'{flags}'` but no `'{prompt}'` appends the prompt at the end. Everything else unchanged.
3. `src/lane.mjs`:
   - `export function flagModel(flags)`: the value of the last `--model` / `-m` in `splitFlags(flags)`, or `null`.
   - `probeLane`: `run = HEADLESS[agent.id]?.probe || agent.headless?.probe || runTemplate(agent)` (import `HEADLESS` from `./headless.mjs`). On pass, `used = flagModel(lane.flags) ?? lane.model`.
   - `--probe --reverify` in `src/cli.mjs` already sets the lane model to `result.used`; do not edit `cli.mjs`.

## Tests (add to `test/lane-probe.test.mjs`; keep every existing test)

- `liveCheck` with `['copilot','-s','--yolo','{flags}','-p','{prompt}']` and flags `['--model','fusion']` calls `runLive('copilot', ['-s','--yolo','--model','fusion','-p','Reply with exactly: OK'], …)`.
- `liveCheck` with no placeholders keeps the old order (existing behaviour).
- `probeLane` for `{ id: 'pi' }` with lane flags `--model azure/grok-4.7` runs `pi -p --model azure/grok-4.7 <prompt>` and returns `used: 'azure/grok-4.7'` even when `lane.model` is `grok-4.7`.
- `probeLane` for `{ id: 'copilot' }` is no longer "no run template"; `flagModel('')` -> `null`; `flagModel('-m a --model b')` -> `'b'`.

## Do not

Add `run` to pi or copilot; change `runTemplate`, `src/scan.mjs`, `src/strategy.mjs`, `src/cli.mjs` or existing tests; add dependencies; spawn a real agent in tests.

## How to verify

```bash
node --test test/lane-probe.test.mjs test/lane-reverify.test.mjs test/lane.test.mjs test/verify.test.mjs
npm test 2>&1 | tail -5
```
