# Independent review B — DSH1b fix round 3 (r4)

- **Verdict: accept**
- **Branch:** `agent/opencode/dsh-base-url-default-fix3-rb5d9cbbd50f3f870`
- **Base:** `7118156`
- **Head:** `1ba66a0`
- **Reviewer:** `kimi/k3.1-pro`
- **Brief:** `tasks/dsh-base-url-default-fix3.md` (with `-fix2.md` and `-fix2b.md`)
- **Impact:** high — provider secrets and operator-owned env.sh configuration

I inspected the exact base/head diff and surrounding adapter, registry, strategy, provider-kind, plan, and test code. I completed my independent code review and adverse scenarios before reading the three earlier-review reports. I did not read the other r4 review.

## Standards

The four changed files are exactly those allowed by the fix3 brief. The change is surgical: ownership moves after `envLine` succeeds, binding-local results merge after the probe, and empty defaults are excluded. There is no new dependency or unrelated refactor, matching karpathy-guidelines. `git diff --check 7118156 1ba66a0` passed. `package.json` has no lint script.

## Findings

None. I found no blocking, should-fix, or note finding in this revision.

## Lead questions

### 1. Preserved-line removal invariant

The invariant holds in the paths inspected and exercised. `src/provider-registry.mjs:540-545` adds a name to binding-local `bOwned` only after `envLine` returns a line. `src/strategy.mjs:337-350` then drops a preserved line only for a globally owned/written name or a non-empty matching `defaultOnly` endpoint.

- **Rejected CR/LF value:** goose→azure-foundry with a newline in `providerModels` emits no `AZURE_FOUNDRY_MODEL` line and does not own that name, so `export AZURE_FOUNDRY_MODEL="operator-model"` survives and injected text is absent (`test/provider-apply.test.mjs:353`).
- **Two bindings sharing a name:** if one value is rejected and another binding successfully writes the name, the operator line is removed only because the valid replacement exists. If no binding writes it, ownership is absent and the line survives. Exact-duplicate lines still confer ownership, as required.
- **Primary/fallback bindings:** both are iterated at `src/provider-registry.mjs:528-529`. A fallback-only Qwen/SumoPod scenario rendered `OPENAI_*` replacements while preserving operator `SUMOPOD_*` and unrelated `DEEPSEEK_*` lines. A rejected primary plus a valid Foundry fallback retained only the fallback's valid model replacement.
- **Tencent/codebuddy without an endpoint:** only the key is owned; custom and empty `CODEBUDDY_BASE_URL` lines survive (`test/provider-apply.test.mjs:257,413`).
- **azure-cli:** no key marker or key line is generated, so the operator's `AZURE_OPENAI_API_KEY` survives while the written endpoint is regenerated (`test/provider-apply.test.mjs:203`).
- **Qwen `SUMOPOD_*`:** the adapter writes only `OPENAI_*`; kind-specific and unrelated operator lines survive (`test/provider-apply.test.mjs:177`, plus direct scenarios).

I found no binding/env.sh combination in scope that drops an operator line with neither a replacement nor the permitted stale-default reason.

### 2. Per-binding commit and `probeEnv`

`src/provider-registry.mjs:537-560` keeps `bLines`, `bOwned`, and `bDefault` local through configured rendering, line conversion, and the complete placeholder probe. Only then does it merge all three into the result. A configured-render or probe throw reaches the per-binding catch with no result arrays or sets mutated, and the next binding still renders.

The new test at `test/provider-apply.test.mjs:384` uses a valid Azure binding whose configured render succeeds and whose injected probe throws. It confirms that the binding contributes no lines or owned names while the following dsh binding still renders and owns its key.

`probeEnv` defaults to the original `providerEnv` at `src/provider-registry.mjs:521`. A head-wide call-site search found the option supplied only by that test; production callers use the default. It therefore introduces no production behavior change beyond the requested failure atomicity.

### 3. Secrets and generated output

