import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

// Sunrise engine: subsolar clock, great-circle terminator bands, and the
// solar time grid. Pure geometry is asserted directly; motion/persistence
// go through a fake MapLibre like the spin regression test.
function setup(theme, sunStored) {
  const canvas = {};
  const store = { 'a2m-geo-sun': sunStored ?? null };
  const frames = [];
  let now = 1000;
  class FakeMap {
    constructor(opts) {
      this.opts = opts;
      this.handlers = {};
      this.sources = {};
      this.layers = {};
      this.paint = {};
      this.fog = null;
      this.styleUrl = opts.style;
      this.projection = 'globe';
    }
    on(ev, fn) { (this.handlers[ev] ||= []).push(fn); }
    once(ev, fn) { (this.handlers[ev] ||= []).push(fn); }
    fire(ev) { for (const fn of this.handlers[ev] || []) fn(); }
    addControl() {}
    getCanvas() { return canvas; }
    setProjection(p) { this.projection = p && p.type; }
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
    setPaintProperty(layer, prop, val) { (this.paint[layer] ||= {})[prop] = val; }
    setFog(f) { this.fog = f; }
    setSky(s) { this.sky = s; }
    setLight(l) { this.light = l; }
    setLayerZoomRange() {}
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
    requestAnimationFrame: (fn) => { frames.push(fn); return frames.length; },
    cancelAnimationFrame() {},
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    performance: { now: () => now }
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(new URL('../public/geo-map.js', import.meta.url), 'utf8'), sandbox);
  const host = { innerHTML: '', clientWidth: 900, clientHeight: 420, contains: (c) => c === canvas, dataset: {},
    style: { _p: {}, setProperty(k, v) { this._p[k] = v; }, removeProperty(k) { delete this._p[k]; } } };
  const api = sandbox.A2MGeoMap;
  const tick = (t) => { now = t; const fn = frames.shift(); assert.ok(fn, 'a frame is scheduled'); fn(t); };
  return { api, getMap: () => map, host, store, tick, setNow: (t) => { now = t; } };
}

const SNAP = { host: { status: 'known', id: 'h', label: 'host', lat: 1.35, lon: 103.82 }, endpoints: [], arcs: [], unknown: [] };

test('subsolar clock: equinox noon over Greenwich, solstice declination', () => {
  const t = setup('dark');
  const sun = t.api._sun;
  const equinox = sun.subsolarPoint(new Date('2026-03-20T12:00:00Z'));
  assert.ok(Math.abs(equinox.lat) < 3, `equinox declination near 0, got ${equinox.lat}`);
  assert.ok(Math.abs(equinox.lon) < 8, `equinox noon near Greenwich, got ${equinox.lon}`);
  const june = sun.subsolarPoint(new Date('2026-06-21T12:00:00Z'));
  assert.ok(Math.abs(june.lat - 23.44) < 1.5, `june declination near +23.44, got ${june.lat}`);
  const dec = sun.subsolarPoint(new Date('2026-12-21T12:00:00Z'));
  assert.ok(Math.abs(dec.lat + 23.44) < 1.5, `december declination near -23.44, got ${dec.lat}`);
  assert.equal(sun.utcLabel(105), 'UTC+7');
  assert.equal(sun.utcLabel(0), 'UTC+0');
  assert.equal(sun.utcLabel(-45), 'UTC-3');
});

test('terminator bands are closed great-circle geometry; amber is morning-only', () => {
  const t = setup('dark');
  const sun = t.api._sun;
  // Haversine edge length: short edges can't streak, even across the
  // antimeridian or near the poles where longitude numbers swing wildly.
  const edge = (a, b) => {
    const r = Math.PI / 180;
    const s1 = Math.sin((b[1] - a[1]) * r / 2) ** 2 +
      Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin((b[0] - a[0]) * r / 2) ** 2;
    return 2 * Math.asin(Math.min(1, Math.sqrt(s1))) / r;
  };
  for (const lat of [10, 0, -23.5, 23.5]) {
    const g = sun.buildShadeGeo({ lat, lon: 20 });
    for (const [name, f] of [['night', g.night], ['twilight', g.twilight], ['amber', g.amber]]) {
      const ring = f.geometry.coordinates[0];
      assert.ok(ring.length > 40, `${name} lat ${lat}: has enough points`);
      // Closure is modulo 360°: a full-circle sweep can legitimately end one
      // map-copy over (continuous, stapled by the haversine check below).
      const first = ring[0], last = ring[ring.length - 1];
      const lonGap = ((first[0] - last[0]) % 360 + 540) % 360 - 180;
      assert.ok(Math.abs(lonGap) < 1e-9 && first[1] === last[1],
        `${name} lat ${lat}: ring closes (mod 360)`);
      let worst = 0;
      for (let i = 1; i < ring.length; i++) worst = Math.max(worst, edge(ring[i - 1], ring[i]));
      assert.ok(worst < 15, `${name} lat ${lat}: longest edge ${worst.toFixed(2)}° (no streak)`);
    }
  }
  const sub = { lat: 10, lon: 20 };
  const g = sun.buildShadeGeo(sub);
  // Amber sliver is much smaller than the full twilight ring.
  assert.ok(g.amber.geometry.coordinates[0].length < g.twilight.geometry.coordinates[0].length,
    'amber covers only the sunrise side');
});

