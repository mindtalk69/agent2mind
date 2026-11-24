import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

function setup() {
  const canvas = {};
  const store = {};
  const frames = [];
  let now = 1000;
  let hudEl = null;
  class FakeMap {
    constructor(opts) {
      this.opts = opts;
      this.handlers = {};
      this.sources = {};
      this.layers = {};
      this.paint = {};
      this.center = { lng: 115, lat: 1 };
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
    setFog() {}
    setSky() {}
    setLight() {}
    setLayerZoomRange() {}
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
        : { className: '', innerHTML: '', setAttribute() {} },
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
    contains: (c) => c === canvas || c === hudEl,
    appendChild(el) { hudEl = el; },
    dataset: {},
    style: { setProperty() {}, removeProperty() {} }
  };
  const tick = (t) => {
    now = t;
    const fn = frames.shift();
    if (fn) fn(t);
  };
  return { api: sandbox.A2MGeoMap, getMap: () => map, host, tick, getHud: () => hudEl, setNow: (t) => { now = t; } };
}

const SNAP = {
  host: { status: 'known', id: 'host:sg', label: 'Singapore (host)', lat: 1.35, lon: 103.82 },
  endpoints: [
    { status: 'known', id: 'tokyo', label: 'Tokyo · JP', lat: 35.7, lon: 139.7, source: 'configured' },
    { status: 'known', id: 'jakarta-edge', label: 'Jakarta · ID', lat: -6.2, lon: 106.85, source: 'configured' },
    { status: 'known', id: 'ny', label: 'New York · US', lat: 40.7, lon: -74.0, source: 'configured' }
  ],
  arcs: [
    { from: 'host:sg', to: 'tokyo', agents: ['codex'] },
    { from: 'host:sg', to: 'jakarta-edge', agents: ['agy'] },
    { from: 'host:sg', to: 'ny', agents: ['pi'] }
  ],
  observed: {
    agents: {
      dsh: { hosts: [{ host: 'api.deepseek.com', originPin: { lat: 31.23, lon: 121.47, place: 'CN', country: 'CN', precision: 'country', basis: 'provider-documented' } }] }
    }
  },
  unknown: []
};

test('complete task lifecycle: dispatch (cyan) -> inference (violet + server breathing) -> response (mint + coordinator hop + halo)', () => {
  const t = setup();
  assert.equal(t.api.update(t.host, SNAP, [], [], { busy: new Set() }), true);
  const map = t.getMap();

  // 1. Dispatch: hermes -> codex launches a cyan transfer with launch flash.
  assert.equal(t.api.handleEvent({ kind: 'dispatch', from: 'hermes', agent: 'codex', taskId: 't1', label: 'route-fix' }), true);
  t.tick(1100);
  let act = t.api.activeActivityState();
  assert.equal(act.transfers.length, 1, 'cyan dispatch pulse in flight');
  assert.equal(act.transfers[0].stage, 'dispatch');
  assert.equal(act.transfers[0].from, 'coord:hermes');
  assert.equal(act.transfers[0].to, 'worker:codex');
  assert.ok(act.fx.some((f) => f.kind === 'flash' && f.stage === 'dispatch'), 'launch flash on sender');
  assert.ok(map.sources['a2m-pulse-trails'].data.features.length > 0, 'fading comet trail segments drawn');
  assert.equal(map.sources['a2m-particles'].data.features[0].properties.color, '#38bdf8');

  // Arrival at worker triggers arrival ripple (dispatch now flies for ~2s).
  t.tick(3100);
  act = t.api.activeActivityState();
  assert.ok(act.fx.some((f) => f.kind === 'ripple' && f.nodeId === 'worker:codex'), 'arrival ripple on worker');

  // 2. Inference: codex -> Tokyo launches violet pulse, then starts breathing glow on Tokyo.
  assert.equal(t.api.handleEvent({ kind: 'inference', agent: 'codex', server: 'tokyo', taskId: 't1', label: 'gpt-6.1-sol' }), true);
  t.tick(3300);
  act = t.api.activeActivityState();
  assert.equal(act.transfers[0].stage, 'inference');
  assert.equal(act.transfers[0].to, 'tokyo');
  assert.equal(map.sources['a2m-particles'].data.features[0].properties.color, '#a855f7');

  // Arrive at Tokyo -> slow breathing glow active on Tokyo server.
  t.tick(5600);
  act = t.api.activeActivityState();
  assert.equal(act.breathing.length, 1, 'breathing glow active while running');
  assert.equal(act.breathing[0].nodeId, 'tokyo');

  // 3. Response: Tokyo -> codex -> hermes in mint-green, clearing breathing glow.
  assert.equal(t.api.handleEvent({ kind: 'response', agent: 'codex', server: 'tokyo', toCoordinator: 'hermes', taskId: 't1', label: 'done' }), true);
  act = t.api.activeActivityState();
  assert.equal(act.breathing.length, 0, 'server breathing glow cleared on response');
  t.tick(5800);
  act = t.api.activeActivityState();
  assert.equal(act.transfers[0].stage, 'response');
  assert.equal(act.transfers[0].from, 'tokyo');
  assert.equal(act.transfers[0].to, 'worker:codex');
  assert.equal(map.sources['a2m-particles'].data.features[0].properties.color, '#34d399');

  // Arrival at codex chains the return hop codex -> hermes, then completion halo on hermes.
  t.tick(8200);
  act = t.api.activeActivityState();
  assert.ok(act.transfers.some((tr) => tr.from === 'worker:codex' && tr.to === 'coord:hermes' && tr.stage === 'response'),
    'additional return hop to coordinator hermes');
  t.tick(10400);
  act = t.api.activeActivityState();
  assert.ok(act.fx.some((f) => f.kind === 'halo' && f.nodeId === 'coord:hermes' && f.stage === 'response'),
    'final receiving coordinator gets brief completion halo');
});

test('worker-only fallback breathing glow when inference server is unknown, and amber failure flicker', () => {
  const t = setup();
  t.api.update(t.host, SNAP, [], [], { busy: new Set() });

  // Unbound worker 'muse' has no server node: breathing glow stays on worker:muse.
  t.api.handleEvent({ kind: 'inference', agent: 'muse', taskId: 't-local' });
  let act = t.api.activeActivityState();
  assert.equal(act.breathing.length, 1);
  assert.equal(act.breathing[0].nodeId, 'worker:muse', 'glow stays on worker when server is unknown');

  // Failure on agy @ Jakarta triggers amber flicker and status label.
  t.api.handleEvent({ kind: 'fail', agent: 'agy', server: 'jakarta-edge', taskId: 't-fail', reason: 'gateway timeout (504)' });
  t.tick(1200);
  act = t.api.activeActivityState();
  assert.ok(act.fx.some((f) => f.kind === 'flicker' && f.stage === 'fail' && f.nodeId === 'jakarta-edge'),
    'amber failure flicker on server node');
  const st = act.statuses.find((s) => s.nodeId === 'jakarta-edge');
  assert.ok(st && st.stage === 'fail' && /timeout/.test(st.title), 'clear failure status label recorded');
  assert.match(t.getHud().innerHTML, /gateway timeout/, 'HUD status label shows failure outcome');
});

test('simultaneous tasks: same-route bursts aggregate and nearby pulses stagger; back-of-Earth arcs clip', () => {
  const t = setup();
  t.api.update(t.host, SNAP, [], [], { busy: new Set() });

  // Two rapid inference requests on the same route (codex -> tokyo) aggregate into count=2.
  t.api.handleEvent({ kind: 'inference', agent: 'codex', server: 'tokyo', taskId: 'c1', label: 'req 1' });
  t.api.handleEvent({ kind: 'inference', agent: 'codex', server: 'tokyo', taskId: 'c1', label: 'req 2' });
  // A concurrent request from dsh -> China (observed ORIGIN) staggers its launch time.
  t.api.handleEvent({ kind: 'inference', agent: 'dsh', taskId: 'c2', label: 'review' });

  const act = t.api.activeActivityState();
  assert.equal(act.transfers.length, 2, '2 distinct route transfers (same-route aggregated)');
  const tokyoTr = act.transfers.find((x) => x.to === 'tokyo');
  const chinaTr = act.transfers.find((x) => x.to === 'observed:ORIGIN:CN');
  assert.equal(tokyoTr.count, 2, 'same-route burst aggregated to ×2');
  assert.ok(chinaTr, 'observed ORIGIN China resolved for dsh');

  // Back-of-Earth clipping: New York (-74°W) is on the far hemisphere from Indonesia (115°E).
  assert.equal(t.api._activity.isPointVisibleOnGlobe(-74.0, 40.7, t.getMap()), false, 'New York is behind Earth');
  assert.equal(t.api._activity.isPointVisibleOnGlobe(106.85, -6.2, t.getMap()), true, 'Jakarta is on front hemisphere');
});

test('reduced-motion mode communicates states via steady highlights and status labels without flying pulses', () => {
  const t = setup();
  t.api.update(t.host, SNAP, [], [], { busy: new Set() });
  t.api.setMotionMode('reduced');
  assert.equal(t.api.motionReduced(), true);

  t.api.handleEvent({ kind: 'dispatch', from: 'hermes', agent: 'codex', server: 'tokyo', taskId: 'rm1', startInference: true });
  t.tick(1500);
  const act = t.api.activeActivityState();
  assert.equal(act.transfers.length, 0, 'no flying pulses in reduced-motion mode');
  assert.equal(act.breathing.length, 1, 'steady server glow immediately active');
  assert.equal(act.breathing[0].nodeId, 'tokyo');
  assert.match(t.getHud().innerHTML, /Steady · reduced motion/, 'reduced-motion HUD tag displayed');
  assert.match(t.getHud().innerHTML, /Tokyo/, 'status label communicates target server');
});

test('inference glow expires when the response or failure event never arrives', () => {
  const t = setup();
  t.api.update(t.host, SNAP, [], [], { busy: new Set() });
  t.setNow(1000);
  t.api.handleEvent({ kind: 'inference', agent: 'muse', taskId: 'lost' });
  assert.equal(t.api.activeActivityState().breathing.length, 1);
  t.tick(1000 + 15 * 60 * 1000 - 1);
  assert.equal(t.api.activeActivityState().breathing.length, 1, 'still running inside the limit');
  t.tick(1000 + 15 * 60 * 1000 + 1);
  assert.equal(t.api.activeActivityState().breathing.length, 0, 'glow expired after the limit');
});

test('between shots the activity route stays invisible: breathing without a lit route', () => {
  const t = setup();
  t.api.update(t.host, SNAP, [], [], { busy: new Set() });
  t.setNow(1000);
  t.api.handleEvent({ kind: 'inference', agent: 'codex', server: 'tokyo', taskId: 'route-clear', label: 'req' });
  t.tick(3400); // outbound violet shot has landed (~2.3s flight); server breathes while work pends
  const act = t.api.activeActivityState();
  assert.equal(act.breathing.length, 1, 'receiver breathes during the processing pause');
  assert.equal(act.transfers.length, 0, 'no packet in flight between shots');
  const arcs = t.getMap().sources['a2m-arcs'].data.features;
  assert.ok(arcs.length > 0, 'binding context arcs still drawn');
  for (const f of arcs) {
    assert.notEqual(f.properties.color, '#a855f7', 'no violet activity route lingers');
    assert.notEqual(f.properties.color, '#34d399', 'no mint activity route lingers');
  }
});

test('a fast response waits for the outbound shot to land so both directions read', () => {
  const t = setup();
  t.api.update(t.host, SNAP, [], [], { busy: new Set() });
  t.setNow(1000);
  t.api.handleEvent({ kind: 'inference', agent: 'codex', server: 'tokyo', taskId: 'quick', label: 'req' });
  // Response observed immediately — while the violet outbound is still mid-arc.
  t.api.handleEvent({ kind: 'response', agent: 'codex', server: 'tokyo', taskId: 'quick', label: 'res' });
  let act = t.api.activeActivityState();
  assert.equal(act.transfers.filter((x) => x.stage === 'response').length, 0,
    'return held until the outbound shot lands');
  t.tick(3400); // outbound lands (~2.3s flight); the queued mint-green return launches
  act = t.api.activeActivityState();
  assert.ok(act.transfers.some((x) => x.stage === 'response' && x.from === 'tokyo' && x.to === 'worker:codex'),
    'return fires after landing, in reverse');
});

test('same-location hop collapses to a local ripple instead of a zero-length shot', () => {
  const t = setup();
  t.api.update(t.host, SNAP, [], [], { busy: new Set() });
  t.setNow(1000);
  assert.equal(t.api.handleEvent({ kind: 'collab', from: 'hermes', to: 'hermes', stage: 'dispatch', label: 'self' }), true);
  t.tick(1100);
  const act = t.api.activeActivityState();
  assert.equal(act.transfers.length, 0, 'no packet for a same-node hop');
  assert.ok(act.fx.some((f) => f.kind === 'ripple'), 'local ripple marks the exchange');
});

test('flat view splits dateline crossings so no bolt flies across the screen', () => {
  const t = setup();
  t.api.setProjectionMode('flat');
  t.api.update(t.host, {
    host: { status: 'known', id: 'host:fj', label: 'Suva (host)', lat: 0, lon: 179.5 },
    endpoints: [{ status: 'known', id: 'edge-x', label: 'Edge X', lat: 0.5, lon: -179.5, source: 'configured' }],
    arcs: [{ from: 'host:fj', to: 'edge-x', agents: ['codex'] }],
    observed: { agents: {} },
    unknown: []
  }, [], [], { busy: new Set() });
  t.setNow(1000);
  t.api.handleEvent({ kind: 'inference', agent: 'codex', server: 'edge-x', taskId: 'seam', label: 'req' });
  t.tick(1300); // mid-flight, trail visible
  const feats = [
    ...t.getMap().sources['a2m-pulse-trails'].data.features,
    ...t.getMap().sources['a2m-arcs'].data.features
  ];
  assert.ok(feats.length > 0, 'trail and arc segments drawn');
  for (const f of feats) {
    const line = f.geometry.type === 'LineString' ? [f.geometry.coordinates]
      : f.geometry.type === 'MultiLineString' ? f.geometry.coordinates : [];
    for (const seg of line) {
      for (let i = 1; i < seg.length; i++) {
        assert.ok(Math.abs(seg[i][0] - seg[i - 1][0]) <= 180,
          'no segment spans the whole flat map');
      }
    }
  }
});

test('simulation replays are clearly labeled with request, pause and return', () => {
  const t = setup();
  t.api.update(t.host, SNAP, [], [], { busy: new Set() });
  t.api.runActivityPreview('complete');
  t.tick(1100);
  assert.match(t.getHud().innerHTML, /Simulation · replay complete/,
    'simulation replay carries a clear replay label, not a live tag');
});

test('a response that beats the request landing does not leave the server breathing', () => {
  const t = setup();
  t.api.update(t.host, SNAP, [], [], { busy: new Set() });
  t.api.handleEvent({ kind: 'inference', agent: 'codex', server: 'tokyo', taskId: 'fast', label: 'quick' });
  // The answer arrives while the violet request is still in flight.
  t.api.handleEvent({ kind: 'response', agent: 'codex', server: 'tokyo', taskId: 'fast', label: 'done' });
  t.tick(1100);
  t.tick(3500); // request lands: its onArrive starts breathing, then the chained return fires
  const act = t.api.activeActivityState();
  assert.equal(act.breathing.length, 0, 'chained return clears the glow the landing started');
  assert.ok(act.transfers.some((tr) => tr.stage === 'response' && tr.from === 'tokyo'), 'mint return launched after the landing');
});

// Web Mercator y for a latitude: a straight line on the flat map is linear in (lon, y).
const mercY = (lat) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));

