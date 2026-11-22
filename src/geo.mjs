import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { lookup, resolveCname } from 'node:dns/promises';
import { isIP } from 'node:net';
import { STATE_DIR } from './paths.mjs';
import { backupFile } from './backup.mjs';

export const GEO_TTL = 86_400_000;
const BACKOFF = 900_000;
const CACHE_FILE = path.join(STATE_DIR, 'geo-cache.json');
const exec = promisify(execFile);

// Rounded display anchors, not racks or inference sites. Reviewed 2026-11-21.
// Azure region names: https://learn.microsoft.com/en-us/azure/reliability/availability-zones-region-support
// AWS names: https://docs.aws.amazon.com/global-infrastructure/latest/regions/aws-regions.html
export const CLOUD_REGIONS = Object.fromEntries([
  ['eastus', 37.5, -79], ['eastus2', 37.5, -79], ['westus', 37, -120], ['westus2', 47.5, -120.5],
  ['centralus', 41.6, -93.6], ['westeurope', 52.1, 5.3], ['northeurope', 53.3, -6.3],
  ['swedencentral', 60.7, 17.1], ['uksouth', 51.5, -0.1], ['southeastasia', 1.35, 103.82],
  ['eastasia', 22.3, 114.2], ['japaneast', 35.7, 139.7], ['australiaeast', -33.9, 151.2],
  ['ap-southeast-1', 1.35, 103.82], ['ap-southeast-2', -33.9, 151.2], ['ap-northeast-1', 35.7, 139.7],
  ['us-east-1', 37.5, -79], ['us-east-2', 40, -83], ['us-west-1', 37, -120], ['us-west-2', 45.5, -122.7],
  ['eu-central-1', 50.1, 8.7], ['eu-west-1', 53.3, -6.3], ['eu-west-2', 51.5, -0.1]
].map(([label, lat, lon]) => [label, { label, lat, lon }]));
// City proxies from https://controlplane.tailscale.com/derpmap/default (P9a review).
export const DERP_REGIONS = Object.fromEntries([
  ['sin', 'Singapore', 1.35, 103.82], ['hkg', 'Hong Kong', 22.3, 114.2], ['tok', 'Tokyo', 35.7, 139.7],
  ['syd', 'Sydney', -33.9, 151.2], ['lax', 'Los Angeles', 34.1, -118.2], ['sjc', 'San Jose', 37.3, -121.9],
  ['sea', 'Seattle', 47.61, -122.33], ['ord', 'Chicago', 41.9, -87.6], ['dfw', 'Dallas', 32.8, -96.8],
  ['nyc', 'New York', 40.7, -74], ['iad', 'Northern Virginia', 38.9, -77.5], ['fra', 'Frankfurt', 50.1, 8.7],
  ['ams', 'Amsterdam', 52.37, 4.9], ['lhr', 'London', 51.5, -0.1], ['par', 'Paris', 48.9, 2.4],
  ['blr', 'Bengaluru', 13, 77.6], ['dxb', 'Dubai', 25.2, 55.3]
].map(([code, label, lat, lon]) => [code, { label, lat, lon }]));
// P9a established no verified ingress coordinates for these hosts. Keep the
// curated policy explicit; anycast ingress is never a company's headquarters.
export const STATIC_ENDPOINTS = Object.fromEntries([
  'api.openai.com', 'api.anthropic.com', 'openrouter.ai', 'opencode.ai',
  'ai.sumopod.com', 'api.deepseek.com', 'api.typesafe.ai'
].map((name) => [name, { source: 'static-endpoint', accuracy: 'anycast-ingress' }]));

export function projectEquirectangular(point, { width = 720, height = 360 } = {}) {
  if (!point || !Number.isFinite(point.lat) || !Number.isFinite(point.lon) ||
    Math.abs(point.lat) > 90 || Math.abs(point.lon) > 180) return null;
  return { x: (point.lon + 180) * width / 360, y: (90 - point.lat) * height / 180 };
}

export function readGeoCache({ file = CACHE_FILE } = {}) {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (data?.entries && typeof data.entries === 'object' && !Array.isArray(data.entries)) {
      const fields = ['lat', 'lon', 'source', 'label', 'ip', 'edge', 'cdn', 'fetchedAt', 'stale', 'lastError', 'failedAt', 'retryAt'];
      return { version: 1, entries: Object.fromEntries(Object.entries(data.entries)
        .filter(([, entry]) => entry && typeof entry === 'object' && !Array.isArray(entry))
        .map(([key, entry]) => [key, Object.fromEntries(fields.filter((field) => Object.hasOwn(entry, field)).map((field) => [field, entry[field]]))])) };
    }
  } catch { /* Missing or malformed cache is an offline unknown, not a page failure. */ }
  return { version: 1, entries: {} };
}