`envLine` recognizes only the exact random per-call key-marker expression and rewrites it to the real vault reference (`src/provider-registry.mjs:478-488`). The placeholder endpoint is used only to inspect probe result keys (`:546-552`); neither its URL nor its values are appended to `lines`.

Direct env.sh and `buildPlan` checks contained neither `a2m-owned-names-probe.invalid` nor `a2m-key-`. Head and merged full-test logs also contained neither marker nor sentinel key material. The function has no logging path, and its catch is empty. The key line remains `export <KEY>="$(cat \"<keyFile>\" 2>/dev/null)"`; no secret value appeared in rendered or planned text.

### 4. New tests against 7118156

I overlaid head's `test/provider-apply.test.mjs` on an isolated archive of base `7118156` and ran only the three new Apply tests. Result: **3 tests, 0 pass, 3 fail**, each for the intended reason:

1. The CR/LF test fails because `AZURE_FOUNDRY_MODEL="operator-model"` is deleted.
2. The probe-failure test fails because Azure endpoint/key lines remain in `info.lines` after the injected probe throw.
3. The empty-default test fails because `export CODEBUDDY_BASE_URL=` is deleted.

These are assertion failures on the fixed behaviors, not import errors or unrelated failures. The new query-endpoint adapter assertion is coverage for behavior already present in 7118156, not one of the three tests required to fail there.

## Earlier-review disposition

- **kimi r3 B1 — resolved.** Ownership now follows successful `envLine` output; the rejected CR/LF model regression test passes on head and fails for the stated reason on 7118156.
- **kimi r3 Q2 / codebuddy unverified probe failure — resolved.** All binding state is committed after the probe; the new valid-binding probe-failure test proves no partial contribution and continued rendering.
- **muse r3 N1 — resolved.** Empty defaults are excluded both when building `defaultOnly` (`src/provider-registry.mjs:550-551`) and when consuming it (`src/strategy.mjs:346-350`); the empty Tencent line survives.
- **codebuddy r3 N1 — resolved.** `test/provider-adapters.test.mjs:87-98` now asserts directly that dsh `providerEnv` exports `https://api.deepseek.com/?x=1` unchanged.
- **codebuddy r3 N2 — addressed.** The new probe-failure case starts with a valid binding and a successful configured render rather than only an unknown-kind failure.
- **codebuddy r3 N3 — checked, intentionally unchanged.** Commented or unusually quoted stale defaults still survive. That is safe preservation, not deletion without replacement, and changing it would exceed this round's no-other-behavior-change constraint.

## Checks performed

- `git diff --check 7118156 1ba66a0`: passed.
- `node --check` on all four changed source/test files at head: passed.
- Brief focused command at exact head: **59 tests, 59 pass, 0 fail, 0 skipped, 0 cancelled**.
- `npm test` at exact head: **1600 tests, 1600 pass, 0 fail, 0 skipped, 0 cancelled**.
- Merged-equivalent tree using current main `13d10e35` plus the branch's five files: **1623 tests, 1623 pass, 0 fail, 0 skipped, 0 cancelled**. Main and the branch change disjoint paths, so the archive overlay is the resulting tree; no branch was merged, switched, or modified.
- Base regression run described above: **3/3 new Apply tests failed for the right reasons**.
- Additional temporary-directory scenarios covered rejected values, shared names, primary/fallback combinations, Tencent empty/custom endpoints, azure-cli, Qwen aliases, probe atomicity, plan output, and marker absence: all passed.
- Earlier-review reports were read only after the independent review and scenarios were complete.

## Unverified

- I did not independently run `gate-push`; the lead's **accept** is reported context, not claimed as my result.
- No live Apply, real DSH/CodeBuddy request, external network access, or server on 7317/7417 was used.
- No real `~/.config/agent2mind/`, provider registry, env.sh, vault, or `~/.dsh/` state was read. All direct scenarios used temporary directories and non-secret sentinels.
- The Settings browser round trip was not exercised; this review covers stored records, rendering, planning, and tests.