test('flat view connects points directly (straight on screen); the globe keeps its arcs', () => {
  const t = setup();
  t.api.setProjectionMode('flat');
  t.api.update(t.host, SNAP, [], [], { busy: new Set() });
  const from = { lon: 103.82, lat: 1.35 };
  const to = { lon: -74.0, lat: 40.7 };
  const flat = t.api._activity.buildTransferCurve(from, to, 48);
  // Unwrap longitudes so the line is continuous, then check every point sits
  // on the straight segment from start to end in Mercator space.
  let x = flat[0][0];
  const pts = flat.map((p, i) => {
    if (i) {
      let d = p[0] - flat[i - 1][0];
      if (d > 180) d -= 360;
      else if (d < -180) d += 360;
      x += d;
    }
    return [x, mercY(p[1])];
  });
  const [x0, y0] = pts[0];
  const [xn, yn] = pts[pts.length - 1];
  for (const [px, py] of pts) {
    const cross = (px - x0) * (yn - y0) - (py - y0) * (xn - x0);
    assert.ok(Math.abs(cross) < 1e-6, 'flat route point lies on the straight line');
  }
  // Evenly spaced on screen, so the packet's speed looks steady.
  const step = (i) => Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
  assert.ok(Math.abs(step(0) - step(pts.length - 2)) < 1e-9, 'flat samples are evenly spaced');

  t.api.setProjectionMode('globe');
  const globe = t.api._activity.buildTransferCurve(from, to, 48);
  const mid = globe[24];
  assert.ok(mid[1] > from.lat + 30, 'globe route still follows the great-circle arc');
});

