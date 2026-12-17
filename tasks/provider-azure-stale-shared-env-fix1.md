# Task: drop stale shared Azure env lines when pi is resource-keyed (fix 1: widen Files)

Type: core

Supersedes the file list of `tasks/provider-azure-stale-shared-env.md`. Read that brief first: goal,
acceptance and out-of-scope still apply except where this one says otherwise.

## What the first attempt found
codex (exit 0, 0 commits, restored a clean worktree) reported a scope blocker: the `env.sh`
preservation loop is in `envFileContent` in `src/strategy.mjs` (around line 311, the
`for (const line of String(read(P.ENV_FILE)...` loop that already drops a stale kind-default endpoint
line through `defaultOnly`). Retiring the two stale Azure lines has to be consumed there, and the
Apply preview must not show a literal key. The first brief listed only `src/provider-registry.mjs`,
`src/provider-apply.mjs` and their tests, so codex could not finish. Its draft patch was in a sandbox
`/tmp` and is not available; redo it. Baseline from codex: 67/67 focused and 3030/3030 full tests pass
on a clean main.

Files:
- src/provider-registry.mjs
- src/strategy.mjs
- src/provider-apply.mjs
- test/provider-registry.test.mjs
- test/env-preserve.test.mjs
- test/provider-apply.test.mjs

## Classification and review
- Required capabilities, tools, permissions and environment: node, core
- Skills to load: none
- Complexity and ambiguity: moderate (env.sh rewrite ownership is subtle)
- Incorrect-result impact: high (a wrong drop deletes an operator's env line; a missed drop keeps the cross-resource key leak)
- Review depth: line by line by the orchestrator plus an independent reviewer
- Independent reviewer: separate session, any assigned review lane except the implementer
- Base: main
- Head or immutable artifact: fill at review handoff

## Scope
- In scope:
  - `providerEnvExportInfo` (`src/provider-registry.mjs`): also return `retired`, a Map of variable name to what this tool wrote for it, for each enabled pi `azure-foundry` binding that is resource-keyed (`piAzureProviderKey(provider)` non-empty): `AZURE_OPENAI_BASE_URL` -> the provider's `foundryGooseEndpoint(endpoint)`, and `AZURE_OPENAI_API_KEY` -> the vault reference `$(cat "<keyRef>" 2>/dev/null)` for that provider. Do not add a name that an enabled binding of another agent still renders (the rendered line wins and the name stays owned).
  - `envFileContent` (`src/strategy.mjs`): in the preservation loop, drop a preserved line whose name is in `retired` only when its value, quotes stripped, equals one of the values the tool wrote for that name (compare the base URL with `sameEndpoint`). Any other value, including an operator-edited URL or a literal key, is kept. Thread `retired` through `providerInfo` the same way `defaultOnly` is.
  - Apply preview and result (`src/provider-apply.mjs` and wherever `envFileContent` output is diffed): a dropped retired line is listed by name only. A kept preserved line holding a literal secret must not be printed in the preview or the result: mask the value (show the name and `<redacted>`), as the first attempt noted.
- Out of scope - do NOT touch:
  - `src/provider-adapters.mjs`, `src/provider-kinds.mjs`, `bin/agent-project`, the live `~/.config/agent2mind/env.sh` (tests use temp files only), any other provider kind

## Acceptance criteria
- [ ] pi resource-keyed azure-foundry binding plus an env.sh holding the two stale lines written by the old generator: the rewrite drops both and reports their names
- [ ] The same env.sh with an operator-edited base URL or a literal key: both lines are kept, and the preview prints the literal key as `<redacted>`
- [ ] A non-resource-keyed provider (host without an `azure.com` resource label) or a non-pi binding: nothing is retired
- [ ] An enabled non-pi binding that still renders `AZURE_OPENAI_BASE_URL`: the rendered line is written once and kept
- [ ] A second rewrite of the result changes nothing (idempotent); backups still follow the existing `.agent2mind.bak.<ts>` mode 600 rule
- [ ] No secret value appears in the Apply result, plan, logs or test output
- [ ] The existing `defaultOnly` behaviour and its tests are unchanged

## How to verify
```bash
node --test test/provider-registry.test.mjs test/env-preserve.test.mjs test/provider-apply.test.mjs test/strategy.test.mjs
node --check src/provider-registry.mjs src/strategy.mjs src/provider-apply.mjs
npm test
```

## Review evidence
- Actual test results: fill at handoff
- Dependencies, assumptions and known limitations: depends on the merged fix 1 (`piAzureProviderKey`); the operator still re-pins pi to `azure-<resource>/<model>` through Apply
- Reviewers inspect the diff and surrounding context directly; report blocking findings, nonblocking
  suggestions, checks performed, and unverified areas. Do not modify implementation files.
- Every review also writes the structured verdict file `tasks/reviews/<name>.verdict.json`.

## Recovery
- Budget: project default from docs/agents/fleet.json policy.recovery
- Unknown cause with no commits: reassign (project default)
