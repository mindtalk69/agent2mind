# Task: P4e — Provider-First Agent Assignment with Fleet Compatibility Discovery (Context7 + JEV) & Auto-Apply (Dispatch / Orca / Standalone)

Type: core

## Goal
Make assigning a provider to fleet agents intuitive, evidence-backed, and complete across **agent-dispatch**, **Orca**, and **standalone** CLI runs:
1. **Step 1 — Select Provider First (Radio Button on Cards & List View)**:
   - Add a radio button (`name="selected-provider"`) to every validated provider card in `#providers-catalog` and every row in `#providers-list`.
   - Selecting a provider highlights it and scopes **Assign to agents** (`#providers-assign`) to that provider.
2. **Step 2 — Clever Fleet Compatibility Discovery (Local Adapters + Context7 + JEV)**:
   - Add `researchProviderSupport(agent, provider)` in `src/research.mjs` using Context7 MCP (`https://mcp.context7.com/mcp`) to look up documented provider configuration support for fleet agents.
   - Add `POST /api/providers/:id/compatible-agents` in `src/server.mjs` that inspects every fleet agent (`scanAll().agents`) against `canBind(agentId, provider)`, classifies:
     - **Supported & ready to assign** (with exact `writes` target, e.g. `codex profile`, `goose config.yaml + env`, `pi settings.json + models.json`, `opencode config + env`, `cline providers.json + env`, `qwen env`)
     - **Already configured with another provider** (returned with `alreadyAssignedElsewhere: true`, `currentProvider`, `currentModel`, so the UI has an explicit **"Show agents already using another provider"** option!)
     - **Unsupported / missing adapter** (with optional `research: true` Context7 lookup for documented CLI/provider support and optional `jev: true` JEV suitability check via `checkDecision`).
3. **Step 3 — Save & Sync Agent Settings for Dispatch, Orca & Standalone (`POST /api/providers/assign-batch`)**:
   - Add `POST /api/providers/assign-batch` in `src/server.mjs`: binds all selected `{ agent, model, fallback }` entries in `strategy.json`, and when `applyNow !== false`, runs `S.planChanges(strategy, scan)` + `S.applyPlan(plan, { confirm: true })` so each agent's own config files, `~/.config/agent2mind/env.sh` (`agent-dispatch`), `~/.profile` + `~/.bashrc` (`Orca` & standalone runs), and checked projects' `fleet.json` are all written immediately.

Files:
- src/research.mjs
- src/server.mjs
- public/app.js
- public/style.css
- test/architecture-view.test.mjs
- test/provider-registry.test.mjs

## Detailed Requirements

### 1. `src/research.mjs`
- Export `async function researchProviderSupport(agent, provider, { timeoutMs = 6000, mcpCallImpl } = {})`:
  - Cache results in memory by `${agent.id}:${provider.kind}`.
  - Queries Context7 (`resolve-library-id` for `agent.bin || agent.id`, then `query-docs` for `${bin} ${provider.kind} provider configuration base_url api_key`) — using `mcpCallImpl || mcpCall`.
  - Returns `{ ok: Boolean(docs), source: docs ? 'context7' : 'none', libraryId, docs: docsUrl(...) || null, excerpt: String(...).slice(0, 280), checkedAt }`, never throwing on network failure (`ok: false, source: 'context7', error: ...`).

### 2. `src/server.mjs`
- Add `POST /api/providers/:id/compatible-agents` (using `PR.providerRouteId(url.pathname, 'compatible-agents')`):
  - Looks up `provider = PR.providerById(id)`; if missing, returns `404`.
  - Reads `scan = scanAll()`, `strategy = S.loadStrategy(scan)`, `state = PR.providerState(strategy, scan)`.
  - Builds compatibility rows for all agents in `scan.agents` (plus any `ADAPTERS` key not in `scan.agents`):
    - `const check = canBind(agentId, provider);`
    - `const binding = state.bindings.find((b) => b.agent === agentId);`
    - `const currentProvider = binding?.provider || 'native';`
    - Row shape:
      ```js
      {
        agent: agentId,
        label: check.adapter?.label || agentId,
        ready: !!seen?.ready,
        dispatchable: seen?.id ? seen.dispatchable !== false : false,
        supported: check.ok,
        experimental: !!check.experimental,
        writes: check.adapter?.writes || null,
        note: check.adapter?.note || check.reason || null,
        currentProvider,
        currentModel: binding?.model || seen?.model?.value || null,
        alreadyAssignedHere: currentProvider === provider.id,
        alreadyAssignedElsewhere: Boolean(currentProvider && currentProvider !== 'native' && currentProvider !== provider.id),
        context7: null
      }
      ```
  - If `b.research === true`, run `researchProviderSupport(seen || { id: agentId, bin: agentId }, provider)` in parallel for unsupported agents (`!row.supported`) and attach to `row.context7`.
  - If `b.jev === true`, call `checkDecision(...)` once for the compatible agents and attach `{ outcome, detail, via }` as `jev` in the response (failing closed to `{ outcome: 'unavailable', detail: ... }` if no key or error).
  - Return `200 { ok: true, provider, agents: rows, jev }`.