test('flat seam crossing leaves one edge and re-enters the other without a gap', () => {
  const t = setup();
  t.api.setProjectionMode('flat');
  t.api.update(t.host, {
    host: { status: 'known', id: 'host:fj', label: 'Suva (host)', lat: 0, lon: 179.5 },
    endpoints: [{ status: 'known', id: 'edge-x', label: 'Edge X', lat: 0.5, lon: -179.5, source: 'configured' }],
    arcs: [{ from: 'host:fj', to: 'edge-x', agents: ['codex'] }],
    observed: { agents: {} },
    unknown: []
  }, [], [], { busy: new Set() });
  t.setNow(1000);
  t.api.handleEvent({ kind: 'inference', agent: 'codex', server: 'edge-x', taskId: 'seam-edge', label: 'req' });
  t.tick(1100);
  const segs = t.getMap().sources['a2m-arcs'].data.features.map((f) => f.geometry.coordinates);
  const endsEast = segs.find((s) => s[s.length - 1][0] === 180);
  const startsWest = segs.find((s) => s[0][0] === -180);
  assert.ok(endsEast && startsWest, 'route is split exactly at the +180 / -180 edges');
  assert.equal(endsEast[endsEast.length - 1][1], startsWest[0][1], 'both edges meet at the same latitude');
});

