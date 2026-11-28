import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { projectEquirectangular, buildGeoSnapshot, refreshGeoCache, readGeoCache, writeGeoCache, GEO_TTL } from '../src/geo.mjs';

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-geo-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, 'geo.json');
}
const host = { hostname: 'test-host', geo: { lat: 1.35, lon: 103.82, label: 'Singapore' } };
const providers = [{ id: 'azure', endpoint: 'https://secret:password@custom.openai.azure.com/?key=secret', region: 'eastus2' },
  { id: 'opaque', endpoint: 'https://fender-2765-resource.openai.azure.com' },
  { id: 'local', endpoint: 'http://localhost:8080' }];

test('projection accepts real zero coordinates, rejects missing, nonnumeric and out of range', () => {
  assert.deepEqual(projectEquirectangular({ lat: 0, lon: 0 }), { x: 360, y: 180 });
  assert.deepEqual(projectEquirectangular({ lat: 90, lon: -180 }), { x: 0, y: 0 });
  for (const point of [null, {}, { lat: null, lon: 0 }, { lat: '1', lon: 0 }, { lat: 91, lon: 0 }, { lat: 0, lon: Infinity }]) assert.equal(projectEquirectangular(point), null);
});

test('snapshot resolves declared/region/local points, excludes unknown arcs and ignores fallbacks', (t) => {
  const snapshot = buildGeoSnapshot({ host, providers, bindings: [{ agent: 'codex', provider: 'azure', fallback: ['local'] }, { agent: 'pi', providerId: 'opaque' }], file: fixture(t) });
  assert.equal(snapshot.host.status, 'known');
  assert.equal(snapshot.endpoints[0].source, 'static-region');
  assert.equal(snapshot.endpoints[2].lat, host.geo.lat);
  assert.equal(snapshot.unknown[0].id, 'opaque');
  assert.match(snapshot.unknown[0].reason, /set region/);
  assert.equal(snapshot.arcs.length, 1);
  assert.equal(snapshot.arcs[0].to, 'azure');
  assert.doesNotMatch(JSON.stringify(snapshot), /password|key=secret/);
});

test('background refresh persists relay observations, expiry/failure preserves coordinates, recovery clears stale', async (t) => {
  const file = fixture(t);
  await refreshGeoCache({ file, host: { hostname: 'relay-host', relay: 'sin' }, now: 1000 });
  let snapshot = buildGeoSnapshot({ file, host: { hostname: 'relay-host' }, now: 1001 });
  assert.equal(snapshot.host.source, 'tailscale-derp');
  assert.equal(snapshot.host.stale, false);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  await refreshGeoCache({ file, host: { hostname: 'relay-host', relay: 'invalid' }, now: 1000 + GEO_TTL });
  snapshot = buildGeoSnapshot({ file, host: { hostname: 'relay-host' }, now: 1001 + GEO_TTL });
  assert.equal(snapshot.host.lat, 1.35);
  assert.equal(snapshot.host.stale, true);
  assert.equal(snapshot.host.fetchedAt, 1000);
  assert.ok(snapshot.host.lastError);
  assert.ok(snapshot.host.failedAt);
  await refreshGeoCache({ file, host: { hostname: 'relay-host', relay: 'sin' }, now: 1000 + GEO_TTL * 2 });
  assert.equal(buildGeoSnapshot({ file, host: { hostname: 'relay-host' }, now: 1001 + GEO_TTL * 2 }).host.stale, false);
  assert.equal(buildGeoSnapshot({ file, host: { hostname: 'other-host' } }).host.status, 'unknown');
});

test('optional public egress refresh uses fixed service only and preserves failed lookup', async (t) => {
  const file = fixture(t);
  const h = { hostname: 'ip-host', relay: null, ipGeo: true };
  let calls = 0;
  await refreshGeoCache({ file, host: h, now: 1000, fetchImpl: async (url, options) => {
    calls++; assert.equal(url, 'https://ipwho.is/'); assert.equal(options.redirect, 'error');
    return { ok: true, json: async () => ({ success: true, latitude: 10, longitude: 20 }) };
  } });
  assert.equal(calls, 1);
  await refreshGeoCache({ file, host: h, now: 1000 + GEO_TTL, fetchImpl: async () => { throw Error('private credential text'); } });
  const point = buildGeoSnapshot({ file, host: h, now: 1001 + GEO_TTL }).host;
  assert.equal(point.lat, 10); assert.equal(point.stale, true);
  assert.doesNotMatch(JSON.stringify(point), /private credential/);
});

