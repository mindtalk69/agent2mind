# Task: GA1 — export the Azure OpenAI resource root, not /openai/v1 (goose 404)

Type: core

## Goal
goose (azure_openai, gpt-6-luna) fails every request with 404 at
`https://<res>.services.ai.azure.com/openai/v1/openai/deployments/gpt-6-luna/chat/completions`.
goose appends `/openai/deployments/...` itself, and an environment variable overrides its
config.yaml. `src/strategy.mjs:238-256` already strips `/openai(/v1)` for goose's config.yaml, but
`providerEnv` in `src/provider-adapters.mjs` exports the provider endpoint unchanged as
`AZURE_OPENAI_ENDPOINT` (into env.sh, ~/.bashrc, ~/.profile), so the env wins and 404s.
Verified 2026-12-03: `AZURE_OPENAI_ENDPOINT=https://<res>.services.ai.azure.com goose run -t ...` answers.

Files:
- src/provider-adapters.mjs
- test/provider-adapters.test.mjs

## Classification and review
- Incorrect-result impact: moderate — a wrong env export breaks every agent bound to Azure OpenAI.
- Review depth: routine + independent reviewer.
- Base: main.

## Spec
- In `providerEnv`, for `provider.kind === 'azure-openai'`, the value written under
  `providerEndpointKey(provider)` (AZURE_OPENAI_ENDPOINT) is the resource root: trailing slashes
  removed, then a trailing `/openai` or `/openai/v1` removed — the same rule as `src/strategy.mjs:256`.
  Put the rule in one exported helper (e.g. `azureOpenAIResourceRoot(url)`) next to
  `foundryGooseEndpoint` and use it from both places, so strategy.mjs and providerEnv cannot drift.
  (strategy.mjs may then import it; if you change strategy.mjs, add it to your commit message as a
  note — it is NOT in the Files list, so prefer leaving strategy.mjs unchanged.)
- `isV1Endpoint(provider.endpoint)` (api-version decision) keeps using the configured endpoint — unchanged.
- Do not change other kinds, the qwen/dsh/pi/cline branches, or the stored provider endpoint.

## Acceptance criteria
- [ ] Test: azure-openai provider with endpoint `https://res.services.ai.azure.com/openai/v1` →
      `providerEnv(...).AZURE_OPENAI_ENDPOINT === 'https://res.services.ai.azure.com'`; same for `/openai`, `/openai/v1/`, and a root input stays unchanged.
- [ ] Test: with `/openai/v1`, `AZURE_OPENAI_API_VERSION` is still not exported (v1 endpoint), with a root endpoint + apiVersion it is.
- [ ] Existing tests pass; `npm test` green.

## How to verify
```bash
node --check src/provider-adapters.mjs
node --test test/provider-adapters.test.mjs
npm test
```

## Recovery
- Budget: project default.

## Constraints
- No new dependencies. Match existing style. No unrelated refactors.
- Note for the Orchestrator (not part of this task): ~/.config/opencode/opencode.json has a legacy hand-written
  `foundry` block with baseURL `{env:AZURE_OPENAI_ENDPOINT}`; opencode currently runs opencode-go, not foundry.
