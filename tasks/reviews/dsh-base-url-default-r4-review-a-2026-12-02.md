# Independent review A — DSH1b fix round 3 (r4)

Verdict: **accept**.

Reviewer: grok/grok-4.7. Task: `dsh-base-url-default-r4`. Base `7118156`, head `1ba66a0` (`agent/opencode/dsh-base-url-default-fix3-rb5d9cbbd50f3f870`). Diff is the four brief files only: `src/provider-registry.mjs`, `src/strategy.mjs`, `test/provider-apply.test.mjs`, `test/provider-adapters.test.mjs` (+146 / −26). No blocking finding.

The invariant holds on this head: Apply drops a preserved `export` line only when this render wrote that name, or when the line is a stale kind-default endpoint whose default is non-empty. A binding's lines, owned names, and `defaultOnly` entries are local until both the configured render and the placeholder probe return.

## Lead questions

### 1. Operator lines are dropped only with a replacement, or as a non-empty stale default

`envLine` (`src/provider-registry.mjs:483`) still returns null for a CR/LF value. The name is added to the binding's owned set only after that call returns a line (`:540-544`). A rejected value is therefore absent from `owned` and from `lines`.

Reproduced in a temp `AGENT2MIND_STATE` (sentinel keys, no real vault):

- goose → azure-foundry, `providerModels` value `ok\nexport INJECTED=1`, preserved `export AZURE_FOUNDRY_MODEL="operator-model"`. The operator line and `FOO` survive. `AZURE_FOUNDRY_MODEL` is not owned. Endpoint, API version, and the `$(cat …)` key line are rewritten. `INJECTED` is absent.
- Two azure-foundry bindings, both models CR/LF. The operator model line survives and no injected text is written.
- Same pair, one model valid (`good-model`). The render writes `export AZURE_FOUNDRY_MODEL="good-model"` and the operator line is removed because a replacement exists.
- goose primary azure-foundry with a CR/LF model, fallback deepseek. The operator `AZURE_FOUNDRY_MODEL` line survives. The fallback still writes `DEEPSEEK_API_KEY` and, through the general adapter path, `DEEPSEEK_BASE_URL` (sumopod-style kinds with `baseUrl` export that URL). That is a written replacement for `DEEPSEEK_BASE_URL`, not a silent drop. An unrelated `FALLBACK_ONLY` line survives.
- codebuddy → tencent, endpoint empty. `kindDefaultEndpoint('tencent')` is `''`. `defaultOnly` is empty. Preserved `export CODEBUDDY_BASE_URL=`, `export CODEBUDDY_BASE_URL=""`, and `export CODEBUDDY_BASE_URL="https://operator.example/v1"` all survive. `CODEBUDDY_API_KEY` is rewritten as `$(cat …)`.
- codex → azure-openai with `auth.mode` `azure-cli`. `AZURE_OPENAI_API_KEY="operator-key"` survives and is not owned. No `$(cat` key line is emitted. `AZURE_OPENAI_ENDPOINT` and `AZURE_OPENAI_DEPLOYMENT_NAME` are written.
- qwen → sumopod, including a fallback that is the same provider. `SUMOPOD_BASE_URL` and `SUMOPOD_API_KEY` survive and are not owned. `OPENAI_BASE_URL`, `OPENAI_API_KEY`, and `OPENAI_MODEL` are written, so an operator `OPENAI_BASE_URL` is replaced by the qwen line. A CR/LF qwen model leaves `export OPENAI_MODEL="operator-model"` in place and still leaves `SUMOPOD_API_KEY` in place.

`providerEnv` does not throw on the placeholder endpoint for any kind in `PROVIDER_KINDS`, crossed with goose, qwen, dsh, pi, codebuddy, cline, opencode, and codex. The success path therefore still probes.

### 2. A binding commits only after render and probe both return

`providerEnvExportInfo` (`src/provider-registry.mjs:521`) keeps `bLines`, `bOwned`, and `bDefault` local. They merge into the result at `:554-560`, after `probeEnv` returns. A throw from the configured `providerEnv` or from the probe hits `catch` at `:561` with nothing merged. `seen` is updated only in that commit.

The new `probeEnv` argument defaults to `providerEnv`. Production callers do not pass it: `envFileContent` calls `providerEnvExportInfo(s)` (`src/strategy.mjs:331`), `provider env` calls `providerEnvExports(getStrategy())` (`src/cli.mjs:1075`), and `buildPlan` calls `providerEnvExports({ agents: [a] })` (`src/strategy.mjs:702`). On a successful probe the exported lines are still the configured render, so the option does not change those calls.

A stub that throws for azure-foundry and delegates every other kind to `providerEnv` leaves the azure binding with no lines, no owned names, and no `defaultOnly` entry. The next binding, and a deepseek fallback of a throwing primary, still render and still own their key name.

`envFileContent` copies `lines`, `owned`, and `defaultOnly` only after `providerEnvExportInfo` returns (`src/strategy.mjs:330-335`).

### 3. Probe URL and key marker stay out of the rendered text

The probe object is used only for `Object.keys`. Its URL is not passed to `envLine`. The key marker is the `keyFile` argument to `providerEnv`; `envLine` (`:484-485`) rewrites an exact `$(cat "<marker>" …)` value to `$(cat "<keyFile>" …)` before the line can be committed.