test('snapshot performs no network, validates cache and ties endpoints to hostname', (t) => {
  const file = fixture(t);
  const previous = globalThis.fetch;
  globalThis.fetch = () => { throw Error('network called'); };
  try {
    writeGeoCache({ entries: { 'endpoint:azure:old.example': { lat: 20, lon: 10, fetchedAt: Date.now() } } }, { file });
    const s = buildGeoSnapshot({ file, providers: [{ id: 'azure', endpoint: 'https://new.example' }], host: { hostname: 'unknown' } });
    assert.equal(s.unknown.length, 2); assert.equal(s.arcs.length, 0);
    fs.writeFileSync(file, '{broken');
    assert.deepEqual(readGeoCache({ file }), { version: 1, entries: {} });
    assert.equal(buildGeoSnapshot({ file, host: { geo: { lat: null, lon: null } } }).host.status, 'unknown');
  } finally { globalThis.fetch = previous; }
});

test('overview renders SVG points/arcs, stale and unknown text without plotting unknowns', (t) => {
  const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const functions = app.slice(app.indexOf('function renderGeoMap('), app.indexOf('async function loadProviderCatalog()'));
  let html = '';
  const snapshot = buildGeoSnapshot({ host, providers, bindings: [{ agent: 'codex', provider: 'azure' }], file: fixture(t) });
  snapshot.endpoints[0].stale = true;
  const seen = {};
  const el = (id) => ({ set innerHTML(v) { seen[id] = v; }, get innerHTML() { return seen[id] || ''; },
    set textContent(v) { seen[id + ':text'] = v; }, hidden: false,
    setAttribute() {}, classList: { toggle() {}, add() {}, remove() {} } });
  const context = vm.createContext({ S: { scan: { agents: [] } }, PROVIDER_SETUP: { geo: snapshot },
    esc: (s) => String(s).replaceAll('<', '&lt;'), human: (n) => String(n ?? 0),
    window: {}, document: { addEventListener() {}, getElementById: () => null },
    $: (id) => { if (!(id in seen)) { seen[id] = ''; } return el(id); } });
  vm.runInContext(functions + '\nrenderStartOverview();', context);
  html = seen['#geo-map-host'] || '';
  assert.match(html, /viewBox="0 0 720 360"/);
  assert.match(html, /geo-marker-host/); assert.match(html, /geo-marker-endpoint/);
  assert.match(html, /class="geo-arc/);
  assert.equal((html.match(/<circle /g) || []).length, 3);
  const badge = seen['#geo-unknown'] || '';
  assert.match(badge, /Unknown location: opaque/);
  assert.match(badge, /Stale location: azure/);
});

test('regional Azure subdomains resolve, opaque names and unverified API hosts stay unknown', (t) => {
  const s = buildGeoSnapshot({ file: fixture(t), host, providers: [
    { id: 'regional', endpoint: 'https://eastus2.api.cognitive.microsoft.com' },
    { id: 'custom', endpoint: 'https://eastus2-custom.openai.azure.com' },
    { id: 'openai', endpoint: 'https://api.openai.com/v1' },
    { id: 'invalid', geo: { lat: 100, lon: 0 } }
  ] });
  assert.equal(s.endpoints[0].lat, 37.5);
  assert.deepEqual(s.unknown.map((p) => p.id), ['custom', 'openai', 'invalid']);
});

test('cached endpoints inherit expiry and local endpoints inherit host staleness', (t) => {
  const file = fixture(t);
  writeGeoCache({ entries: {
    'host:relay-host': { lat: 1, lon: 2, source: 'tailscale-derp', fetchedAt: 1000 },
    'endpoint:remote:example.com': { lat: 3, lon: 4, source: 'ip-geo', fetchedAt: 1000 }
  } }, { file });
  const s = buildGeoSnapshot({ file, now: 1000 + GEO_TTL, host: { hostname: 'relay-host' }, providers: [
    { id: 'local', endpoint: 'http://127.0.0.2:8000' }, { id: 'remote', endpoint: 'https://example.com' }
  ], bindings: [{ agent: 'pi', providerId: 'remote' }] });
  assert.ok(s.host.stale); assert.ok(s.endpoints.every((p) => p.stale)); assert.ok(s.arcs[0].stale);
});

test('host environment override supports JSON and comma syntax, invalid values fall through', (t) => {
  const before = process.env.AGENT2MIND_HOST_GEO;
  t.after(() => { if (before === undefined) delete process.env.AGENT2MIND_HOST_GEO; else process.env.AGENT2MIND_HOST_GEO = before; });
  const file = fixture(t);
  for (const value of ['20,30,Declared host', '{"lat":20,"lon":30,"label":"Declared host"}']) {
    process.env.AGENT2MIND_HOST_GEO = value;
    assert.equal(buildGeoSnapshot({ host, file }).host.lat, 20);
  }
  process.env.AGENT2MIND_HOST_GEO = ',,invalid';
  assert.equal(buildGeoSnapshot({ host, file }).host.lat, host.geo.lat);
});

test('endpoint refresh never discloses private, reserved or local addresses', async (t) => {
  const file = fixture(t);
  let calls = 0;
  await refreshGeoCache({ file, host: { hostname: 'private-test', relay: 'sin' }, fetchImpl: async () => { calls++; throw Error('unexpected disclosure'); }, providers: [
    '127.0.0.1', '10.0.0.1', '100.64.0.1', '192.168.1.1', '169.254.1.1', '[::1]', '[fd00::1]', '[2001:db8::1]', '[2001:0db8::1]', '[2001:0000::1]', '[3fff::1]'
  ].map((ip, i) => ({ id: `private-${i}`, endpoint: `http://${ip}`, ipGeo: true })) });
  assert.equal(calls, 0);
});

test('setup and geo routes return cache-only snapshots behind the existing token gate', { timeout: 30000 }, async (t) => {
  const { spawn } = await import('node:child_process');
  const net = await import('node:net');
  const file = fixture(t), dir = path.dirname(file);
  const listener = net.createServer();
  await new Promise((resolve) => listener.listen(0, '127.0.0.1', resolve));
  const port = listener.address().port;
  await new Promise((resolve) => listener.close(resolve));
  const registry = path.join(dir, 'providers.json');
  fs.writeFileSync(registry, JSON.stringify({ providers: [{ id: 'azure', kind: 'azure', region: 'eastus2', endpoint: 'https://fixture.openai.azure.com' }] }));
  const preload = path.join(dir, 'no-network.mjs');
  fs.writeFileSync(preload, 'globalThis.fetch = () => { throw Error("No external network permitted"); };');
  const child = spawn(process.execPath, ['--import', preload, 'src/server.mjs'], { cwd: new URL('..', import.meta.url), env: {
    ...process.env, HOST: '127.0.0.1', PORT: String(port), A2M_TOKEN: 'geo-test', A2M_ASSESSMENTS: 'off', A2M_FLEET_AUDIT: 'off', A2M_GEO_REFRESH: 'off',
    AGENT2MIND_STATE: dir, AGENT2MIND_AGENT_HOME: dir, AGENT2MIND_PROJECT_ROOTS: dir,
    AGENT2MIND_PROVIDERS: registry, AGENT2MIND_HOST_GEO: '1.35,103.82,Singapore'
  }, stdio: 'ignore' });
  try {
    const base = `http://127.0.0.1:${port}`;
    let ready = false;
    for (let i = 0; i < 100; i++) {
      try { await fetch(base); ready = true; break; } catch { await new Promise((resolve) => setTimeout(resolve, 100)); }
    }
    assert.ok(ready, 'server started');
    assert.equal((await fetch(base + '/api/geo')).status, 401);
    const headers = { authorization: 'Bearer geo-test' };
    const response = await fetch(base + '/api/geo', { headers });
    assert.equal(response.status, 200);
    const geo = await response.json();
    const setupResponse = await fetch(base + '/api/setup', { headers });
    assert.equal(setupResponse.status, 200);
    const setup = await setupResponse.json();
    assert.equal(geo.host.lat, 1.35); assert.equal(geo.endpoints[0].lat, 37.5);
    assert.deepEqual(geo.endpoints, setup.geo.endpoints);
    assert.equal(fs.existsSync(path.join(dir, 'geo-cache.json')), false, 'GET did not create a cache');
  } finally {
    child.kill();
    await new Promise((resolve) => child.exitCode !== null || child.signalCode ? resolve() : child.once('exit', resolve));
  }
});


test('world map embeds detailed Natural Earth coastlines, borders and 30 degree graticules', () => {
  const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const functions = app.slice(app.indexOf('function renderGeoMap('), app.indexOf('function renderStartOverview'));
  const html = vm.runInNewContext(functions + '\nrenderGeoMap(null);', { esc: String });
  const land = html.match(/<g class="geo-land"><path d="([^"]+)"/)[1];
  const borders = html.match(/<g class="geo-borders"><path d="([^"]+)"/)[1];
  assert.equal((land.match(/M/g) || []).length, 124);
  assert.equal((borders.match(/M/g) || []).length, 308);
  assert.ok(land.length > 30000);
  assert.ok(borders.length > 15000);
  for (const data of [land, borders]) {
    const coords = data.match(/-?\d+(?:\.\d+)?/g).map(Number);
    coords.forEach((n, i) => assert.ok(n >= 0 && n <= (i % 2 ? 360 : 720), 'projected coordinate stays inside map'));
  }
  for (const y of [60, 120, 180, 240, 300]) assert.ok(html.includes(`M0 ${y}H720`));
  for (const x of [60, 120, 180, 240, 300, 360, 420, 480, 540, 600, 660]) assert.ok(html.includes(`M${x} 0V360`));
  assert.match(html, /class="geo-equator" d="M0 180H720M360 0V360"/);
  assert.equal((html.match(/<circle /g) || []).length, 0);
  assert.match(html, /Unknown location: geography snapshot unavailable/);
});

