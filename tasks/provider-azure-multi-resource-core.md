# Task: pi can use more than one Azure Foundry resource (resource-keyed pi provider)

Type: core

## Goal
The registry already holds several Azure Foundry providers (`fender-2765`, `Azure AI Foundry`,
`malky-eastus2`), but the pi adapter writes one hardcoded pi provider named `azure` and one set of
`AZURE_OPENAI_*` variables, so binding a second resource overwrites the first and a lane pin such as
`azure/gpt-6-astra` cannot say which resource it means. Make each Azure Foundry provider map to its
own pi provider key `azure-<resource>` (resource = first host label of its endpoint), with its own
baseUrl and its own key, so two resources coexist and a pi pin names the resource. This is what made
pi's review lane return HTTP 401 after the operator added a second resource.

Files:
- src/provider-kinds.mjs
- src/provider-adapters.mjs
- test/provider-kinds.test.mjs
- test/provider-adapters.test.mjs

## Classification and review
- Required capabilities, tools, permissions and environment: node, no network, no real keys; tests use temp dirs and fixture providers only
- Skills to load: none
- Complexity and ambiguity: moderate; one open point (how pi reads a per-provider key, see Scope)
- Incorrect-result impact: moderate: a wrong pi config makes the review lane fail with 401 or call the wrong resource; it never touches other agents
- Review depth: moderate
- Independent reviewer: separate session, any assigned review lane except the implementer
- Base: main at the commit that adds this brief
- Head or immutable artifact: fill at review handoff

## Scope
- In scope:
  - `src/provider-kinds.mjs`: add and export `azureResourceName(endpoint)`. Input: a provider endpoint string. Output: the first host label lowercased (`https://malky-misqeot6-eastus2.openai.azure.com` -> `malky-misqeot6-eastus2`; `https://fender-2765-resource.services.ai.azure.com/openai/v1` -> `fender-2765-resource`). Return `''` for an empty, invalid or non-Azure host (host not ending in `.azure.com`). Also export `piAzureProviderKey(provider)` returning `azure-<resource>` or `''`.
  - `src/provider-adapters.mjs`: `piModels(raw, provider, { model, home })` writes `j.providers[piAzureProviderKey(provider)]` instead of `j.providers.azure`, with that provider's own `baseUrl` and an `apiKey` that names a per-resource variable `AZURE_OPENAI_API_KEY_<RESOURCE upper snake>` (not the shared `$AZURE_OPENAI_API_KEY`). Keep the model `api` rule (`azure-openai-responses` for `gpt-*`/`o*`, else `openai-completions`) unchanged.
  - `piSettings`: when the provider is azure-foundry, `defaultProvider` becomes the resource key, and `defaultModel` stays the bare model id.
  - `providerEnv` for pi + azure-foundry (around line 488): export the per-resource key variable and `AZURE_OPENAI_BASE_URL` as today; do not remove the shared names (other agents read them).
  - A provider whose endpoint gives no resource name keeps the old behaviour (`azure`), so nothing changes for it.
  - Open point to settle from pi's own documentation or `pi --help` before coding: whether `models.json` `apiKey` accepts an environment variable name. If pi cannot read a per-provider variable, stop and report it as a blocker; do not invent a workaround.
- Out of scope - do NOT touch:
  - `public/`, `docs/`, fleet or provider data files, other agents' adapters, `src/strategy.mjs` (it qualifies pi models by the settings provider; report if that needs a change instead of editing it)
  - existing `azure` entries already present in a user's `models.json` (leave them; do not delete or rewrite)

## Acceptance criteria
- [ ] `azureResourceName` and `piAzureProviderKey` return the values above for the three fixture endpoints in the Goal and `''` for `''`, `not a url` and `https://api.openai.com/v1`
- [ ] Applying two different azure-foundry providers to the same `models.json` leaves two provider entries (`azure-fender-2765-resource`, `azure-malky-misqeot6-eastus2`), each with its own baseUrl, and an existing `azure` entry untouched
- [ ] `piSettings` sets `defaultProvider` to the resource key for an azure-foundry provider and still `openrouter` for openrouter
- [ ] The pi env block exports the per-resource key variable; a test asserts two providers never share a key variable
- [ ] Existing tests and lint still pass

## How to verify
```bash
node --test test/provider-kinds.test.mjs test/provider-adapters.test.mjs
npm test
```

## Review evidence
- Actual test results: fill at handoff
- Dependencies, assumptions and known limitations: lane pins and `fleet.json` flags such as `azure/gpt-6-astra` must be re-pinned by the operator to `azure-<resource>/<model>` through Apply; this task does not migrate them
- Reviewers inspect the diff and surrounding context directly; report blocking findings, nonblocking
  suggestions, checks performed, and unverified areas. Do not modify implementation files.
- Every review also writes the structured verdict file `tasks/reviews/<name>.verdict.json`.

## Recovery
- Budget: project default from docs/agents/fleet.json policy.recovery
- Unknown cause with no commits: reassign (project default)
