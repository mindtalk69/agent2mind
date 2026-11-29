# Independent review: env-shell-safe r3

**Verdict: REJECT**

- Base: `a27f11cb6ba3c9177047107123254141c704e2f2`
- Head: `edb1bb3f16078a250dd35a8496a2c2e32dc12922`
- Brief: `main:tasks/claude-env-shell-safe.md`
- Diff: 3 commits, 4 files, 104 insertions and 9 deletions.

## Spec

### B1 (blocking) — A non-credential value is trusted when it equals the vault reference

`src/provider-registry.mjs:474` decides that a value is a deliberate key reference solely by comparing its text with `$(cat "${keyFile}" 2>/dev/null)`. `providerEnvExports` passes the same `keyFile` while serializing every provider environment entry (`src/provider-registry.mjs:493-500`), not just credential entries.

This is reachable with an ordinarily validated provider. `modelRows` validates the model id but places no shell-character restriction on `deployment` (`src/provider-registry.mjs:205-218`), and the Azure OpenAI adapter emits that deployment as `AZURE_OPENAI_DEPLOYMENT_NAME` (`src/provider-adapters.mjs:403-404`). If the deployment equals the exact vault reference, `envLine` emits it unescaped even though it is not the API-key entry.

Concrete reproduction performed in a temporary directory:

1. Normalize and save an Azure OpenAI provider whose model id is `m1` and whose deployment is exactly `$(cat "<stateDir>/providers/azure-openai.key" 2>/dev/null)`.
2. Bind Goose to provider model `m1`; this strategy value itself passes the new strategy guard.
3. Generate provider exports and source them with Bash.

The generated line was:

```sh
export AZURE_OPENAI_DEPLOYMENT_NAME="$(cat "/tmp/.../state/providers/azure-openai.key" 2>/dev/null)"
```

Sourcing returned status 0 and set `AZURE_OPENAI_DEPLOYMENT_NAME` to `review-vault-secret`, the temporary vault file's contents. Thus a catalog value still causes shell command substitution and can disclose the credential through a non-credential variable and its downstream uses. The same provider exports are also copied into `~/.profile` and `~/.bashrc` by `src/strategy.mjs:650-658`.

The exact comparison fixes the previous arbitrary `$(` prefix case, but the exemption must be limited to entries known to be credentials, not any matching text. Add a regression case where a deployment or model exactly equals the current vault reference.

## Standards

### N1 (should-fix) — New operator-visible rejection and omission behavior is undocumented

`src/strategy.mjs:150-179` now rejects additional characters and fields, `src/strategy.mjs:317-320` omits unsafe exports, and `src/strategy.mjs:610-614` skips unsafe Muse login-file writes. The diff does not update `README.md`, `GUIDE.md`, or `docs/HANDOFF.md`, despite root `AGENTS.md` requiring those updates for behavior changes. An operator whose export disappears or whose save is rejected for `}` has no updated operator documentation explaining the new rule. This is nonblocking for the security verdict.

The implementation is otherwise bounded and consistent with karpathy-guidelines rule 10: no unrelated refactor, speculative feature, or scope expansion was found.

## Previous findings rechecked

- Codebuddy r1 B1 / kimi r1 B1 (Muse flags in login files): newly generated unsafe `MUSE_FLAGS` writes are skipped at `src/strategy.mjs:610-614`; the regression test passes.
- Codebuddy r1 B2 (`effort` and `modelFlag`): both are included in validation at `src/strategy.mjs:168-171`; the regression test passes.
- Kimi r1 B2 (any `$(` prefix trusted): ordinary values such as `$(touch ...)` are now escaped and the new provider regression test passes. The exact-reference collision remains as B1 above.
- Kimi r1 N1 (closing brace): `}` is included in `SHELL_UNSAFE` at `src/strategy.mjs:153` and rejected; the regression test passes.
- Safe agent exports, provider endpoint/model escaping, and the intended credential references remain covered by passing tests. No additional dynamic `eval` sink was found in the reviewed generation paths.

## Checks performed

- `node --check src/strategy.mjs` — passed.
- `node --check src/provider-registry.mjs` — passed (supplemental).
- `node --test test/env-default-flags.test.mjs` — **6 tests, 6 passed, 0 failed**.
- `node --test test/env-default-flags.test.mjs test/provider-registry.test.mjs` — **39 tests, 39 passed, 0 failed**.
- `npm test` — **1440 tests, 1440 passed, 0 failed, 0 skipped**; 1437 top-level subtests.
- Direct exact-vault-reference reproduction — bypass confirmed; sourcing read the temporary credential into the deployment variable.
- `package.json` has no lint script, so no separate linter was available.
- No server was started and no external network was used.

## Areas not verified

- No real Apply, dispatcher run, dashboard interaction, or modification of real `env.sh`, `~/.profile`, or `~/.bashrc`; only generated text and temporary files were exercised.
- Existing legacy unsafe exports already present in operator files were not inspected. The new Muse guard prevents new writes but its behavior does not establish cleanup of an older unsafe line.
- The exact-reference reproduction demonstrates fixed-command execution and credential substitution/disclosure; arbitrary attacker-selected command execution through that exact string was not claimed or tested.
