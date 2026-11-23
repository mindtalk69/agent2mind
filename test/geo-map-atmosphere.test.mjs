import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

// Official-atmosphere alignment: the sky follows MapLibre's "display a globe
// with an atmosphere" example (full atmosphere at orbital zoom, gone by z7),
// the static official light is the fallback until the Sun engine paints, the
// dashboard speed setting scales packet choreography, selecting an agent
// eases the camera to it, and a lost WebGL context pauses instead of
// freezing. Driven with a fake MapLibre like the activity tests.
function setup() {
  const canvasListeners = {};
  const canvas = {
    addEventListener(ev, fn) { (canvasListeners[ev] ||= []).push(fn); }
  };
  const store = {};
  const frames = [];
  let now = 1000;
  const appended = [];
  class FakeMap {
    constructor(opts) {
      this.opts = opts;
      this.handlers = {};
      this.sources = {};
      this.layers = {};
      this.paint = {};
      this.center = { lng: 115, lat: 1 };
      this.lights = [];
      this.eased = [];
    }
    on(ev, fn) { (this.handlers[ev] ||= []).push(fn); }
    once(ev, fn) { (this.handlers[ev] ||= []).push(fn); }
    addControl() {}
    getCanvas() { return canvas; }
    setProjection(p) { this.projection = p && p.type; }
    isStyleLoaded() { return true; }
    getStyle() { return { layers: [{ id: 'background', type: 'background' }] }; }
    getSource(id) { return this.sources[id]; }
    addSource(id) { this.sources[id] = { data: { type: 'FeatureCollection', features: [] }, setData(d) { this.data = d; } }; }
    getLayer(id) { return this.layers[id]; }
    addLayer(l) { this.layers[l.id] = l; }
    setPaintProperty(layer, prop, val) { (this.paint[layer] ||= {})[prop] = val; }
    setFog(f) { this.fog = f; }
    setSky(s) { this.sky = s; }
    setLight(l) { this.lights.push(l); }
    setLayerZoomRange() {}
    easeTo(o) { this.eased.push(o); this.center = { lng: o.center[0], lat: o.center[1] }; }
    project([lon, lat]) { return { x: 400 + (lon - 115) * 4, y: 210 - (lat - 1) * 4 }; }
    getZoom() { return 1.25; }
    jumpTo(o) { if (o && o.center) this.center = { lng: o.center[0], lat: o.center[1] }; }
    fitBounds() {}
    getCenter() { return this.center; }
    setCenter([lng, lat]) { this.center = { lng, lat }; }
    remove() {}
  }
  let map = null;
  const sandbox = {
    maplibregl: { Map: class extends FakeMap { constructor(o) { super(o); map = this; } }, NavigationControl: class {} },
    document: {
      createElement: (tag) => tag === 'canvas'
        ? { getContext: () => ({}) }
        : { className: '', innerHTML: '', textContent: '', setAttribute() {}, remove() { this.removed = true; } },
      addEventListener() {},
      removeEventListener() {},
      documentElement: { dataset: { theme: 'dark' } },
      visibilityState: 'visible'
    },
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem(k, v) { store[k] = String(v); } },
    matchMedia: () => ({ matches: false }),
    requestAnimationFrame: (fn) => { frames.push(fn); return frames.length; },
    cancelAnimationFrame() {},
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    performance: { now: () => now },
    setTimeout: (fn) => { fn; return 1; },
    clearTimeout() {}
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(new URL('../public/geo-map.js', import.meta.url), 'utf8'), sandbox);
  const host = {
    innerHTML: '',
    clientWidth: 900,
    clientHeight: 420,
    contains: (c) => c === canvas || appended.includes(c),
    appendChild(el) { appended.push(el); return el; },
    dataset: {},
    style: { setProperty() {}, removeProperty() {} }
  };
  const tick = (t) => {
    now = t;
    const fn = frames.shift();
    if (fn) fn(t);
  };
  const fireCanvas = (ev, arg) => { for (const fn of canvasListeners[ev] || []) fn(arg); };
  return { api: sandbox.A2MGeoMap, getMap: () => map, host, store, tick, appended, fireCanvas, setNow: (t) => { now = t; } };
}

