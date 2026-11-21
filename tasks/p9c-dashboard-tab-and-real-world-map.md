# Task: P9c — Separate Dashboard and Fleet tabs + Real Natural Earth World Map + Agent Token Telemetry

Type: ui

## Goal
1. Split **Dashboard** and **Fleet** into separate tabs, with **Dashboard** (`#tab-dashboard`) as the first (default) page and **Fleet** (`#tab-fleet`) restored to its dedicated fleet management layout.
2. Enrich the **Dashboard** tab (`#start-overview` inside `#tab-dashboard`) with summary KPI cards covering **Providers** (count, models, active bindings), **Fleets / Agents** (ready vs total agents, coordinators, dispatchable), **Projects** (total projects, projects with `fleet.json`, total dispatches), and **Agent Tokens** (total observed tokens, input/output breakdown, per-agent token headroom and per-agent observed tokens in the Agent overview table).
3. Replace the synthetic 8-polygon boxy map in `renderGeoMap()` with a **real world map** in equirectangular projection (`viewBox="0 0 720 360"`, `x = (lon + 180) * 2`, `y = (90 - lat) * 2`) using the pre-generated Natural Earth 110m coastline polygons (`/home/orca/.cache/agent2mind-ne110m/ne_110m_land_path.txt`) and country boundary lines (`/home/orca/.cache/agent2mind-ne110m/ne_110m_borders_path.txt`).

Files:
- public/index.html
- public/app.js
- public/style.css
- test/geo.test.mjs
- test/architecture-view.test.mjs

## Detailed Requirements

### 1. Tab Separation (`public/index.html` and `public/app.js`)
- In `public/index.html`:
  - Update `<nav class="tabs" id="tabs">`:
    ```html
    <nav class="tabs" id="tabs">
      <button class="tab on" data-tab="dashboard">Dashboard</button>
      <button class="tab" data-tab="fleet">Fleet</button>
      <button class="tab" data-tab="providers">Providers</button>
      <button class="tab" data-tab="projects">Projects</button>
      <button class="tab" data-tab="tooling">Tooling</button>
      <button class="tab" data-tab="architecture">Architecture</button>
      <span class="tab-indicator" id="tab-indicator" aria-hidden="true"></span>
    </nav>
    ```
  - Add `<div class="tabpane" id="tab-dashboard">` right above `#tab-fleet`:
    ```html
    <div class="tabpane" id="tab-dashboard">
    <section id="start-overview" aria-label="Fleet geography and agent overview"></section>
    </div>
    ```
  - Add `hidden` to `<div class="tabpane" id="tab-fleet" hidden>` and remove `<section id="start-overview" ...></section>` from `#tab-fleet`, so `#tab-fleet` starts directly with `<section class="kpis" id="kpis"></section>` followed by the `Fleet` panel and the `Why it breaks` / `Spend observed` panels, just like before.
- In `public/app.js`:
  - Update `const TABS = ['dashboard', 'fleet', 'providers', 'projects', 'tooling', 'architecture'];`
  - Update `hashTarget(hash)` and `showTab(name, push, mode)` so empty hash (`''`), `'#dashboard'`, or unknown hashes open `'dashboard'` as the first page, while `'#fleet'`, `'#providers'`, `'#projects'`, `'#tooling'`, and `'#architecture'` (and `'#simulator'`) open their respective tabs:
    ```js
    function hashTarget(hash) {
      const raw = String(hash || '').replace(/^#/, '').split('?')[0];
      const first = raw.split('/')[0];
      if (!first || first === 'dashboard') return { tab: 'dashboard', mode: '' };
      if (first === 'providers') return { tab: 'providers', mode: '' };
      if (AM && AM.parseArchHash) {
        if (first === 'simulator' || first === 'architecture') return AM.parseArchHash(hash);
        if (TABS.includes(first)) return { tab: first, mode: '' };
        return { tab: 'dashboard', mode: '' };
      }
      return { tab: TABS.includes(first) ? first : 'dashboard', mode: '' };
    }
    ```
  - In `showTab(name, push, mode)`:
    `if (!TABS.includes(name)) name = 'dashboard';`
  - Do **NOT** modify `public/arch-model.js` (its `AM.parseArchHash` unit test in `test/architecture-model.test.mjs` must remain untouched and passing).

