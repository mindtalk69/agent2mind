# a2m-lane-probe — `lane --probe`: re-verify a lane whose CLI publishes no model list

Lane: core (Node). Timeout: 15m. Base: `main`.

Files: src/lane.mjs, src/verify.mjs, src/cli.mjs, test/lane-probe.test.mjs

> You are the WORKER for this task. The orchestrator already dispatched you. The orchestration policy in AGENTS.md and CLAUDE.md is addressed to the orchestrator: do not look for JEV or Hermes tools, do not touch files outside the list, implement and commit.

## Why

`lane <project> --lane X --agent Y --reverify` accepts a pinned model only if the agent advertises it or a run after the last flag change used it (`src/cli.mjs` around line 200, `readLaneRunEvidence`). Run history is read for `copilot` and `codex` only (`src/fleet-audit.mjs` `dispatchRuns`), so lanes such as kilocode (`azfoundry/gpt-6-astra`) can never be re-verified. A one-line live probe through the lane's own flags is the missing evidence.

## Decided interface (implement exactly)

1. `src/verify.mjs`: refactor `liveCheck(run, strategy, runLive)` into an exported
   `export function liveCheck(run, flags, runLive = runLiveCommand)` where `flags` is a string array. `verifyAgent` keeps its behaviour by passing `compose({ ...s, id: a.id }).split(/\s+/).filter(Boolean)`. Same prompt (`Reply with exactly: OK`), temp cwd, 120 s timeout, stdout must contain `OK`, output truncated to 200 chars, temp dir removed in `finally`.
2. `src/lane.mjs`: `export function splitFlags(flags)` — split a flags string on whitespace, honouring single and double quotes (`--model "a b"` -> `['--model', 'a b']`); empty/undefined -> `[]`.
3. `src/lane.mjs`: `export function probeLane(lane, agent, { runLive, now = () => new Date() } = {})`
   - `run = runTemplate(agent)` (from `./agents.mjs`); no template -> `{ ok: false, reason: 'no run template is configured' }`.
   - result of `liveCheck(run, splitFlags(lane.flags), runLive)`; pass -> `{ ok: true, at: now().toISOString(), used: lane.model, output }`; fail -> `{ ok: false, reason: <check detail>, output }`.
   - `runLive` defaults to the real runner only when not given (tests always inject it).
4. `src/cli.mjs` `lane` command, new flag `--probe`:
   - `--probe` alone: run `probeLane` for the picked lane, print `probe ok: <agent> <model>` or `probe failed: <reason>`; never write `fleet.json`; exit 0 / 2.
   - `--probe --reverify`: if the probe passes, use `{ branch: 'probe', at, used: lane.model, via: 'probe' }` as `runEvidence` (skip `readLaneRunEvidence`); set `verifiedBy = 'probe <at>'`; everything else as today (backup, `verifiedAt`, delete `staleReason`). Probe fails -> exit 2, no write.
   - `--reverify` without `--probe`: unchanged.
5. Never print the agent's full output; the 200-char truncation is the limit. Never print env values.

## Tests (`test/lane-probe.test.mjs`, node:test, copy the style of `test/lane-reverify.test.mjs`)

- `splitFlags` handles plain, double-quoted, single-quoted, empty.
- `probeLane` passes the lane's flags, not the strategy: the injected `runLive` sees `['--model', 'azfoundry/gpt-6-astra']` before the prompt; stdout `OK` -> `ok: true, used: 'azfoundry/gpt-6-astra'`.
- stdout without `OK` -> `ok: false`; `runLive` throwing -> `ok: false`; agent with no run template -> `ok: false` and `runLive` not called.
- `verifyAgent(..., { live: true, runLive })` still passes for an `OK` reply (regression for the refactor).

## Do not

Change `pinRunEvidence`, `dispatchRuns`, `readLaneRunEvidence`, or any existing test; add dependencies; spawn a real agent in tests.

## How to verify

```bash
node --test test/lane-probe.test.mjs test/lane-reverify.test.mjs test/lane.test.mjs test/verify.test.mjs
npm test 2>&1 | tail -5
```
