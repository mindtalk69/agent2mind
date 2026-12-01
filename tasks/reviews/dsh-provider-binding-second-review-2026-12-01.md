# Second review: DSH1 dsh provider binding

**Verdict: accept**

Branch `agent/opencode/dsh-provider-binding` (`92babc3`, base `1cf1f9d`). Reviewer `grok/grok-4.7`. No blocking findings.

The diff is four files, +109/−3: `src/provider-adapters.mjs`, `test/provider-adapters.test.mjs`, `test/provider-apply.test.mjs`, and `test/providers-six.test.mjs`. `src/provider-apply.mjs` is unchanged. `providerEnvExports` is already generic over `agentId` and the kind's `envKey` / `endpointKey`, so leaving the apply module alone matches the brief.

## Lead questions

### 1. Secrets

On the Apply path the dsh branch does not put a key value into `env.sh`, the provider plan, or the env body a strategy plan would write.

`providerEnvExports` (`src/provider-registry.mjs:503-509`) is the only production caller of `providerEnv`. It passes `keyFile` set to a random `a2m-key-<uuid>` marker and does not pass `keyValue`. The dsh branch (`src/provider-adapters.mjs:420-427`) then emits `$(cat "<marker>" 2>/dev/null)`. `envLine` (`src/provider-registry.mjs:484-485`) recognizes that exact string and rewrites it to:

```sh
export DEEPSEEK_API_KEY="$(cat "$HOME/.config/agent2mind/providers/<id>.key" 2>/dev/null)"
```

That is the same marker contract codebuddy uses on the generic tail and qwen uses in its own branch (`src/provider-adapters.mjs:411-412` and `:433-434`). The dsh `if (keyValue)` arm copies a literal only when the caller passes `keyValue`. Apply never does. The unit test at `test/provider-adapters.test.mjs:64-72` calls that arm directly and expects the sentinel in the returned object. That object is the in-memory API, the same shape qwen and the generic path already have, and it is not what Apply writes.

Checked in temp dirs (a sentinel file `sentinel-deepseek-key-value` under a temp state directory):

- `providerEnvExports` for a dsh→deepseek binding returned the `$(cat .../providers/deepseek-main.key ...)` line. The sentinel was absent. With `endpoint: ''` there was no `DEEPSEEK_BASE_URL` line. With `endpoint: 'https://api.deepseek.com'` there was one.
- `envFileContent` for the same binding wrote that vault reference into a temp `env.sh`. The sentinel was absent on the first write and on the rewrite after the endpoint was cleared.
- `provider-apply` `plan()` for dsh returns no file changes (`adapter.managed === false`, render returns before any read). The plan JSON has no key material. The new plan test JSON-round-trips that result.

The provider id is constrained to `^[a-z][a-z0-9-]{1,31}$` (`src/provider-vault.mjs:14-23`), so the filename segment cannot break out of the double quotes around the `cat` path. The directory portion is interpolated by the shared `envLine` with no extra escaping. A state directory that itself contains `"` produces a broken line (`export DEEPSEEK_API_KEY="$(cat "/tmp/.../a"b/providers/deepseek-main.key" ...)"` in a temp probe). The provider record cannot choose that directory. Codebuddy and qwen go through the same writer. The sentinel still did not appear in that broken line.

`provider-apply` `plan()` does not read the vault. The diff adds no log statement. `testProviderCredential` returns status strings and does not interpolate the key (`src/provider-vault.mjs:139-176`).

### 2. Binding

dsh `supports` is exactly `['native', 'deepseek']` (`src/provider-adapters.mjs:80`). `canBind` refuses any other `canonicalKind`. There is no kind alias to `deepseek`.

Probed at this head:

- `canBind('dsh', 'native')` ok; `canBind('dsh', {kind:'deepseek'})` ok with reason `null`.
- The other 15 catalog kinds are refused. Openrouter's reason is `DSH does not support openrouter (supports: native, deepseek)`, the existing `canBind` shape.
- The only adapter for which `canBind(agent, {kind:'deepseek'})` is ok is `dsh`.
- The registration guard (`test/providers-six.test.mjs:202-212`) is 8 adapters × 7 kinds (`qwen`, `zai`, `kimi`, `deepseek`, `tencent`, `copilot`, `jev`) = 56 pairs. With the new allow entry, `check.ok` matches the allow set for all 56.

`test/providers-six.test.mjs` is outside the brief's Files list. The edit adds one set member, `'dsh/deepseek'`, plus a comment (finding N1). Without that member the existing test fails, because `canBind('dsh', {kind:'deepseek'})` is now true. No other pair was added. Native still writes nothing: `providerEnvExports` skips a `native` provider id, and a temp call for dsh bound to `native` returned `[]`.

### 3. `managed = false` and `DEEPSEEK_BASE_URL`

