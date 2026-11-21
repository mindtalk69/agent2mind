import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

// Regression: frame() required state.running, which nothing set, so the globe
// never spun. Drive the real module with a fake MapLibre and fake frames.
test('globe spins once the map is idle, and stops after destroy', () => {
  const frames = [];
  const centers = [];
  let center = { lng: 20, lat: 15 };
  const canvas = {};
  class FakeMap {
    constructor() { this.handlers = {}; }
    on(ev, fn) { (this.handlers[ev] ||= []).push(fn); }
    once() {}
    addControl() {}
    getCanvas() { return canvas; }
    setProjection() {}
    isStyleLoaded() { return false; }
    getCenter() { return center; }
    setCenter([lng, lat]) { center = { lng, lat }; centers.push(lng); }
    remove() {}
  }
  const host = { innerHTML: '', clientWidth: 900, clientHeight: 420, contains: (c) => c === canvas };
  const sandbox = {
    maplibregl: { Map: FakeMap, NavigationControl: class {} },
    document: { createElement: () => ({ getContext: () => ({}) }), addEventListener() {}, removeEventListener() {},
      documentElement: {}, visibilityState: 'visible' },
    localStorage: { getItem: () => null, setItem() {} },
    matchMedia: () => ({ matches: false }),
    requestAnimationFrame: (fn) => { frames.push(fn); return frames.length; },
    cancelAnimationFrame() {},
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    performance: { now: () => 0 }
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(new URL('../public/geo-map.js', import.meta.url), 'utf8'), sandbox);
  const api = sandbox.A2MGeoMap;
  assert.equal(api.update(host, { host: null, endpoints: [], arcs: [], unknown: [] }, [], [], { busy: new Set() }), true);

  const tick = (now) => { const fn = frames.shift(); assert.ok(fn, 'a frame is scheduled'); fn(now); };
  tick(10_000);
  tick(10_100);
  tick(10_200);
  assert.ok(centers.length >= 2, 'spin moves the centre');
  assert.ok(centers.at(-1) > 20, 'spin turns eastward');

  api.destroy();
  const before = centers.length;
  while (frames.length) frames.shift()(20_000);
  assert.equal(centers.length, before, 'no spin after destroy');
});
