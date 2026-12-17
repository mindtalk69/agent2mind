# Task: per-provider-id key variable for codex and opencode Azure bindings (T1)

Type: core

Part of `tasks/plan-provider-key-per-id.md`. Read it first.

## Goal
Two registered Azure providers must carry two different key variables. Today every `azure-foundry`
provider exports `AZURE_FOUNDRY_API_KEY` and every `azure-openai` provider exports
`AZURE_OPENAI_API_KEY`, so the last line in env.sh wins and a codex profile or an opencode provider
entry can send one resource's key to another. For the two agents whose config can name the variable
(codex `env_key`, opencode `apiKey: {env:NAME}`), name it from the provider id.

Files:
- src/provider-kinds.mjs
- src/provider-adapters.mjs
- test/provider-kinds.test.mjs
- test/provider-adapters.test.mjs
- test/provider-registry.test.mjs

## Classification and review
- Required capabilities, tools, permissions and environment: node, core
- Skills to load: none
- Complexity and ambiguity: moderate
- Incorrect-result impact: high (a wrong name sends a key to the wrong endpoint or leaves an agent without one)
- Review depth: line by line by the orchestrator plus an independent reviewer
- Independent reviewer: separate session, any assigned review lane except the implementer
- Base: main
- Head or immutable artifact: fill at review handoff

## Scope
- In scope:
  - `src/provider-kinds.mjs`: add
    `export function scopedKeyEnvName(provider)`.
    It returns `''` unless `provider.kind` is `azure-foundry` or `azure-openai`. For those kinds:
    if `provider.auth.envKey` is a non-empty string matching `/^[A-Z_][A-Z0-9_]*$/`, return it (an
    operator override stays authoritative); otherwise return
    `` `A2M_${String(provider.id).toUpperCase().replace(/-/g, '_')}_API_KEY` ``. A provider with no id
    returns `''`. Pattern to copy: `piAzureKeyEnvName` in the same file.
  - `src/provider-adapters.mjs`:
    - `providerEnv` general path: when `agentId` is `codex` or `opencode` and `scopedKeyEnvName(provider)`
      is non-empty, write the key under that name and do NOT write `providerEnvKey(provider)`. All other
      agents and all other kinds are unchanged. Keep the endpoint variable exactly as today.
    - `codexProfile`: `env_key` uses `scopedKeyEnvName(provider) || providerEnvKey(provider)`.
    - `opencodeConfig`: for `azure-foundry`, `apiKey` is `` `{env:${scopedKeyEnvName(provider)}}` ``;
      `opencode-go` and `sumopod` keep their fixed names.
  - Tests: two `azure-foundry` providers (`azure-openai-1`, `azure-foundry-2`, different endpoints) bound
    to codex and to opencode produce two different variable names, two codex profile files with
    different `env_key`, two opencode provider entries with different `apiKey`; a provider with
    `auth.envKey: 'MY_KEY'` keeps `MY_KEY`; a non-Azure kind and every other agent are byte-identical to
    today; a provider id that cannot be named (empty) falls back to the kind name; update the existing
    assertions that expect the old shared names for codex and opencode Azure bindings.
- Out of scope - do NOT touch:
  - `src/provider-registry.mjs`, `src/strategy.mjs`, `src/provider-apply.mjs`, `bin/agent-project`, any
    pi code, `providerEnvKey` and `providerEndpointKey` themselves, goose, qwen, dsh, cline
  - live config files (`~/.config/*`, `~/.codex/*`); tests use temp dirs only

## Acceptance criteria
- [ ] `scopedKeyEnvName` returns the id-derived name for `azure-foundry` and `azure-openai`, the operator override when `auth.envKey` is valid, and `''` otherwise
- [ ] Two Azure providers bound to codex or opencode never share a key variable name
- [ ] The vault reference is still `$(cat "<keyFile>" 2>/dev/null)` and no key value appears in any result, plan, log or test output
- [ ] Output for every other agent and kind is unchanged (existing tests pass without edits other than the Azure codex/opencode ones)
- [ ] `providerEnvExportInfo` ownership is unchanged in behaviour: the new names are owned because they are rendered

## How to verify
```bash
node --test test/provider-kinds.test.mjs test/provider-adapters.test.mjs test/provider-registry.test.mjs
node --check src/provider-kinds.mjs src/provider-adapters.mjs
npm test
```

## Review evidence
- Actual test results: fill at handoff
- Dependencies, assumptions and known limitations:
  - Existing `~/.codex/<id>.config.toml` and `opencode.json` entries are rewritten by the next Apply; env.sh gets the new names; the old shared names stay in env.sh until T2.
  - The opencode background service must be restarted once after Apply, because it reads its environment only at start.
  - Provider ids match `^[a-z][a-z0-9-]{1,31}$`, so the `-` to `_` mapping is one to one.
- Reviewers inspect the diff and surrounding context directly; report blocking findings, nonblocking suggestions, checks performed, and unverified areas. Do not modify implementation files.
- Every review also writes the structured verdict file `tasks/reviews/<name>.verdict.json`.

## Recovery
- Budget: project default from docs/agents/fleet.json policy.recovery
- Unknown cause with no commits: reassign (project default)
