# Task: Offer aider as a discoverable headless agent

Type: tail

## Goal
aider (0.86.2, `aider-chat`) is installed for orca at `/home/orca/.local/bin/aider`, linked at
`/usr/local/bin/aider`, and runs one-shot with `--message`. Add it to the curated discovery list and the
known headless contracts so the dashboard Fleet offers it as a candidate with a working run template.
`agent-dispatch` already runs agents without a branch from an `A2M_RUN_<ID>` template and appends the
prompt as the last argument, so no dispatcher change is needed.

<!-- gate-push reads the bullets under "Files:" to prove the diff stayed in scope.
     The label must sit at column 0, and no comment may sit between it and the bullets. -->
Files:
- src/headless.mjs
- src/discovery.mjs
- test/discovery.test.mjs

## Classification and review
- Required capabilities, tools, permissions and environment: Node ESM edits and `node --test`; no network, no
  model call, no access to `/usr/local/bin` or `env.sh`.
- Skills to load: none
- Complexity and ambiguity: low; two data entries copied from existing patterns (kilocode `run` array in
  `headless.mjs`, goose/qwen entries in `discovery.mjs`).
- Incorrect-result impact: low (a wrong entry shows a bad candidate in the Fleet; nothing dispatches until the
  operator adds the lane).
- Review depth: routine
- Independent reviewer: pending, Hermes picks a separate session and task; exclude the implementer
- Base: the commit that adds this brief (main at submission; set --base to its sha)
- Head or immutable artifact: <fill at review handoff>

## Scope
- In scope:
  - `src/headless.mjs`: add an `aider` entry after `kilocode`, same shape:
    - `helpArgs: ['--help']`
    - `required: ['--message', '--yes-always']`
    - `command: 'aider --yes-always --no-auto-commits --no-pretty --no-stream --message "$prompt"'`
    - `run: ['aider', '--yes-always', '--no-auto-commits', '--no-pretty', '--no-stream', '--message']`
      (the dispatcher appends the prompt, so `--message` must be the last element)
    - `docs: 'https://aider.chat/docs/scripting.html'`
  - `src/discovery.mjs`: add to `DISCOVERABLE` after `copilot`:
    `{ id: 'aider', bin: 'aider', lane: 'core implementation', catalog: null, flag: '--model',
    flagVerified: true, headless: HEADLESS.aider, flagNote, openrouter: 'vendor', orNote, dispatchable }`.
    - `flagNote`: `aider --help: --model; --message runs one prompt and exits; provider keys come from the environment (litellm), e.g. azure/<deployment> with AZURE_API_KEY, AZURE_API_BASE, AZURE_API_VERSION`
    - `orNote`: `aider-chat — no Orca id; runs through the A2M_RUN_AIDER template, no dispatcher branch`
    - `dispatchable`: read `src/scan.mjs` lines ~600-625 (`dispatchSupported`, `dispatchVia`) and set the value
      that makes a template-run agent dispatchable (the headless `run` array is the template). If that is
      `true`, add the assertion in the test below; if the code needs a different field, stop and report it.
  - `test/discovery.test.mjs`: add a test next to the qwen one, same style, feeding `discoverAgents` a fake
    `which`/`probe` for `aider`; assert the id, `headless.command` and the last element of `headless.run`
    being `'--message'`. Keep the existing "interactive-only CLIs" test passing.
- Out of scope - do NOT touch:
  - `agent-dispatch`, `~/.config/agent2mind/env.sh`, `/usr/local/bin/*`, `data/*.json`, `fleet.json`
  - any model, provider or key setup (the operator does that from the dashboard)
  - Freebuff (stays excluded: interactive-only TUI, no headless mode in 0.2.38)

## Acceptance criteria
- [ ] `discoverAgents` returns an `aider` candidate when the binary is found, with `headless.run` ending in `--message`
- [ ] `runTemplate({ id: 'aider' })` returns the same argv array
- [ ] `freebuff` and `minimax-code` are still not discoverable
- [ ] `test/coordinators.test.mjs` still passes (aider is not a coordinator)
- [ ] Existing tests and lint still pass

## How to verify
```bash
node --check src/headless.mjs src/discovery.mjs
node --test test/discovery.test.mjs test/coordinators.test.mjs
npm test
node -e "import('./src/agents.mjs').then(m=>console.log(m.runTemplate({id:'aider'})))"
```

## Review evidence
- Actual test results: <worker fills>
- Dependencies, assumptions and known limitations: not verified here: a real model call. After merge the
  operator links Azure (`--model azure/<deployment>`, `AZURE_API_KEY`, `AZURE_API_BASE` without the
  `/openai/v1` suffix, `AZURE_API_VERSION`) from the dashboard, then runs a one-line smoke test.
  aider commits by default; `--no-auto-commits` keeps the worker's own commit flow in charge.
- Reviewers inspect the diff and surrounding context directly; report blocking findings, nonblocking
  suggestions, checks performed, and unverified areas. Do not modify implementation files.
- Every review also writes the structured verdict file `tasks/reviews/aider-discovery.verdict.json` (schema:
  PRD T25 row in `docs/prd/2026-11-27-autonomous-loop.md`; `docs/review-verdict.md` once it exists).

## Recovery
- Budget: project default from docs/agents/fleet.json policy.recovery
- Unknown cause with no commits: reassign (project default)
- On a token, payment, quota, rate-limit, network, timeout or unknown failure, Hermes moves the task to
  another idle eligible lane within this budget and reports it to the Orchestrator's inbox and
  tasks/ROUTING-LOG.md. Task failures, killed runs, partial work, high-impact tasks and an exhausted
  budget return to the Orchestrator.

## Constraints
- No new dependencies
- Do not change public APIs or function signatures
- Match existing style; no unrelated refactors, renames or reformatting
- If something is ambiguous, choose the simplest option and note it at the end

<!-- agent2mind: agent=<unassigned: Hermes picks> branch=agent/<agent>/aider-discovery base=main -->