### 2. Real World Map (`renderGeoMap(geo)` in `public/app.js` & `public/style.css`)
- Read the exact Natural Earth 110m equirectangular SVG path strings from:
  - `/home/orca/.cache/agent2mind-ne110m/ne_110m_land_path.txt` (124 coastline rings in `0..720 × 0..360`)
  - `/home/orca/.cache/agent2mind-ne110m/ne_110m_borders_path.txt` (308 country boundary lines in `0..720 × 0..360`)
- Define `const WORLD_LAND_PATH = '...';` and `const WORLD_BORDERS_PATH = '...';` right inside or immediately after `function renderGeoMap(geo)` (between `function renderGeoMap(` and `async function loadProviderCatalog()`, because `test/geo.test.mjs` slices `app.js` from `function renderGeoMap(` to `async function loadProviderCatalog()`).
- Inside `renderGeoMap(geo)`:
  - Keep `viewBox="0 0 720 360"` and the exact `xy(p)` equirectangular projection `({ x: (p.lon + 180) * 2, y: (90 - p.lat) * 2 })`.
  - **IMPORTANT**: Do NOT add any extra `<circle ` tags for graticules or decorations, because `test/geo.test.mjs` asserts `assert.equal((html.match(/<circle /g) || []).length, 3);` for the 1 host + 2 endpoint markers! Use `<path>` or `<rect>` for all background, graticule, land, border, and equator elements.
  - Render `<g class="geo-grid">` with 30° latitude/longitude graticule `<path>` lines plus an equator/prime-meridian `<path class="geo-equator" d="M0 180H720M360 0V360"/>`.
  - Render `<g class="geo-land"><path d="${WORLD_LAND_PATH}"/></g>` and `<g class="geo-borders"><path d="${WORLD_BORDERS_PATH}"/></g>`.
  - Keep `<g class="geo-arcs">${arcs}</g>` and `<g class="geo-markers">${markers}</g>`, plus the existing `.geo-disclaimer` and `.geo-location-status` list (`Unknown location: ...` and `Stale location: ...`) so all `test/geo.test.mjs` assertions pass.
- In `public/style.css`:
  - Style `.geo-map-wrap svg`, `.geo-land`, `.geo-borders`, `.geo-equator`, `.geo-grid`, `.geo-arc`, `.geo-marker-host`, and `.geo-marker-endpoint` so the world continents, islands, and borders look sharp, cartographic, and legible in both dark and light themes.

