# Task: P9a — geography map data sources & spike

Type: research

## Goal
Choose the data sources for the start-overview geography map and state its honest limits: host public-IP geolocation, tailnet/DERP relay regions, provider endpoint regions, and Azure resource regions. Document the source/accuracy/cache/privacy table and one clear recommendation for P9b (`src/geo.mjs`).

Files:
- docs/dashboard-map-spike.md

## Classification and review
- Complexity: bounded research/specification.
- Incorrect-result impact: routine (docs only; guides P9b implementation).
- Base: `main` (`b5c0ce6`)

## Scope
- In scope:
  - Create `docs/dashboard-map-spike.md` covering:
    1. **What the map plots** (hosts running agents + registered provider endpoints + arcs from host to active/bound provider endpoints; never packet-level request tracing).
    2. **Source / Accuracy / Cache / Privacy / Failure table** for each plotted entity:
       - **Local host (`orca` / `mlk-server`)**: optional operator override (`AGENT2MIND_HOST_GEO` or state config `{label, lat, lon}`), Tailscale `tailscale status --json` (`Self.Relay` DERP code → curated static DERP region coordinate table, zero external HTTP leak), or opt-in background keyless HTTPS IP-geo lookup (`https://ipwho.is/` or `https://ipapi.co/json/`) cached on disk (`$AGENT2MIND_STATE/geo-cache.json`, mode 600).
       - **Azure Foundry / Azure OpenAI endpoints** (`*.openai.azure.com`, `*.services.ai.azure.com`): parsed from resource/region metadata when declared on the provider record (`provider.region` / `provider.geo`) or static Azure region table (`eastus`, `eastus2`, `westus2`, `westeurope`, `swedencentral`, `southeastasia`, etc.); if the subdomain is a custom resource name (`fender-2765-resource.openai.azure.com`) without an explicit region, report `unknown` until `provider.region` is set or discovered — never guess a city from an opaque resource slug.
       - **First-party cloud provider endpoints** (`api.openai.com`, `api.anthropic.com`, `openrouter.ai`, `opencode.ai`, `ai.sumopod.com`, `api.deepseek.com`, `api.typesafe.ai`): curated static primary anycast/ingress region coordinates with an explicit `anycast / logical region` accuracy label, or opt-in DNS + IP geolocation cached in `geo-cache.json`.
       - **Local / loopback endpoints** (`127.0.0.1`, `localhost`, `*.local`): plotted at the local host coordinate (or labelled `local host`) with zero external lookup.
    3. **Offline, unknown, and stale rules**:
       - Every plotted point must name its `source` (`static-region`, `tailscale-derp`, `provider-config`, `ip-geo`, `local`) and `freshness` (`fresh`, `stale`, `unknown`).
       - Unknown coordinates are listed in an explicit **Unknown location** strip beside/below the SVG map and never plotted at `(0, 0)` ("Null Island") or guessed.
       - A failed background refresh preserves the last cached coordinate and marks it `stale: true` with `fetchedAt`.
    4. **Cache TTL & wire privacy**:
       - Cache file: `$AGENT2MIND_STATE/geo-cache.json` (mode `0600`), default TTL `24h` (`86_400_000` ms), failure backoff `15m`.
       - Background refresh only: `GET /api/setup` or `GET /api/geo` reads the in-memory / disk cache synchronously and never blocks a page load on an external network call.
       - No paid API key required (if an optional provider key is ever supported, it must live in the provider vault, never in git or query strings).
    5. **Concrete recommendation for P9b (`src/geo.mjs` interface)**:
       - `resolveGeo({ providers, bindings, host, cache }) -> { host, endpoints[], arcs[], unknown[], updatedAt }`
       - Equirectangular SVG projection (`viewBox="0 0 720 360"`, `x = (lon + 180) * 2`, `y = (90 - lat) * 2`), inline SVG, zero external map tiles or runtime dependencies.

## Acceptance criteria
- [ ] every plotted field names its real source, or is dropped
- [ ] offline, stale, and unknown states are defined, never guessed or plotted at (0,0)
- [ ] the lookup needs no paid key (or any optional key goes to the vault)
- [ ] cache TTL (24h) and exact data sent over the wire are written down
- [ ] includes a clear interface recommendation for P9b (`src/geo.mjs`)

## How to verify
```bash
test -s docs/dashboard-map-spike.md
npm test
```

## Constraints
- Only create `docs/dashboard-map-spike.md`; do not modify any other file.
- Do not commit `package-lock.json`.
