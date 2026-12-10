# Task: Correct aider's discovery notes (Azure base URL, dispatcher branch)

Type: core

## Goal
aider's discovery entry in `src/discovery.mjs` carries two notes that are now wrong:
- `flagNote` does not say which Azure base URL works. Verified 2026-12-10: litellm's `azure/` route only
  answers on the bare resource URL `https://<resource>.openai.azure.com` with `AZURE_API_VERSION=2024-12-01-preview`;
  a `*.services.ai.azure.com` URL hangs, and a `/openai/v1` suffix breaks the route.
- `orNote` says aider "runs through the A2M_RUN_AIDER template, no dispatcher branch". Since 2026-12-10
  `/usr/local/bin/agent-dispatch` has an `aider)` branch that passes `${AIDER_FLAGS:-}` before `--message`.

This is also aider's first dispatch (operator request, 2026-12-10).

<!-- gate-push reads the bullets under "Files:" to prove the diff stayed in scope.
     The label must sit at column 0, and no comment may sit between it and the bullets. -->
Files:
- src/discovery.mjs
- test/discovery.test.mjs

## Classification and review
- Required capabilities, tools, permissions and environment: Node ESM edit and `node --test`; no network.
- Skills to load: none
- Complexity and ambiguity: low; two string literals and two assertions.
- Incorrect-result impact: low (dashboard hint text only).
- Review depth: routine
- Independent reviewer: pending, Hermes picks a separate session and task; exclude the implementer
- Base: the commit that adds this brief
- Head or immutable artifact: <fill at review handoff>

## Scope
- In scope:
  - `src/discovery.mjs`, the `aider` entry in `DISCOVERABLE` (around line 55). Replace the two strings exactly:
    - `flagNote`: `aider --help: --model; --message runs one prompt and exits; provider keys come from the environment (litellm): azure/<deployment> with AZURE_API_KEY, AZURE_API_BASE=https://<resource>.openai.azure.com (bare resource URL, no /openai/v1, not services.ai.azure.com) and AZURE_API_VERSION=2024-12-01-preview`
    - `orNote`: `aider-chat — no Orca id; agent-dispatch has an aider branch that passes AIDER_FLAGS before --message`
  - `test/discovery.test.mjs`, inside the existing test `aider is offered with a template-ready one-shot command`
    (around line 108): add two assertions, same style as the ones there:
    - `assert.match(out[0].flagNote, /openai\.azure\.com/);`
    - `assert.match(out[0].orNote, /aider branch/);`
- Out of scope - do NOT touch:
  - `src/headless.mjs` and the `headless`/`run` values of the aider entry
  - `agent-dispatch`, `env.sh`, `data/*.json`, `docs/agents/fleet.json`, `~/.aider.conf.yml`
  - any other entry in `DISCOVERABLE`

## Acceptance criteria
- [ ] aider's `flagNote` names the bare `https://<resource>.openai.azure.com` base URL and `2024-12-01-preview`
- [ ] aider's `orNote` says agent-dispatch has an aider branch
- [ ] the aider discovery test asserts both
- [ ] `npm test` green

## How to verify
```bash
node --check src/discovery.mjs && node --test test/discovery.test.mjs && npm test
```
