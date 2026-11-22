import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

// Theme-aware basemap: bright style under light theme, dark under dark,
// style reloads re-apply custom sources/layers, background presets paint
// the basemap background layer + fog. Driven with a fake MapLibre.
function setup(theme, storedBg) {
  const canvas = {};
  const store = { 'a2m-geo-bg': storedBg ?? null };
  const fired = [];
  class FakeMap {
    constructor(opts) {
      this.opts = opts;
      this.handlers = {};
      this.sources = {};
      this.layers = {};
      this.paint = {};
      this.fog = null;
      this.styleUrl = opts.style;
    }
    on(ev, fn) { (this.handlers[ev] ||= []).push(fn); }
    once(ev, fn) { (this.handlers[ev] ||= []).push(fn); }
    fire(ev) { for (const fn of this.handlers[ev] || []) fn(); fired.push(ev); }
    addControl() {}
    getCanvas() { return canvas; }
    setProjection() {}
    isStyleLoaded() { return true; }
    getStyle() {
      return { layers: [
        { id: 'background', type: 'background' },
        { id: 'lbl', type: 'symbol', minzoom: 0, maxzoom: 22 }
      ] };
    }
    getSource(id) { return this.sources[id]; }
    addSource(id) { this.sources[id] = { data: null, setData(d) { this.data = d; } }; }
    getLayer(id) { return this.layers[id]; }
    addLayer(l) { this.layers[l.id] = l; }
    setProjection(p) { this.projection = p && p.type; }
    setPaintProperty(layer, prop, val) { (this.paint[layer] ||= {})[prop] = val; }
    setFog(f) { this.fog = f; }
    setLayerZoomRange() {}
    // Like real MapLibre, a style swap drops custom state: layers/sources
    // are wiped by the harness, and the projection falls back to Mercator.
    setStyle(url) { this.styleUrl = url; this.layers = {}; this.sources = {}; this.projection = 'mercator'; }
    project() { return { x: 0, y: 0 }; }
    getZoom() { return 1; }
    jumpTo() {}
    fitBounds() {}
    getCenter() { return { lng: 20, lat: 15 }; }
    setCenter() {}
    remove() {}
  }
  let map = null;
  const dataset = { theme };
  const sandbox = {
    maplibregl: { Map: class extends FakeMap {
      constructor(o) { super(o); map = this; }
    }, NavigationControl: class {} },
    document: { createElement: () => ({ getContext: () => ({}) }), addEventListener() {}, removeEventListener() {},
      documentElement: { dataset }, visibilityState: 'visible' },
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem(k, v) { store[k] = String(v); } },
    matchMedia: () => ({ matches: false }),
    requestAnimationFrame() { return 0; },
    cancelAnimationFrame() {},
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    performance: { now: () => 0 }
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(new URL('../public/geo-map.js', import.meta.url), 'utf8'), sandbox);
  const host = { innerHTML: '', clientWidth: 900, clientHeight: 420, contains: (c) => c === canvas, dataset: {}, style: { _p: {}, setProperty(k, v) { this._p[k] = v; }, removeProperty(k) { delete this._p[k]; } } };
  return { api: sandbox.A2MGeoMap, getMap: () => map, host, store,
    setTheme: (th) => { dataset.theme = th; } };
}

const SNAP = { host: { status: 'known', id: 'h', label: 'host', lat: 1.35, lon: 103.82 }, endpoints: [], arcs: [], unknown: [] };

test('mount uses dark basemap under dark theme, bright under light', () => {
  const dark = setup('dark');
  assert.equal(dark.api.update(dark.host, SNAP, [], [], { busy: new Set() }), true);
  assert.equal(dark.getMap().opts.style, dark.api.STYLES.dark);

  const light = setup('light');
  assert.equal(light.api.update(light.host, SNAP, [], [], { busy: new Set() }), true);
  assert.equal(light.getMap().opts.style, light.api.STYLES.light);
});

test('syncTheme switches style on theme flip and restores overlays on reload', () => {
  const t = setup('dark');
  t.api.update(t.host, SNAP, [], [], { busy: new Set() });
  const map = t.getMap();
  assert.equal(t.api.syncTheme(), false, 'no-op when style already matches');

  t.setTheme('light');
  assert.equal(t.api.syncTheme(), true, 'switches to bright');
  assert.equal(map.styleUrl, t.api.STYLES.light);

  map.fire('style.load'); // setStyle wipes state: module must restore it all
  assert.equal(map.projection, 'globe', 'projection re-asserted, not Mercator');
  assert.ok(map.layers['a2m-arc-line'], 'arc layer restored');
  assert.ok(map.layers['a2m-arc-glow'], 'glow layer restored');
  assert.equal(map.layers['a2m-arc-glow'].paint['line-blur'], 4);
  assert.equal(t.api.currentStyle(), t.api.STYLES.light);
  assert.equal(map.sources['a2m-host'].data.features.length, 1, 'data re-applied');
  map.fire('idle'); // deferred refit once measurements are stable
  assert.equal(map.sources['a2m-host'].data.features.length, 1, 'still applied after idle refit');
  assert.equal(t.api.syncTheme(), false, 'no-op when style matches, but repaints');
  assert.equal(map.sources['a2m-host'].data.features.length, 1, 'overlay colors repainted');
});

test('background presets paint basemap + fog and persist; invalid falls back', () => {
  const t = setup('dark', null);
  t.api.update(t.host, SNAP, [], [], { busy: new Set() });
  const map = t.getMap();

  assert.equal(t.api.setBackgroundMode('midnight'), 'midnight');
  assert.equal(t.store['a2m-geo-bg'], 'midnight');
  assert.equal(map.paint.background?.['background-color'], '#0a1330');
  assert.ok(map.fog && map.fog['space-color'], 'fog with space color');
  assert.equal(map.fog['star-intensity'], 0.55, 'stars on in dark theme');
  assert.equal(t.host.dataset.bg, 'midnight');

  assert.equal(t.api.setBackgroundMode('bogus'), 'auto');
  assert.equal([...t.api.BG_MODES].join(','), 'auto,abyss,midnight,nebula');

  const persisted = setup('dark', 'nebula');
  assert.equal(persisted.api.currentBackground(), 'nebula', 'mode restored from storage');
  persisted.api.update(persisted.host, SNAP, [], [], { busy: new Set() });
  assert.equal(persisted.getMap().paint.background?.['background-color'], '#171238');
});