test('update paints shade + solar time grid; markers sit above', () => {
  const t = setup('dark');
  assert.equal(t.api.update(t.host, SNAP, [], [], { busy: new Set() }), true);
  const map = t.getMap();
  for (const id of ['a2m-shade-night', 'a2m-shade-twilight', 'a2m-shade-amber']) {
    assert.ok(map.layers[id], `${id} layer exists`);
    assert.equal(map.sources[id].data.features.length, 1, `${id} has data`);
  }
  for (const id of ['a2m-grid-meridians', 'a2m-grid-equator', 'a2m-grid-prime']) {
    assert.ok(map.layers[id], `${id} layer exists`);
  }
  assert.equal(map.sources['a2m-grid'].data.features.length, 25, 'grid source has data');
  const feats = map.sources['a2m-grid'].data.features;
  assert.equal(feats.length, 25, '1 equator + 24 meridians');
  const prime = feats.find((f) => f.properties.line === 'prime');
  assert.equal(prime.properties.label, 'Prime meridian');
  const seven = feats.find((f) => f.properties.label === 'Meridian UTC+7');
  assert.ok(seven, '105°E meridian labelled UTC+7');
  assert.match(seven.properties.sub, /Solar time grid/);
  const eq = feats.find((f) => f.properties.line === 'equator');
  assert.equal(eq.geometry.coordinates[0][1], 0, 'equator rides latitude 0');
  assert.equal(eq.properties.label, 'Equator');
  // Paint order: shade fills below grid lines below arcs below markers.
  const order = Object.keys(map.layers);
  assert.ok(order.indexOf('a2m-shade-night') < order.indexOf('a2m-grid-meridians'));
  assert.ok(order.indexOf('a2m-grid-meridians') < order.indexOf('a2m-arc-line'));
  assert.ok(order.indexOf('a2m-arc-line') < order.indexOf('a2m-providers'));
});

test('preview mode visibly sweeps the terminator; reduced motion freezes it', () => {
  const t = setup('dark');
  t.api.update(t.host, SNAP, [], [], { busy: new Set() });
  const night = () => JSON.stringify(t.getMap().sources['a2m-shade-night'].data);
  t.tick(1000);
  const rest = night();
  // Live mode: 1 s of real time moves nothing visible.
  t.tick(2000);
  assert.equal(night(), rest, 'live sun is still on a 1 s scale');

  assert.equal(t.api.setSunMode('preview'), 'preview');
  assert.equal(t.store['a2m-geo-sun'], 'preview');
  t.tick(3000);
  t.tick(8000); // +5 s preview = +30 min simulated: terminator has swept ~7.5°
  assert.notEqual(night(), rest, 'preview sweep moves the terminator');
  t.tick(9000);
  assert.notEqual(night(), rest, 'sweep continues smoothly');
  const swept = night(); // post-sweep state: the freeze target

  t.api.setMotionMode('reduced');
  t.tick(20000); // preview clock frozen under reduced motion
  // setMotionMode repaints once from the same simulated clock (plus a few
  // milliseconds of real time), then the still globe holds: compare with a
  // tolerance 150x smaller than one preview step (~0.15°).
  const ring = (j) => JSON.parse(j).features[0].geometry.coordinates[0];
  const a = ring(swept), b = ring(night());
  const drift = Math.max(...a.map((p, i) => Math.max(Math.abs(p[0] - b[i][0]), Math.abs(p[1] - b[i][1]))));
  assert.ok(drift < 1e-3, `still globe with lighting intact (drift ${drift})`);
  assert.equal(t.api.setSunMode('bogus'), 'live', 'invalid mode falls back to live');
});