export function writeGeoCache(cache, { file = CACHE_FILE } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  try {
    backupFile(file);
    fs.writeFileSync(tmp, JSON.stringify(cache) + '\n', { mode: 0o600 });
    fs.chmodSync(tmp, 0o600);
    fs.renameSync(tmp, file);
  } finally { try { fs.unlinkSync(tmp); } catch { /* Already renamed. */ } }
}

function hostname(provider) {
  try {
    const url = new URL(provider.endpoint || provider.baseUrl);
    return ['https:', 'http:'].includes(url.protocol) ? url.hostname.toLowerCase().replace(/^\[|\]$/g, '') : '';
  } catch { return ''; }
}
const local = (name, host) => name === 'localhost' || name === '::1' || /^127\./.test(name) ||
  name.endsWith('.local') || name === host.hostname;
const hostKey = (host) => `host:${host.hostname || 'local host'}`;
const endpointKey = (provider) => `endpoint:${provider.id}:${hostname(provider)}`;
const edgeKey = (provider) => `edge:${provider.id}:${hostname(provider)}`;
const CDN_EDGE = [['cf-ray', /-([A-Z]{3})$/, 'cloudflare'], ['x-amz-cf-pop', /^([A-Z]{3})\d/, 'cloudfront'],
  ['x-served-by', /-([A-Z]{3})$/, 'fastly']];
// The CDN edge a request entered through, from the response headers the edge
// itself sets. It is the ingress nearest this host, never where inference runs.
export function edgeFromHeaders(headers) {
  for (const [header, pattern, cdn] of CDN_EDGE) {
    const value = String(headers?.get?.(header) || '').trim().split(/[,\s]+/).pop();
    const pop = value.match(pattern)?.[1];
    if (pop) return { edge: pop, cdn };
  }
  return null;
}
function edgeOf(provider, cache, now) {
  const entry = cache.entries[edgeKey(provider)];
  if (!entry || !/^[A-Z]{3}$/.test(entry.edge || '') || !Number.isFinite(entry.fetchedAt)) return {};
  return { edge: { pop: entry.edge, cdn: String(entry.cdn || 'cdn'), stale: entry.stale === true || now - entry.fetchedAt >= GEO_TTL } };
}
function configured(value) {
  if (typeof value !== 'string') return value;
  try { return JSON.parse(value); } catch {
    const [lat, lon, ...label] = value.split(',');
    return { lat: lat?.trim() ? Number(lat) : null, lon: lon?.trim() ? Number(lon) : null, label: label.join(',').trim() };
  }
}
function known(identity, point, source, accuracy, extra = {}) {
  return { ...identity, lat: point.lat, lon: point.lon, location: point.label || null,
    source, accuracy, status: 'known', freshness: 'fresh', stale: false, fetchedAt: null, ...extra };
}
function cached(identity, entry, now) {
  if (!projectEquirectangular(entry) || !Number.isFinite(entry.fetchedAt) || entry.fetchedAt < 0 || entry.fetchedAt > 8.64e15 ||
    !['tailscale-derp', 'ip-geo', 'dns-region'].includes(entry.source)) return null;
  const stale = entry.stale === true || now - entry.fetchedAt >= GEO_TTL;
  const accuracy = { 'tailscale-derp': 'relay-proxy', 'dns-region': 'logical-region' }[entry.source] || 'approximate-ingress';
  return known(identity, entry, entry.source, accuracy, {
    fetchedAt: entry.fetchedAt, stale, freshness: stale ? 'stale' : 'fresh',
    ...(entry.failedAt ? { failedAt: entry.failedAt, lastError: 'lookup-failed' } : {})
  });
}
const unknown = (identity, reason) => ({ ...identity, lat: null, lon: null, source: 'none',
  accuracy: 'unknown', status: 'unknown', freshness: 'unknown', stale: false, reason });

/** Agents fleet-geo observed connecting to this hostname (see src/fleetgeo.mjs). */
export function observersOf(observations, hostname) {
  const name = String(hostname || '').toLowerCase();
  if (!name) return [];
  return Object.entries(observations?.agents || {}).flatMap(([agent, o]) => {
    const h = (o.hosts || []).find((x) => x.host === name);
    return h ? [{ agent, observedAt: o.observedAt, plane: h.plane, edgeOrg: h.edgeOrg, region: h.region }] : [];
  });
}