test('dashboard summarizes snapshots and renders observed tokens with safe fallbacks', () => {
  const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const functions = app.slice(app.indexOf('function renderGeoMap('), app.indexOf('async function loadProviderCatalog()'));
  const seen = {};
  const el = (id) => ({ set innerHTML(v) { seen[id] = v; }, get innerHTML() { return seen[id] || ''; },
    set textContent(v) { seen[id + ':text'] = v; }, hidden: false,
    setAttribute() {}, classList: { toggle() {}, add() {}, remove() {} } });
  const stub = (S, setup) => vm.createContext({ S, PROVIDER_SETUP: setup,
    esc: (s) => String(s).replaceAll('<', '&lt;'),
    human: (n) => (n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(n ?? 0)),
    window: {}, document: { addEventListener() {}, getElementById: () => null },
    $: (id) => { if (!(id in seen)) seen[id] = ''; return el(id); } });
  const context = stub({
    scan: { agents: [{ id: 'codex', ready: true, model: { value: 'scan-model' } }, { id: '<pi>', ready: false, dispatchable: false }],
      coordinators: [{ id: 'hermes' }] },
    capabilities: { agents: [
      { id: 'codex', capacity: { status: 'busy', activeRuns: 2, provider: 'example', tokenHeadroom: 'ok', tokenSource: '<source>' } },
      { id: '<pi>', capacity: { status: 'idle', tokenHeadroom: 'low' } } ] },
    summary: { ready: 1, agents: 2, drift: ['codex'] },
    health: { agents: { codex: { lastDate: '2026-11-20', byResult: { merged: 2 }, lastNote: 'did the thing' } } },
    assignments: [{ at: '2026-11-21T10:00:00Z', decision: 'delegate', taskId: 't1', selected: { agent: 'codex' }, actor: 'orchestrator', reasons: [] }],
    gate: { byDay: { '2026-11-20': { tokens: 100, accept: 1, escalate: 0 } } },
    spend: { total: { total: 1234567, input: 1230000, output: 4567 }, byAgent: { codex: { input: 2000, output: 30 } } }
  }, { providers: [{ models: ['a', 'b'] }, {}], bindings: [{ agent: 'codex', provider: 'example' }, { agent: 'pi', provider: 'native' }] });
  vm.runInContext(functions + '\nrenderStartOverview();', context);
  const kpis = seen['#dash-kpis'] || '';
  for (const text of ['Fleet ready', '1/2', 'Busy now', 'Attention', 'Providers', 'Tokens', '1.23M',
    '1.23M in / 4.6k out', '2 bindings · 1 bound agents']) assert.ok(kpis.includes(text), text);
  const table = seen['#dash-agent-table'] || '';
  for (const text of ['<th>Status</th>', '<th>Observed tokens</th>', '<th>Trend</th>',
    'busy', 'scan-model', 'example', 'low', '&lt;source>', '2.0k (2.0k in / 30 out)',
    '&lt;pi>', 'setup required', 'Not exposed by agent', 'drift']) assert.ok(table.includes(text), text);
  assert.ok(!table.includes('<pi>'), 'agent id is escaped');
  // Busy agents sort first.
  assert.ok(table.indexOf('dash-agent-codex') < table.indexOf('dash-agent-&lt;pi>'), 'busy first');
  const feed = seen['#activity-feed'] || '';
  for (const text of ['delegate · t1 → codex', 'dispatch · codex — merged 2']) assert.ok(feed.includes(text), text);
  assert.ok((seen['#coord-list'] || '').includes('hermes'), 'coordinators listed');
  assert.ok(String(seen['#drift-chip:text'] || '').includes('codex'), 'drift chip names the drifted agent');
  // Missing summarize state still renders zeros, never throws.
  const empty = stub({ scan: { agents: [] } }, null);
  vm.runInContext(functions + '\nDASH_FILTER=null;renderStartOverview();', empty);
  assert.ok((seen['#dash-kpis'] || '').includes('0/0'));
  assert.ok((seen['#dash-agent-table'] || '').includes('no agents match') || (seen['#dash-agent-table'] || '').includes('<tbody></tbody>'));
});

