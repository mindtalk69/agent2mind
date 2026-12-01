# Independent review: dsh-provider-binding (DSH1)

- Reviewer: `codebuddy/hy3`
- Base: `1cf1f9dbd5cb0794ca8274863a05ab43f3126349` (brief commit)
- Head: `92babc338fe7eb7bd749be8f300bcd964a72e4d3`
- Scope: exactly `git diff 1cf1f9dbd5cb0794ca8274863a05ab43f3126349 92babc338fe7eb7bd749be8f300bcd964a72e4d3` — 5 files:
  `src/provider-adapters.mjs`, `test/provider-adapters.test.mjs`, `test/provider-apply.test.mjs`,
  `test/providers-six.test.mjs` (the brief also names `src/provider-apply.mjs`, which the diff does not touch).
  Reviewed against `tasks/dsh-provider-binding.md`.
- Verdict: **accept**. No findings.

## Findings

**No findings.** No blocking, should-fix, or note findings were identified.

## Checks performed

1. Read the full diff plus brief commit metadata (`git diff` and `git show --stat`); read at head the complete
   `src/provider-adapters.mjs`, `src/provider-apply.mjs`, `src/provider-registry.mjs`, `src/provider-kinds.mjs`,
   `src/provider-vault.mjs`, relevant `src/strategy.mjs` (`:290-349`, `:640-668`), and `bin/agent-project`
   (`:100-199`) to trace both `providerEnv` consumers (env.sh generation and dispatch).
2. Adapter registration (`src/provider-adapters.mjs:72-84`): `supports: ['native','deepseek']`,
   `experimental: []`, env-only `writes`/`note`, and `managed = false` via `:523-524`. `canBind` (`:103-122`)
   canonicalizes the kind before the `supports` check. Direct probe at head: `native` ok, `deepseek` ok,
   and `openrouter`/`azure-foundry`/`tencent`/`qwen` all refused with the existing message shape.
3. Env rendering (`src/provider-adapters.mjs:416-428`): the dsh branch emits `DEEPSEEK_API_KEY` from
   `providerEnvKey(provider)` (deepseek `envKey` at `src/provider-kinds.mjs:201`) and emits
   `DEEPSEEK_BASE_URL` from `providerEndpointKey(provider)` only when `endpoint`/`baseUrl` is set.
   Direct probe over `""`, `https://api.deepseek.com`, `https://api.deepseek.com/v1`, and a gateway URL
   confirmed the endpoint line appears only when set; the empty case is exactly the key line.
4. Vault reference / secret safety: `providerEnvExports` (`src/provider-registry.mjs:493-520`) passes a fresh
   `a2m-key-<uuid>` marker as `keyFile`; `envLine` (`:478-489`) substitutes the real `keyRef` only for that
   exact marker and escapes all other catalog values. The dsh branch produces the marker form on the key
   position only. End-to-end probe through `envFileContent` (temp state dir, sentinel key):
   `env.sh` contained `export DEEPSEEK_API_KEY="$(cat ".../providers/ds.key" 2>/dev/null)"`, no
   `DEEPSEEK_BASE_URL` with an empty endpoint, and the sentinel was absent from the text.
   `plan()` (`src/provider-apply.mjs:28-66`) never calls `providerEnv`; the dsh binding produces zero file
   changes and an `app-managed` skip reason that survives JSON serialization.
5. Dispatch path (`bin/agent-project:118-143`): a bound deepseek provider passes `canBind`, and
   `providerEnv(..., { agentId: 'dsh', keyValue })` yields `DEEPSEEK_API_KEY` in the dispatcher environment;
   dry-run masks `KEY` names. No dsh file config is written, consistent with the env-only adapter.
6. Test changes: `test/provider-adapters.test.mjs:43-81` covers canBind matrix, env key/endpoint forms, and
   unmanaged render; `test/provider-apply.test.mjs:84-119` covers plan skip plus vault-referencing env.sh
   with sentinel-leak assertions for both endpoint-present and endpoint-absent cases.
   `test/providers-six.test.mjs:202-213` updates the `allowed` set to `dsh/deepseek`; `SIX` includes
   `deepseek` (`:12`), so the new allowance is exercised, and it does not weaken the guard for other pairs.
7. Verification commands:
   - `node --check` on `src/provider-adapters.mjs`, `src/provider-apply.mjs`,
     `test/provider-adapters.test.mjs`, `test/provider-apply.test.mjs`,
     `test/providers-six.test.mjs` — all passed.
   - `node --test test/provider-adapters.test.mjs test/provider-apply.test.mjs test/providers-six.test.mjs`
     — 28 tests, 0 fail.
   - `npm test` — 1589 pass, 0 fail, 0 skip (exit 0).

## Unverified areas

- No real `dsh --profile headless` dispatch was run and no real vault key file was read or modified
  (task constraints). The claim that dsh reads `DEEPSEEK_API_KEY` from the environment, and that
  `DEEPSEEK_BASE_URL` acts as an endpoint override, comes from the brief and the diff comments; it was
  checked only against the local code paths, not against a live dsh binary.
- The bound model is recorded in strategy/flags but dsh has no `--model` flag and the adapter writes no
  config; whether a bound model actually changes dsh's inference model was not exercised. This is pre-existing
  dsh behavior and outside the brief's credential scope.
- No live dashboard/server or Apply run; `providerState` binding rows and dotfile write propagation
  (`src/strategy.mjs:655-664`) were checked by source reading only.
- No network calls; no key validation/probe behavior was exercised live.
