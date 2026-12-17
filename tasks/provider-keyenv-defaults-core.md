# Task: shared provider variables in env.sh become launch-time defaults (T2)

Type: core

Part of `tasks/plan-provider-key-per-id.md` (T2). T1 is merged (`1c174fc8`): codex and opencode Azure
bindings already use a per-provider-id key variable. Read the plan first.

## Goal
Provider exports in `~/.config/agent2mind/env.sh` that use a name shared by several providers
(`AZURE_FOUNDRY_API_KEY`, `AZURE_FOUNDRY_ENDPOINT`, `AZURE_OPENAI_API_KEY`, `AZURE_OPENAI_ENDPOINT`,
`OPENAI_API_KEY`, `OPENAI_BASE_URL`, `DEEPSEEK_*`, and so on, written for goose, qwen, dsh, cline and
non-resource-keyed pi) must stop overriding the value `bin/agent-project` already put in the launch
environment for the lane's bound provider.

Today: `bin/agent-project` builds `env = { ...process.env, ...providerEnvAdd }` (line ~174) with the
bound provider's real key and endpoint, then `agent-dispatch` sources `env.sh` (line ~28), whose plain
`export NAME="value"` replaces it. With two providers of one kind the last line wins, so an agent bound
to provider A can run with provider B's key or endpoint (observed: goose sent the malky key to the
fender endpoint).

Fix: write those lines as defaults, `export NAME="${NAME-value}"`, exactly the way the `*_FLAGS` lines
already work (comment block in `envFileContent`, `src/strategy.mjs` around line 385, T31, 2026-11-28).
A name that is unique to one provider keeps the plain form.

Files:
- src/provider-registry.mjs
- src/strategy.mjs
- src/provider-apply.mjs
- test/provider-registry.test.mjs
- test/env-preserve.test.mjs
- test/provider-apply.test.mjs

## Classification and review
- Required capabilities, tools, permissions and environment: node, bash (to prove the shell quoting), core
- Skills to load: none
- Complexity and ambiguity: moderate
- Incorrect-result impact: high (env.sh is sourced by the dispatcher for every worker; a wrong line breaks or mis-keys every agent)
- Review depth: line by line by the orchestrator plus an independent reviewer
- Independent reviewer: separate session, any assigned review lane except the implementer
- Base: main
- Head or immutable artifact: fill at review handoff

## Scope
- In scope:
  - `src/provider-registry.mjs`: `envLine` (line ~484) gets an option, for example `{ asDefault: true }`,
    that renders `export NAME="${NAME-<escaped value>}"`.
    - The key value stays the vault reference: `${NAME-$(cat "<keyFile>" 2>/dev/null)}`.
    - The value is escaped as today (`\`, `"`, `` ` `` and `$` outside a command substitution that the
      function itself wrote) and `}` is written as `\}`, because a bare `}` ends the `${NAME-...}`
      default early. Prove this with a test that sources the produced line in `bash -c` with the name
      unset and then set, and prints the result.
  - `providerEnvExportInfo` (line ~542): render every provider export as a default, except a name that
    is unique to one provider, which stays plain:
    - a name starting `A2M_` (T1 per-id names), or
    - the per-resource pi key name from `piAzureKeyEnvName(provider)` for a pi binding.
    Keep `lines`, `owned`, `defaultOnly`, `retired`, `skipped` semantics unchanged; `owned` still
    lists every rendered name so stale preserved lines are still replaced. The `seen` dedupe still
    drops an identical line; a name rendered twice with different values keeps both lines, and with
    the default form the first one wins: say so in a code comment.
  - `src/strategy.mjs`: `envFileContent` only if something there breaks (it already treats the
    provider lines as opaque); do not change the flags block. The `hasProviderOpenRouter` test
    (`/^export OPENROUTER_API_KEY=/`) must keep matching the default form.
  - `src/provider-apply.mjs`: `maskSharedAzureKey` (line ~30) already matches
    `export AZURE_OPENAI_API_KEY=` followed by anything; confirm the default form is still masked in
    the preview and that the real write payload is unchanged (WeakMap `envWrites`); change code only
    if a test proves it does not.
  - Tests: provider lines for goose, qwen, dsh, cline and non-resource pi render in the default form;
    `A2M_*` and per-resource pi names stay plain; the bash proof above; a second provider of the same
    kind bound to another agent no longer wins over the launch value (simulate: `A=launch bash -c
    '. file; echo $A'`); a rewrite of an env.sh that holds the old plain lines replaces them (they are
    `owned`); operator lines and `retired` handling are unchanged; update existing assertions that
    expect `export NAME="value"` for a shared name, changing only those.
- Out of scope - do NOT touch:
  - `bin/agent-project`, `src/provider-adapters.mjs`, `src/provider-kinds.mjs` (T1, merged), goose
    `config.yaml` endpoint handling (T3), `public/`, `README.md`
  - any live file (`~/.config/agent2mind/env.sh`, `~/.config/goose/config.yaml`, vault); tests use
    temp dirs only. A real key value must never appear in a test, log or diff.

## Acceptance criteria
- [ ] `export NAME="${NAME-value}"` for every shared provider name; plain `export` for `A2M_*` and per-resource pi names
- [ ] Sourcing a generated line in bash with the name already set keeps the set value; with it unset, uses the rendered value (including the `$(cat ...)` form and a value containing `}`)
- [ ] The preview still masks the shared Azure key line and the written file content is unchanged by the masking
- [ ] A previous env.sh with the old plain lines is rewritten to the new form with no duplicate lines, and operator lines survive
- [ ] `hasProviderOpenRouter` still detects a provider-written OpenRouter key line
- [ ] Only shared-name assertions changed in existing tests; no test deleted or skipped

## How to verify
```bash
node --test test/provider-registry.test.mjs test/env-preserve.test.mjs test/provider-apply.test.mjs test/strategy.test.mjs test/codex-config.test.mjs test/providers-six.test.mjs
node --check src/provider-registry.mjs src/strategy.mjs src/provider-apply.mjs
npm test
```

## Review evidence
- Actual test results: fill at handoff
- Dependencies, assumptions and known limitations:
  - T1 merged: `A2M_<ID>_API_KEY` names exist for codex and opencode Azure bindings.
  - A shell that already exports a shared name keeps its own value over the file default, the same
    as `*_FLAGS`. The 7317 service environment sets only `A2M_GATE_CARGO_MAX_GB` and `A2M_TOKEN`
    (checked 2026-12-17), so dispatched runs are not affected.
  - The new form takes effect on the next Apply.
- Reviewers inspect the diff and surrounding context directly; report blocking findings, nonblocking suggestions, checks performed, and unverified areas. Do not modify implementation files.
- Every review also writes the structured verdict file `tasks/reviews/<name>.verdict.json`.

## Recovery
- Budget: project default from docs/agents/fleet.json policy.recovery
- Unknown cause with no commits: reassign (project default)
