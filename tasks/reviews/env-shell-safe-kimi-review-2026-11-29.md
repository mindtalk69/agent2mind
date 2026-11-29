# Independent review: env-shell-safe

**Verdict: REJECT**

- Base: `a27f11c`
- Head: `408318a`
- Brief: `tasks/claude-env-shell-safe.md` (read from `main`)
- Diff scope: `src/strategy.mjs` and `test/env-default-flags.test.mjs` only; 42 insertions, 3 deletions.

The new guard protects the primary composed `*_FLAGS` export, and its tests pass. It does not close the same injection class in two other paths that feed shell-sourced files.

## Findings

### B1 — blocking: unvalidated `modelFlag` / `effort` reach Muse's sourced login files

**Locations:** `src/strategy.mjs:167-168`, `src/strategy.mjs:215-218`, `src/strategy.mjs:345-350`, `src/strategy.mjs:609`

`validateStrategy` checks `model`, `baseFlags`, and `extraFlags`, but not `modelFlag` or `effort`, although `compose` includes both. `envFileContent` happens to omit the resulting unsafe composed value, but `buildPlan` independently sends `compose(a)` for Muse through `queueDot` / `replaceOrAppend`, which interpolates it inside double quotes in both `.profile` and `.bashrc`.

Concrete normal-save scenario:

```js
{
  id: 'muse', enabled: true, model: 'safe',
  modelFlag: '--model $(printf MUSE_EXECUTED)',
  effort: '', baseFlags: '', extraFlags: '', providerModels: {}
}
```

An in-memory probe returned `validateStrategy(...) => []`. `buildPlan` produced this dotfile line:

```sh
export MUSE_FLAGS="--model $(printf MUSE_EXECUTED) safe"
```

Sourcing the generated content with `bash -c` set `MUSE_FLAGS` to `--model MUSE_EXECUTED safe`, proving command substitution ran. An unsafe `effort` also passes validation and is appended for Muse. In addition, a hand-edited unsafe `model` / `baseFlags` / `extraFlags` reaches this dotfile sink even though the new `env.sh` fallback omits its line. Validation must cover every composed field, and sourced dotfile writes need the same fail-closed treatment plus regression tests.

### B2 — blocking: provider catalog deployments are emitted as live command substitutions

**Locations:** `src/provider-registry.mjs:205-218`, `src/provider-registry.mjs:468-475`, `src/provider-registry.mjs:495-499`, `src/provider-adapters.mjs:403-404`, `src/strategy.mjs:320-330`

`modelRows` constrains a model `id` but copies `deployment` without validating it. For Azure OpenAI, `providerEnv` exports that registry deployment. `envLine` treats **every** value beginning with `$(` as a deliberate vault reference, so it does not escape a catalog value in that form. `envFileContent` then appends provider exports without applying `shellUnsafe`; validating the strategy cannot protect a value held in the provider registry.

Concrete scenario: bind Codex to an Azure OpenAI provider whose catalog contains:

```js
{ id: 'catalog-safe', deployment: '$(printf PROVIDER_EXECUTED)' }
```

with a safe `providerModels['azure-test'] = 'safe'`. `normalizeProvider` accepted the row and `validateStrategy` returned `[]`, while `envFileContent` emitted:

```sh
export AZURE_OPENAI_DEPLOYMENT_NAME="$(printf PROVIDER_EXECUTED)"
```

Sourcing that generated content set the variable to `PROVIDER_EXECUTED`, confirming execution. Provider/catalog values need validation at their trust boundary, the `$(` exception must be limited to generated vault references rather than inferred from the value, and the final `env.sh` writer should fail closed on unsafe provider exports.

### N1 — note: an unquoted `}` corrupts the default flag value

**Location:** `src/strategy.mjs:318`

This is a correctness issue, not a shell-execution bypass. With `baseFlags: '--format }'`, validation passes and the generated default is:

```sh
export CODEX_FLAGS="${CODEX_FLAGS---format } --model safe}"
```

With `CODEX_FLAGS` initially unset, Bash produced `--format  --model safe}`: the first `}` closes the parameter expansion and the final one becomes literal. Single quotes and the other tested punctuation remained literal; an unquoted `}` is the exception because the value is embedded inside `${VAR-default}`. This behavior predates the security guard and is nonblocking for this brief.

## Checks performed

- Read the brief from `main`, inspected the complete `a27f11c..408318a` diff and surrounding strategy, provider, dispatch, and test code.
- `git diff --check a27f11c 408318a` — passed.
- `node --check src/strategy.mjs` — passed.
- `node --test test/env-default-flags.test.mjs` — **4/4 passed**, 0 failed/skipped.
- `npm test` — **1437/1437 passed**, 0 failed/cancelled/skipped/todo (51.2 s).
- Validated the base-revision `data/strategy.json` shape (15 agents, 17 projects) with the new validator: no errors, so the committed operator values do not immediately break a later save. The shape also confirms that `modelFlag`, `effort`, and per-project lane overrides exist but are outside the new validation loops.
- Executed the B1 and B2 scenarios entirely in memory; sourced only generated strings with `bash -c`, with no marker files or configuration writes.
- Verified in a clean shell environment that single quotes, `;`, `&&`, `|`, redirection characters, parentheses, `!`, `#`, `~`, glob characters, and brackets round-trip literally inside the generated double quotes.
- Traced project lane overrides through `fleetJson` to `fleet.json` and `bin/agent-project`; they are passed as process environment values, not interpolated into `env.sh` by this branch. Reviewed the Codex/Goose legacy config writers and provider dotfile exports as surrounding sinks.

## Areas not verified

- No real Apply, no writes to the live `env.sh`, `.profile`, `.bashrc`, Codex, or Goose files, and no live dispatch; the review was read-only apart from the two requested reports.
- No external provider/catalog requests and no servers on 7317/7417. The catalog scenario used an in-memory provider registry.
- Runtime behavior of malformed hand-edited models inside Codex/Goose configuration was not executed; those writers were inspected only for data flow.