A mixed strategy (foundry, dsh, codebuddy, qwen/sumopod, pi on the same foundry provider) produced env.sh text, export lines, and `defaultOnly` values with no `a2m-owned-names-probe` and no `a2m-key-`. Sentinel key bytes were absent. Key lines stayed in the `$(cat ` form. The two new test files do not contain either marker. `defaultOnly` for that mix is only `DEEPSEEK_BASE_URL=https://api.deepseek.com`.

### 4. The new tests fail on `7118156` for the behavior they name

Head `test/provider-apply.test.mjs` and `test/provider-adapters.test.mjs` copied onto `7118156` source: the three new apply tests fail; every other test in those two files passes, including the new query assertion.

- CR/LF model (`test/provider-apply.test.mjs:353`). Fails on `operator-model` is preserved. The base render writes the endpoint and the vault key line, keeps `FOO`, omits `INJECTED`, and deletes `AZURE_FOUNDRY_MODEL`. That is kimi B1: the name was owned and no model line was written.
- Empty `CODEBUDDY_BASE_URL` (`:413`). Fails on the empty line is preserved. The base render keeps the key line and `FOO` and drops `export CODEBUDDY_BASE_URL=`. `kindDefaultEndpoint` is `''`, and `sameEndpoint('', '')` is true, so the empty preserved value matched the empty "default".
- Probe throw (`:384`). The failing assert is "contributed no lines". On unmodified `7118156` the failure happens because `probeEnv` is not a parameter, so the stub is ignored and the azure binding renders in full (`AZURE_FOUNDRY_ENDPOINT` and `AZURE_FOUNDRY_API_KEY`). Forcing `providerEnv` on a temp copy of `7118156` to throw when `endpoint` contains `a2m-owned-names-probe` still returns those azure lines and still owns `AZURE_FOUNDRY_ENDPOINT`, `AZURE_FOUNDRY_API_KEY`, and `AZURE_FOUNDRY_MODEL`. The committed bug is real, and the new test's assert is the one that bug trips. The stock base run does not itself throw.
- Query export (`test/provider-adapters.test.mjs:91-98`). Passes on `7118156` and on `1ba66a0`. `providerEnv` already returned `DEEPSEEK_BASE_URL` for `https://api.deepseek.com/?x=1`. The new assert locks that. `providerEnvExports` on the head emits that same line and owns the name, and does not put it in `defaultOnly`.

## Previous findings

Read after the checks above, with `git show` of the review branches.

- kimi r3 B1 (reject, `agent/kimi/review-dsh-base-url-default-r3-a`): resolved. Ownership follows a returned `envLine`, covered by the CR/LF apply test.
- kimi r3 lead question 2 / codebuddy unverified probe-after-render: resolved. Lines and names stay local until the probe returns. On `7118156` a probe throw still left them committed.
- muse r3 N1 (accept, `agent/muse/review-dsh-base-url-default-r3-b`): resolved. Empty defaults are not recorded (`src/provider-registry.mjs:551`) and a falsy `defaultOnly` value is not compared (`src/strategy.mjs:346-350`). The empty CodeBuddy line survives.
- codebuddy N1 (accept, `agent/codebuddy/review-b029b3da212a11ec-codebuddy`): resolved by the `providerEnv` assert at `test/provider-adapters.test.mjs:91`.
- codebuddy N2 and N3 were notes on the previous revision. N2's gap (a throw before any name is produced) is now covered by the probe-throw test, which starts from a real azure-foundry render. N3 is unchanged: one pair of quotes, no trailing comment. Apply's own stale line has neither. Preserving an odd operator spelling is the direction that keeps the line. This brief did not ask to change that.

## Checks performed

- `git diff 7118156 1ba66a0` and the surrounding `providerEnv`, `kindDefaultEndpoint`, `envLine`, `envFileContent`, and `buildPlan` / `provider env` call sites at `1ba66a0`.
- `node --check` on `src/provider-registry.mjs` and `src/strategy.mjs` at `1ba66a0`.
- Focused command from the brief, on a temp `HOME` / `AGENT2MIND_STATE`: `node --test test/provider-adapters.test.mjs test/provider-apply.test.mjs test/provider-registry.test.mjs` → **59 tests, 59 pass, 0 fail, 0 skipped**.
- `npm test` on that same tree → **1600 tests, 1600 pass, 0 fail, 0 skipped, 0 cancelled** (46.8s).
- Head apply + adapter tests on `7118156` source → 24 tests, 21 pass, 3 fail, as above.
- Temp-dir scenarios for CR/LF, two bindings sharing a name, fallback, probe throw, tencent empty and custom URL, azure-cli, qwen `SUMOPOD_*`, and a mixed strategy. 48/48 checks passed.
- `providerEnv` throw sweep across kinds and agent ids on the placeholder URL: no throw.
- Karpathy check against the diff: the change is the local commit buffers, the empty-default guard, and the `probeEnv` default the stub test needs. Comments track that ownership rule. No new dependency and no file outside the brief.

## Unverified

- Lead's merged-with-current-main **1623/1623** run and the gate-push accept. Not re-run; this review does not merge.
- `buildPlan` / `cli plan` execution. Those read the account home. The lines they would queue are `envFileContent` and `providerEnvExports`, which were scanned in temp dirs.
- Shell-sourcing the rendered `env.sh`. Checks were textual.
- Live Apply, a real dsh or DeepSeek request, external network, and ports 7317/7417.
- `~/.config/agent2mind/` and `~/.dsh/` were not read.