test('inference flies as a shooting star: long tapered tail, white-hot head, wide bloom', () => {
  const t = setup();
  t.api.update(t.host, SNAP, [], [], { busy: new Set() });
  t.setNow(1000);
  t.api.handleEvent({ kind: 'inference', agent: 'codex', server: 'tokyo', taskId: 'star', label: 'req' });
  t.tick(2200); // ~half way along codex -> Tokyo
  const map = t.getMap();
  const tail = map.sources['a2m-pulse-trails'].data.features;
  assert.ok(tail.length >= 12, 'tail is drawn as many thin tapering slices');
  const widths = tail.map((f) => f.properties.width);
  const widest = tail[widths.indexOf(Math.max(...widths))];
  const thinnest = tail[widths.indexOf(Math.min(...widths))];
  assert.ok(widest.properties.width > 4 * thinnest.properties.width, 'tail narrows to a point');
  assert.ok(widest.properties.opacity > thinnest.properties.opacity, 'tail fades toward its end');
  assert.notEqual(widest.properties.color.toLowerCase(), '#a855f7', 'tail near the head is whitened');
  const head = map.sources['a2m-particles'].data.features[0].properties;
  assert.equal(head.color, '#a855f7', 'head keeps the inference stage color');
  assert.ok(head.glowPad > 8, 'shooting-star head has a wide bloom');

  // Other stages keep the compact comet.
  const d = setup();
  d.api.update(d.host, SNAP, [], [], { busy: new Set() });
  d.setNow(1000);
  d.api.handleEvent({ kind: 'dispatch', from: 'hermes', agent: 'codex', taskId: 'comet', label: 'go' });
  d.tick(2000);
  const comet = d.getMap().sources['a2m-pulse-trails'].data.features;
  assert.ok(comet.length > 0 && comet.length < tail.length, 'dispatch keeps a shorter comet trail');
});