`adapter.managed` is false for `qwen` and `dsh` only (`src/provider-adapters.mjs:524`). dsh render returns `[]` with reason `env-only adapter; configuration is app-managed` before any file read. `provider-apply` `plan()` records that skip and adds no file change. `apply()` writes only `changes`, so it writes no dsh config file.

Env lines still come from the existing path: `envFileContent` calls `providerEnvExports` (`src/strategy.mjs:327-337`). A temp strategy with dsh enabled and bound to `deepseek-main` produced `DEEPSEEK_API_KEY` as a `$HOME/.../providers/deepseek-main.key` reference, and `DEEPSEEK_BASE_URL` when the provider endpoint was set.

The dsh branch does not fall through to `meta.baseUrl`. DeepSeek's kind default is `https://api.deepseek.com` (`src/provider-kinds.mjs:205-206`); the generic path would export it whenever the record's endpoint is empty. Codebuddy avoids that only because the tencent kind has no `baseUrl`. The early return is the minimum way to keep the same "override only" result. Empty endpoint, missing endpoint, and whitespace-only endpoint produce no base line. A record with an empty endpoint and `baseUrl: 'https://custom.example/v1'` does export `DEEPSEEK_BASE_URL`. That follows the existing `endpoint || baseUrl` reading of "the provider set an endpoint."

A later Apply does not drop a base line that is already in `env.sh` (finding N2). `envFileContent`'s owned set is `OPENROUTER_API_KEY`, `AA_API_KEY`, and agent flag variables (`src/strategy.mjs:296-300`). `DEEPSEEK_BASE_URL` is not in it. Reproduced in a temp state: first `envFileContent` wrote the base line; after the endpoint was cleared, the next render still contained `export DEEPSEEK_BASE_URL="https://api.deepseek.com"` under the Preserved section, which is appended after the generated block. The key line was duplicated and both copies were the vault reference. The sentinel stayed out of the file. This is the existing preservation rule (`test/env-preserve.test.mjs`), the same one `CODEBUDDY_BASE_URL` already follows. The brief said to reuse that path and did not list `src/strategy.mjs`.

## Findings

### N1 — note — `test/providers-six.test.mjs:205`

The allow set gains `'dsh/deepseek'`. The file is outside the brief's Files list. The change is the one token the registration guard needs so `npm test` stays green. The guard still requires `check.ok === false` for every other pair in the 56-pair matrix. A separate probe refused the other 15 catalog kinds for dsh and showed no other adapter accepts `deepseek`.

### N2 — note — `src/strategy.mjs:296`

Clear the endpoint after an Apply that wrote `DEEPSEEK_BASE_URL`, then render `env.sh` again. The generated block no longer has the base line (`providerEnv` at `src/provider-adapters.mjs:421-424` omits it). The previous line is preserved because the name is not in the owned set, and the Preserved section is appended last, so the cleared endpoint remains the value a shell would keep. The vault key still appears only as `$(cat ...)`. Fixing this means teaching `envFileContent` to own `DEEPSEEK_*` (and the same for the other generated provider names). That file is outside this brief.

## Karpathy

The four rules hold for this diff. The comments state the assumption that headless dsh reads the key from the environment and that the kind default base URL must not be written. The change is one adapter entry, one early return, and one extra conjunct on `managed`, with no new helper and no edit to the vault or to other adapters' `supports`. The extra test file is the allow-list token in N1. The three acceptance checks have tests, and those tests plus `npm test` passed.

## Checks

- `git diff --stat 1cf1f9d 92babc3`: 4 files, +109/−3. Ancestor check passed. Head `92babc338fe7eb7bd749be8f300bcd964a72e4d3`.
- `node --check` on `src/provider-adapters.mjs`, `test/provider-adapters.test.mjs`, `test/provider-apply.test.mjs`, `test/providers-six.test.mjs`: pass.
- `node --test test/provider-adapters.test.mjs test/provider-apply.test.mjs`: 13 tests, 13 pass, 0 fail.
- `npm test` (`node --test`): 1589 tests, 1589 pass, 0 fail, 0 skipped. Duration about 49.4s.
- Binding probe: 56/56 guard pairs match the allow set; dsh accepts native and deepseek; 15 other kinds refused; only dsh accepts deepseek; native `providerEnvExports` returns `[]`.
- Temp `providerEnvExports` and temp `envFileContent`: sentinel absent; `DEEPSEEK_BASE_URL` present only while the endpoint (or a raw `baseUrl`) is set on the first render.

## Unverified

- Did not read `~/.config/agent2mind/providers/`, the real `env.sh`, or `~/.dsh/`.
- Did not run `buildPlan` / `applyPlan` (those also read `.profile`, `.bashrc`, and project docs) and did not source the generated lines or start `dsh`.
- Did not check whether an existing `.bashrc` / `.profile` keeps a stale `DEEPSEEK_BASE_URL` after the endpoint is cleared. `queueDot` only replaces or appends (`src/strategy.mjs:659-662`).
- No servers on 7317/7417. No external network.