- Add `POST /api/providers/assign-batch`:
  - Accepts `{ providerId, assignments = [], applyNow = true }`.
  - Validates `provider = PR.providerById(providerId)`; if missing, `404`.
  - Validates `Array.isArray(assignments) && assignments.length > 0`; otherwise `400`.
  - Loads `scan = scanAll()` and `let strategy = S.loadStrategy(scan)`.
  - Calls `strategy = PR.bindProvider(strategy, { agent: row.agent, provider: provider.id, model: row.model || '', fallback: row.fallback || [] }).strategy` for each row.
  - Saves `S.saveStrategy(strategy)`.
  - If `applyNow !== false`:
    - Runs `const plan = S.planChanges(strategy, scan);`
    - Runs `const applied = S.applyPlan(plan, { confirm: true });`
    - Invalidates `cache = { at: 0, value: null }` and returns `200 { ok: true, providerId: provider.id, bound: assignments.map((r) => r.agent), applied, providers: PR.providerState(strategy, scan) }`.
  - Otherwise invalidates `cache` and returns `200 { ok: true, providerId: provider.id, bound: assignments.map((r) => r.agent), applied: null, providers: PR.providerState(strategy, scan) }`.

### 3. `public/app.js` & `public/style.css`
- Track `let SELECTED_PROVIDER_ID = '';` and `let BIND_COMPAT = null;` (plus `let BIND_SHOW_EXISTING = false;`).
- In `renderProviderCatalog()`:
  - If `validated.length` and (!`SELECTED_PROVIDER_ID` || !validated.some((p) => p.id === SELECTED_PROVIDER_ID)), set `SELECTED_PROVIDER_ID = validated[0].id`.
  - Add `<input type="radio" class="provider-select-radio" name="selected-provider" value="${esc(p.id)}" ${p.id === SELECTED_PROVIDER_ID ? 'checked' : ''} aria-label="Select ${esc(label)}" />` to both `.provider-fleet-card .hd` (in `#providers-catalog`) and `.provider-list-cell` (in `#providers-list`), and add `.is-selected` class when `p.id === SELECTED_PROVIDER_ID`.
  - Update `#providers-assign` label (`Assign to agents` or `Assign · ${SELECTED_PROVIDER_ID}`) when a provider is selected.
- In `providerBindModalHtml()` & `openProviderBindModal(providerId)`:
  - Pick `const activeId = providerId || SELECTED_PROVIDER_ID || validatedProviders[0]?.id || ''`.
  - Render:
    - Provider selector `<select id="bind-provider-select">` (allowing switching between registered providers)
    - Checkbox **`Show agents already assigned to another provider`** (`id="bind-show-assigned"`, `BIND_SHOW_EXISTING`)
    - Action buttons: **`Check fleet with Context7`** (`id="bind-research-btn"`) and **`Verify with JEV`** (`id="bind-jev-btn"`)
    - **Compatible Fleet Agents** table: checkbox (`data-batch-agent`), agent id + readiness/dispatchable/writes badges, current provider status (`native` / `this provider` / `Currently: <other>`), model dropdown (`data-batch-model`, populated from the selected provider's models), fallback dropdown (`data-batch-fallback`).
    - **Unsupported / Other Fleet Agents** `<details>` section showing agents without a local adapter yet and any Context7 documentation links/excerpts returned.
    - Checkbox **`Apply to agent configs, env.sh (dispatch), and profile/bashrc (Orca & standalone) on save`** (`id="bind-apply-now"`, `checked`).
    - **`Save & Apply Selected Agents`** button (`id="bind-batch-save"`), which POSTs to `/api/providers/assign-batch`, displays the written config paths in `#bind-apply-result`, calls `await load(true)`, and refreshes the modal!
- Keep `providerBindingRows` / `[data-provider-bind]` working if needed or keep the existing `test/architecture-view.test.mjs` assertions updated cleanly.

## Acceptance criteria
- [ ] Validated provider cards and list rows have a radio button (`name="selected-provider"`) to select the provider first before clicking **Assign to agents**
- [ ] `POST /api/providers/:id/compatible-agents` returns fleet compatibility per agent, including `alreadyAssignedElsewhere`, `writes`, `dispatchable`, optional Context7 documentation (`research: true`), and optional JEV check (`jev: true`)
- [ ] `POST /api/providers/assign-batch` binds all selected agents and (by default) applies their own config files + `env.sh` + `.profile`/`.bashrc` + `fleet.json` so they are immediately ready for `agent-dispatch`, Orca, and standalone runs
- [ ] UI provides an explicit toggle to show/hide agents already configured with another provider
- [ ] All tests (`npm test`) and syntax checks pass

## How to verify
```bash
node --test test/architecture-view.test.mjs test/provider-registry.test.mjs test/provider-form.test.mjs
npm test
node --check src/research.mjs src/server.mjs public/app.js
```
