# Task: aider provider adapter for Azure Foundry (OpenAI-compatible /openai/v1 route)

Type: core

Part of `tasks/plan-provider-key-per-id.md` (follow-up). Depends on T2 (`provider-keyenv-defaults-core`)
being merged: aider reads the shared `OPENAI_API_KEY`, `OPENAI_BASE_URL` and `OPENAI_API_BASE`
names, which `env.sh` already writes for qwen and opencode-go. Only T2's launch-time defaults let the
bound provider's values win over those lines. Do not start before T2 is on `main`.

## Goal
`aider` has no entry in `ADAPTERS`, so Apply never configures it and `agent-project` refuses a
provider binding (`no provider adapter for "aider"`). Add an adapter so an aider lane bound to an
Azure Foundry provider runs against that provider's `/openai/v1` endpoint.

Operator probe, 2026-12-17 (aider 0.86.2, scrubbed environment): `--model openai/gpt-5.5` with
`OPENAI_API_BASE=https://malky-misqeot6-eastus2.openai.azure.com/openai/v1` and `OPENAI_API_KEY` set
answers `OK`. `azure/<model>` with a `/openai/v1` base fails ("Resource not found": litellm appends
`/openai/deployments/...`), so this adapter uses the `openai/` model route, not `azure/`.

Files:
- src/provider-adapters.mjs
- test/provider-adapters.test.mjs
- test/provider-registry.test.mjs
- test/aider-config.test.mjs

## Classification and review
- Required capabilities, tools, permissions and environment: node, core
- Skills to load: none
- Complexity and ambiguity: moderate
- Incorrect-result impact: high (it sends a vault key to an endpoint and edits `~/.aider.conf.yml`, where a stale `set-env` entry overrides the launch environment)
- Review depth: line by line by the orchestrator plus an independent reviewer
- Independent reviewer: separate session, any assigned review lane except the implementer
- Base: main (after T2 merged)
- Head or immutable artifact: fill at review handoff

## Scope
- In scope (`src/provider-adapters.mjs`; patterns to copy: the `qwen` early return in `providerEnv`,
  `opencodeConfig` for a merge-only config writer, `agentModelFlag` for the model flag):
  - `ADAPTERS.aider = { id: 'aider', label: 'Aider', supports: ['native', 'azure-foundry'], experimental: ['azure-foundry'], writes: 'aider config cleanup + env', note: ... }` (a note stating the key comes from the launch environment and the model uses the `openai/` route).
  - `agentModelFlag(agentId, provider, model)`: for `agentId === 'aider'` and an `azure-foundry`
    provider return `openai/<model>`; a model that already starts with `openai/` is returned as is;
    native and every other kind keep the bare id.
  - `providerEnv(provider, { keyFile, keyValue, model, agentId })`: a new early branch for
    `agentId === 'aider'` and kind `azure-foundry` that exports exactly
    `OPENAI_API_KEY` (the key value, or the `$(cat "<keyFile>" 2>/dev/null)` reference),
    `OPENAI_API_BASE` and `OPENAI_BASE_URL`, both `foundryBaseUrl(provider.endpoint || provider.baseUrl)`
    (the `/openai/v1` form). No `AZURE_*` names. Both base names are set because the OpenAI SDK
    prefers `OPENAI_BASE_URL` over `OPENAI_API_BASE`.
  - `aiderConfig(raw, provider, { model, home })` plus a `case 'aider'` in `providerConfigChange`
    (file `~/.aider.conf.yml`, `kind: 'aider config'`): aider applies the config's `set-env:` list
    inside its own process, after `env.sh` and the launcher, so a stale entry overrides the lane. The
    function removes only list items under `set-env:` whose name is one of `AZURE_API_BASE`,
    `AZURE_API_VERSION`, `AZURE_API_KEY`, `OPENAI_API_BASE`, `OPENAI_BASE_URL`, `OPENAI_API_KEY`
    (the live file has `AZURE_API_BASE=https://fender-2765-resource.openai.azure.com` and
    `AZURE_API_VERSION=...`). If that leaves `set-env:` empty, remove the key line too. Every other
    line, comment and key stays byte-identical. A missing file or a file with no `set-env:` returns an
    unchanged `after`; a `set-env:` that is not a block list is left untouched. Never write a key.
- Tests:
  - `agentModelFlag`, `providerEnv` (vault reference form, no literal key, `/openai/v1` suffix with
    and without a `/openai/v1` already present in the endpoint), `canBind('aider', ...)` for
    `azure-foundry` yes and for `openrouter` and `azure-openai` no.
  - `aiderConfig` on a copy of the live file shape (the comment header, `model: azure/gpt-5.5`,
    the two `set-env` items): both items removed, comments and other keys kept; an operator item
    such as `FOO=bar` kept; empty file; no `set-env`.
  - A registry test that `providerConfigChanges('aider', ...)` returns the one aider change.
  - Update only assertions that enumerate `ADAPTERS` keys or counts.
- Out of scope - do NOT touch:
  - `bin/agent-project` (already generic: it passes `--model` through `result.agent.flag` and exports
    `providerEnv`; confirm by reading it, do not edit), `src/provider-registry.mjs`, `src/strategy.mjs`,
    `src/scan.mjs`, `src/discovery.mjs`, `public/`, goose and pi code
  - the live `~/.aider.conf.yml`, `~/.config/agent2mind/env.sh`, the vault; tests use temp dirs and
    fixture strings only. A real key value must never appear in a test, log or diff.

## Acceptance criteria
- [ ] An aider lane bound to an Azure Foundry provider produces `--model openai/<deployment>` and the three `OPENAI_*` variables with the `/openai/v1` base and the vault reference
- [ ] `canBind('aider', p)` is ok only for `native` and `azure-foundry`
- [ ] `aiderConfig` removes the stale `set-env` items and changes nothing else; applying it twice is a no-op
- [ ] No literal key anywhere in output, plans or tests
- [ ] Existing tests pass; only enumerations of the adapter table changed

## How to verify
```bash
node --test test/provider-adapters.test.mjs test/provider-registry.test.mjs test/aider-config.test.mjs
node --check src/provider-adapters.mjs
npm test
```

## Review evidence
- Actual test results: fill at handoff
- Dependencies, assumptions and known limitations:
  - T2 merged first (launch-time defaults for the shared `OPENAI_*` names).
  - The probe used a deployment named `gpt-5.5` on the malky resource; the Azure deployment name is the model id.
  - The `AIDER_FLAGS` growth bug is a separate task (`tasks/strategy-modelflag-growth-core.md`).
- Reviewers inspect the diff and surrounding context directly; report blocking findings, nonblocking suggestions, checks performed, and unverified areas. Do not modify implementation files.
- Every review also writes the structured verdict file `tasks/reviews/<name>.verdict.json`.

## Recovery
- Budget: project default from docs/agents/fleet.json policy.recovery
- Unknown cause with no commits: reassign (project default)