// Synchronous read-only request path. No subprocess, DNS, fetch or cache writes.
// observations: readFleetObservations() output; adds what agents were seen calling.
export function buildGeoSnapshot({ providers = [], bindings = [], host = {}, file = CACHE_FILE, now = Date.now(), observations = null } = {}) {
  const cache = readGeoCache({ file });
  const identity = { id: hostKey(host), label: host.hostname || 'local host' };
  const declared = [configured(process.env.AGENT2MIND_HOST_GEO), configured(host.geo)].find((p) => projectEquirectangular(p));
  const hostPoint = declared ? known(identity, declared, 'host-config', 'operator-declared')
    : cached(identity, cache.entries[hostKey(host)], now) || unknown(identity, 'set host coordinates or enable background observation');
  const endpoints = providers.filter((p) => p && p.id).map((provider) => {
    const observedBy = observersOf(observations, hostname(provider));
    return { ...locate(provider, observedBy), ...edgeOf(provider, cache, now), ...(observedBy.length ? { observedBy } : {}) };
  });
  function locate(provider, observedBy) {
    const name = hostname(provider);
    const id = { id: provider.id, label: provider.label || provider.name || provider.id, hostname: name };
    const geo = configured(provider.geo);
    if (projectEquirectangular(geo)) return known(id, geo, 'provider-config', 'operator-declared');
    const region = CLOUD_REGIONS[String(provider.region || '').toLowerCase()];
    if (region) return known(id, region, 'static-region', 'logical-region');
    // An observed unicast address inside a cloud's published region: measured, not inferred.
    const seen = observedBy.find((o) => o.plane === 'ENDPOINT' && o.region);
    if (seen) return known(id, seen.region, 'observed-region', 'published-prefix', { fetchedAt: Date.parse(seen.observedAt) || null });
    const saved = cached(id, cache.entries[endpointKey(provider)], now);
    if (saved) return saved;
    if (name && local(name, host)) return hostPoint.status === 'known'
      ? { ...hostPoint, ...id, source: 'local', inheritedFrom: hostPoint.id }
      : unknown(id, 'local host location unknown');
    const fixed = STATIC_ENDPOINTS[name];
    if (projectEquirectangular(fixed)) return known(id, fixed, fixed.source, fixed.accuracy);
    const azureRegion = name.match(/^([a-z0-9]+)\.api\.cognitive\.microsoft\.com$/)?.[1];
    if (azureRegion && CLOUD_REGIONS[azureRegion]) return known(id, CLOUD_REGIONS[azureRegion], 'static-region', 'logical-region');
    return unknown(id, /\.(openai\.azure\.com|services\.ai\.azure\.com)$/.test(name)
      ? 'custom resource endpoint — set region' : fixed ? 'unverified anycast ingress — set region or coordinates' : 'no location evidence');
  }
  const arcs = hostPoint.status !== 'known' ? [] : endpoints.filter((e) => e.status === 'known').flatMap((endpoint) => {
    const agents = [...new Set(bindings.filter((b) => (b.providerId || b.provider) === endpoint.id && b.agent).map((b) => b.agent))];
    return agents.length ? [{ from: hostPoint.id, to: endpoint.id, agents, evidence: 'binding', active: false,
      stale: hostPoint.stale || endpoint.stale }] : [];
  });
  return { host: hostPoint, endpoints, arcs, unknown: [hostPoint, ...endpoints].filter((p) => p.status === 'unknown'), updatedAt: now,
    observed: observations?.available ? { source: 'fleet-geo observe_endpoints', agents: observations.agents } : null };
}

// Only global addresses may be disclosed to the optional fixed geo service.
function publicIP(ip) {
  if (isIP(ip) === 4) {
    const [a, b, c] = ip.split('.').map(Number);
    return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && (b === 168 || b === 0 || (b === 88 && c === 99))) ||
      (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) || (a === 203 && b === 0 && c === 113));
  }
  if (isIP(ip) !== 6) return false;
  const [first, second] = ip.split(':').map((part) => parseInt(part || '0', 16));
  return first >= 0x2000 && first <= 0x3fff && first !== 0x2002 &&
    !(first === 0x2001 && (second < 0x200 || second === 0xdb8)) &&
    !(first === 0x3fff && second < 0x1000);
}
// A cloud endpoint's DNS alias often names its region (a custom Azure resource is
// an alias of <region>.api.cognitive.microsoft.com). That is configuration
// evidence, unlike geo-IP of an anycast edge, and needs no third-party lookup.
export function regionFromHostname(name) {
  const token = String(name || '').toLowerCase().match(/^([a-z0-9]+)\.api\.cognitive\.microsoft\.com\.?$/)?.[1] ||
    String(name || '').toLowerCase().match(/\.([a-z]{2}-[a-z]+-\d)\.amazonaws\.com\.?$/)?.[1];
  return token && CLOUD_REGIONS[token] ? CLOUD_REGIONS[token] : null;
}
async function aliasRegion(name, resolveCnameImpl) {
  let current = name;
  for (let hop = 0; hop < 6; hop++) {
    const region = regionFromHostname(current);
    if (region) return region;
    let next;
    try { next = (await resolveCnameImpl(current))[0]; } catch { return null; }
    if (!next || next === current) return null;
    current = next.replace(/\.$/, '');
  }
  return null;
}

