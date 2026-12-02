# Independent review: dsh-base-url-default-fix3 (DSH1b fix round 3)

- Reviewer: `codebuddy/hy3`
- Task: `dsh-base-url-default-fix3`
- Base: `711815676bf369d7b069b1e2f5fe085f8d57a7b5` (7118156)
- Head: `1ba66a0f312192e1fac409625dec0041ca4a00ee` (1ba66a0)
- Scope: exactly `git diff 7118156 1ba66a0` — 4 files, +146/-26, `git diff --check` clean. No
  implementation or test file was changed; no push, merge, rebase or branch switch.
- Verdict: **accept** — no blocking finding, one note.

## What the diff does

`providerEnvExportInfo` (`src/provider-registry.mjs:521`) is restructured so each binding builds its
lines, owned names and `defaultOnly` entries in locals (`bLines` / `bOwned` / `bDefault`) and commits
them only after both the configured render and the placeholder probe succeed (`:538-560`). Two
consequences are intentional: (1) a name is owned only when `envLine` actually returned a line
(`:542-544`), so a CR/LF injection value owns nothing and its operator line is preserved; (2) a
throw in either render contributes nothing at all (`:561`), instead of the base behavior of keeping
the configured lines while losing only `defaultOnly`.

`envFileContent` (`src/strategy.mjs:346-350`) switches `defaultOnly.has(name)` to
`const def = defaultOnly.get(name); if (def)`, and the registry only records a `defaultOnly` entry
when `kindDefaultEndpoint` is non-empty (`:550-551`), so a kind with no default (tencent) can no
longer compare an empty default equal to a preserved empty line and drop it.

Tests add the dsh query-string override case plus the three regression cases required by the brief.

## Acceptance criteria check

1. **CR/LF `providerModels`, goose → azure-foundry.** `providerEnv` writes `AZURE_FOUNDRY_MODEL` with
   the injected value; `envLine` (`:478-489`) rejects `[\r\n]`, so `bOwned` never gets the name. It is
   therefore absent from `managed` in `envFileContent`, and the preserved
   `export AZURE_FOUNDRY_MODEL="operator-model"` survives. The injected text never reaches `lines`.
   New test `test/provider-apply.test.mjs:352` passes on head, fails on base.
2. **Probe render throws.** The injected `probeEnv` throws after the configured render; because
   commit is deferred past the probe, the catch leaves `lines`, `owned` and `defaultOnly` untouched
   for that binding, while the following deepseek binding still commits its key line and owned name.
   New test `test/provider-apply.test.mjs:383` passes on head, fails on base.
3. **No-default kind, empty preserved line.** `kindDefaultEndpoint('tencent')` is `''`; the new
   `if (def)` guards prevent an empty-vs-empty `sameEndpoint` match, so
   `export CODEBUDDY_BASE_URL=` is preserved. New test `test/provider-apply.test.mjs:414` passes on
   head, fails on base.
4. **dsh query override.** `canonicalEndpoint` (`src/provider-kinds.mjs:307-316`) keeps the query
   (`https://api.deepseek.com/?x=1`), and `sameEndpoint` (`:416-423`) compares normalized `URL.href`
   whole, so it differs from the built-in default and `DEEPSEEK_BASE_URL` is exported unchanged.
   Added to `test/provider-adapters.test.mjs:87`; this behavior already held on base (regression
   coverage, not a bug fix), consistent with the brief marking only the first three as "fails on base".

All earlier DSH1b tests remain green in the focused run.

## Checks performed

1. Read the full 4-file diff and the surrounding source: `envLine`, `providerEnvExportInfo`,
   `providerEnvExports` (`src/provider-registry.mjs:472-569`); `envFileContent`,
   `stripSurroundingQuotes` (`src/strategy.mjs:1-26,300-353`); `sameEndpoint`, `kindDefaultEndpoint`,
   `providerEnv` (`src/provider-adapters.mjs:408-482`); `canonicalEndpoint`, `providerEnvKey`,
   `providerEndpointKey`, `foundryGooseEndpoint` (`src/provider-kinds.mjs:307-381`).
2. `git cat-file -t` confirmed both SHAs are commits; worktree is clean at head.
3. `node --check` on all 4 changed files → all OK.
4. `git diff --check 7118156 1ba66a0` → clean.
5. Head-vs-base regression proof: extracted base with `git archive` into a temp dir, copied the two
   head test files over it, ran `node --test test/provider-adapters.test.mjs
   test/provider-apply.test.mjs` → **21 pass / 3 fail**; the three failures are exactly the new
   CR/LF, probe-throw and empty-default tests. The dsh query test passed on base as expected.
6. Focused verification from the brief: `node --test test/provider-adapters.test.mjs
   test/provider-apply.test.mjs test/provider-registry.test.mjs` → **59 pass / 0 fail**.
7. `npm test` → **1600 pass / 0 fail / 0 cancelled / 0 skipped / 0 todo**, exit 0.
8. Style/scope check: only the brief's 4 files changed; the new `probeEnv` option is threaded through
   `providerEnvExports` without changing any runtime call site; no new dependency, no key or secret
   touched, no network.

## Findings

### N1 — Deferred commit drops a failing binding's otherwise valid configured exports (note)

`src/provider-registry.mjs:538-560` now withholds a binding's key/endpoint/model lines and owned names
whenever the placeholder probe throws, where base had already committed them before the probe. This
is exactly the behavior the brief asks for and is safe in the conservative direction (operator lines
are preserved, no unescaped injection), and no current adapter throws on the placeholder URL — but
the `catch {}` at `:561` is silent, so a future adapter that rejects the synthetic `.invalid`
endpoint would silently lose that binding's freshly rendered exports from `env.sh` on every rewrite
rather than keep the configured render. Worth being aware of if a probe failure is ever observed in
the field; not a defect against the stated requirements, so note only.

## Unverified areas

- No live provider key, endpoint request, dashboard or Apply/verify run: correctness was established
  by source tracing and the unit suites, not against a real Azure Foundry / DeepSeek / Tencent account.
- The `probeEnv` injection is exercised only by the new stub test; no production adapter was checked
  for the hypothetical "throws only for the placeholder endpoint" case (no such adapter was found in
  `src/provider-adapters.mjs`).
- Whether the operator's real `env.sh` contained any of the preserved-line shapes beyond the three
  synthetic fixtures was not inspected; no production state file was read or modified.
- No browser/UI verification; env.sh rendering was checked only through `envFileContent` output.
