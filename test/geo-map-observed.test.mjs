import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

function loadMap() {
  const sandbox = {
    document: { createElement: () => ({ getContext: () => null }), addEventListener() {}, removeEventListener() {}, documentElement: {} },
    localStorage: { getItem: () => null, setItem() {} },
    matchMedia: () => ({ matches: false }),
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    performance: { now: () => 0 },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(new URL('../public/geo-map.js', import.meta.url), 'utf8'), sandbox);
  return sandbox.A2MGeoMap;
}

const sin = { lat: 1.36, lon: 103.99, place: 'Singapore', country: 'SG', iata: 'SIN', source: 'Cloudflare cf-ray', vendor: 'Cloudflare' };
const cgk = { lat: -6.13, lon: 106.66, place: 'Jakarta', country: 'ID', iata: 'CGK', source: 'AWS CloudFront x-amz-cf-pop', vendor: 'AWS CloudFront' };

test('observed edge pins are drawn once per PoP with every agent that entered there', () => {
  const { buildModel } = loadMap()._model;
  const snapshot = {
    host: { id: 'host:h', label: 'h', status: 'known', lat: 1.35, lon: 103.82 },
    endpoints: [], arcs: [], unknown: [],
    observed: { agents: {
      codex: { hosts: [{ host: 'chatgpt.com', edgePin: sin }, { host: 'ab.chatgpt.com', edgePin: sin }] },
      pi: { hosts: [{ host: 'openrouter.ai', edgePin: sin }] },
      dsh: { hosts: [{ host: 'api.deepseek.com', edgePin: cgk }] },
      muse: { hosts: [{ host: 'api.meta.ai', edgePin: null }] },
      bad: { hosts: [{ host: 'x.example', edgePin: { lat: 999, lon: 0 } }] },
    } },
  };
  const model = buildModel(snapshot, [], [], {});
  const pins = model.nodes.filter((n) => n.kind === 'observed');
  assert.deepEqual(Array.from(pins, (p) => p.label).sort(), ['CGK · Jakarta', 'SIN · Singapore']);
  const s = pins.find((p) => p.label.startsWith('SIN'));
  assert.equal(s.plane, 'EDGE');
  assert.deepEqual([...s.agents].sort(), ['codex', 'pi']);
  assert.deepEqual([...s.hosts].sort(), ['ab.chatgpt.com', 'chatgpt.com', 'openrouter.ai']);
  assert.ok(!model.nodes.some((n) => n.kind === 'provider'), 'an edge pin is never a provider location');
});

test('an anchored origin pin is drawn on its own plane', () => {
  const { buildModel } = loadMap()._model;
  const origin = { lat: 50.1, lon: 8.7, place: 'eu-central-1', country: 'DE', confidence: 'ANCHORED', source: 'aws ip-ranges.json' };
  const model = buildModel({ host: null, endpoints: [], arcs: [], unknown: [],
    observed: { agents: { worker: { hosts: [{ host: 'inference.example.com', originPin: origin }] } } } }, [], [], {});
  const [pin] = model.nodes.filter((n) => n.kind === 'observed');
  assert.equal(pin.plane, 'ORIGIN');
  assert.equal(pin.label, 'eu-central-1');
});

test('a documented country-level origin is drawn at its point and named by country', () => {
  const { buildModel } = loadMap()._model;
  const cn = { lat: 31.23, lon: 121.47, place: 'CN', country: 'CN', precision: 'country', confidence: 'ANCHORED', basis: 'provider-documented', source: 'https://cdn.deepseek.com/policies/en-US/deepseek-privacy-policy.html' };
  const model = buildModel({ host: null, endpoints: [], arcs: [], unknown: [],
    observed: { agents: { dsh: { hosts: [{ host: 'api.deepseek.com', edgePin: cgk, originPin: cn }] } } } }, [], [], {});
  const origin = model.nodes.find((n) => n.kind === 'observed' && n.plane === 'ORIGIN');
  assert.equal(origin.label, 'China');
  assert.equal(origin.basis, 'provider-documented');
  assert.equal(origin.precision, 'country');
  assert.deepEqual([origin.lat, origin.lon], [31.23, 121.47]);
  assert.ok(model.nodes.some((n) => n.kind === 'observed' && n.plane === 'EDGE' && n.label.startsWith('CGK')), 'edge kept beside origin');
});

test('project lists are sorted by name once, where state arrives, case-insensitive and natural', () => {
  const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(app, /S = await r\.json\(\);[\s\S]{0,200}S\.scan\.projects\.sort\(byProjectName\);\s*render\(\);/);
  const src = app.slice(app.indexOf('function byProjectName('), app.indexOf('// The project\'s own app icon'));
  const byProjectName = new Function(`${src}; return byProjectName;`)();
  const names = ['sim-koreksi', 'Agent2mind', 'p10', 'p2', 'fleet-geo'].map((name) => ({ name }));
  assert.deepEqual(names.sort(byProjectName).map((p) => p.name), ['Agent2mind', 'fleet-geo', 'p2', 'p10', 'sim-koreksi']);
});
