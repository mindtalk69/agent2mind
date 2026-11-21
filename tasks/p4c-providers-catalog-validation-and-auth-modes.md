# Task: P4c — Providers Tab: Cards & List Views with Real Brand Logos, Multi-Method Registration (API Key, Command Shell, Browser, Endpoint) & Live Validation

Type: ui

## Goal
Enhance the **Providers** tab and provider registration backend so that:
1. Every provider is displayed in both **Cards** and **List** views (plus an **Available Providers directory** to register any supported provider kind with one click), with **real vector brand logos** (`public/icons/providers/*.svg`).
2. Providers support **all registration & authentication possibilities** when registering:
   - **API Key + Endpoint** (`api-key`)
   - **Command Shell / CLI** (`cli` — e.g. `az login` for Azure CLI mode or copyable terminal command that writes the 0600 vault key / exports env var, then verifies from the server)
   - **Browser Portal Sign-In** (`browser` — one-click launch of the provider's official key/deployment portal in a new tab + endpoint/key validation)
   - **Endpoint / Gateway** (`endpoint` — endpoint URL + optional models/key validation for custom or local OpenAI-compatible gateways)
3. Every registration path supports **Validation** (`POST /api/providers/validate` and per-provider `/api/providers/<id>/test`) and clearly badges each provider as **`Accepted · Valid`** (when validated), **`Registered · Unverified`** (when saved without live validation), or **`Needs setup`** (when missing required credentials/models).

Files:
- src/provider-kinds.mjs
- src/provider-vault.mjs
- src/provider-registry.mjs
- src/server.mjs
- public/icons/providers/anthropic.svg
- public/icons/providers/azure.svg
- public/icons/providers/openai.svg
- public/icons/providers/openrouter.svg
- public/icons/providers/opencode-go.svg
- public/icons/providers/sumopod.svg
- public/icons/providers/custom-openai.svg
- public/catalog.js
- public/index.html
- public/app.js
- public/style.css
- test/architecture-view.test.mjs
- test/provider-registry.test.mjs

## Detailed Contract

### 1. Real Vector Provider Logos (`public/icons/providers/*.svg` & `public/catalog.js`)
- Replace the 4 single-letter `<text>` placeholder SVGs in `public/icons/providers/` (`openai.svg`, `anthropic.svg`, `azure.svg`, `openrouter.svg`) with real vector brand SVGs (using the vector paths from `public/logos.js` wrapped in a 40×40 rounded-rect tile, and a proper Microsoft Azure vector mark for `azure.svg`).
- Add vector SVGs for:
  - `public/icons/providers/opencode-go.svg`
  - `public/icons/providers/sumopod.svg`
  - `public/icons/providers/custom-openai.svg`
- In `public/catalog.js`:
  - Expand `const icons = new Set(['openai', 'anthropic', 'azure', 'openrouter', 'opencode-go', 'sumopod', 'custom-openai']);`
  - Keep `if (kind === 'azure-openai' || kind === 'azure-foundry') kind = 'azure';`
  - Keep `<span class="catalog-letter" aria-hidden="true">...</span>` inside `<span class="catalog-icon">` underneath `<img src="/icons/providers/${kind}.svg" alt="" data-catalog-icon>` so existing tests in `test/architecture-view.test.mjs` (`catalog.icon('missing', 'X')`, `catalog.icon('openai', 'OpenAI')`, `catalog.icon('azure-foundry', 'Azure')`) pass unchanged.

### 2. Provider Kinds & Validation Backend (`src/provider-kinds.mjs`, `src/provider-vault.mjs`, `src/provider-registry.mjs`, `src/server.mjs`)
- In `src/provider-kinds.mjs`:
  - **CRITICAL**: Do NOT change `authModes` on `opencode-go` or `sumopod` (`test/providers-go-sumopod.test.mjs` asserts `assert.deepEqual(oc.authModes, ['api-key'])` and `assert.deepEqual(sumo.authModes, ['api-key'])`), and do NOT add `endpointDefault` to `azure-foundry`, `azure-openai`, or `custom-openai` (`test/providers-go-sumopod.test.mjs` asserts they stay `undefined`).
  - Add `custom-openai` `authModes: ['api-key', 'none']` (so local/internal gateways without an API key can also be registered), and add rich onboarding fields to every entry in `PROVIDER_KINDS`:
    - `registrationMethods`: `['api-key', 'cli', 'browser', 'endpoint']`
    - `portalUrl`: official browser URL to create/manage keys or deployments:
      - `azure-foundry`: `'https://ai.azure.com'`
      - `azure-openai`: `'https://portal.azure.com'`
      - `openai`: `'https://platform.openai.com/api-keys'`
      - `openrouter`: `'https://openrouter.ai/settings/keys'`
      - `anthropic`: `'https://console.anthropic.com/settings/keys'`
      - `opencode-go`: `'https://opencode.ai/docs/console/go/'`
      - `sumopod`: `'https://docs.sumopod.com/guides/ai/openai-compatible-api'`
      - `custom-openai`: `''`
    - `cliHint`: copyable shell command template for CLI registration/auth (e.g., for Azure: `'az login && az account show'`; for API-key kinds: `'mkdir -p ~/.config/agent2mind/providers && printf "%s\\n" "$API_KEY" > ~/.config/agent2mind/providers/<id>.key && chmod 600 ~/.config/agent2mind/providers/<id>.key'`).
- In `src/provider-vault.mjs`:
  - Update `probeUrl(provider)` so `opencode-go` (`provider.modelsUrl || 'https://opencode.ai/inference/go/v1/models'`) and `sumopod` (`(base || 'https://ai.sumopod.com/v1') + '/models'`) are also supported by `testProviderCredential(provider, key)`!
  - In `testProviderCredential(provider, key, options)`:
    - If `provider.auth?.mode === 'none'`, probe `probeUrl(provider)` without requiring a non-empty key (or if `key` is empty and `provider.auth?.mode === 'none'`, perform a read-only GET to `probeUrl(provider)` or validate the endpoint URL).
  - Export `validateProviderRegistration(provider, { key = '', method = 'api-key', stateDir = P.STATE_DIR, env = process.env, fetchImpl = fetch, timeoutMs = 15000 } = {})`:
    - Runs structural validation (`validateProvider(provider)` from `provider-registry.mjs` or caller).
    - Resolves effective credential: `const secret = String(key || '').trim() || readProviderKey(provider.id || provider.kind, { envKey: provider.auth?.envKey, stateDir, env }) || '';`
    - If `method === 'cli'` and `(provider.auth?.mode === 'azure-cli')`:
      - Returns `{ ok: true, valid: true, status: 'accepted', method: 'cli', detail: 'Azure CLI / Entra authentication selected (app-managed)', validatedAt: new Date().toISOString() }`.
    - If `method === 'cli'` and `secret`:
      - Tests `secret` with `testProviderCredential(provider, secret, { fetchImpl, timeoutMs })` and returns `{ ok: probe.ok, valid: probe.ok, status: probe.ok ? 'accepted' : 'invalid', method: 'cli', detail: probe.ok ? 'Vault/env key detected from command shell and verified against endpoint' : (probe.hint || probe.error || 'CLI key failed live check'), probe, validatedAt: new Date().toISOString() }`.
    - If `method === 'endpoint'` and `!secret`:
      - Checks that the endpoint URL (`provider.endpoint || PROVIDER_KINDS[provider.kind]?.endpointDefault`) is a valid `http(s)` URL; if `provider.auth?.mode === 'none'`, optionally probes `probeUrl(provider)` or accepts the validated endpoint configuration (`{ ok: true, valid: true, status: 'accepted', method: 'endpoint', detail: 'Endpoint URL validated', validatedAt: new Date().toISOString() }`).
    - Otherwise (`method === 'api-key'` or `'browser'` or `'endpoint'` with `secret`):
      - Runs `testProviderCredential(provider, secret, { fetchImpl, timeoutMs })` and returns `{ ok: probe.ok, valid: probe.ok, status: probe.ok ? 'accepted' : 'invalid', method, detail: probe.ok ? 'Credential and endpoint validated' : (probe.hint || probe.error || 'Validation failed'), probe, validatedAt: new Date().toISOString() }`.
- In `src/provider-registry.mjs`:
  - Allow optional `registrationMethod` (`'api-key' | 'cli' | 'browser' | 'endpoint'`) and `validation` (`{ ok: boolean, status: string, method: string, validatedAt: string, detail?: string }`) on normalized provider records in `normalizeProvider(raw)`.
  - In `providerState()`, expose `validationStatus` on each provider:
    - `'accepted'` when `p.validation?.ok === true` or `(p.credential?.found && (p.models || []).length > 0)` or `p.auth?.mode === 'azure-cli'` or `p.auth?.mode === 'none'`
    - `'registered'` when `p.credential?.found` or `(p.models || []).length > 0`
    - `'needs-setup'` otherwise.
- In `src/server.mjs`:
  - Add `POST /api/providers/validate`:
    - Accepts `{ provider, key, method }`.
    - Validates `provider` structure (`PR.validateProvider(candidate)`), runs `PV.validateProviderRegistration(candidate, { key, method })`, and if valid + `key` is present (or `azure-cli`/`none`), also attempts `PD.discoverProviderModels(candidate, key)` so validation returns both the validation verdict and any discovered models in one round-trip!
    - Never echoes `key` in the response.

### 3. Providers Tab UI (`public/index.html`, `public/app.js`, `public/style.css`)
- In `public/index.html` inside `<div class="tabpane" id="tab-providers" hidden>`:
  - Keep `#providers-manage`, `[data-provider-view="cards"]`, `[data-provider-view="routing"]`, `[data-provider-operation="plan"]`, `#providers-status`, `#providers-catalog`, `#providers-routing`, `#provider-detail`, `#providers-result`.
  - Add view buttons for:
    - `Catalog cards` (`data-provider-view="cards"`)
    - `List view` (`data-provider-view="list"`)
    - `Routing matrix` (`data-provider-view="routing"`)
    - `+ Register provider` (`id="providers-manage"`)
  - Add `<div id="providers-list" hidden></div>` and `<div id="providers-directory"></div>` (showing all 8 supported provider kinds with their logos, supported registration methods, and a **"Register…"** button `[data-register-kind="<kind>"]` that opens the registration modal pre-filled for that kind!).
- In `public/app.js`:
  - In `renderProviderCatalog()`:
    - Render `#providers-catalog` using `C.grid(...)` where each card shows:
      - Provider logo (`C.icon(p.kind, label)`)
      - Validation status badge (`Accepted · Valid` when `p.validationStatus === 'accepted'`, `Registered · Needs validation` when `'registered'`, `Needs setup` when `'needs-setup'`)
      - Registration / Auth method badge (`API Key`, `Command Shell / CLI`, `Browser Portal`, or `Endpoint`)
      - Endpoint, credential status, models count, bound agents
      - Inline action buttons on the card: `Validate` (`data-provider-test="${esc(p.id)}"`), `Fetch models` (`data-provider-models="${esc(p.id)}"`), `Configure / Key` (`data-edit-provider="${esc(p.id)}"`), and `Details` (`data-catalog-detail="${esc(p.id)}"`).
    - Render `#providers-list` as an `overview-table` listing every registered provider with its logo (`C.icon(p.kind, label)`), ID & Label, Kind, Endpoint, Auth / Method, Validation badge, Models count, Bound agents, and `Validate` / `Configure` / `Details` buttons.
    - Render `#providers-directory` (Available Provider Kinds to Register) with cards for every kind in `setup.kinds || S?.providers?.kinds || []`, showing its brand logo (`C.icon(k.id, k.label)`), description/default endpoint, supported registration methods (`API Key`, `Command Shell`, `Browser`, `Endpoint`), and a `Register ${k.label}` button (`data-register-kind="${esc(k.id)}"`).
  - In `providerModalHtml()` and its event handlers:
    - Add a **Registration Method selector** (`name="registrationMethod"`, radio buttons or pill tabs for:
      1. **`api-key` — API Key + Endpoint**: standard key + endpoint inputs.
      2. **`cli` — Command Shell / CLI**: shows the copyable shell command (`#provider-cli-cmd`, with a `Copy command` button `[data-copy-provider-cli]`) to authenticate via CLI (`az login`) or install the key into `~/.config/agent2mind/providers/<id>.key` from the shell, plus an auth mode option (`api-key` vs `azure-cli` when supported by the kind), and a **"Validate CLI / Shell Setup"** button (`#provider-validate-btn`).
      3. **`browser` — Browser Sign-In / Portal**: shows an **"Open Provider Portal in Browser"** link/button (`#provider-browser-link`, opens `meta.portalUrl || meta.docs` in a new tab) + endpoint and API key paste field so the user can sign in via browser, paste the key, and validate.
      4. **`endpoint` — Endpoint / Gateway Only**: highlights the endpoint URL, wire API (`responses` / `chat`), auth mode (`api-key` or `none` for local/custom gateways), and optional comma-separated models.
    - Add a live **"Validate registration"** button (`#provider-validate-btn`, alongside `#provider-discover` "Test key & fetch models") that calls `POST /api/providers/validate` and shows a clear green **`Accepted · Valid`** banner (`#provider-validation-banner`) or actionable error message inside the form!
    - Keep all existing `#provider-form` inputs (`name="id" pattern="[a-z][a-z0-9\\-]{1,31}"`, `name="kind"`, `name="label"`, `name="endpoint"`, `name="apiVersion"`, `name="models"`, `name="wireApi"`, `name="envKey"`, `name="key"`, `#provider-discover`, `#provider-model-picker`) and submit guard (`e.target.getAttribute('id') !== 'provider-form'`) intact so `test/provider-form.test.mjs` and `test/architecture-view.test.mjs` pass 100%.

## Acceptance criteria
- [ ] All provider icons in `public/icons/providers/*.svg` are real vector brand marks (including `opencode-go.svg`, `sumopod.svg`, `custom-openai.svg`)
- [ ] Providers tab supports **Cards view**, **List view**, **Routing matrix**, and an **Available Providers directory** with logos and one-click `Register` buttons
- [ ] Registration modal supports all 4 registration options (`api-key`, `cli` command shell, `browser` portal, `endpoint` gateway) and live validation (`POST /api/providers/validate`)
- [ ] `testProviderCredential` in `src/provider-vault.mjs` supports `opencode-go`, `sumopod`, and `auth.mode = 'none'` in addition to `azure-foundry`, `azure-openai`, `openai`, `openrouter`, `anthropic`, and `custom-openai`
- [ ] Registered providers display their validation status (`Accepted · Valid`, `Registered`, `Needs setup`)
- [ ] All existing tests (`test/provider-form.test.mjs`, `test/providers-go-sumopod.test.mjs`, `test/provider-registry.test.mjs`, `test/architecture-view.test.mjs`) and new tests pass (`npm test`)

## How to verify
```bash
node --test test/provider-form.test.mjs test/providers-go-sumopod.test.mjs test/provider-registry.test.mjs test/architecture-view.test.mjs
npm test
node --check src/provider-kinds.mjs src/provider-vault.mjs src/provider-registry.mjs src/server.mjs public/app.js public/catalog.js
```
