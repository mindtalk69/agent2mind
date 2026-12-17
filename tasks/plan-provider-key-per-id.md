# Plan: each provider id keeps its own key (and endpoint) for every agent

Operator decision, 2026-12-17: "the key to solve is how the id of a provider can keep each key."
Status: draft. Nothing here is submitted to Hermes. Impact: high (secrets and config paths).

## The problem
- The vault is already per id: `providers/<id>.key`.
- The environment variable that carries the key is per kind: every `azure-foundry` provider exports
  `AZURE_FOUNDRY_API_KEY`, every `azure-openai` provider exports `AZURE_OPENAI_API_KEY`
  (`providerEnvKey` in `src/provider-kinds.mjs`; the general path of `providerEnv` in
  `src/provider-adapters.mjs`). Two providers of one kind write the same name into env.sh and the
  last line wins.
- opencode hardcodes `AZURE_FOUNDRY_API_KEY` (`OPENCODE_KINDS` in `src/provider-adapters.mjs`),
  codex profiles name `env_key = providerEnvKey(provider)`, goose and qwen read fixed names.
- pi was fixed for Azure Foundry in `acb9c6a6` (`piAzureKeyEnvName`).
- Observed effect: goose sent the malky key to the fender endpoint (401); the opencode background
  service kept an old `AZURE_FOUNDRY_API_KEY` after the key changed.

## Rule
A variable an agent reads for a provider is named from the provider id whenever the agent's own
config can name that variable. Where an agent only reads a fixed name, env.sh writes that name as a
default (`${NAME-value}`) so the value `bin/agent-project` puts in the launch environment from the
lane's bound provider wins, the way `*_FLAGS` already work (CLAUDE.md, Environment, T31).

Provider ids match `^[a-z][a-z0-9-]{1,31}$` (`ID_RE`, `src/provider-vault.mjs`), so mapping `-` to `_`
and upper-casing is one to one: two ids can never share a name.

## Tasks
| id | lane | depends on | files (allowlist) | state |
|---|---|---|---|---|
| T1 `provider-keyenv-per-id-core` | core, high impact | none | `src/provider-kinds.mjs`, `src/provider-adapters.mjs`, tests | merged 1c174fc8 |
| T2 `provider-keyenv-defaults-core`: shared provider variables become launch-time defaults | core, high impact | T1 (merged) | `src/provider-registry.mjs`, `src/strategy.mjs`, `src/provider-apply.mjs`, tests | brief written |
| T3 goose endpoint follows the bound provider | core | T1, T2 | `src/provider-adapters.mjs`, `src/strategy.mjs`, tests | not briefed |
| T4 dispatched opencode runs `--standalone` | core | none | to be found: the opencode run command is built by the shared `agent-dispatch` or `src/dispatch-patch.mjs` | investigate first |
| T5 README note for the naming rule | docs | T1, T2 | `README.md` | not briefed |

Serialize T1, T2, T3: they edit overlapping files and tests. T4 and T5 are independent of file overlap.

## Gates
- Every task: `npm test` green, no secret in a diff, log or test output, backups mode 600.
- T1 to T3 are high impact: orchestrator reads the diff line by line plus an independent reviewer
  from a different lane than the implementer.
- After T1 merges and Apply runs, the operator restarts the opencode background service once so it
  reads the new variable names (until T4 makes that unnecessary).

## Out of scope
- Editing live config files (`~/.config/goose/config.yaml`, `~/.config/agent2mind/env.sh`,
  `~/.codex/config.toml`, `~/.config/opencode/opencode.json`): those change only through Apply or the
  operator.
- Removing the fender providers from the registry: operator action in the Providers tab.