test('a landed shot lets its tail slide into the target, then the route is clear', () => {
  const t = setup();
  t.api.update(t.host, SNAP, [], [], { busy: new Set() });
  t.setNow(1000);
  t.api.handleEvent({ kind: 'inference', agent: 'codex', server: 'tokyo', taskId: 'drain', label: 'req' });
  t.tick(3400); // head has landed
  assert.equal(t.api.activeActivityState().transfers.length, 0, 'nothing in flight after landing');
  t.tick(3700);
  assert.ok(t.getMap().sources['a2m-pulse-trails'].data.features.length > 0, 'tail still draining into Tokyo');
  t.tick(4600);
  assert.equal(t.getMap().sources['a2m-pulse-trails'].data.features.length, 0, 'route clear once the tail is in');
});

test('the provider reply flies as a shooting star too; the hop on to the coordinator stays a comet', () => {
  const t = setup();
  t.api.update(t.host, SNAP, [], [], { busy: new Set() });
  t.setNow(1000);
  t.api.handleEvent({ kind: 'response', agent: 'codex', server: 'tokyo', toCoordinator: 'hermes', taskId: 'pair', label: 'done' });
  t.tick(2200); // ~half way along Tokyo -> codex
  const map = t.getMap();
  const tail = map.sources['a2m-pulse-trails'].data.features;
  assert.ok(tail.length >= 12, 'the reply has the same long tapered tail as the request');
  const head = map.sources['a2m-particles'].data.features[0].properties;
  assert.equal(head.color, '#34d399', 'the reply keeps the mint response color');
  assert.ok(head.glowPad > 8, 'the reply head has the wide shooting-star bloom');
  // After the reply lands, the worker -> coordinator hand-off is plain bookkeeping: a short comet.
  // tick() runs one animation frame, so land the reply first (3500), then look mid-hop, after the
  // landed tail has drained (4600).
  t.tick(3500);
  t.tick(4600);
  const hop = t.getMap().sources['a2m-pulse-trails'].data.features;
  assert.ok(hop.length > 0 && hop.length < 12, 'worker -> coordinator hop keeps the compact comet');
});