### 3. Dashboard Overview: Providers, Fleets, Projects & Agent Tokens (`renderStartOverview()` in `public/app.js`)
- Keep `renderStartOverview()` between `function renderGeoMap(` and `async function loadProviderCatalog()` and ensure it works even when called in `test/geo.test.mjs`'s minimal VM context (`{ S: { scan: { agents: [] } }, PROVIDER_SETUP: { geo: snapshot }, esc, $ }`).
- Inside `renderStartOverview()`:
  - Define a self-contained number formatter:
    `const fmtNum = (n) => (n >= 1e9 ? (n / 1e9).toFixed(2) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(n ?? 0));`
  - Compute summary metrics safely from `S` and `PROVIDER_SETUP`:
    - `agents = S?.scan?.agents || []`
    - `readyAgents = S?.summary?.ready ?? agents.filter((a) => a.ready).length`
    - `totalAgents = S?.summary?.agents ?? agents.length`
    - `coordinators = (S?.scan?.coordinators || []).length`
    - `providersList = PROVIDER_SETUP?.providers || S?.providers?.providers || []`
    - `bindingsList = PROVIDER_SETUP?.bindings || S?.providers?.bindings || []`
    - `boundAgents = bindingsList.filter((b) => b.provider && b.provider !== 'native').length`
    - `providerModels = providersList.reduce((sum, p) => sum + ((p.models || []).length), 0)`
    - `projectsList = S?.scan?.projects || []`
    - `projectsCount = S?.summary?.projects ?? projectsList.length`
    - `projectsWithFleet = projectsList.filter((p) => p.hasFleet || (p.fleetAgents && p.fleetAgents.length)).length`
    - `dispatchesCount = S?.summary?.dispatches ?? 0`
    - `spendTotal = S?.spend?.total || { input: 0, output: 0, total: 0 }`
    - `byAgentSpend = S?.spend?.byAgent || {}`
  - Render inside `$('#start-overview').innerHTML`:
    1. **Dashboard KPI strip** (`<div class="kpis dashboard-kpis">`):
       - **Fleet ready**: `${readyAgents}/${totalAgents}` (`${coordinators} coordinators · ${agents.filter((a) => a.dispatchable !== false).length} dispatchable`)
       - **Providers**: `${providersList.length}` (`${providerModels} models · ${boundAgents} bound agents`)
       - **Projects & fleets**: `${projectsCount}` (`${projectsWithFleet} project fleets · ${dispatchesCount} dispatches`)
       - **Agent tokens**: `${fmtNum(spendTotal.total || 0)}` (`${fmtNum(spendTotal.input || 0)} in / ${fmtNum(spendTotal.output || 0)} out`)
    2. **Dashboard Main Grid** (`<div class="dashboard-main-grid">`):
       - `${renderGeoMap(PROVIDER_SETUP?.geo)}`
       - `<div class="overview-table-wrap"><table class="overview-table"><caption>Agent overview &amp; tokens</caption><thead><tr><th>Agent</th><th>Status</th><th>Model</th><th>Provider</th><th>Token headroom</th><th>Observed tokens</th></tr></thead><tbody>...</tbody></table></div>`
         - Each agent row shows:
           - `<th>${esc(a.id)}</th>`
           - `<td>${esc(a.ready === false ? 'setup required' : (c.status || 'ready'))}</td>`
           - `<td>${esc(c.model || a.model?.value || 'unknown')}</td>`
           - `<td>${esc(c.provider || 'unknown')}</td>`
           - `<td title="${esc(c.tokenSource || 'Not exposed by agent')}">${esc(c.tokenHeadroom || 'unknown')}</td>`
           - `<td>${esc(agSpend ? `${fmtNum(agSpend.total ?? ((agSpend.input || 0) + (agSpend.output || 0)))} (${fmtNum(agSpend.input || 0)} in / ${fmtNum(agSpend.output || 0)} out)` : '0')}</td>`

## Acceptance criteria
- [ ] `Dashboard` (`data-tab="dashboard"`, `#tab-dashboard`) is the first and default active tab; `Fleet` (`data-tab="fleet"`, `#tab-fleet`) is a separate second tab containing its original Fleet layout
- [ ] Dashboard displays summary KPIs for Fleet/Agents, Providers, Projects/Fleets, and Agent Tokens, plus the World Geography Map and the Agent overview & tokens table
- [ ] `renderGeoMap()` renders the real Natural Earth 110m world coastline (`WORLD_LAND_PATH`) and borders (`WORLD_BORDERS_PATH`) in `720×360` equirectangular coordinates without adding extra `<circle>` tags
- [ ] `test/geo.test.mjs` and `test/architecture-view.test.mjs` are updated/extended to test the new `Dashboard` tab and real world map, and the entire test suite (`npm test`) passes

## How to verify
```bash
node --test test/geo.test.mjs test/architecture-view.test.mjs test/architecture-model.test.mjs
npm test
node --check public/app.js
```
