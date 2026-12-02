# Re-review A: DSH1c fix round (`7ea7bac`)

Verdict: **accept**

| | |
|---|---|
| Reviewer | grok/grok-4.7 |
| Task | provider-env-skipped-bindings |
| Base | `69ed6ac` (`69ed6acc941a31e59c2e84aa3642cbd12c57f2d1`) |
| Head | `7ea7bac` (`7ea7bac6b67fd7754002e535cde9e11bedec04f1`) |
| Diff | `69ed6ac..7ea7bac` (DSH1c `f8d752b` plus the fix commit) |
| Files | `src/provider-registry.mjs`, `src/strategy.mjs`, `src/cli.mjs`, `test/provider-apply.test.mjs` |

No blocking findings. The fix reports a skipped binding as one of three fixed categories, builds `env.sh` and `warnings` from one `providerEnvExportInfo` result, runs `warnings` through `redactSecrets` in `redactPlan`, and prints each warning from CLI `plan`.

## Lead questions

### 1. Secrets

`skipped[].error` is only `unknown-kind`, `probe-failed`, or `render-failed`. The catch at `src/provider-registry.mjs:589` reads no property of the thrown value. `warnings` are built at `src/strategy.mjs:660` from the strategy agent id, the provider id, and that category. Both ids pass through `redactSecrets` (`src/strategy.mjs:600`). `redactPlan` maps `warnings` through `redactSecrets` again (`src/strategy.mjs:621`).

A temp-home probe against `7ea7bac` checked the throw sites named in the question:

- **Unknown kind that is a key.** Kind `sk-live-review-sentinel-0123456789abcdef` plus an endpoint URL becomes `skipped[0].error === 'unknown-kind'` (`src/provider-registry.mjs:555`, before `kindMeta` or `providerEnv`). The sentinel and the endpoint are absent from `skipped`, `plan.warnings`, and `redactPlan(plan).warnings`.
- **`probeEnv` throws.** `Error` text that embeds the probe URL, an `a2m-key-` marker, and `secret-xyz-123`; `message` set to `0`; `message` set to an object; a bare object; a number; `undefined`; a string; `Object.create(null)`; and a `message` getter that throws. Each one is `probe-failed`. The later dsh binding still renders. None of those strings appear in `skipped`.
- **`providerEnv` / missing `auth`.** `provider.auth.mode` throws `TypeError`. Category is `render-failed`. The warning does not contain `Cannot read` or the provider endpoint.
- **`keyRef`.** An id that fails `providerId` (`sk-live_testkey123456`, underscore) throws inside the per-binding try. Category is `render-failed`. `skipped` does not contain the key file body, the state directory, `.key`, or the endpoint. The warning is `provider binding goose -> sk-…3456 skipped (render-failed); ...`. `redactPlan` leaves that same string.
- **`providerById`.** Invalid JSON is swallowed by `loadProviders` (`src/provider-registry.mjs:22`) and returns no providers, so the binding hits `if (!provider) continue` and is not a thrown error. A `null` row makes `.find` throw `TypeError`; the catch records `render-failed` and does not copy `Cannot read`.
- **Non-string messages.** Covered by the `probeEnv` shapes above. Nothing is stringified, so `{ message: 0 }` does not become `[object Object]`.

The probe URL (`src/provider-registry.mjs:476`) and the per-call key marker stay inside the render. A kind equal to the probe URL does not show up in the plan JSON. Key file contents are not read into the report. The vault path from `keyRef` is what a successful export already writes into `env.sh`; a skipped binding's warning does not add that path.

What the warning does contain is the agent id and the provider id, after `redactSecrets`. An id that matches `sk-` plus 8 characters, a PEM block, or an `API_KEY` / `TOKEN` / `SECRET` / `PASSWORD` assignment is masked. An id that matches none of those patterns is shown, because the fix brief asks for the ids in the warning and only requires `redactSecrets`. `skipped[].provider` on the `providerEnvExportInfo` return still holds the raw id; that array is not placed on the plan. CLI `plan` prints the already-redacted warning string.

### 2. One render, other callers, outer fallback