test('a DNS alias that names a cloud region places the endpoint without geo-IP', async (t) => {
  const file = fixture(t);
  const h = { hostname: 'h', relay: null };
  const providers = [
    { id: 'az', endpoint: 'https://fender-1.services.ai.azure.com/openai/v1' },
    { id: 'edge', endpoint: 'https://openrouter.ai/api/v1' },
    { id: 'pinned', endpoint: 'https://pinned.example.com', region: 'uksouth' }
  ];
  const asked = [];
  const aliases = { 'fender-1.services.ai.azure.com': ['eastus2.api.cognitive.microsoft.com.'] };
  await refreshGeoCache({ file, host: h, providers, now: 1000,
    fetchImpl: async () => { throw Error('geo-IP must not be called'); },
    resolveCnameImpl: async (name) => { asked.push(name); if (aliases[name]) return aliases[name]; throw Error('ENODATA'); } });
  assert.deepEqual(asked.sort(), ['fender-1.services.ai.azure.com', 'openrouter.ai']);
  const s = buildGeoSnapshot({ file, host: h, providers, now: 1001 });
  const at = (id) => s.endpoints.find((e) => e.id === id);
  assert.equal(at('az').status, 'known');
  assert.equal(at('az').source, 'dns-region');
  assert.equal(at('az').location, 'eastus2');
  assert.equal(at('edge').status, 'unknown');
  assert.equal(at('pinned').source, 'static-region');
});