test('orbital globe: satellite + shader + atmosphere light + Indonesia pre-dawn + quiet clipped grid', () => {
  const t = setup('dark');
  const sun = t.api._sun;
  assert.equal(t.api.update(t.host, SNAP, [], [], { busy: new Set() }), true);
  const map = t.getMap();

  // Slightly angled initial view centered on Indonesia.
  assert.ok(map.opts.center[0] >= 105 && map.opts.center[0] <= 125, `centered on Indonesia lon, got ${map.opts.center[0]}`);
  assert.ok(Math.abs(map.opts.center[1]) <= 6, `centered near equatorial Indonesia, got ${map.opts.center[1]}`);
  assert.ok(map.opts.pitch > 0 && map.opts.pitch <= 25, `slightly angled pitch, got ${map.opts.pitch}`);
  assert.ok(map.opts.bearing !== 0, `slight orbital bearing, got ${map.opts.bearing}`);

  // Satellite raster + per-pixel WebGL sun shader sit below grid and markers.
  assert.ok(map.layers['a2m-satellite'], 'satellite raster layer mounted');
  assert.ok(map.layers['a2m-sun-shader'], 'per-pixel sun shader layer mounted');
  const order = Object.keys(map.layers);
  assert.ok(order.indexOf('a2m-satellite') < order.indexOf('a2m-sun-shader'));
  assert.ok(order.indexOf('a2m-sun-shader') < order.indexOf('a2m-grid-meridians'));

  // Atmosphere sky + single-Sun map light are configured together.
  assert.ok(map.sky && map.sky['atmosphere-blend'], 'physical atmosphere-blend configured');
  assert.equal(map.light && map.light.anchor, 'map', 'atmosphere light anchored to map');
  assert.equal(map.light.position.length, 3, 'light position is [r, azim, polar]');

  // Verify sunToLightPosition matches MapLibre's sphericalToCartesian sign convention.
  for (const sub of [{ lat: 0, lon: 90 }, { lat: -20, lon: -135 }, { lat: 23, lon: 15 }]) {
    const [r, az, po] = sun.sunToLightPosition(sub);
    const a = ((az + 90) * Math.PI) / 180;
    const p = (po * Math.PI) / 180;
    // MapLibre negates sphericalToCartesian(r, az, po) to form u_sun_pos.
    const got = [-Math.cos(a) * Math.sin(p), -Math.sin(a) * Math.sin(p), -Math.cos(p)];
    const exp = sun.latLonToSphere(sub.lat, sub.lon);
    const err = Math.hypot(got[0] - exp[0], got[1] - exp[1], got[2] - exp[2]);
    assert.ok(err < 1e-6 && r > 0, `sunToLightPosition exact for (${sub.lat},${sub.lon}), err=${err}`);
  }

  // Quiet grid styling: fine muted teal equator, low-contrast meridians, subtle prime.
  const mer = map.layers['a2m-grid-meridians'].paint;
  const eq = map.layers['a2m-grid-equator'].paint;
  const pr = map.layers['a2m-grid-prime'].paint;
  assert.ok(mer['line-width'] <= 1 && mer['line-opacity'] <= 0.16, '15° meridians are low-contrast');
  assert.ok(eq['line-width'] <= 1.2 && eq['line-opacity'] <= 0.32, 'equator is fine and muted');
  assert.ok(pr['line-opacity'] > mer['line-opacity'] && pr['line-opacity'] <= 0.28, 'prime only slightly brighter');

  // Hemisphere clipping: every kept vertex sits strictly inside the visible cap.
  const center = { lat: 1, lon: 115 };
  const minCos = 0.24;
  const clipped = sun.clipGridToHemisphere(sun.buildGridGeo(), center, minCos);
  const cVec = sun.latLonToSphere(center.lat, center.lon);
  let visibleLines = 0;
  let hiddenLines = 0;
  for (const f of clipped) {
    const lines = f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.coordinates;
    if (!lines.length) { hiddenLines++; continue; }
    visibleLines++;
    for (const seg of lines) {
      for (const [lon, lat] of seg) {
        const v = sun.latLonToSphere(lat, lon);
        const dot = v[0] * cVec[0] + v[1] * cVec[1] + v[2] * cVec[2];
        assert.ok(dot >= minCos - 1e-5, `clipped vertex (${lon},${lat}) inside visible cap: dot=${dot}`);
      }
    }
  }
  assert.ok(visibleLines > 5 && hiddenLines > 5, `clipped split: ${visibleLines} visible, ${hiddenLines} hidden`);

  // Preview start places Indonesia just before sunrise across every season.
  for (const iso of ['2026-03-20T00:00:00Z', '2026-06-21T00:00:00Z', '2026-11-22T00:00:00Z']) {
    const startMs = sun.previewStartMs(new Date(iso));
    const sub = sun.subsolarPoint(new Date(startMs));
    const L = sun.latLonToSphere(sub.lat, sub.lon);
    const N = sun.latLonToSphere(-2, 114); // central Indonesia
    const ndotl = N[0] * L[0] + N[1] * L[1] + N[2] * L[2];
    const cosLat = Math.hypot(N[0], N[2]);
    const east = [N[2] / cosLat, 0, -N[0] / cosLat];
    const dotEast = east[0] * L[0] + east[2] * L[2];
    assert.ok(ndotl < -0.15 && ndotl > -0.75, `${iso}: Indonesia in pre-dawn shadow (ndotl=${ndotl.toFixed(3)})`);
    assert.ok(dotEast > 0.5, `${iso}: sun approaching from the east (dotEast=${dotEast.toFixed(3)})`);
  }
});