`buildPlan` calls `providerEnvExportInfo(s)` once (`src/strategy.mjs:649`) and passes that object into `envFileContent(s, { providerInfo })` (`src/strategy.mjs:650`). At `7ea7bac:src/strategy.mjs:334` the body is `const info = providerInfo || providerEnvExportInfo(s)`. Callers that pass only the strategy still take `providerEnvExportInfo(s)`, the same call as before this argument existed. Every other caller in the tree (`test/codex-config.test.mjs`, `test/env-default-flags.test.mjs`, `test/env-preserve.test.mjs`, `test/run-template.test.mjs`, `test/strategy.test.mjs`, and the older tests in `test/provider-apply.test.mjs`) passes one argument. A temp-home probe compared three renders of the same strategy, with and without a skipped binding: `envFileContent(s)`, `envFileContent(s, { providerInfo })`, and the plan's `env.sh` `after`. After the generated timestamp is normalized, the three strings match. None of them contains `a2m-key-`.

The dotfile loop later in `buildPlan` still calls `providerEnvExports` once per agent. That loop is unchanged from `69ed6ac`. With `~/.profile` and `~/.bashrc` present in the temp home, a skipped `broken-main` binding contributed no `BROKEN_` line and no endpoint, and the dsh binding's `DEEPSEEK_API_KEY` line was present. The marker token was not left in the dotfile text.

The outer `try/catch` runs only when `providerEnvExportInfo` throws out of the per-binding catch. Per-binding throws are caught and returned. A hand-edited `providerFallback` that is not iterable throws on the spread before the inner `try`. `buildPlan` then sets `providerInfo` to null and `envFileContent` calls `providerEnvExportInfo` again; that call throws the same way and the existing `catch {}` drops provider exports. `warnings` is omitted. The probe saw no `DEEPSEEK_API_KEY` line and `warnings === undefined`. That is the same total swallow `envFileContent` already had on `69ed6ac`, with no partial marker left behind. Per-binding skips still produce warnings, because those calls return normally.

The catch reads `entry.id` and `id` (`src/provider-registry.mjs:592`) so it can name the binding. It does not read the thrown value. A probe where `entry.id` is a getter that throws still escapes the catch. Strategy objects loaded from JSON cannot have that getter. The values the fix brief named (`Object.create(null)`, non-string `message`) stay inside the catch.

### 3. Plan consumers

`warnings` is optional and is omitted when empty (`src/strategy.mjs:793`). Consumers that were checked:

| Consumer | Behavior |
|---|---|
| CLI `plan` (`src/cli.mjs:101`) | Prints `warning: ` plus the warning, one line each, after the change list. |
| CLI `apply` | Applies `plan.changes` and prints the apply result. It does not print `warnings`. The fix brief asks for the `plan` command. |
| `applyPlan` (`src/strategy.mjs:851`) | Reads `changes` and `pending`. An extra key is ignored. |
| `/api/state`, `/api/plan`, `/api/apply` | Return `redactPlan(plan)`, so `warnings` is in the JSON and passed through `redactSecrets`. |
| `assign-batch` | Builds a plan and applies it. The response does not include the plan. |
| Dashboard `renderPlan` (`public/app.js:9905`) | Reads `changes`, `syncs`, and `privileged`. See N1. |

No consumer iterates plan keys and treats `warnings` as a file change. Tests that compare plans compare `.changes` or the warning string itself. `renderPlan` does not throw when `warnings` is present.

### 4. New tests on `69ed6ac`

The seven new tests from `7ea7bac:test/provider-apply.test.mjs` were copied onto an archive of `69ed6ac` and run by name. All seven failed in the assertion, after the temp providers file was written:

| Test | Failure |
|---|---|
| reports a skipped binding | `TypeError: Cannot read properties of undefined (reading 'length')` at `info.skipped` |
| fixed category, never raw error text | same, `info.skipped` is absent |
| `buildPlan` warns | `AssertionError: one warning for the skipped binding` (`warnings` is absent) |
| kind is a key | same `info.skipped` `TypeError` |
| probe credential failure | same `info.skipped` `TypeError` |
| null-prototype throw | same `info.skipped` `TypeError` |
| `redactPlan` maps warnings | `AssertionError: the sk- token is masked` (`warnings` copied through unchanged) |

`69ed6ac` returns `{ lines, owned, defaultOnly }` and `buildPlan` has no `warnings` key, so the failures are the missing report. The same seven tests on an archive of `f8d752b` fail on the first-round behavior: `skipped[0].error` is the raw `unknown provider kind "..."` text (including `sk-live-review-sentinel-0123456789abcdef`), the probe message keeps `secret-xyz-123`, `Object.create(null)` throws inside `skipError` (`Cannot convert object to primitive value`), and `redactPlan` leaves an `sk-` token in `warnings`.

## First-round findings

Read after the notes above were drafted.

