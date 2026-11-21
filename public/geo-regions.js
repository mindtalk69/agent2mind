/*
 * Provider geography anchors for the dashboard map (public/geo-map.js).
 *
 * Curated display anchors only — rounded coordinates, never racks, inference
 * sites, traffic observations or geo-IP. Two evidence tiers:
 *
 *   configured — a region token parsed from a configured endpoint or an
 *     explicit region (e.g. Azure `*.region.*`). Plotted solid.
 *   approx     — a single-vendor public HQ used ONLY when the endpoint names
 *     that vendor and carries no region. Plotted dashed with "approx".
 *
 * DECISION (router / unknown endpoints): OMIT from the map and count them in
 * the "unknown location" badge instead. Rationale: a router HQ (OpenRouter,
 * "vendor", "native") is not endpoint geography — plotting it dashed would
 * still assert a location the configuration never states, violating the
 * no-inference footer ("no traffic or model-location inference"). Single
 * vendors with a stable public HQ keep the dashed approx treatment; anything
 * that routes, multiplexes, or cannot be parsed is omitted, never guessed.
 *
 * Region tables mirror src/geo.mjs CLOUD_REGIONS (same reviewed sources:
 * Azure https://learn.microsoft.com/en-us/azure/reliability/availability-zones-region-support
 * and AWS https://docs.aws.amazon.com/global-infrastructure/latest/regions/aws-regions.html).
 * Keep the two files in sync when either changes.
 *
 * Loads as a classic script (sets globalThis.A2MGeoRegions) and under node
 * (imported for side effects by test/geo-regions.test.mjs). No dependencies.
 */
