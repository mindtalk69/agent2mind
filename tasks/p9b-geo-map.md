# Task: P9b — start overview geography map

Type: ui

## Goal
Render the geography map on the start overview (`#start-overview` on the Fleet tab): an inline equirectangular SVG map showing a marker per known host and registered provider endpoint, arcs from host to bound/active provider endpoints, and an explicit unknown/stale state — backed by `src/geo.mjs` reading from a background cache only.

Files:
- src/geo.mjs
- src/server.mjs
- public/index.html
- public/app.js
- public/style.css
- test/geo.test.mjs

## Classification and review
- Complexity: moderate; pure geo resolver/cache module + route payload + inline SVG overview.
- Incorrect-result impact: routine (read-only visualization on start overview).
- Base: `main` after P9a merge

## Inputs
- `docs/dashboard-map-spike.md` (P9a specification)
- `src/provider-registry.mjs` (`loadProviders`, `resolveBinding`, `defaultTarget`)
- `src/paths.mjs` (`STATE_DIR`)
- `public/app.js` (`renderStartOverview()`, `loadProviderCatalog()`, `/api/setup`)

## Scope
- In scope:
  - `src/geo.mjs`:
    - Curated static coordinate tables for:
      - Cloud regions (e.g. `eastus`, `eastus2`, `westus`, `westus2`, `centralus`, `westeurope`, `northeurope`, `swedencentral`, `uksouth`, `southeastasia`, `eastasia`, `japaneast`, `ap-southeast-1`, `us-east-1`, `us-west-2`, `eu-central-1`, etc.)
      - Tailscale DERP relay codes (`sin`, `hkg`, `tok`, `syd`, `lax`, `sjc`, `sea`, `ord`, `dfw`, `nyc`, `iad`, `fra`, `ams`, `lhr`, `par`, `blr`, `dxb`, etc.)
      - Well-known provider API hosts (`api.openai.com`, `api.anthropic.com`, `openrouter.ai`, `opencode.ai`, `ai.sumopod.com`, `api.deepseek.com`, `api.typesafe.ai`) marked with `source: 'static-endpoint'` and `accuracy: 'anycast-ingress'`
    - Coordinate projection helper: `projectEquirectangular({ lat, lon }, { width = 720, height = 360 }) -> { x, y }` (`lat` in `[-90, 90]`, `lon` in `[-180, 180]`; invalid/missing coordinates return `null`, never `(0, 0)`).
    - Cache persistence at `path.join(STATE_DIR, 'geo-cache.json')` (mode `0600`, TTL 24h = `86_400_000` ms):
      - `readGeoCache({ file })` / `writeGeoCache(cache, { file })`
      - `refreshGeoCache({ providers, host, file, fetchImpl, now })`: resolves any cacheable host/endpoint asynchronously; on lookup failure, keeps the previous cached entry and marks `stale: true, lastError, failedAt` instead of erasing it.
    - Synchronous read-only snapshot builder used on the HTTP request path (`buildGeoSnapshot({ providers, bindings, host, file, now })`):
      - Never performs network I/O or blocks the request path.
      - Resolves host location from: explicit `host.geo` / `process.env.AGENT2MIND_HOST_GEO` (`lat,lon,label`) → cached host entry in `geo-cache.json` (DERP or IP-geo) → `{ status: 'unknown', label: host.hostname || 'local host', source: 'none' }`.
      - Resolves each provider endpoint from: explicit `provider.geo` / `provider.region` (matched against cloud regions) → cached endpoint entry in `geo-cache.json` → loopback/local host match → well-known hostname table → Azure regional subdomain match (e.g. `eastus2.api.cognitive.microsoft.com`, whereas opaque custom resource subdomains like `fender-2765-resource.openai.azure.com` without `region` resolve to `status: 'unknown'`) → `{ status: 'unknown', source: 'none' }`.
      - Builds `arcs` connecting `host` to each provider endpoint that has a known host coordinate, a known endpoint coordinate, and at least one bound agent (`bindings`), plus `unknown` list for any host or provider whose coordinates are unknown.
  - `src/server.mjs`:
    - Include `geo: buildGeoSnapshot(...)` in `GET /api/setup` (and expose `GET /api/geo` returning the same snapshot) without performing network calls on the request path.
    - Trigger background `refreshGeoCache` at startup / periodic interval (`.catch(() => {})`, disabled when `A2M_GEO_REFRESH === 'off'` or in offline tests).
  - `public/index.html`, `public/app.js`, `public/style.css`:
    - In `renderStartOverview()`, render the inline equirectangular SVG map (`#start-geo-map` / `.geo-map-wrap`) alongside the agent overview table:
      - Inline SVG (`viewBox="0 0 720 360"`) with subtle graticule grid lines and simplified continent outlines/landmass silhouettes, host marker (`.geo-marker-host`), provider endpoint markers (`.geo-marker-endpoint`, styled as stale when `stale: true`), and curved SVG `<path class="geo-arc">` arcs from host to bound endpoints.
      - Explicit unknown/stale footer strip listing any host or provider with `status: 'unknown'` (e.g. `Unknown location: azure-foundry-1 (custom resource endpoint — set region)`) and any `stale` markers, never plotting unknown points on the canvas.
  - `test/geo.test.mjs`:
    - Tests for: known coordinates projected and plotted; unknown coordinates excluded from markers/arcs and listed in `unknown`; background refresh caches coordinates and a failed refresh preserves the previous cached point and marks `stale: true`; request-path `buildGeoSnapshot` makes zero network calls; start overview renders inline SVG markers/arcs and explicit unknown state.

## Acceptance criteria
- [ ] the map draws a point only when a coordinate is known; otherwise it shows `unknown`
- [ ] coordinates are cached and refreshed in the background, never on the page request path
- [ ] no tile server and no new runtime dependency; the map is inline SVG
- [ ] a failed lookup leaves the previous cached point and marks it `stale`
- [ ] Existing tests and lint still pass

## How to verify
```bash
node --check src/geo.mjs src/server.mjs
node --test test/geo.test.mjs test/architecture-view.test.mjs
npm test
```

## Constraints
- No new dependencies; inline SVG only.
- Do not commit `package-lock.json`.