async function ipPoint(ip, fetchImpl) {
  const response = await fetchImpl(`https://ipwho.is/${ip || ''}`, { redirect: 'error', signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw Error('lookup-failed');
  const data = await response.json();
  const point = { lat: data.latitude, lon: data.longitude };
  if (data.success !== true || !projectEquirectangular(point)) throw Error('invalid-response');
  return { ...point, source: 'ip-geo' };
}
const refreshing = new Map();
export function refreshGeoCache(options = {}) {
  const file = options.file || CACHE_FILE;
  if (refreshing.has(file)) return refreshing.get(file);
  const job = refresh({ ...options, file }).finally(() => refreshing.delete(file));
  refreshing.set(file, job);
  return job;
}
// edgeFetchImpl is opt-in (the server passes fetch): the probe is a HEAD to the
// provider's own origin, the host agents already call, with no credentials.
async function refresh({ providers = [], host = {}, file, fetchImpl = globalThis.fetch, edgeFetchImpl = null, resolveCnameImpl = resolveCname, now = Date.now() }) {
  const cache = readGeoCache({ file });
  const jobs = [{ key: hostKey(host), resolve: async () => {
    let relay = host.relay;
    if (relay === undefined) {
      try { relay = JSON.parse((await exec('tailscale', ['status', '--json'], { timeout: 3000, maxBuffer: 1024 * 1024 })).stdout)?.Self?.Relay; } catch { /* Optional local source. */ }
    }
    if (DERP_REGIONS[relay]) return { ...DERP_REGIONS[relay], source: 'tailscale-derp' };
    if (host.ipGeo === true || process.env.A2M_GEO_HOST_IP === 'on') return ipPoint('', fetchImpl);
    throw Error('no-relay-observation');
  } }];
  for (const provider of providers) {
    const name = hostname(provider);
    if (edgeFetchImpl && provider?.id && name && !local(name, host) && !isIP(name)) {
      jobs.push({ key: edgeKey(provider), resolve: async () => {
        const origin = new URL(provider.endpoint || provider.baseUrl).origin;
        const response = await edgeFetchImpl(origin + '/', { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(5000) });
        const edge = edgeFromHeaders(response.headers);
        if (!edge) throw Error('no-edge-header');
        return edge;
      } });
    }
    // Operator-declared locations win in the snapshot; observing them is wasted work.
    if (!name || local(name, host) || projectEquirectangular(configured(provider.geo)) ||
      CLOUD_REGIONS[String(provider.region || '').toLowerCase()]) continue;
    jobs.push({ key: endpointKey(provider), resolve: async () => {
      const region = await aliasRegion(name, resolveCnameImpl);
      if (region) return { lat: region.lat, lon: region.lon, label: region.label, source: 'dns-region' };
      if (provider.ipGeo !== true) throw Error('no-region-alias');
      const addresses = isIP(name) ? [name] : (await Promise.race([
        lookup(name, { all: true }), new Promise((_, reject) => { const timer = setTimeout(() => reject(Error('dns-timeout')), 5000); timer.unref(); })
      ])).map((a) => a.address);
      const ips = [...new Set(addresses)].sort();
      if (!ips.length || ips.some((ip) => !publicIP(ip))) throw Error('non-public-address');
      const points = await Promise.all(ips.map((ip) => ipPoint(ip, fetchImpl)));
      if (points.some((p) => Math.abs(p.lat - points[0].lat) > 1 || Math.abs(p.lon - points[0].lon) > 1)) throw Error('multiple-regions');
      return { ...points[0], ip: ips[0] };
    } });
  }
  let changed = false;
  await Promise.all(jobs.map(async ({ key, resolve }) => {
    const previous = cache.entries[key];
    const usable = previous && (projectEquirectangular(previous) || typeof previous.edge === 'string');
    if (previous && (now < previous.retryAt || (!previous.stale && usable && now - previous.fetchedAt < GEO_TTL))) return;
    changed = true;
    try { cache.entries[key] = { ...await resolve(), fetchedAt: now }; }
    catch { cache.entries[key] = { ...(previous || {}), stale: true, lastError: 'lookup-failed', failedAt: now, retryAt: now + BACKOFF }; }
  }));
  if (changed) writeGeoCache(cache, { file });
  return cache;
}
