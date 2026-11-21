# P9a — geography map sources and limits

Research date: 2026-11-21. Specification for P9b; no geography service is implemented here.

## Recommendation

Build `src/geo.mjs` as an offline-first resolver of declared metadata, curated region
anchors, and cached observations. Default to **no external geolocation requests**.
Use operator coordinates first, a clearly labelled DERP proxy second, and optional,
background public-IP geolocation last. Provider locations need declared geography,+a documented static region, or an explicitly enabled cached IP lookup. Otherwise
show **Unknown location**. Never assign a provider its company's headquarters.

Choose keyless HTTPS `https://ipwho.is/` for the optional lookup. Its
[official documentation](https://ipwhois.io/documentation) documents HTTPS, requests
without an IP for the caller's address, explicit-IP requests, and application errors
including `success: false`. No paid key is needed; free-service limits and availability
can change. Do not make dashboard availability depend on that service.
[ipapi.co](https://ipapi.co/api/) is an alternative (`https://ipapi.co/json/`), not an
automatic fallback: silently contacting a second company would expand consent.

## What the map plots

- Hosts running agents, initially the local service host (`orca` / `mlk-server`).
  An account label and a hostname are not evidence of two separate machines. Add
  remote hosts only when their own records and locations exist.
- Registered provider endpoints, including unbound ones, with location provenance.
- Arcs from a known host to its active or bound provider endpoints. Binding arcs mean
  configured relationships; mark an arc active only with an existing activity record
  naming that provider. A configured fallback is not evidence that it is in use.

This is never packet-level request tracing. Arcs do not establish a network route,
latency, request count, data residency, or model execution location. DERP is a host
location proxy, not an intermediate hop on the provider arc.

## Source / Accuracy / Cache / Privacy / Failure

The `source` values below describe coordinate provenance, independently of accuracy.
Dynamic entries use the common disk-cache rules below. Static tables ship with the
app and carry a source URL and review date; they do not refresh over HTTP at runtime.

| Entity / source | Accuracy and limits | Cache | Privacy / wire | Failure behavior |
| --- | --- | --- | --- | --- |
| Local host override: `AGENT2MIND_HOST_GEO` JSON or state config `{label, lat, lon}`; `provider-config` | Operator-declared point, not independently measured. Environment override wins over state config. Validate finite numbers and coordinate ranges. | Local configuration; fresh while valid and selected; no network TTL. | Local reads only; coordinates are visible to authorized dashboard viewers. | Invalid override produces a diagnostic, then try the next source; never coerce missing values to zero. |
| Local host: `tailscale status --json`, `Self.Relay` → bundled DERP code table; `tailscale-derp` | Home relay region proxy, potentially far from the host. Not proof that any connection currently uses DERP. | Observe locally in the background; retain last result with `fetchedAt`, 24h TTL. | No external HTTP from this feature; read local daemon output and retain only the selected relay code, label, coordinates and time. Tailscale itself has its own network behavior. | Missing CLI, timeout, permission denial, empty relay or unrecognized/custom code: retain stale same-host evidence or try another available source; otherwise unknown. |
| Local host: opt-in `https://ipwho.is/`; `ip-geo` | Approximate public egress location. NAT, VPN, proxy or exit node may place it elsewhere; not a street address or physical-host measurement. | Disk, 24h; failure backoff 15m. | HTTPS lookup company sees the service's public egress IP and request metadata; request contains no host identity. | Disabled by default. Timeout, invalid JSON, `success: false`, rate limit or invalid coordinates preserves last valid observation as stale; no previous coordinate means unknown. |
| Azure `*.openai.azure.com` / `*.services.ai.azure.com`: `provider.geo`; `provider-config` | Operator-declared `{label, lat, lon}`, not measured infrastructure. | Local record; fresh while selected and unchanged. | No lookup. | Invalid declaration is reported; use a valid declared region if present, otherwise unknown. |
| Azure: explicit `provider.region` or already-discovered resource `location` → bundled Azure region table; `static-region` | Representative resource-region anchor. Resource region does not prove inference location, particularly for global deployments. | Bundled table plus locally stored metadata; discovered metadata retains its original observation timestamp and TTL. | No HTTP for table resolution. New Azure management discovery is outside P9b's geo resolver. | Unsupported region or missing metadata means unknown. Never parse an opaque resource slug into a city. |
| Cloud endpoints: documented curated primary ingress/logical region → static anchor; `static-region` | Always label **anycast / logical region**, never physical server or execution site. This label expresses uncertainty; it does not assert every domain uses anycast. | Bundled, reviewed entries only; no HTTP. | No lookup. | No defensible region entry means unknown, not a fabricated default. Initial domain policy below deliberately supplies no unverified coordinates. |
| Cloud endpoints: opt-in DNS A/AAAA + explicit public-IP lookup; `ip-geo` | Resolver-dependent ingress IP estimate; CDN/anycast or multiple answers prevent inference of backend location. | Cache per hostname and selected public IP, 24h. Retain observed address and lookup time internally. | DNS resolver sees endpoint hostname; geo company receives selected public IP plus service egress IP. Details below. | Disabled by default. No public answer, disagreement, lookup failure or invalid response means stale same-endpoint evidence, or unknown. |
| Local endpoints: `127.0.0.1`, `localhost`, `*.local` (also `::1` and IPv4 loopback range); `local` | Inherits host coordinate and accuracy, labelled **local host**. `.local` is a UI grouping convention here, not proof a device is physically co-located. | Derived from host; inherits its freshness and time. | Zero external lookup, including no DNS for these names. | Unknown host coordinate means endpoint stays in Unknown location labelled local host. |

### Tailnet / DERP anchors

[Tailscale's status type](https://github.com/tailscale/tailscale/blob/main/ipn/ipnstate/ipnstate.go)
identifies `Relay` as a DERP region. The home relay is selected using latency,
as explained in [DERP documentation](https://tailscale.com/docs/reference/derp-servers).
Use only `Self.Relay`; do not infer host geography from tailnet addresses, peer names,
or `100.64.0.0/10` addresses. A home relay is not proof of active relaying.

Seed a small code-to-city table from the
[official DERP map](https://controlplane.tailscale.com/derpmap/default), reviewed
2026-11-21. Example cartographic city anchors: `sin` → Singapore `(1.35, 103.82)`,
`sea` → Seattle `(47.61, -122.33)`, `ams` → Amsterdam `(52.37, 4.90)`.
Coordinates are rounded display anchors, not DERP rack locations. Bundle the table;
do not download the DERP map when a viewer opens the page. Unknown codes stay unknown.

### Azure region anchors and opaque names

Use the programmatic names from Microsoft's
[region list](https://learn.microsoft.com/en-us/azure/reliability/availability-zones-region-support).
These proposed rounded anchors represent broad regions, not datacenter coordinates:

| Region | Published regional location | Display latitude | Display longitude |
| --- | --- | ---: | ---: |
| `eastus` | Virginia | 37.5 | -79.0 |
| `eastus2` | Virginia | 37.5 | -79.0 |
| `westus2` | Washington | 47.5 | -120.5 |
| `westeurope` | Netherlands | 52.1 | 5.3 |
| `swedencentral` | Gävle | 60.7 | 17.1 |
| `southeastasia` | Singapore | 1.35 | 103.82 |

An Azure hostname identifies a resource, not necessarily a region:
`fender-2765-resource.openai.azure.com` is **unknown** until `provider.region` or
`provider.geo` is supplied, or authenticated resource metadata is already available.
Even region-looking text inside a custom name is not authoritative. A static table
translates an explicit region; it cannot discover a missing region.

Azure [deployment types](https://learn.microsoft.com/en-us/azure/foundry/foundry-models/concepts/deployment-types)
include global routing. Label these points **Azure resource region**, not model location.
Do not add ARM calls, credentials, or deployment probing to the map request path.

### First-party / gateway domain policy

Apply the cloud-endpoint rows to each of `api.openai.com`, `api.anthropic.com`,
`openrouter.ai`, `opencode.ai`, `ai.sumopod.com`, `api.deepseek.com`, and
`api.typesafe.ai`. A registered gateway's location says nothing about its downstream
model providers. No verified primary ingress region for these domains was established
by this spike; ship them as unknown by default rather than populate a speculative table.
An operator's valid `provider.geo` / `provider.region` can supply declared geography;
a future curated entry needs a supporting source and the logical-region accuracy label.

Opt-in DNS/IP resolution may provide an approximate ingress point. Deduplicate public
answers and use a stable selection, retaining that IP as evidence. If successfully
geolocated answers conflict on region, treat the refresh as failed with reason
`multiple-regions`: retain a previous valid point as stale, or report unknown if none
exists. Never average answers or pick a supposedly primary region. Never probe the provider's
API, follow its redirects, or send it credentials to locate it. Private/non-global
addresses are not submitted to public geo services; arbitrary private LAN endpoints
remain unknown unless explicitly configured.

## Offline, unknown, stale and provenance rules

Every point has `source` (`static-region`, `tailscale-derp`, `provider-config`,
`ip-geo`, or `local`), `accuracy`, and `freshness` (`fresh`, `stale`, `unknown`).
Keep the underlying evidence reference too: configuration field, region/table version,
relay code, lookup service, or inherited host ID. Endpoint identity comes from the
registered provider ID and sanitized hostname; host identity comes from the supplied
host record. Arc identity comes from bindings or explicit activity evidence. Drop
unsupported fields rather than invent country, city, host identity, activity or traffic.

Valid points require finite numeric `lat` in `[-90, 90]` and `lon` in `[-180, 180]`.
Never use `(0, 0)` as a missing-value sentinel or guessed location. A deliberately
declared real coordinate there is distinct from missing data.

Unknown entities carry `lat: null`, `lon: null`, `freshness: 'unknown'` and a reason
in an explicit **Unknown location** strip beside/below the SVG. Use `source: null`
when no source succeeded (a diagnostic `attemptedSource` may explain failure); never
claim successful provenance for a missing point. Do not render their markers or arcs.
Known endpoint and host records must not disappear just because their location is unknown.

Dynamic evidence is fresh for `86_400_000` ms (24h) after successful `fetchedAt`.
Expiry or a failed background refresh marks retained evidence `freshness: 'stale'`,
`stale: true`; preserve its coordinates and original `fetchedAt`, expose a sanitized
failure reason and `lastAttemptAt`. A failed refresh never advances `fetchedAt`.
Successful recovery clears stale/error flags. Static/configured points are fresh relative
to their bundled/configured source, not a claim of recently measured infrastructure.

Offline startup uses valid disk observations, stale if expired; missing, unreadable or
malformed cache gives unknown without breaking the dashboard. Validate cached records
like external input. Keep stale evidence only for the same host/endpoint identity;
changing a provider hostname or selected host invalidates its old association. Do not
reuse a formerly configured point after its declaration is removed. Local endpoints
inherit host staleness. Style stale points/arcs distinctly and show the observation time.

## Cache, refresh and exact wire privacy

- Disk file: `$AGENT2MIND_STATE/geo-cache.json`, mode `0600`; resolve the directory
  through existing `STATE_DIR` (`src/paths.mjs`). Load into memory at startup.
  Persist only normalized evidence and timestamps, not complete responses, credentials,
  URLs with secrets, or tailnet inventories. Use existing mode-600 backup conventions
  for replacement and an atomic write; report write failure while retaining memory state.
- Default success TTL: **24h (`86_400_000` ms)**. Failure backoff: **15m
  (`900_000` ms)** per lookup identity, longer when `Retry-After` requires it.
  Persist attempt/backoff time so restarts do not create retry storms. Coalesce concurrent
  refreshes; give network and CLI operations bounded timeouts. Do not poll on every GET.
- Background refresh only. `GET /api/setup` or proposed `GET /api/geo` reads the
  in-memory / disk snapshot synchronously and **never waits for external network calls**
  or a Tailscale subprocess. A separate background worker updates the next snapshot.
  Keep the existing token/loopback authorization boundary for precise location data.
- Host opt-in sends exactly an HTTPS `GET https://ipwho.is/`, with no body,
  authentication, cookies, referrer or application identity headers. The service sees
  the egress IP, TLS/HTTP metadata and request time. Normal DNS exposes `ipwho.is`
  to the configured resolver; network observers can see the destination, not HTTPS contents.
- Endpoint opt-in resolves only the parsed hostname via configured DNS, then sends
  `GET https://ipwho.is/<public-IP>` for the selected validated address (or additional
  public answers being checked for consistency). No request body or query string.
  The geo service therefore learns both the target IP and caller's egress IP, but
  receives no provider hostname, URL path, resource/deployment name, binding, model,
  prompt, agent name, API key, tailnet IP or task data. The DNS resolver does learn the
  hostname; authoritative DNS may also observe the lookup.
- Host and endpoint lookup consent are separate, off by default. Never submit loopback,
  `.local`, private, link-local, tailnet or reserved addresses. Lookup destinations are
  fixed HTTPS service URLs; do not fetch user-supplied endpoint URLs or follow redirects.
  Render labels as text and omit URL userinfo, query and fragment from output/logs.
- No paid API key required. If an optional keyed service is ever added, its key belongs
  in the existing provider vault, never git, cached JSON, browser output or query strings.

## P9b interface and integration boundary

```js
resolveGeo({ providers, bindings, host, cache })
// -> { host, endpoints: [], arcs: [], unknown: [], updatedAt }
```

Make this a synchronous, deterministic snapshot resolver: no fetch, DNS, disk writes
or subprocesses inside it. `cache` supplies normalized cached/local observations and
the snapshot evaluation time; the background collector owns I/O. `updatedAt` is the
snapshot time, not a replacement for each point's `fetchedAt`.

Point records should include `{id, label, lat, lon, source, accuracy, freshness,
stale, fetchedAt}` with evidence reference/reason when applicable. `host` and
`endpoints[]` retain all identities including unresolved ones; `unknown[]` indexes
the unresolved records for the strip. `local` points also name their inherited host
source. `arcs[]` references host/endpoint IDs, the binding or activity evidence, and
the worse endpoint freshness; emit drawable arcs only when both points have valid
coordinates. Do not manufacture an active provider from a binding.

Existing integration evidence: `src/server.mjs` assembles `/api/setup` providers and
resolved bindings; `src/provider-registry.mjs` owns provider records and binding
resolution. Its current `normalizeProvider()` does **not** preserve `region` or
`geo`. Those are proposed fields, not working configuration today. P9b must explicitly
validate/preserve them at that boundary (within its approved scope), or state that
only already-available metadata is usable. Do not bypass normalization with a second
provider registry. Host override and geo-cache handling are also proposed behavior.

Render inline SVG with `viewBox="0 0 720 360"`, equirectangular projection:

```js
x = (lon + 180) * 2;
y = (90 - lat) * 2;
```

Use a bundled simple world outline, no external tiles or runtime dependencies.
Arcs are visual relationships, not geodesic routes; split/wrap dateline-crossing
lines and keep coincident/local relationships legible without moving the true point.
Include accessible labels naming source, accuracy and freshness, plus a text list.

P9b verification should cover opaque Azure names, valid region translation, malformed
coordinates/cache, absent Tailscale, lookup disabled/offline, stale preservation,
local inheritance, provider hostname changes, DNS disagreement/private addresses,
unknowns never becoming Null Island, evidence-bound arcs, and GET handlers completing
without awaiting external work. P9a's checks are `test -s docs/dashboard-map-spike.md`
and `npm test`; this document does not claim runtime geography behavior exists.
