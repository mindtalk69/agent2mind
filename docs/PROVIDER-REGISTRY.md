# Provider registry, credentials, and per-agent mapping

_Review + proposal, 2026-11-09. Baseline: `main` @ `1034387`; `npm test` 354/354 after Phase 1–3.
 No live provider, credential or agent config was written by this change; registering a provider and
 pressing Apply remain operator actions._

_Status: Phase 1–3 implemented — `src/provider-kinds.mjs`, `src/provider-vault.mjs`,
`src/provider-adapters.mjs`, `src/provider-registry.mjs`; provider fields in `src/strategy.mjs`;
Goose/Codex config readers in `src/capacity.mjs`/`src/scan.mjs`; `agent-project --provider/--fallback`;
`/api/providers*`; the Fleet **Providers & credentials** modal; 18 tests in
`test/provider-registry.test.mjs` plus 5 in `test/provider-discovery.test.mjs`. A separate **Service** pop-up and a narrow root-owned path unit
restart `agent2mind.service` on click (`src/service.mjs`, 5 tests); the one-time install runs as a
sudo-capable host user (for example `mlk`). Cross-account provider-key copy and browser verification of both pop-ups remain open._

## 1. Why this exists

Today agent2mind models **agents → models → flags**. A provider is inferred late (from a model prefix
or from Codex's `config.toml`) and is not something the operator can register, credential, bind to an
agent, or use as a fallback.

The immediate request is concrete: **Goose on Azure by default, Codex with Azure as fallback**. The
larger request is general: register any provider, map it to any agent that supports it, save and
validate the credential from the dashboard, and let both agent2mind and Orca use it.

## 2. What exists today (facts from this checkout)

| Area | Current behaviour | File |
|---|---|---|
| Agent roster | Data-driven, add/remove from Fleet; no provider field | `src/agents.mjs`, `data/agents.json` |
| Provider "models" | Actually **model catalogs** for codex/grok/agy/muse/dsh; not a provider registry | `src/providers.mjs` |
| Provider **label** | Inferred from model prefix, or read from Codex config (`model_provider`, `base_url`) | `src/capacity.mjs:12-19, 58-69` |
| Strategy | Single source for enabled agents, model, flags; **no provider/binding** | `src/strategy.mjs`, `data/strategy.json` |
| Apply | Writes `env.sh`, `fleet.json`, lane tables, pi settings, Muse dotfiles; **no provider config writer** | `src/strategy.mjs:228-330` |
| Goose | Discovery/headless command only; config is read-only in practice and unread by the app | `src/discovery.mjs:21-26`, `src/headless.mjs:4-10` |
| Codex | `CODEX_FLAGS` reaches the dispatcher; provider is **read** but never written | `/usr/local/bin/agent-dispatch:62`, `src/capacity.mjs` |
| Credentials | Only the Artificial Analysis key has a vault + validation + sync | `src/keys.mjs`, `/api/keys/aa` |
| Key form | Existing password input + test/save/remove flow; 600 storage; masked responses | `public/app.js:411-419, 5924-5934` |
| Project runtime | `agent-project` exports one `<AGENT>_FLAGS` var; no provider env injection | `bin/agent-project:126` |
| Provider UI | Provider **marks** only (brand glyph inferred from model); no registration or binding | `public/app.js:566-605` |

### Review conclusion

The pieces for a provider feature already exist in the right shape (data-driven roster, 600-mode key
vault, redacted plans, copyable privileged steps), but there is **no provider noun** anywhere:

- no registered provider record,
- no credential record,
- no agent↔provider compatibility declaration,
- no writer for Goose/Codex/opencode/pi provider config,
- no fallback field or resolver,
- no UI for any of it.

## 3. Live state of Goose and Codex (2026-11-09)

These are facts from the service-generated `data/capabilities.json` and the local configs.

| Agent | Observed | Meaning |
|---|---|---|
| `codex` | `provider: "azure"`, source `/home/orca/.codex/config.toml`; current model `gpt-5.6-sol` | Codex is **Azure-first** on the Orca account. The requested shape is the opposite: primary first, Azure as fallback. |
| `goose` | `provider: "vendor"`, `currentModel: null`, one `{id:null}` model | The app cannot see Goose's provider/model, even though `docs/HANDOFF.md` records live Azure Foundry (`azure_foundry`, `gpt-5.6-sol`) probes. The runtime may be correct; **the dashboard is blind.** |
| `codex` (mlk) | `~/.codex/config.toml` has **no** `model_provider` / `[model_providers.*]` block | Any Azure setup is Orca-account-only today. |
| dispatcher | `codex exec ${CODEX_FLAGS:---approve-for-me}`; `goose run ${GOOSE_FLAGS:-} -t` | Both flag variables are honoured, so a provider/profile switch can be delivered through the existing lane flags. |
| service | `User=orca`, `NoNewPrivileges=yes`; orca has no sudo | The dashboard can write Orca's agent configs, but **cannot sudo** and must not be given general root. |

### What "Azure as fallback" actually requires on Codex

Codex has **profiles**, not an automatic provider failover chain:

- base `~/.codex/config.toml` = primary provider/account;
- `~/.codex/azure.config.toml` = overlay, selected with `codex --profile azure`;
- Azure block (documented shape):

```toml
# ~/.codex/azure.config.toml
model_provider = "azure"
model = "gpt-5.6-sol"

[model_providers.azure]
name = "Azure"
base_url = "https://<resource>.openai.azure.com/openai"
env_key = "AZURE_OPENAI_API_KEY"
query_params = { api-version = "2025-04-01-preview" }
wire_api = "responses"
```

So "fallback" can mean one of three things; they are not interchangeable:

1. **Next-dispatch policy (recommended first):** when the primary is rate-limited/exhausted or fails
   auth, the next dispatch uses `--profile azure`. `agent-project` already owns the flags/env at the
   dispatch boundary, so this is deterministic and needs no root edit.
2. **In-run retry:** `agent-project` retries a failed foreground dispatch once with the fallback
   profile. For `--bg` runs the wrapper must inspect `.agent-status`/the log; that is more moving
   parts and belongs in phase 2.
3. **Inside Codex:** not supported as an automatic chain; do not claim it.

## 4. Proposed model

Four nouns, each with one home:

| Noun | What it is | Home |
|---|---|---|
| **Provider** | A registered account/endpoint: label, kind, endpoint, API version, model/deployment list | `data/providers.json` (non-secret, tracked or gitignored) |
| **Credential** | The secret for one provider, validated before save, never in git/config/plans | `~/.config/agent2mind/providers/<id>.key` (600) |
| **Adapter** | Code that knows how one agent consumes one provider kind (config path, TOML/YAML/JSON shape, flags, env) | `src/provider-adapters.mjs` |
| **Binding** | Agent → default provider + ordered fallbacks + model mapping; optionally per project lane | `data/strategy.json`, mirrored into `fleet.json` lanes |

The adapter is the gate: the UI only offers a provider for an agent when that agent's adapter
declares support. That is how "any provider for any supporting agent" stays honest instead of
inventing capabilities.

```text
provider (azure-foundry) ──credential──> vault
        │
        ├── adapter goose  ──> ~/.config/goose/config.yaml + env
        ├── adapter codex  ──> ~/.codex/azure.config.toml (profile)
        ├── adapter opencode ─> opencode provider config
        └── adapter pi      ──> pi provider/settings
```

### 4.1 `data/providers.json` (shape)

```json
{
  "version": 1,
  "providers": [
    {
      "id": "azure-foundry",
      "label": "Azure AI Foundry",
      "kind": "azure-foundry",
      "endpoint": "https://<resource>.services.ai.azure.com/api/projects/<project>",
      "apiVersion": "v1",
      "auth": { "mode": "api-key", "envKey": "AZURE_FOUNDRY_API_KEY", "login": "az login" },
      "models": [
        { "id": "gpt-5.6-sol", "deployment": "gpt-5.6-sol" }
      ],
      "source": "manual",
      "createdAt": "2026-11-09T00:00:00.000Z",
      "updatedAt": "2026-11-09T00:00:00.000Z"
    }
  ]
}
```

Rules:

- **No secret ever lives here.** `endpoint` is configuration, not a credential; if the operator
  prefers, it may be written as `${AZURE_FOUNDRY_ENDPOINT}` and resolved from the environment.
- `id` is a slug; `kind` selects the adapter family and the validation probe.
- `models[].id` is the provider-side id; `deployment` is the Azure deployment name; the binding may
  add an agent-side alias.

### 4.2 `data/strategy.json` additions

```json
{
  "id": "goose",
  "provider": "azure-foundry",
  "providerFallback": [],
  "providerModels": { "azure-foundry": "gpt-5.6-sol" }
}
```

```json
{
  "id": "codex",
  "provider": "openai",
  "providerFallback": ["azure-foundry"],
  "providerModels": { "azure-foundry": "gpt-5.6-sol" }
}
```

`provider` is the **default**; `providerFallback` is an ordered list. Both are optional so every
existing strategy keeps working. `providerModels` maps a provider to the agent-side model/deployment
name (needed because Azure deployments are custom names). Project lanes may override with
`provider`/`fallback` in `fleet.json`, exactly like `model` today.

## 5. Agent adapters and compatibility

Start with the agents that can prove a mechanism; mark everything else `unsupported` rather than
guessing. The adapter declares:

```js
{
  id: 'codex',
  supports: ['openai', 'azure-openai', 'azure-foundry*', 'openrouter', 'custom-openai'],
  configPath: '~/.codex/config.toml',
  profilePath: (providerId) => `~/.codex/${providerId}.config.toml`,
  flags: (providerId) => ['--profile', providerId],
  env: (provider) => ['AZURE_OPENAI_API_KEY'],
  write: (provider, binding) => [/* file changes for buildPlan */]
}
```

| Agent | Mechanism | Provider kinds | Status |
|---|---|---|---|
| `codex` | `model_providers` block + `--profile` overlay | OpenAI, Azure OpenAI, custom OpenAI-compatible, OpenRouter via provider block | **proven by CLI help/docs**; Azure block documented |
| `goose` | `config.yaml` (`active_provider`/`providers`) + env (`AZURE_FOUNDRY_*`, `OPENAI_*`, `OPENROUTER_*`, …) | Azure Foundry, Azure OpenAI, OpenAI, OpenRouter, Anthropic, Google, custom | **proven by docs**; config shape verified |
| `opencode` | `opencode.json` custom `@ai-sdk/openai-compatible` provider + env | OpenRouter, Azure Foundry (and other OpenAI-compatible endpoints) | **unit tested**; live OpenCode run still to verify |
| `pi` | `settings.json` + `models.json` (native `azure` provider) | OpenRouter, Azure Foundry | **unit tested**; live Pi run still to verify |
| `agy`, `grok`, `muse`, `dsh`, `codebuddy` | vendor-locked | none | keep `vendor`; no mapping |
| `cline` | `~/.cline/data/settings/providers.json` (provider id/model/baseUrl) + `-P` flag | OpenAI, custom OpenAI-compatible (`openai-native`), OpenRouter, Anthropic | **unit tested**; the key stays in `cline auth`; shared branch install pending |
| `kimi` | app-managed auth; CLI-specific | possibly env/config | phase 3, verify first |

`*` The Codex Azure block is Azure **OpenAI**-shaped. A Foundry project endpoint may work as an
OpenAI-compatible base URL, but that is an experiment, not a promise; mark it `experimental` until a
real `codex --profile` run succeeds.

## 6. Credential form and vault

### 6.1 Register flow (one modal, no shell)

1. **Providers → Register provider**.
2. Pick a kind: Azure AI Foundry, Azure OpenAI, OpenAI, OpenRouter, Anthropic, custom OpenAI-compatible.
3. Fill: id, label, endpoint, API version (optional — Foundry project endpoints default to `v1`;
   Azure OpenAI usually uses `2025-04-01-preview`), model/deployment rows, auth mode
   (`API key`, `Azure CLI / Entra`, `app-managed login`), and the **env variable name** (the name the
   agent reads, not the secret).
4. Paste the **API key** (the secret value). The form never re-displays it; it returns `masked` + a
   short SHA-256 fingerprint.
5. **Test & save**:
   - validate shape locally (length/charset; reject whitespace/newlines),
   - run the provider-specific read-only probe,
   - save only on success unless "Save unverified" is explicitly chosen.
6. The provider appears with credential state `missing | saved | unverified` and the agents it can
   be mapped to.

### 6.2 Validation probes (read-only, cheap)

| Kind | Probe |
|---|---|
| Azure AI Foundry (project) | `GET {endpoint}/deployments?api-version=v1` with `api-key` (or AAD token/Bearer) |
| Azure AI Foundry (resource/v1) | `GET {endpoint}/openai/v1/models`; no deployment list |
| Azure OpenAI | `GET {endpoint}/openai/models?api-version=...`; if unavailable, a 1-token chat probe |
| OpenRouter | `GET https://openrouter.ai/api/v1/key` |
| OpenAI / custom | `GET {base}/models` |
| Anthropic | `GET https://api.anthropic.com/v1/models` with `x-api-key` |

Never print the key, the full Authorization header, or the response body in logs. A failed probe
returns a status/class, not the secret.

### 6.3 Storage and sync

- Vault file: `~/.config/agent2mind/providers/<id>.key`, directory 700, file 600.
- Non-secret provider metadata: `data/providers.json` (no secret).
- Backups: existing `backupFile()` mode 600; never more readable than the original.
- Responses: `maskKey()` + fingerprint only.
- `provider sync` compares **fingerprints**, never keys, so the UI can say "Orca and mlk match"
  without reading the other side's secret.

**Standalone + Orca side by side** (the user's request):

- Each account owns a vault and generated configs. `$HOME`-relative references make each side work
  alone.
- The dashboard runs as **orca**, so "Save" in the form is already the Orca side.
- The mlk side is a second copy. Options:
  - enter the key once per account (no sudo, no shell, but two entries), or
  - a narrow privileged sync (section 7) copies it with 600 and records a fingerprint.
- Either way the agent configs reference `$HOME`, so no absolute cross-account path leaks into them.

## 7. Privilege model — minimize the shell

### What the app can do without sudo (as `orca`)

- read/write `/home/orca/.codex`, `/home/orca/.config/goose`, `/home/orca/.config/agent2mind`,
  `/home/orca/.profile`, `/home/orca/.bashrc`;
- write repo `data/`, `fleet.json`, lane docs;
- run read-only validation probes;
- save/remove its own vault entries.

That covers the full happy path for the fleet: **register → test → save → bind → Apply → check**,
with no terminal.

### What genuinely needs root / the other account

| Action | Why | Recommendation |
|---|---|---|
| `/etc/agent2mind.env` (token) | root-owned 600 | manual one-time; do not automate with general sudo |
| `/usr/local/bin/agent-dispatch` | owned by another user | **never write**; show the copyable patch (existing `privileged` plan) |
| `systemctl restart agent2mind` | root | narrow helper or one manual command |
| copy a provider key to mlk's home | different uid | narrow helper or enter twice |
| shared `/etc/agent2mind/providers` vault | root-owned | only if both accounts must read one copy |

### Why "sudo from the app" cannot just be a button today

The unit runs `User=orca` with `NoNewPrivileges=yes`; orca has no sudo. `NoNewPrivileges` blocks
setuid privilege gain, so adding a sudoers line alone will **not** make `sudo` work from the service.
There are two honest choices:

- **A. Stay unprivileged (recommended first).** The app does everything in Orca's home; root-only
  steps stay copyable manual steps. This already removes the shell from the provider happy path.
- **B. Narrow root helper (phase 2, optional).** A root-owned service
  (`/usr/local/libexec/agent2mind-privileged`) with a Unix socket and a fixed action allowlist:
  `restart-service`, `sync-provider-key <id> --from <acct> --to <acct>`, `write-env`, `install-unit`.
  The app posts an action, not a command; the helper validates ids/paths, writes 600, logs, and
  returns a fingerprint. Install once with a single `sudo install`; after that the UI can offer the
  button. Do **not** remove `NoNewPrivileges` and do **not** grant general `NOPASSWD: ALL`.

The **implemented restart path** is the narrowest version of B: a root-owned
`agent2mind-restart.path` watches one 600 trigger file and its oneshot service runs only
`systemctl restart agent2mind.service`. The dashboard writes the file; it never sends a command. The
one-time setup runs as a sudo-capable host user (for example `mlk`) and is printed in the Service pop-up / README. Cross-account
key copy still needs the fuller helper.

The existing plan already carries `privileged` steps with copyable commands; the helper would turn
those into "Run" buttons without weakening the sandbox.

## 8. Apply pipeline

`buildPlan()` gains provider changes alongside today's files:

| Target | What Apply writes | Backup |
|---|---|---|
| `env.sh` | exports that **reference** key files (`$(cat …)`), never the key | 600 |
| `~/.profile`, `~/.bashrc` | the same references, so Orca-launched agents inherit them | 600 |
| `~/.codex/<provider>.config.toml` | provider block + profile overlay | 600 |
| `~/.config/goose/config.yaml` | `active_provider` / `providers.<id>` (YAML merge, not rewrite) | 600 |
| `opencode` / `pi` config | provider entry, when the adapter is verified | 600 |
| `docs/agents/fleet.json` | lane `provider` + `providerFallback` + model map | — |
| `data/strategy.json` | bindings | — |

Rules:

- idempotent: generated timestamps normalized (existing `withoutEnvStamp` pattern);
- no secret in a plan diff, `fleet.json`, lane docs, logs, or the API response;
- a provider with no credential can still be written (the agent fails at request time), but Apply
  shows a warning and `check` reports `credential missing`;
- `privileged` items continue to be proposals, never automatic writes.

## 9. Goose — Azure default

Wanted: `goose` uses Azure Foundry unless a lane explicitly overrides it.

Apply writes `~/.config/goose/config.yaml` (merge, preserve extensions/permissions):

```yaml
active_provider: azure_foundry
providers:
  azure_foundry:
    enabled: true
    model: gpt-5.6-sol
    configured: true
```

Environment (referenced from the vault, injected at dispatch):

```sh
AZURE_FOUNDRY_ENDPOINT="https://<resource>.services.ai.azure.com/api/projects/<project>"
AZURE_FOUNDRY_API_KEY="$(cat "$HOME/.config/agent2mind/providers/azure-foundry.key")"
```

Notes:

- Goose ignores API keys in `config.yaml`; the key must be an env var (or `secrets.yaml` when the
  keyring is unavailable). The reference pattern above matches the existing OpenRouter/AA vaults.
- `GOOSE_FLAGS` stays empty for the default; `--provider/--model` are only for per-lane overrides.
- Old flat `GOOSE_PROVIDER`/`GOOSE_MODEL` keys are still read by Goose; the adapter accepts both and
  writes the current `active_provider`/`providers` shape.
- Verification: `goose info -v` (active provider/model), `provider check goose` (credential present,
  config readable), then a real `goose run` smoke test. The 2026-11-08 handoff already proved the
  Azure Foundry runtime path; the missing piece is agent2mind seeing and managing it.

## 10. Codex — Azure fallback

Wanted: primary first, Azure second.

1. Keep the base `~/.codex/config.toml` as the primary (ChatGPT login / OpenAI / current setup).
2. Register `azure-foundry` (or `azure-openai`) and write the profile overlay
   `~/.codex/azure.config.toml` with the block in section 3.
3. Bind `codex.provider = <primary>`, `codex.providerFallback = ["azure-foundry"]`.
4. Activation:
   - `agent-project` resolves the binding; when the fallback is selected it exports lane flags
     `--approve-for-me --profile azure` and the Azure env key.
   - The trigger is explicit policy (capacity low/exhausted, auth failure, operator switch), not a
     hidden retry. The decision and reason are recorded in the assignment row.
5. Verification: `codex --profile azure exec "…"` as the service account; `codex doctor` sees the
   profile; a routed task records `provider=azure-foundry` and the fallback reason.

Do not describe this as "Codex fails over automatically". It is a profile chosen by agent2mind at
dispatch time. If in-run retry is wanted, phase 2 adds `--fallback-on <class>` to `agent-project`.

## 11. UI sketch

**Fleet → Providers** (new section, or a fifth tab):

- provider cards: label, kind, endpoint host, model count, credential state, bound agents;
- **Register provider** modal (fields in section 6.1), prefilled id/label with auto-suffix; **Test key
  & fetch models** lists real deployments/models so the operator selects them;
- **Bindings** matrix: rows = agents, columns = Default / Fallback / Model; unsupported cells
  disabled with "adapter not verified";
- **Sync** panel: `orca` vs `mlk` fingerprint, "Copy to other account" (helper) or the copyable
  manual command;
- **Apply** preview lists provider config files; key values never appear.

Reuse the AA key form (`type=password`, test/save/remove, toast), the existing modal/table styles,
and the `privileged` plan renderer for root-only steps.

## 12. Implementation phases

**Phase 1 — registry + vault + CLI (implemented)**
- `src/provider-registry.mjs`: load/save/validate `data/providers.json`; add/remove/list/check.
- `src/provider-vault.mjs` (or extend `keys.mjs`): key save/remove/mask/fingerprint/test.
- `src/provider-adapters.mjs`: codex/goose adapters; `supports` matrix.
- CLI: `provider list|add|remove|key set|key rm|test|bind|check`.
- Tests: registry validation, secret redaction, 600 mode, adapter support, probe failure paths.

**Phase 2 — apply + dispatch + truthful scan (implemented; fallback is dispatch-time selection, not in-run retry)**
- strategy fields, fleet lane fields, `buildPlan` writers, `agent-project` env injection/fallback;
- read Goose config in `capacity.mjs`/`scan.mjs` so the dashboard stops saying `vendor`/`null`;
- tests for YAML/TOML merge, idempotence, no-secret-in-plan, fallback selection.

**Phase 3 — API + form (implemented; browser verification still required)**
- `GET/POST /api/providers`, `POST /api/providers/:id/key`, `POST /api/providers/:id/test`,
  `POST /api/providers/:id/bind`;
- register modal, bindings matrix, sync panel; redaction tests.

**Phase 4 — privileged helper (optional) + cross-account sync (partly built)**
- root helper service + socket, allowlisted actions, install doc;
- Orca/mlk fingerprint sync;
- end-to-end smoke: Goose Azure default, Codex primary → Azure fallback.

## 13. Open decisions (need the operator)

1. **Credential source of truth:** agent2mind vault (recommended, with native login still accepted
   and reported) or only a form that writes each agent's native config?
2. **Orca/mlk sync:** separate 600 vaults + fingerprint check (no sudo) or a root helper for one-click
   copy? The helper is the only way to avoid a second key entry, but it adds a root service.
3. **Codex fallback trigger:** next-dispatch policy (recommended), in-run retry, or both?
4. **First ship:** Phase 1+2 (CLI, no form) or Phase 1–3 (form included)?

## 14. OpenCode Go and SumoPod (2026-11-10)

Both are OpenAI-compatible providers; neither stores a secret in the registry. `data/providers.json`
is gitignored, so a fresh checkout registers them before binding.

| kind | label | base URL | env key | discovery |
|---|---|---|---|---|
| `opencode-go` | OpenCode Go | `https://opencode.ai/inference/go/openai/v1` | `OPENCODE_GO_API_KEY` | `https://opencode.ai/inference/go/v1/models` (public) |
| `sumopod` | SumoPod | `https://ai.sumopod.com/v1` | `SUMOPOD_API_KEY` | `<base>/models` (needs the key) |

- **OpenCode Go.** Subscribe at <https://opencode.ai/console>, copy the API key, and use a model id
  from the list (`glm-5.3-flash`, `kimi-k3.1-pro`, …). The registry entry carries the 31 public ids;
  `glm-5.3-flash` is bound to goose and `opencode-go/glm-5.3-flash` to the opencode agent.
- **SumoPod.** Register/sign in at <https://sumopod.com>, open **AI → Create API Key**, and use
  base URL `https://ai.sumopod.com/v1` (Bearer key). Model ids are account-specific, so the registry
  entry starts empty; press **Fetch models** after the key is saved. The docs describe the API as
  text-only.
- **Endpoint normalization.** A first-party provider saved as only its origin is canonicalized to the
  kind's versioned path on write and read (`https://ai.sumopod.com` → `.../v1`); model discovery uses
  the same canonical URL. A custom host is left untouched.
- **What Apply writes.** `goose` updates `providers.<id>.model` (and `active_provider`) in
  `~/.config/goose/config.yaml`, leaving an existing `base_url`/`api_key` untouched. `opencode`
  writes an OpenAI-compatible block in `opencode.json` with `apiKey: "{env:…}"` so the secret stays
  in the vault. Keys live per account at `~/.config/agent2mind/providers/<id>.key`.
- **Order matters.** Register the key in the **service account's** vault (`orca`) first, then Apply;
  otherwise the env reference resolves empty. `data/providers.json` is gitignored, so the CLI
  (`node src/cli.mjs provider add|key|bind|test`) or the dashboard must create the entry on a new
  machine.