(function (root) {
  'use strict';

  // label -> rounded display anchor. Same values as src/geo.mjs CLOUD_REGIONS.
  const CLOUD_REGIONS = {
    eastus: { label: 'eastus', lat: 37.5, lon: -79 },
    eastus2: { label: 'eastus2', lat: 37.5, lon: -79 },
    westus: { label: 'westus', lat: 37, lon: -120 },
    westus2: { label: 'westus2', lat: 47.5, lon: -120.5 },
    centralus: { label: 'centralus', lat: 41.6, lon: -93.6 },
    westeurope: { label: 'westeurope', lat: 52.1, lon: 5.3 },
    northeurope: { label: 'northeurope', lat: 53.3, lon: -6.3 },
    swedencentral: { label: 'swedencentral', lat: 60.7, lon: 17.1 },
    uksouth: { label: 'uksouth', lat: 51.5, lon: -0.1 },
    southeastasia: { label: 'southeastasia', lat: 1.35, lon: 103.82 },
    eastasia: { label: 'eastasia', lat: 22.3, lon: 114.2 },
    japaneast: { label: 'japaneast', lat: 35.7, lon: 139.7 },
    australiaeast: { label: 'australiaeast', lat: -33.9, lon: 151.2 },
    'ap-southeast-1': { label: 'ap-southeast-1', lat: 1.35, lon: 103.82 },
    'ap-southeast-2': { label: 'ap-southeast-2', lat: -33.9, lon: 151.2 },
    'ap-northeast-1': { label: 'ap-northeast-1', lat: 35.7, lon: 139.7 },
    'us-east-1': { label: 'us-east-1', lat: 37.5, lon: -79 },
    'us-east-2': { label: 'us-east-2', lat: 40, lon: -83 },
    'us-west-1': { label: 'us-west-1', lat: 37, lon: -120 },
    'us-west-2': { label: 'us-west-2', lat: 45.5, lon: -122.7 },
    'eu-central-1': { label: 'eu-central-1', lat: 50.1, lon: 8.7 },
    'eu-west-1': { label: 'eu-west-1', lat: 53.3, lon: -6.3 },
    'eu-west-2': { label: 'eu-west-2', lat: 51.5, lon: -0.1 }
  };

  // Single-vendor public headquarters, rounded. Dashed + "approx" only.
  // Routers and marketplaces are deliberately ABSENT here (see DECISION above).
  const PROVIDER_HQ = {
    openai: { label: 'OpenAI · San Francisco (approx)', lat: 37.77, lon: -122.41 },
    anthropic: { label: 'Anthropic · San Francisco (approx)', lat: 37.79, lon: -122.4 },
    google: { label: 'Google · Mountain View (approx)', lat: 37.42, lon: -122.08 },
    deepseek: { label: 'DeepSeek · Beijing (approx)', lat: 39.9, lon: 116.4 },
    xai: { label: 'xAI · Burlingame (approx)', lat: 37.58, lon: -122.36 },
    moonshot: { label: 'Moonshot · Beijing (approx)', lat: 39.9, lon: 116.41 },
    alibaba: { label: 'Alibaba · Hangzhou (approx)', lat: 30.27, lon: 120.15 },
    minimax: { label: 'MiniMax · Shanghai (approx)', lat: 31.23, lon: 121.47 },
    nvidia: { label: 'NVIDIA · Santa Clara (approx)', lat: 37.35, lon: -121.97 },
    microsoft: { label: 'Microsoft · Redmond (approx)', lat: 47.67, lon: -122.12 },
    zhipu: { label: 'Zhipu · Beijing (approx)', lat: 39.91, lon: 116.42 },
    sumopod: { label: 'Sumopod · Jakarta (approx)', lat: -6.2, lon: 106.85 }
  };

  // Hostname fragment -> HQ key for single-vendor endpoints without a region.
  const HOST_HQ = [
    ['api.openai.com', 'openai'],
    ['api.anthropic.com', 'anthropic'],
    ['generativelanguage.googleapis.com', 'google'],
    ['aiplatform.googleapis.com', 'google'],
    ['api.deepseek.com', 'deepseek'],
    ['api.x.ai', 'xai'],
    ['api.moonshot.ai', 'moonshot'],
    ['api.moonshot.cn', 'moonshot'],
    ['dashscope.aliyuncs.com', 'alibaba'],
    ['api.minimax.chat', 'minimax'],
    ['api.minimaxi.com', 'minimax'],
    ['integrate.api.nvidia.com', 'nvidia'],
    ['api.zhipu.ai', 'zhipu'],
    ['open.bigmodel.cn', 'zhipu'],
    ['ai.sumopod.com', 'sumopod']
  ];

  // Router / multiplexing / non-geographic endpoints: omit, never plot.
  const ROUTER_HOSTS = ['openrouter.ai', 'opencode.ai'];
  const ROUTER_IDS = new Set(['openrouter', 'vendor', 'native', 'none', 'proxy']);

  function hostname(endpoint) {
    try {
      const url = new globalThis.URL(String(endpoint || ''));
      if (url.protocol !== 'https:' && url.protocol !== 'http:') return '';
      return url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    } catch { return ''; }
  }

  function regionFromHost(name) {
    // Azure cognitive-services style: <region>.api.cognitive.microsoft.com
    const azure = name.match(/^([a-z0-9]+)\.api\.cognitive\.microsoft\.com$/);
    if (azure && CLOUD_REGIONS[azure[1]]) return CLOUD_REGIONS[azure[1]];
    return null;
  }

  /*
   * Resolve a provider to map coordinates from configuration only.
   * Input: { endpoint, region, providerId }. Never touches traffic or geo-IP.
   * Returns { lat, lon, label, source } with source 'configured' | 'approx',
   * or null when the endpoint must be omitted (router/unknown, see DECISION).
   */
  function resolveProviderLocation(input) {
    const p = input || {};
    const region = String(p.region || '').trim().toLowerCase();
    if (region && CLOUD_REGIONS[region]) {
      const r = CLOUD_REGIONS[region];
      return { lat: r.lat, lon: r.lon, label: r.label, source: 'configured' };
    }
    const name = hostname(p.endpoint);
    if (!name) return null;
    if (ROUTER_HOSTS.some((h) => name === h || name.endsWith('.' + h))) {
      return null;
    }
    const id = String(p.providerId || '').trim().toLowerCase();
    if (ROUTER_IDS.has(id)) return null;
    // Custom Azure resource endpoints without a parseable region carry no
    // location evidence: omit rather than fall back to a vendor HQ.
    if (/\.openai\.azure\.com$|\.services\.ai\.azure\.com$/.test(name)) return null;
    const fromHost = regionFromHost(name);
    if (fromHost) {
      return { lat: fromHost.lat, lon: fromHost.lon, label: fromHost.label, source: 'configured' };
    }
    for (const [fragment, key] of HOST_HQ) {
      if (name === fragment || name.endsWith('.' + fragment)) {
        const hq = PROVIDER_HQ[key];
        return { lat: hq.lat, lon: hq.lon, label: hq.label, source: 'approx' };
      }
    }
    return null;
  }

  function isRouterEndpoint(endpoint, providerId) {
    const name = hostname(endpoint);
    if (!name) return true;
    if (ROUTER_HOSTS.some((h) => name === h || name.endsWith('.' + h))) return true;
    return ROUTER_IDS.has(String(providerId || '').trim().toLowerCase());
  }

  root.A2MGeoRegions = {
    CLOUD_REGIONS,
    PROVIDER_HQ,
    ROUTER_HOSTS,
    resolveProviderLocation,
    isRouterEndpoint
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
