# Task: pi models.json writer uses the Responses API for Azure gpt-* deployments

Type: core

## Goal
The operator moved pi to Azure `gpt-6-astra` on 2026-12-07; `gpt-6.1-sol` and `gpt-6-luna` are
also configured.

Through pi, these deployments work only with `"api": "azure-openai-responses"`. Verified by hand:
- `openai-completions` returns 400: "Function tools with reasoning_effort are not supported ... use
  /v1/responses";
- `openai-responses` returns 404.

`piModels()` in `src/provider-adapters.mjs` (around lines 267–288) always writes
`api: 'openai-completions'`. The next Apply would therefore break pi again.

Change `piModels(raw, provider, { model, home })`:
1. Choose the api by model id:
   - an id matching `/^(gpt-|o\d)/i` gets `api: 'azure-openai-responses'`;
   - every other id keeps `api: 'openai-completions'` (grok-4.7 works that way today).
2. Keep every other model already in `providers.azure.models`, unchanged, with its existing `api`.
   It already keeps the others; add a test proving it.
3. Update the comment above the function. It currently says Foundry v1 exposes only Chat
   Completions; say why gpt-* uses the Responses API.

Files:
- src/provider-adapters.mjs
- test/provider-adapters.test.mjs

## Context
- Skills to load: none.
- Pattern: the existing `piModels` tests in `test/provider-adapters.test.mjs`.
- Never touch the real `~/.pi`. Pass `home` to a temp dir in tests.

## Classification and review
- Required capabilities, tools, permissions and environment: core; Node ≥20.
- Complexity and ambiguity: low.
- Incorrect-result impact: moderate. A wrong api breaks the pi worker lane across 12 projects.
- Review depth: an independent reviewer through Hermes, plus an orchestrator line review.
- Base: main.

## Acceptance criteria
- [ ] Tests cover: `gpt-6-astra` gets `azure-openai-responses`; `grok-4.7` gets
      `openai-completions`; existing models are kept with their `api`; invalid JSON still refuses.
- [ ] `npm test` gives 0 fail. Report the counts.
- [ ] `~/.config/agent2mind/env.sh` and `~/.pi/agent/models.json` are unchanged by your test runs.

## How to verify
```bash
node --check src/provider-adapters.mjs
node --test test/provider-adapters.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies; no unrelated refactors.