| Finding | On `f8d752b` | On `7ea7bac` |
|---|---|---|
| kimi B1, blocking | `skipError` copied `kindMeta`'s message, so a key-shaped kind survived `redactPlan` | Resolved. Category is chosen from `PROVIDER_KIND_IDS` / `canonicalKind` before render. Probe and the new test show the sentinel absent from the plan and from `redactPlan`. |
| kimi N1, should-fix | `{ message: 0 }` became `[object Object]`; `Object.create(null)` escaped the catch | Resolved. The catch does not read the thrown value. The null-prototype test and the probe both keep the later dsh lines and record `probe-failed`. |
| kimi N2, note | Warnings were JSON-only; CLI `plan` did not print them | CLI half resolved at `src/cli.mjs:101`. Dashboard half is the deferred UI task in the fix brief. See N1. |
| muse N1, note | `redactPlan` copied `warnings` unchanged | Resolved at `src/strategy.mjs:621`. The new test places an `sk-` token in a warning and expects `sk-…7890`. |
| muse N2, note | Same visibility gap as kimi N2 | Same resolution as kimi N2. |
| codebuddy S1, should-fix | Same `redactPlan` gap as muse N1 | Resolved with muse N1. |
| codebuddy N1, note | `renderPlan` and CLI `plan` both ignored warnings | CLI half resolved. Dashboard remains deferred. |

## Karpathy

The fix is the small version of the brief. A fixed category replaces pattern redaction of arbitrary error text, which the first round showed cannot be complete. The diff stays on the four allowlisted files. `lines` / `owned` / `defaultOnly` still commit only after a binding's render and probe both succeed. The new tests are the acceptance checks, and they fail on `69ed6ac` because the report is missing.

## Findings

### N1 note — dashboard preview ignores `warnings`

`public/app.js:9905` (`renderPlan`). The fix brief says not to change the dashboard.

`renderPlan` never reads `plan.warnings`. When `changes` and `syncs` are both empty it sets the preview to "Nothing to change" (`public/app.js:9911`). Concrete case: a binding whose kind is unknown, and an `env.sh` that already lacks that binding's exports, so `withoutEnvStamp` says the file is unchanged and no other target drifts. `buildPlan` still returns `warnings: ['provider binding <agent> -> <provider> skipped (unknown-kind); its env.sh exports were not written']`. CLI `plan` prints it. The dashboard preview does not. `/api/plan` still returns the warning in JSON.

## Checks

- `git diff 69ed6ac 7ea7bac`: four files, `+262/-14`. Implementation is the category, the single `providerInfo` handoff, `redactPlan`, and the CLI line.
- `node --check` on `src/provider-registry.mjs`, `src/strategy.mjs`, and `src/cli.mjs` at the implementation worktree: pass.
- Focused tests at `7ea7bac`: `node --test test/provider-apply.test.mjs test/provider-adapters.test.mjs test/provider-registry.test.mjs` → 66 pass, 0 fail.
- `npm test` at `7ea7bac`: 1630 pass, 0 fail (50.8s). `package.json` has no lint script.
- New tests overlaid on archives of `69ed6ac` and `f8d752b`: 0 pass, 7 fail, for the reasons in section 4.
- Temp-home probe of throw shapes, `keyRef`, missing `auth`, null provider row, one-render string equality, dotfile output for a skipped binding, and the non-iterable `providerFallback` fallback. No `~/.config/agent2mind` or `~/.dsh` path was read.
- Callers of `buildPlan`, `envFileContent`, `redactPlan`, and `renderPlan` traced at `7ea7bac` (CLI, `src/server.mjs`, `public/app.js`, `applyPlan`).
- Gate log `/var/log/jev/gate.jsonl` line for repo `agent-opencode-provider-env-skipped-bindings-fix-rcb79a22be680622f`: verdict `accept`, failed empty, base `f8d752b8fed4d38adc59f261a6c59b05e9d95ad7`, head `7ea7bac6b67fd7754002e535cde9e11bedec04f1`, `2026-12-02T05:12:00Z`. Gate-push was not executed again.

## Unverified

- No browser session and no server on 7317/7417. Dashboard behavior is from reading `renderPlan`.
- CLI `plan` was not executed against a live strategy. The print is the one line at `src/cli.mjs:101`, and the warning string is covered by the unit tests and the probe.
- No real provider registry, `env.sh`, vault, or `~/.dsh` contents were opened.
- Gate-push was not re-run; the log entry above is the recorded accept.
