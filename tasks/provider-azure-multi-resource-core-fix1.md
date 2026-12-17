# Task: pi multi-resource Azure, fix 1 (shared base URL overrides the resource, widen scope to the launcher)

Type: core

## Goal
Continue `tasks/provider-azure-multi-resource-core.md` (read it first; everything in it still holds
unless this brief says otherwise). The first attempt stopped with a real finding: Pi 1.10.0 resolves
per-resource `$AZURE_OPENAI_API_KEY_*` references, but its Azure Responses client gives the shared
`AZURE_OPENAI_BASE_URL` environment variable precedence over the selected provider's `baseUrl`. With
two resources, a shared URL pointing at one resource sent the other resource's key to the wrong
endpoint. Both resources routed correctly once the shared URL was absent from Pi's environment. So a
resource-keyed pi launch must not export the shared URL, and the launcher must pass the
resource-qualified model.

Files:
- src/provider-kinds.mjs
- src/provider-adapters.mjs
- bin/agent-project
- test/provider-kinds.test.mjs
- test/provider-adapters.test.mjs
- test/provider-registry.test.mjs

## Classification and review
- Required capabilities, tools, permissions and environment: node, no network, no real keys; tests use temp dirs and fixture providers only
- Skills to load: none
- Complexity and ambiguity: moderate; the pi behaviour is already established by the first attempt's offline test, do not re-derive it
- Incorrect-result impact: moderate: a wrong env sends one resource's key to another resource's endpoint
- Review depth: moderate, with a reviewer check that no resource-keyed pi launch exports `AZURE_OPENAI_BASE_URL`
- Independent reviewer: separate session, any assigned review lane except the implementer
- Base: main at the commit that adds this brief
- Head or immutable artifact: fill at review handoff

## Scope
- In scope (all of the original brief, plus):
  - `src/provider-adapters.mjs` `providerEnv` for `agentId === 'pi'` and `provider.kind === 'azure-foundry'`: when `piAzureProviderKey(provider)` is non-empty, export the per-resource key variable only. Do NOT export `AZURE_OPENAI_BASE_URL` (the endpoint lives in that resource's `models.json` `baseUrl`). When it is empty (no resource name), keep today's behaviour including `AZURE_OPENAI_BASE_URL` and the shared key name.
  - `bin/agent-project` (the model-flag block around line 126): for `result.lane.agent === 'pi'` and an azure-foundry provider with a non-empty `piAzureProviderKey`, the model flag value is `<piAzureProviderKey>/<pModel>` (for example `azure-malky-misqeot6-eastus2/gpt-6-astra`), not the bare model id. Keep `stripModelFlag` behaviour and every other agent unchanged.
  - `test/provider-registry.test.mjs` (around lines 405 to 430): update the existing assertions that expect `defaultProvider === 'azure'` and `providers.azure` for the example provider to the resource key (`azure-example`), keeping the same checks on baseUrl and the model `api`.
  - `src/strategy.mjs` already preserves qualified pins; do not change it.
- Out of scope - do NOT touch:
  - `public/`, `docs/`, `data/`, other agents' branches of `providerEnv`, `src/strategy.mjs`
  - existing `azure` entries already present in a user's `models.json` (leave them)

## Acceptance criteria
- [ ] All acceptance criteria of `tasks/provider-azure-multi-resource-core.md`
- [ ] `providerEnv` for pi with two different azure-foundry providers never contains `AZURE_OPENAI_BASE_URL` and never shares a key variable between them; a provider with no resource name still gets `AZURE_OPENAI_BASE_URL` as before
- [ ] The `bin/agent-project` flag for a resource-keyed pi provider is `--model azure-<resource>/<model>`; for any other agent or a resource-less provider it is unchanged (cover with a test that builds the flags through the same path the launcher uses, or a focused unit around the extracted logic)
- [ ] `test/provider-registry.test.mjs` passes with the resource-keyed expectations
- [ ] Existing tests and lint still pass

## How to verify
```bash
node --test test/provider-kinds.test.mjs test/provider-adapters.test.mjs test/provider-registry.test.mjs
node --check bin/agent-project 2>/dev/null || bash -n bin/agent-project
npm test
```
Note: in the codex sandbox about 57 test files fail on loopback and child-process `EPERM` before any change; compare against that baseline and report the delta, not the absolute count.

## Review evidence
- Actual test results: fill at handoff
- Dependencies, assumptions and known limitations: lane pins in `fleet.json` still need the operator's re-pin to `azure-<resource>/<model>` through Apply
- Reviewers inspect the diff and surrounding context directly; report blocking findings, nonblocking
  suggestions, checks performed, and unverified areas. Do not modify implementation files.
- Every review also writes the structured verdict file `tasks/reviews/<name>.verdict.json`.

## Recovery
- Budget: project default from docs/agents/fleet.json policy.recovery
- Unknown cause with no commits: reassign (project default)
