# Task: drop stale shared Azure env lines when pi is resource-keyed

Type: core

## Goal
`provider-azure-multi-resource-core-fix1` (merged `acb9c6a6`) makes a resource-keyed pi launch export
only `AZURE_OPENAI_API_KEY_<RESOURCE>` and never the shared `AZURE_OPENAI_BASE_URL`. But
`~/.config/agent2mind/env.sh` still holds the plain lines the old generator wrote:

    export AZURE_OPENAI_BASE_URL="https://malky-misqeot6-eastus2.openai.azure.com"
    export AZURE_OPENAI_API_KEY="$(cat "$HOME/.config/agent2mind/providers/azure-openai-1.key" 2>/dev/null)"

`agent-dispatch` sources `env.sh` on every run, so a pi launch for another Azure resource inherits the
malky URL and key: the original wrong-endpoint bug. Apply cannot remove them. It drops a preserved
`export X=` line only when the current render owns `X` (`owned` in `providerEnvExportInfo`,
`src/provider-registry.mjs` around line 538), and the resource-keyed render no longer writes these
names, so they are treated as operator lines and kept forever.

Make Apply retire these two stale lines (and `AZURE_OPENAI_API_VERSION` only if the same reasoning
holds; check first) when, and only when, a pi `azure-foundry` binding is resource-keyed.

Files:
- src/provider-registry.mjs
- src/provider-apply.mjs
- test/provider-registry.test.mjs
- test/provider-apply.test.mjs

## Classification and review
- Required capabilities, tools, permissions and environment: node, core; read how `owned`, `defaultOnly` and preserved lines are used in `src/provider-apply.mjs`
- Skills to load: none
- Complexity and ambiguity: moderate (env.sh rewrite ownership is subtle)
- Incorrect-result impact: high (a wrong drop deletes an operator's env line; a missed drop keeps the cross-resource key leak)
- Review depth: line by line by the orchestrator plus an independent reviewer
- Independent reviewer: separate session, any assigned review lane except the implementer
- Base: main
- Head or immutable artifact: fill at review handoff

## Scope
- In scope:
  - Add the retired-name concept to `providerEnvExportInfo`: for a binding whose agent is `pi` and provider kind is `azure-foundry` with a resource name (`piAzureProviderKey(provider)` non-empty), record `AZURE_OPENAI_BASE_URL` and `AZURE_OPENAI_API_KEY` as `retired` (returned beside `owned`).
  - In `src/provider-apply.mjs`, treat a preserved line whose name is `retired` as droppable, but only when its value is a line this tool wrote: the base URL equal to a registered Azure provider's endpoint, or the key line equal to the vault reference `$(cat "<vault>/<id>.key" 2>/dev/null)` of a registered Azure provider. Any other value is an operator line and stays.
  - Do not drop a retired name while any enabled non-pi binding still renders it (goose or another agent may export the same name); the rendered line wins.
  - Report each dropped line in the Apply result the same way other dropped lines are reported.
- Out of scope - do NOT touch:
  - `src/provider-adapters.mjs`, `src/provider-kinds.mjs`, `bin/agent-project`, the live `~/.config/agent2mind/env.sh` (tests use temp files only), any other provider kind

## Acceptance criteria
- [ ] A pi resource-keyed azure-foundry binding plus an env.sh holding the two stale lines written by the old generator: Apply drops both and reports them
- [ ] The same env.sh with an operator-edited base URL or a literal key: both lines are kept
- [ ] A non-resource-keyed provider (host without an `azure.com` resource label) or a non-pi binding: nothing is retired
- [ ] An enabled non-pi binding that still renders `AZURE_OPENAI_BASE_URL`: the rendered line is written once and kept
- [ ] A re-run of Apply on the result changes nothing (idempotent); backups still follow the existing `.agent2mind.bak.<ts>` mode 600 rule
- [ ] No secret value appears in the Apply result, plan, logs or test output

## How to verify
```bash
node --test test/provider-registry.test.mjs test/provider-apply.test.mjs
node --check src/provider-registry.mjs src/provider-apply.mjs
npm test
```

## Review evidence
- Actual test results: fill at handoff
- Dependencies, assumptions and known limitations: depends on the merged fix 1 (`piAzureProviderKey`); the operator still re-pins pi to `azure-<resource>/<model>` after this merges
- Reviewers inspect the diff and surrounding context directly; report blocking findings, nonblocking
  suggestions, checks performed, and unverified areas. Do not modify implementation files.
- Every review also writes the structured verdict file `tasks/reviews/<name>.verdict.json`.

## Recovery
- Budget: project default from docs/agents/fleet.json policy.recovery
- Unknown cause with no commits: reassign (project default)