test('the CDN edge from response headers labels an endpoint without placing it', async (t) => {
  const file = fixture(t);
  const h = { hostname: 'h', relay: null };
  const providers = [
    { id: 'or', endpoint: 'https://openrouter.ai/api/v1' },
    { id: 'ds', endpoint: 'https://api.deepseek.com/v1' },
    { id: 'plain', endpoint: 'https://plain.example.com/v1' },
    { id: 'lan', endpoint: 'http://localhost:11434/v1' }
  ];
  const headers = {
    'https://openrouter.ai/': { 'cf-ray': '9a1b2c3d4e5f6789-SIN' },
    'https://api.deepseek.com/': { 'x-amz-cf-pop': 'CGK61-P1' },
    'https://plain.example.com/': {}
  };
  const asked = [];
  await refreshGeoCache({ file, host: h, providers, now: 1000,
    fetchImpl: async () => { throw Error('geo-IP must not be called'); },
    resolveCnameImpl: async () => { throw Error('ENODATA'); },
    edgeFetchImpl: async (url, options) => {
      asked.push(url); assert.equal(options.method, 'HEAD'); assert.equal(options.redirect, 'manual');
      return { headers: new Headers(headers[url]) };
    } });
  assert.deepEqual(asked.sort(), ['https://api.deepseek.com/', 'https://openrouter.ai/', 'https://plain.example.com/']);
  const s = buildGeoSnapshot({ file, host: h, providers, now: 1001 });
  const at = (id) => s.endpoints.find((e) => e.id === id);
  assert.deepEqual(at('or').edge, { pop: 'SIN', cdn: 'cloudflare', stale: false });
  assert.deepEqual(at('ds').edge, { pop: 'CGK', cdn: 'cloudfront', stale: false });
  assert.equal(at('or').status, 'unknown', 'an edge is not a provider location');
  assert.equal(at('plain').edge, undefined);
  assert.equal(s.unknown.find((u) => u.id === 'or').edge.pop, 'SIN');
  // Without edgeFetchImpl nothing is probed (tests and offline runs stay offline).
  await refreshGeoCache({ file: fixture(t), host: h, providers, now: 1000,
    fetchImpl: async () => { throw Error('no network'); }, resolveCnameImpl: async () => { throw Error('ENODATA'); } });
});