const SNAP = {
  host: { status: 'known', id: 'host:sg', label: 'Singapore (host)', lat: 1.35, lon: 103.82 },
  endpoints: [
    { status: 'known', id: 'tokyo', label: 'Tokyo · JP', lat: 35.7, lon: 139.7, source: 'configured' }
  ],
  arcs: [{ from: 'host:sg', to: 'tokyo', agents: ['codex'] }],
  unknown: []
};

test('sky follows the official globe-with-atmosphere ramp; official light is the fallback', () => {
  const t = setup();
  assert.equal(t.api.update(t.host, SNAP, [], [], { busy: new Set() }), true);
  const map = t.getMap();
  assert.deepEqual(JSON.parse(JSON.stringify(map.sky['atmosphere-blend'])),
    ['interpolate', ['linear'], ['zoom'], 0, 1, 5, 1, 7, 0]);
  assert.ok(t.getMap().lights.length >= 2, 'theme fallback light then sun light');
  assert.deepEqual(JSON.parse(JSON.stringify(t.getMap().lights[0].position)), [1.5, 90, 80]);
  assert.equal(t.getMap().lights[0].anchor, 'map');
});

test('speed setting persists and scales packet flight time', () => {
  assert.equal(JSON.stringify(setup().api.SPEED_MODES.sort()), JSON.stringify(['0.5', '1', '2']));
  const fast = setup();
  assert.equal(fast.api.setSpeedMode('2'), 2);
  assert.equal(fast.api.currentSpeed(), 2);
  assert.equal(fast.store['a2m-geo-speed'], '2');
  assert.equal(fast.api.setSpeedMode('bogus'), 1, 'invalid speed falls back to 1x');
  fast.api.setSpeedMode('2');

  // A short dispatch hop flies ~2000 ms at 1x, ~1000 ms at 2x.
  fast.api.update(fast.host, SNAP, [], [], { busy: new Set() });
  assert.equal(fast.api.handleEvent({ kind: 'dispatch', from: 'hermes', agent: 'codex', taskId: 's1' }), true);
  fast.tick(2100);
  const landed = fast.api.activeActivityState();
  assert.equal(landed.transfers.length, 0, '2x transfer landed by t+1100ms');
  assert.ok(landed.fx.some((f) => f.kind === 'ripple'), 'arrival ripple fired');

  const slow = setup();
  slow.api.update(slow.host, SNAP, [], [], { busy: new Set() });
  assert.equal(slow.api.handleEvent({ kind: 'dispatch', from: 'hermes', agent: 'codex', taskId: 's1' }), true);
  slow.tick(2100);
  const flying = slow.api.activeActivityState();
  assert.equal(flying.transfers.length, 1, '1x transfer still in flight at t+1100ms');
});

test('selecting an agent eases the camera to its node; deselect does not move', () => {
  const t = setup();
  assert.equal(t.api.update(t.host, SNAP, [], [], { busy: new Set() }), true);
  const map = t.getMap();
  t.api.selectAgent('codex');
  assert.equal(map.eased.length, 1, 'one smooth focus on select');
  const [lon, lat] = map.eased[0].center;
  assert.ok(Math.abs(lon - 103.82) < 10 && Math.abs(lat - 1.35) < 10,
    `focus lands on the host cluster, got [${lon}, ${lat}]`);
  assert.ok(map.eased[0].duration > 0, 'eased, not jumped');
  t.api.selectAgent(null);
  assert.equal(map.eased.length, 1, 'deselect leaves the camera alone');
});

test('lost WebGL context pauses with a notice; restore rebuilds on next update', () => {
  const t = setup();
  assert.equal(t.api.update(t.host, SNAP, [], [], { busy: new Set() }), true);
  let prevented = false;
  t.fireCanvas('webglcontextlost', { preventDefault() { prevented = true; } });
  assert.equal(prevented, true, 'default freeze prevented');
  const note = t.appended.find((el) => el.className === 'geo-glcontext');
  assert.ok(note, 'notice shown in the map host');
  assert.match(note.textContent, /resumes automatically/);

  t.fireCanvas('webglcontextrestored');
  assert.equal(note.removed, true, 'notice removed on restore');
  assert.equal(t.api.update(t.host, SNAP, [], [], { busy: new Set() }), true, 'remounts cleanly');
  assert.ok(t.getMap(), 'fresh map instance after restore');
});
