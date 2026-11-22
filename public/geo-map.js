/*
 * Fleet map: realistic MapLibre GL JS v5 map with Globe/Flat toggle.
 *
 * Basemap style is ONE constant (STYLE_URL) so it can be swapped for a
 * local PMTiles file later without touching any other code. Nodes are
 * derived ONLY from configured bindings: the server geo snapshot first,
 * then the curated public/geo-regions.js table (region = configured solid,
 * vendor HQ = approx dashed). Routers and unparseable endpoints are omitted
 * and counted in the unknown badge — never inferred from traffic or geo-IP.
 *
 * Classic script: sets globalThis.A2MGeoMap. No bundler, no dependencies
 * besides maplibre-gl (pinned in public/index.html) and geo-regions.js.
 * Every public method is try/catch-guarded: a map failure must never break
 * the dashboard — app.js falls back to the inline SVG when update() is falsy.
 */
(function (root) {
  'use strict';

  // Basemap styles, one per dashboard theme polarity. Swap these for local
  // PMTiles style files when going offline; each must be a full MapLibre
  // style document (version 8). STYLE_URL stays the dark default so the
  // initial mount and old callers keep working.
  const STYLES = {
    dark: 'https://tiles.openfreemap.org/styles/dark',
    light: 'https://tiles.openfreemap.org/styles/bright'
  };
  const STYLE_URL = STYLES.dark;

  const STORE_SUN = 'a2m-geo-sun';
  // live = real UTC clock; preview = 360x accelerated sweep so sunrise
  // visibly crosses the Earth without waiting hours.
  const SUN_MODES = { live: 1, preview: 360 };

  const STORE_BG = 'a2m-geo-bg';
  // auto = trust the style's authored background; the rest force the basemap
  // background layer, fog and globe space to the preset color.
  const BG_PRESETS = {
    auto: null,
    abyss: '#04070e',
    midnight: '#0a1330',
    nebula: '#171238'
  };

  const STORE_PROJECTION = 'a2m-geo-projection';
  const STORE_MOTION = 'a2m-geo-motion';
  const MAX_PARTICLES = 40;
  const ARC_POINTS = 64;
  const PULSE_MS = 2000;
  const GLOBE_LAT = 15;      // view latitude: tilted like a desk globe
  const SPIN_DEG_PER_S = 4;  // one turn every 90 s

  const state = {
    map: null,
    host: null, // container element the map is mounted in
    styleUrl: '', // basemap style currently applied to state.map
    snapshotKey: '',
    raf: 0,
    running: false,
    visible: true,
    docVisible: true,
    lastInteract: 0,
    particles: [],
    pulses: [],
    coordAngle: 0,
    lastFrame: 0,
    popup: null,
    selectedAgent: null,
    sunMs: 0, // preview-mode simulated clock offset ahead of real time
    lastShade: 0, // last frame the day/night overlay was repainted
    gridGeo: null, // cached static solar-time-grid geometry
    observer: null,
    motionOK: true,
    bbox: null
  };

  function storeGet(k) {
    try { return root.localStorage.getItem(k); } catch { return null; }
  }
  function storeSet(k, v) {
    try { root.localStorage.setItem(k, v); } catch { /* private mode: keep default */ }
  }

  function cssVar(name, fallback) {
    try {
      const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
      return v || fallback;
    } catch { return fallback; }
  }

  function resolvedTheme() {
    try {
      const t = root.document && root.document.documentElement &&
        root.document.documentElement.dataset && root.document.documentElement.dataset.theme;
      return t === 'light' ? 'light' : 'dark';
    } catch { return 'dark'; }
  }

  function styleUrlFor(theme) {
    return theme === 'light' ? STYLES.light : STYLES.dark;
  }

  function backgroundMode() {
    try {
      const m = storeGet(STORE_BG);
      return Object.hasOwn(BG_PRESETS, m) ? m : 'auto';
    } catch { return 'auto'; }
  }

  // ---- sun engine: one directional light from the UTC clock + date ----
  function dayOfYear(t) {
    return Math.floor((Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate()) - Date.UTC(t.getUTCFullYear(), 0, 0)) / 864e5);
  }

  // Subsolar point (sun directly overhead): declination from day-of-year,
  // longitude from UTC plus the equation of time. Good to ~1°: a calm
  // dashboard visual, not navigation.
  function subsolarPoint(when) {
    const t = when instanceof Date ? when : new Date(when);
    const n = dayOfYear(t);
    const b = (2 * Math.PI * (n - 81)) / 364;
    const eot = 9.87 * Math.sin(2 * b) - 7.53 * Math.cos(b) - 1.5 * Math.sin(b);
    const decl = -23.44 * Math.cos((2 * Math.PI * (n + 10)) / 365);
    const ut = t.getUTCHours() + t.getUTCMinutes() / 60 + t.getUTCSeconds() / 3600;
    const lon = (((180 - 15 * (ut + eot / 60)) + 540) % 360) - 180;
    return { lat: decl, lon };
  }

  function sunMode() {
    try { return storeGet(STORE_SUN) === 'preview' ? 'preview' : 'live'; }
    catch { return 'live'; }
  }

  // Simulated clock: real time in live mode, accelerated in preview mode.
  function sunTime() {
    try { return new Date(Date.now() + (state.sunMs || 0)); }
    catch { return new Date(); }
  }

  // Great-circle destination point: angular distance distDeg along brngDeg.
  function destPoint(lat, lon, brngDeg, distDeg) {
    const d = (distDeg * Math.PI) / 180, b = (brngDeg * Math.PI) / 180;
    const la1 = (lat * Math.PI) / 180, lo1 = (lon * Math.PI) / 180;
    const la2 = Math.asin(Math.sin(la1) * Math.cos(d) + Math.cos(la1) * Math.sin(d) * Math.cos(b));
    const lo2 = lo1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(la1),
      Math.cos(d) - Math.sin(la1) * Math.sin(la2));
    return { lat: (la2 * 180) / Math.PI, lon: (lo2 * 180) / Math.PI };
  }

  // Clamp latitude so polar rings stay renderable in flat mode; the ±2°
  // deviation sits at the pole, invisible at dashboard scale.
  function flatLat(lat) {
    return Math.max(-88, Math.min(88, lat));
  }

  // Closed [lon,lat] ring around center; longitudes unwrapped so the polygon
  // never cuts across the map at the antimeridian. Edges stay short even
  // near the poles, where longitude numbers swing wildly.
  function ringGeo(center, radiusDeg, n) {
    const count = n || 128;
    const pts = [];
    let prev = null;
    for (let i = 0; i < count; i++) {
      const p = destPoint(center.lat, center.lon, (i * 360) / count, radiusDeg);
      let lon = p.lon;
      if (prev !== null) {
        while (lon - prev > 180) lon -= 360;
        while (lon - prev < -180) lon += 360;
      }
      prev = lon;
      pts.push([lon, flatLat(p.lat)]);
    }
    pts.push(pts[0].slice());
    return pts;
  }

  // Strip between two angular distances from sub, spanning bearings
  // [bearCenter-bearHalf, bearCenter+bearHalf]: the twilight/amber bands.
  // The closing edge runs along the end bearing, so callers seam full
  // circles on an equatorial bearing to keep it pole-free; the copy is
  // winding-adjusted so it lands on the same map copy as its neighbor.
  function bandGeo(sub, innerDeg, outerDeg, bearCenter, bearHalf, n) {
    const count = n || 48;
    const fwd = [], rev = [];
    for (let i = 0; i <= count; i++) {
      const b = bearCenter - bearHalf + ((2 * bearHalf * i) / count);
      fwd.push(destPoint(sub.lat, sub.lon, b, innerDeg));
      rev.push(destPoint(sub.lat, sub.lon, b, outerDeg));
    }
    const pts = [];
    let prev = null;
    const push = (p) => {
      let lon = p.lon;
      if (prev !== null) {
        while (lon - prev > 180) lon -= 360;
        while (lon - prev < -180) lon += 360;
      }
      prev = lon;
      pts.push([lon, flatLat(p.lat)]);
    };
    fwd.forEach(push);
    rev.reverse().forEach(push);
    const end = pts[pts.length - 1];
    const k = Math.round((end[0] - pts[0][0]) / 360);
    pts.push([pts[0][0] + k * 360, pts[0][1]]);
    return pts;
  }

  function polyFeature(coords, props) {
    return { type: 'Feature', properties: props || {},
      geometry: { type: 'Polygon', coordinates: [coords] } };
  }

  // Night disc (antisolar hemisphere), twilight ring, and a narrow amber
  // sliver straddling the morning terminator (bearings ~270° from the
  // subsolar point, where the sun is rising). All great-circle geometry,
  // so the day–night boundary follows the sphere's curvature.
  function buildShadeGeo(sub) {
    const anti = { lat: -sub.lat, lon: sub.lon > 0 ? sub.lon - 180 : sub.lon + 180 };
    return {
      night: polyFeature(ringGeo(anti, 90, 128), { kind: 'shade' }),
      // Seam the full ring due east (bearing 450 ≡ 90): the closing edge
      // stays equatorial and pole-free for any solar declination.
      twilight: polyFeature(bandGeo(sub, 90, 102, 270, 180, 96), { kind: 'shade' }),
      amber: polyFeature(bandGeo(sub, 87.5, 92.5, 270, 80, 64), { kind: 'shade' })
    };
  }

  function utcLabel(lon) {
    const h = Math.round(lon / 15);
    return 'UTC' + (h >= 0 ? '+' : '') + h;
  }

  // Solar time grid: equator plus one meridian per hour of solar time.
  // Geographic data, so it rides the rotating surface and the globe
  // occludes the far side on its own.
  function buildGridGeo() {
    if (state.gridGeo) return state.gridGeo;
    const eq = [];
    for (let lon = -180; lon <= 180; lon += 4) eq.push([lon, 0]);
    const meridians = [];
    for (let lon = -180; lon < 180; lon += 15) {
      const line = [];
      for (let lat = -84; lat <= 84; lat += 4) line.push([lon, lat]);
      const prime = lon === 0;
      meridians.push({ type: 'Feature',
        properties: { kind: 'grid', line: prime ? 'prime' : 'meridian',
          label: prime ? 'Prime meridian' : `Meridian ${utcLabel(lon)}`,
          sub: 'Solar time grid · one hour of solar time per 15°' },
        geometry: { type: 'LineString', coordinates: line } });
    }
    state.gridGeo = {
      equator: { type: 'Feature',
        properties: { kind: 'grid', line: 'equator',
          label: 'Equator', sub: 'Solar time grid · 0° latitude' },
        geometry: { type: 'LineString', coordinates: eq } },
      meridians
    };
    return state.gridGeo;
  }

  // Paint the day/night overlay from the simulated clock. Marker layers sit
  // above these fills, so their glow stays distinct from the sunlight.
  function refreshShade(map) {
    const sub = subsolarPoint(sunTime());
    const g = buildShadeGeo(sub);
    const put = (id, f) => {
      try {
        const s = map.getSource(id);
        if (s) s.setData({ type: 'FeatureCollection', features: [f] });
      } catch { /* source gone mid-swap */ }
    };
    put('a2m-shade-night', g.night);
    put('a2m-shade-twilight', g.twilight);
    put('a2m-shade-amber', g.amber);
  }

  // Mix a #rrggbb color toward black (f < 0) or white (f > 0); |f| <= 1.
  function shade(hex, f) {
    const m = /^#([0-9a-f]{6})$/i.exec(String(hex || ''));
    if (!m) return hex;
    const n = parseInt(m[1], 16);
    const mix = (c) => Math.max(0, Math.min(255, Math.round(c + (f < 0 ? c : 255 - c) * f)));
    const r = mix(n >> 16), g = mix((n >> 8) & 255), b = mix(n & 255);
    return '#' + ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1);
  }

  // Paint the basemap background layer, fog and globe space from the
  // dashboard theme plus the user's background override. Best effort:
  // style-owned layers may be absent or read-only.
  function applyThemeToMap(map) {
    try {
      const theme = resolvedTheme();
      const preset = BG_PRESETS[backgroundMode()];
      if (state.host) {
        try {
          if (state.host.dataset) state.host.dataset.bg = backgroundMode();
          if (!state.host.style) return;
          if (preset) state.host.style.setProperty('--geo-bg-force', preset);
          else state.host.style.removeProperty('--geo-bg-force');
        } catch { /* container cosmetics only */ }
      }
      if (!map || typeof map.setPaintProperty !== 'function') return;
      let layers = null;
      try { const s = map.getStyle(); layers = s && s.layers; } catch { layers = null; }
      const hasBg = !!(layers || []).some((l) => l && l.id === 'background');
      if (preset && hasBg) {
        try { map.setPaintProperty('background', 'background-color', preset); } catch { /* read-only style */ }
      }
      if (typeof map.setFog === 'function') {
        try {
          const base = preset || (theme === 'light' ? '#dfe7f2' : '#0b1526');
          map.setFog({ color: base, 'horizon-blend': 0.12,
            'space-color': shade(base, -0.55), 'star-intensity': theme === 'light' ? 0 : 0.55 });
        } catch { /* older MapLibre */ }
      }
      // Faint blue atmospheric rim around the limb; the amber sunrise band
      // (a data layer) supplies the directional touch near the horizon.
      if (typeof map.setSky === 'function') {
        try {
          map.setSky({ 'sky-color': theme === 'light' ? '#d8e6f5' : '#05070f',
            'horizon-color': theme === 'light' ? 'rgba(110,168,255,0.35)' : 'rgba(122,180,255,0.5)',
            'fog-color': theme === 'light' ? '#dfe7f2' : '#0b1526', 'fog-ground-blend': 0.4 });
        } catch { /* older MapLibre */ }
      }
    } catch { /* cosmetic only */ }
  }

  function supported() {
    try {
      if (!root.maplibregl || typeof root.maplibregl.Map !== 'function') return false;
      const c = document.createElement('canvas');
      const gl = c.getContext('webgl2') || c.getContext('webgl');
      return !!gl;
    } catch { return false; }
  }

  function projection() {
    return storeGet(STORE_PROJECTION) === 'flat' ? 'flat' : 'globe';
  }

  function motionAllowed() {
    if (storeGet(STORE_MOTION) === 'reduced') return false;
    try {
      return !(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch { return true; }
  }

  // ---- spherical great-circle interpolation (64 points per arc) ----
  function gcArc(a, b, n) {
    const toR = (d) => (d * Math.PI) / 180;
    const toD = (r) => (r * 180) / Math.PI;
    const la1 = toR(a.lat), lo1 = toR(a.lon);
    const la2 = toR(b.lat), lo2 = toR(b.lon);
    const p1 = [Math.cos(la1) * Math.cos(lo1), Math.cos(la1) * Math.sin(lo1), Math.sin(la1)];
    const p2 = [Math.cos(la2) * Math.cos(lo2), Math.cos(la2) * Math.sin(lo2), Math.sin(la2)];
    const dot = Math.max(-1, Math.min(1, p1[0] * p2[0] + p1[1] * p2[1] + p1[2] * p2[2]));
    const w = Math.acos(dot);
    const coords = [];
    const count = n || ARC_POINTS;
    if (w < 1e-6) {
      for (let i = 0; i <= count; i++) coords.push([a.lon, a.lat]);
      return coords;
    }
    const sw = Math.sin(w);
    for (let i = 0; i <= count; i++) {
      const t = i / count;
      const s1 = Math.sin((1 - t) * w) / sw;
      const s2 = Math.sin(t * w) / sw;
      const x = s1 * p1[0] + s2 * p2[0];
      const y = s1 * p1[1] + s2 * p2[1];
      const z = s1 * p1[2] + s2 * p2[2];
      coords.push([toD(Math.atan2(y, x)), toD(Math.asin(Math.max(-1, Math.min(1, z))))]);
    }
    return coords;
  }

  function gcPoint(a, b, t) {
    return gcArc(a, b, 64)[Math.max(0, Math.min(64, Math.round(t * 64)))];
  }

  function ringCoords(center, radiusDeg, n) {
    const pts = [];
    const count = n || 48;
    for (let i = 0; i <= count; i++) {
      const a = (i / count) * Math.PI * 2;
      pts.push([center.lon + Math.cos(a) * radiusDeg, center.lat + Math.sin(a) * radiusDeg * 0.7]);
    }
    return pts;
  }

  // "CN" -> "China" where the runtime knows region names; the code otherwise.
  function countryName(code) {
    const cc = String(code || '').toUpperCase();
    try { return (new Intl.DisplayNames(['en'], { type: 'region' })).of(cc) || cc; } catch { return cc; }
  }

  // ---- data shaping: snapshot + curated table -> map features ----
  function buildModel(snapshot, providers, bindings, ctx) {
    const regs = root.A2MGeoRegions;
    const byId = new Map();
    const nodes = [];
    const unknown = [];
    const pushNode = (node) => {
      if (!node || !Number.isFinite(node.lat) || !Number.isFinite(node.lon)) return;
      if (Math.abs(node.lat) > 90 || Math.abs(node.lon) > 180) return;
      byId.set(node.id, node);
      nodes.push(node);
    };
    const host = snapshot && snapshot.host;
    const hostKnown = host && host.status === 'known' &&
      Number.isFinite(host.lat) && Number.isFinite(host.lon);
    const hostNode = hostKnown
      ? { id: host.id, label: host.label || 'host', lat: host.lat, lon: host.lon,
          source: host.source || 'host-config', stale: !!host.stale, kind: 'host' }
      : null;
    if (hostNode) pushNode(hostNode);

    const seen = new Set();
    const addEndpoint = (id, label, lat, lon, source, stale, extra) => {
      if (seen.has(id)) return;
      seen.add(id);
      pushNode({ id, label, lat, lon, source, stale: !!stale, kind: 'provider', ...(extra || {}) });
    };

    for (const e of (snapshot && snapshot.endpoints) || []) {
      if (!e || e.status !== 'known') continue;
      addEndpoint(e.id, e.label || e.id, e.lat, e.lon, e.source || 'configured', e.stale, { edge: e.edge, observedBy: e.observedBy });
    }
    const edgeById = new Map(((snapshot && snapshot.endpoints) || []).filter((e) => e && e.edge).map((e) => [e.id, e.edge]));
    // Curated approx fallback for bound providers the snapshot left unknown.
    // Routers resolve to null and stay omitted (counted in unknown below).
    const provById = new Map((providers || []).map((p) => [p && p.id, p]));
    for (const b of bindings || []) {
      const pid = (b && (b.provider || b.providerId)) || '';
      if (!pid || pid === 'native' || seen.has(pid === 'native' ? '' : pid)) continue;
      if (byId.has(pid) || seen.has(pid)) continue;
      const p = provById.get(pid);
      if (!p) continue;
      const endpoint = p.endpoint || p.baseUrl || p.url || p.host || '';
      const at = regs && regs.resolveProviderLocation
        ? regs.resolveProviderLocation({ endpoint, region: p.region, providerId: pid })
        : null;
      if (at) addEndpoint(pid, p.label || p.name || pid, at.lat, at.lon, at.source, false, { approx: at.source === 'approx', edge: edgeById.get(pid) });
    }

    for (const u of (snapshot && snapshot.unknown) || []) {
      if (u && !byId.has(u.id) && !seen.has(u.id)) unknown.push({ id: u.id, label: u.label || u.id, reason: u.reason || 'no location evidence', edge: u.edge || edgeById.get(u.id) });
    }
    // Bound providers omitted by the resolver join the unknown badge.
    for (const b of bindings || []) {
      const pid = (b && (b.provider || b.providerId)) || '';
      if (!pid || pid === 'native' || byId.has(pid) || seen.has(pid)) continue;
      if (!unknown.some((u) => u.id === pid)) {
        unknown.push({ id: pid, label: (provById.get(pid) || {}).label || pid, reason: 'router or no location evidence — omitted, never inferred', edge: edgeById.get(pid) });
      }
    }

    // fleet-geo observe_endpoints pins, grouped by place. EDGE = the CDN PoP measured
    // from its own headers (where TLS ends, near this host); ORIGIN = an anchored
    // inference location. Never mixed with provider pins.
    const observed = new Map();
    for (const [agent, o] of Object.entries((snapshot && snapshot.observed && snapshot.observed.agents) || {})) {
      for (const h of (o && o.hosts) || []) {
        for (const [plane, pin] of [['EDGE', h.edgePin], ['ORIGIN', h.originPin]]) {
          if (!pin || !Number.isFinite(pin.lat) || !Number.isFinite(pin.lon) ||
            Math.abs(pin.lat) > 90 || Math.abs(pin.lon) > 180) continue;
          const id = 'observed:' + plane + ':' + (pin.iata || pin.place || pin.lat + ',' + pin.lon);
          const g = observed.get(id) || { id, kind: 'observed', plane, lat: pin.lat, lon: pin.lon,
            label: pin.iata ? pin.iata + ' · ' + (pin.place || '') : pin.precision === 'country' ? countryName(pin.country || pin.place) : (pin.place || 'observed'),
            precision: pin.precision || null, basis: pin.basis || null,
            vendors: [], agents: [], hosts: [], source: pin.source || null };
          if (pin.vendor && !g.vendors.includes(pin.vendor)) g.vendors.push(pin.vendor);
          if (!g.agents.includes(agent)) g.agents.push(agent);
          if (!g.hosts.includes(h.host)) g.hosts.push(h.host);
          observed.set(id, g);
        }
      }
    }
    for (const g of observed.values()) pushNode(g);

    const busy = (ctx && ctx.busy) || new Set();
    const arcs = [];
    for (const a of (snapshot && snapshot.arcs) || []) {
      const from = byId.get(a.from), to = byId.get(a.to);
      if (!from || !to) continue;
      const agents = [...new Set(a.agents || [])];
      const isBusy = agents.some((id) => busy.has(id));
      arcs.push({ from: from.id, to: to.id, agents,
        active: isBusy, stale: !!(a.stale || from.stale || to.stale) });
    }
    // Bindings with two known nodes but no snapshot arc still draw an arc.
    for (const b of bindings || []) {
      const pid = (b && (b.provider || b.providerId)) || '';
      if (!pid || !hostNode || !byId.has(pid) || arcs.some((x) => x.to === pid)) continue;
      const agents = b.agent ? [b.agent] : [];
      arcs.push({ from: hostNode.id, to: pid, agents,
        active: agents.some((id) => busy.has(id)), stale: false });
    }
    return { hostNode, nodes, arcs, unknown };
  }

  // ---- map construction ----
  function ensureSources(map) {
    const empty = { type: 'FeatureCollection', features: [] };
    for (const id of ['a2m-host', 'a2m-coords', 'a2m-providers', 'a2m-approx', 'a2m-arcs', 'a2m-particles', 'a2m-pulses',
      'a2m-observed', 'a2m-observed-links',
      'a2m-shade-night', 'a2m-shade-twilight', 'a2m-shade-amber', 'a2m-grid']) {
      if (!map.getSource(id)) {
        map.addSource(id, { type: 'geojson', data: empty });
      }
    }
  }

  function ensureLayers(map) {
    if (map.getLayer('a2m-arc-line')) return;
    // Day/night shading first (below everything data), then the solar grid.
    map.addLayer({ id: 'a2m-shade-night', type: 'fill', source: 'a2m-shade-night',
      paint: { 'fill-color': '#040210', 'fill-opacity': 0.62 } });
    map.addLayer({ id: 'a2m-shade-twilight', type: 'fill', source: 'a2m-shade-twilight',
      paint: { 'fill-color': '#2b1f66', 'fill-opacity': 0.32 } });
    map.addLayer({ id: 'a2m-shade-amber', type: 'fill', source: 'a2m-shade-amber',
      paint: { 'fill-color': '#ffb454', 'fill-opacity': 0.4 } });
    map.addLayer({ id: 'a2m-grid-meridians', type: 'line', source: 'a2m-grid',
      filter: ['==', ['get', 'line'], 'meridian'],
      paint: { 'line-color': '#8fa3bd', 'line-width': 2, 'line-opacity': 0.2 } });
    map.addLayer({ id: 'a2m-grid-equator', type: 'line', source: 'a2m-grid',
      filter: ['==', ['get', 'line'], 'equator'],
      paint: { 'line-color': '#7fd4e6', 'line-width': 2.5, 'line-opacity': 0.5 } });
    map.addLayer({ id: 'a2m-grid-prime', type: 'line', source: 'a2m-grid',
      filter: ['==', ['get', 'line'], 'prime'],
      paint: { 'line-color': '#cfe9ff', 'line-width': 2.5, 'line-opacity': 0.65 } });
    // Soft neon under-glow for the busy arcs (futuristic read at a glance).
    map.addLayer({ id: 'a2m-arc-glow', type: 'line', source: 'a2m-arcs',
      paint: {
        'line-color': ['get', 'color'],
        'line-width': ['+', ['get', 'width'], 7],
        'line-opacity': 0.22,
        'line-blur': 4
      } });
    map.addLayer({ id: 'a2m-arc-line', type: 'line', source: 'a2m-arcs',
      paint: {
        'line-color': ['get', 'color'],
        'line-width': ['get', 'width'],
        'line-opacity': ['get', 'opacity'],
        'line-dasharray': [1, 0]
      } });
    map.addLayer({ id: 'a2m-arc-dash', type: 'line', source: 'a2m-arcs',
      filter: ['==', ['get', 'dashed'], true],
      paint: { 'line-color': ['get', 'color'], 'line-width': ['get', 'width'],
        'line-opacity': ['get', 'opacity'], 'line-dasharray': [2, 2] } });
    map.addLayer({ id: 'a2m-particles', type: 'circle', source: 'a2m-particles',
      paint: { 'circle-radius': 3, 'circle-color': '#fff', 'circle-stroke-width': 1.5,
        'circle-stroke-color': ['get', 'color'], 'circle-opacity': 0.95 } });
    map.addLayer({ id: 'a2m-pulses', type: 'circle', source: 'a2m-pulses',
      paint: { 'circle-radius': ['get', 'radius'], 'circle-color': 'transparent',
        'circle-stroke-width': 2.5, 'circle-stroke-color': '#ff5d5d',
        'circle-stroke-opacity': ['get', 'opacity'] } });
    map.addLayer({ id: 'a2m-approx', type: 'line', source: 'a2m-approx',
      paint: { 'line-color': '#9fb3c8', 'line-width': 1.5, 'line-opacity': 0.8,
        'line-dasharray': [3, 2] } });
    // Observed pins (fleet-geo): dashed host links, small amber EDGE PoPs, solid ORIGIN pins.
    map.addLayer({ id: 'a2m-observed-links', type: 'line', source: 'a2m-observed-links',
      paint: { 'line-color': ['get', 'color'], 'line-width': 1.2, 'line-opacity': 0.75,
        'line-dasharray': [1.5, 1.5] } });
    map.addLayer({ id: 'a2m-observed', type: 'circle', source: 'a2m-observed',
      paint: { 'circle-radius': ['get', 'radius'], 'circle-color': ['get', 'fill'],
        'circle-stroke-width': 2, 'circle-stroke-color': ['get', 'color'] } });
    map.addLayer({ id: 'a2m-providers', type: 'circle', source: 'a2m-providers',
      paint: { 'circle-radius': 5, 'circle-color': '#0b1526',
        'circle-stroke-width': 2.5, 'circle-stroke-color': ['get', 'color'] } });
    map.addLayer({ id: 'a2m-host-ring', type: 'circle', source: 'a2m-host',
      paint: { 'circle-radius': 11, 'circle-color': 'transparent',
        'circle-stroke-width': 2.5, 'circle-stroke-color': ['get', 'color'],
        'circle-stroke-opacity': 0.9, 'circle-blur': 1.5 } });
    map.addLayer({ id: 'a2m-host-dot', type: 'circle', source: 'a2m-host',
      paint: { 'circle-radius': 5, 'circle-color': ['get', 'color'] } });
    map.addLayer({ id: 'a2m-coords', type: 'circle', source: 'a2m-coords',
      paint: { 'circle-radius': 2.5, 'circle-color': '#c084fc',
        'circle-stroke-width': 1, 'circle-stroke-color': '#0b1526' } });
  }

  function hideLabelsBelowZoom3(map) {
    try {
      const style = map.getStyle();
      for (const layer of (style && style.layers) || []) {
        if (layer.type !== 'symbol') continue;
        const min = Math.max(3, layer.minzoom || 0);
        map.setLayerZoomRange(layer.id, min, layer.maxzoom || 22);
      }
    } catch { /* style-owned layers: best effort only */ }
  }

  function applyData(map, model, ctx) {
    const accent = cssVar('--accent', '#56ccf2');
    const dim = cssVar('--dim', '#8fa3bd');
    const coral = cssVar('--coral', '#ff7a90');
    const violet = '#c084fc';
    const selected = (ctx && ctx.selectedAgent) || null;

    const host = model.hostNode;
    if (host) {
      map.getSource('a2m-host').setData({ type: 'FeatureCollection', features: [
        { type: 'Feature', properties: { color: accent }, geometry: { type: 'Point', coordinates: [host.lon, host.lat] } }
      ] });
    } else {
      map.getSource('a2m-host').setData({ type: 'FeatureCollection', features: [] });
    }
    // Coordinators orbit the host; positions advance in the frame loop.
    state.coordCenter = host ? { lon: host.lon, lat: host.lat } : null;

    map.getSource('a2m-providers').setData({ type: 'FeatureCollection', features:
      model.nodes.filter((n) => n.kind === 'provider').map((n) => ({
        type: 'Feature',
        properties: { id: n.id, label: n.label, source: n.source, stale: !!n.stale,
          approx: n.source === 'approx', edge: edgeText(n.edge),
          observed: (n.observedBy || []).map((o) => o.agent).join(', '),
          color: n.stale ? dim : n.source === 'approx' ? '#9fb3c8' : accent },
        geometry: { type: 'Point', coordinates: [n.lon, n.lat] }
      })) });
    map.getSource('a2m-approx').setData({ type: 'FeatureCollection', features:
      model.nodes.filter((n) => n.kind === 'provider' && n.source === 'approx').map((n) => ({
        type: 'Feature', properties: { id: n.id },
        geometry: { type: 'LineString', coordinates: ringCoords(n, 2.2) }
      })) });

    const obs = model.nodes.filter((n) => n.kind === 'observed');
    const obsColor = (n) => (n.plane === 'ORIGIN' ? '#4ade80' : '#f5a524');
    map.getSource('a2m-observed').setData({ type: 'FeatureCollection', features: obs.map((n) => ({
      type: 'Feature',
      properties: { id: n.id, label: n.label, plane: n.plane, basis: n.basis || '', precision: n.precision || '',
        agents: n.agents.join(', '), hosts: n.hosts.join(', '),
        vendors: n.vendors.join(', '), source: n.source || '', color: obsColor(n),
        fill: n.plane === 'ORIGIN' ? obsColor(n) : '#0b1526', radius: n.plane === 'ORIGIN' ? 6 : 4 },
      geometry: { type: 'Point', coordinates: [n.lon, n.lat] } })) });
    map.getSource('a2m-observed-links').setData({ type: 'FeatureCollection', features: host ? obs.map((n) => ({
      type: 'Feature', properties: { color: obsColor(n) },
      geometry: { type: 'LineString', coordinates: gcArc(host, n, ARC_POINTS) } })) : [] });

    map.getSource('a2m-arcs').setData({ type: 'FeatureCollection', features:
      model.arcs.map((a) => {
        const from = model.nodes.find((n) => n.id === a.from);
        const to = model.nodes.find((n) => n.id === a.to);
        const lit = selected && a.agents.includes(selected);
        return { type: 'Feature',
          properties: { from: a.from, to: a.to, agents: a.agents.join(','),
            dashed: !!a.stale,
            color: lit ? '#ffffff' : a.active ? accent : a.stale ? dim : dim,
            width: lit ? 3 : a.active ? 2.5 : 1.5,
            opacity: lit ? 1 : a.active ? 0.95 : a.stale ? 0.5 : 0.2 },
          geometry: { type: 'LineString', coordinates: gcArc(from, to, ARC_POINTS) } };
      }) });

    // Solar time grid is static geography: set once per data pass so style
    // reloads restore it alongside everything else.
    try {
      const grid = buildGridGeo();
      map.getSource('a2m-grid').setData({ type: 'FeatureCollection',
        features: [grid.equator, ...grid.meridians] });
    } catch { /* source gone mid-swap */ }
    refreshShade(map);

    // (Re)seed particles: 1-3 per busy arc, capped at MAX_PARTICLES.
    const motion = state.motionOK;
    const parts = [];
    if (motion) {
      for (const a of model.arcs) {
        if (!a.active) continue;
        const from = model.nodes.find((n) => n.id === a.from);
        const to = model.nodes.find((n) => n.id === a.to);
        const deltas = (ctx && ctx.tokenDelta) || {};
        const boost = a.agents.reduce((s, id) => s + (Number(deltas[id]) || 0), 0);
        const count = Math.min(3, 1 + (boost > 0 ? 2 : 0));
        for (let i = 0; i < count && parts.length < MAX_PARTICLES; i++) {
          parts.push({ from, to, t: (i / count + Math.random() * 0.2) % 1,
            speed: 0.06 * (1 + Math.min(boost, 200) / 100),
            color: accent, burst: 0 });
        }
      }
    }
    // Keep injected bursts across data refreshes.
    for (const p of state.particles) {
      if (p.burst > 0 && parts.length < MAX_PARTICLES) parts.push(p);
    }
    state.particles = parts.slice(0, MAX_PARTICLES);
    state.model = model;
    fitToNodes(map, model);
  }

  // Zoom at which the whole globe fits the panel with a small margin. MapLibre's
  // globe radius is worldSize / 2π (worldSize = 512·2^z), enlarged by 1/cos(lat)
  // so the centre keeps Mercator scale.
  function globeFitZoom(el, lat) {
    const w = (el && el.clientWidth) || 600, h = (el && el.clientHeight) || 420;
    const diameter = Math.min(w, h) * 0.88;
    return Math.log2(diameter * Math.PI * Math.cos((lat || 0) * Math.PI / 180) / 512);
  }

  // Refit only when the node set, projection or panel size changes. Live
  // busy/selection updates must not re-zoom, or the view fights the spin.
  function fitToNodes(map, model, force) {
    const el = state.host;
    const key = [projection(), el && el.clientWidth, el && el.clientHeight,
      model.nodes.map((n) => n.id).sort().join(',')].join('|');
    if (!force && key === state.fitKey) return;
    state.fitKey = key;
    if (projection() === 'globe') {
      const lon = model.nodes.length
        ? model.nodes.reduce((sum, n) => sum + n.lon, 0) / model.nodes.length : 20;
      try {
        // Measure instead of trusting a formula: the point 90° east on the
        // equator projects onto the globe's limb, so its x offset is the radius.
        // Diameter scales by 2^Δzoom, so one measurement gives the exact fit.
        map.jumpTo({ center: [lon, GLOBE_LAT] });
        const mid = map.project([lon, GLOBE_LAT]);
        const radius = map.project([lon + 90, 0]).x - mid.x;
        const target = Math.min(el.clientWidth || 600, el.clientHeight || 420) * 0.88;
        const zoom = radius > 1 ? map.getZoom() + Math.log2(target / (2 * radius)) : globeFitZoom(el, GLOBE_LAT);
        map.jumpTo({ zoom });
        // Let the spin resume a moment after the refit.
        state.lastInteract = performance.now() - 4000;
      } catch { /* map not ready yet */ }
      return;
    }
    const pts = model.nodes.map((n) => [n.lon, n.lat]);
    if (!pts.length) return;
    let minX = 180, maxX = -180, minY = 90, maxY = -90;
    for (const [x, y] of pts) {
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
    // Never let a single-node view collapse, and never Antarctica-dominate:
    // pad modestly and clamp latitude to inhabited bands when spread is tiny.
    const padX = Math.max(8, (maxX - minX) * 0.25);
    const padY = Math.max(6, (maxY - minY) * 0.25);
    try {
      map.fitBounds([[minX - padX, Math.max(-60, minY - padY)], [maxX + padX, Math.min(80, maxY + padY)]],
        { padding: 40, duration: state.motionOK ? 600 : 0, maxZoom: 3 });
    } catch { /* map not ready yet */ }
  }

  function frame(now) {
    state.raf = 0;
    if (!state.map || !state.running || !state.visible || !state.docVisible) return;
    const map = state.map;
    const dt = Math.min(0.1, (now - (state.lastFrame || now)) / 1000 || 0.016);
    state.lastFrame = now;
    const motion = state.motionOK;

    if (motion && projection() === 'globe' && now - state.lastInteract > 5000) {
      try {
        const c = map.getCenter();
        map.setCenter([c.lng + dt * SPIN_DEG_PER_S, c.lat]);
      } catch { /* mid-transition */ }
    }
    // Coordinators orbit the host ring.
    if (state.coordCenter) {
      state.coordAngle += motion ? dt * 0.9 : 0;
      const names = ['claude', 'hermes', 'jev'];
      map.getSource('a2m-coords').setData({ type: 'FeatureCollection', features:
        names.map((name, i) => {
          const a = state.coordAngle + (i * Math.PI * 2) / 3;
          return { type: 'Feature', properties: { name },
            geometry: { type: 'Point', coordinates: [
              state.coordCenter.lon + Math.cos(a) * 2.6,
              state.coordCenter.lat + Math.sin(a) * 1.7 ] } };
        }) });
    }
    if (motion && state.particles.length) {
      for (const p of state.particles) {
        p.t += dt * p.speed * (p.burst > 0 ? 3 : 1);
        if (p.t >= 1) {
          if (p.burst > 0) { p.burst -= 1; p.t = 0; if (p.burst <= 0) p.dead = true; }
          else p.t %= 1;
        }
      }
      map.getSource('a2m-particles').setData({ type: 'FeatureCollection', features:
        state.particles.filter((p) => !p.dead).map((p) => {
          const c = gcPoint(p.from, p.to, p.t);
          return { type: 'Feature', properties: { color: p.color },
            geometry: { type: 'Point', coordinates: c } };
        }) });
      state.particles = state.particles.filter((p) => !p.dead);
    }
    if (state.pulses.length) {
      const live = [];
      for (const pu of state.pulses) {
        const age = (now - pu.born) / PULSE_MS;
        if (age >= 1) continue;
        live.push(pu);
      }
      state.pulses = live;
      map.getSource('a2m-pulses').setData({ type: 'FeatureCollection', features:
        live.map((pu) => ({ type: 'Feature',
          properties: motion
            ? { radius: 6 + ageOf(now, pu) * 26, opacity: 0.9 * (1 - ageOf(now, pu)) }
            : { radius: 14, opacity: 0.7 },
          geometry: { type: 'Point', coordinates: [pu.lon, pu.lat] } })) });
    }
    // Simulated sun: live mode tracks the real UTC clock (repainted at most
    // every 30 s — the terminator barely moves); preview mode sweeps 360x
    // so sunrise visibly crosses the Earth. Reduced motion freezes the sun:
    // a still globe with lighting and grid intact.
    if (state.motionOK && state.model) {
      try {
        if (sunMode() === 'preview') state.sunMs = (state.sunMs || 0) + dt * 1000 * SUN_MODES.preview;
        const interval = sunMode() === 'preview' ? 200 : 30000;
        if (now - (state.lastShade || 0) > interval) {
          state.lastShade = now;
          refreshShade(map);
        }
      } catch { /* cosmetic only */ }
    }
    state.raf = requestAnimationFrame(frame);
  }

  function ageOf(now, pu) {
    return Math.min(1, Math.max(0, (now - pu.born) / PULSE_MS));
  }

  function loop() {
    if (state.raf || !state.map) return;
    state.running = true;
    state.lastFrame = 0;
    state.raf = requestAnimationFrame(frame);
  }

  // "SIN · cloudflare" — the CDN edge this host's requests enter through.
  function edgeText(edge) {
    return edge && edge.pop ? `${edge.pop} · ${edge.cdn || 'cdn'}${edge.stale ? ' · stale' : ''}` : '';
  }

  function popupHtml(props, ctx) {
    if (props.kind === 'grid') {
      const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) =>
        ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
      return `<div class="geo-tip"><b>${esc(props.label || 'Solar time grid')}</b>` +
        `<div class="geo-tip-dim">${esc(props.sub || 'Solar time grid')}</div></div>`;
    }
    if (props.kind === 'observed') {
      const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) =>
        ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
      const edge = props.plane !== 'ORIGIN';
      return `<div class="geo-tip"><b>${esc(edge ? 'edge · ' : 'origin · ')}${esc(props.label)}</b>` +
        `<div class="geo-tip-dim">${esc(edge
          ? 'measured PoP where TLS ends' + (props.vendors ? ' (' + props.vendors + ')' : '') + ' — not where inference runs'
          : props.basis === 'provider-documented'
            ? 'processing location documented by the provider' + (props.precision ? ' (' + props.precision + '-level)' : '')
            : 'anchored inference location' + (props.precision ? ' (' + props.precision + '-level)' : ''))}</div>` +
        `<div class="geo-tip-dim">agents · ${esc(props.agents)}</div>` +
        `<div class="geo-tip-dim">hosts · ${esc(props.hosts)}</div>` +
        (props.source ? `<div class="geo-tip-dim">source · ${esc(props.source)} (fleet-geo)</div>` : '') + '</div>';
    }
    const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const meta = (ctx && ctx.agentMeta) || {};
    if (props.kind === 'node') {
      const agents = String(props.agents || '').split(',').filter(Boolean);
      const rows = agents.map((id) => {
        const m = meta[id] || {};
        return `<div class="geo-tip-agent"><button type="button" data-geo-agent="${esc(id)}">${esc(id)}</button>` +
          `<span>${esc(m.model || 'model unknown')} · ${esc(m.status || 'idle')} · headroom ${esc(m.headroom || 'unknown')}</span></div>`;
      }).join('') || '<div class="geo-tip-dim">no bound agents</div>';
      return `<div class="geo-tip"><b>${esc(props.label)}</b>` +
        `<div class="geo-tip-dim">location source: ${esc(props.source)}${props.approx ? ' (approx)' : ''}${props.stale ? ' · stale' : ''}</div>` +
        (props.edge ? `<div class="geo-tip-dim" title="ingress nearest this host, not where inference runs">edge · ${esc(props.edge)}</div>` : '') +
        (props.observed ? `<div class="geo-tip-dim" title="fleet-geo observe_endpoints saw these agents connect to this host">observed · ${esc(props.observed)}</div>` : '') +
        `${rows}</div>`;
    }
    const agents = String(props.agents || '').split(',').filter(Boolean);
    const rows = agents.map((id) => {
      const m = meta[id] || {};
      return `<div class="geo-tip-agent"><button type="button" data-geo-agent="${esc(id)}">${esc(id)}</button>` +
        `<span>${esc(m.model || 'model unknown')} · ${esc(m.status || 'idle')}</span></div>`;
    }).join('') || '<div class="geo-tip-dim">no bound agents</div>';
    return `<div class="geo-tip"><b>${esc(props.from)} → ${esc(props.to)}</b>` +
      `<div class="geo-tip-dim">configured binding · ${props.dashed ? 'stale' : props.active ? 'busy' : 'idle'}</div>${rows}</div>`;
  }

  function wireInteractions(map, ctx) {
    const popup = () => {
      if (!state.popup) {
        try { state.popup = new root.maplibregl.Popup({ closeButton: false, closeOnClick: true, maxWidth: '280px', className: 'geo-popup' }); }
        catch { state.popup = null; }
      }
      return state.popup;
    };
    const describe = (e) => {
      const feats = map.queryRenderedFeatures(e.point, { layers: ['a2m-observed', 'a2m-providers', 'a2m-host-dot', 'a2m-arc-line',
        'a2m-grid-prime', 'a2m-grid-equator', 'a2m-grid-meridians'] });
      return feats && feats[0];
    };
    const live = () => state.ctx || ctx || {};
    map.on('mousemove', (e) => {
      const f = describe(e);
      const pop = popup();
      if (!pop) return;
      if (!f) { pop.remove(); map.getCanvas().style.cursor = ''; return; }
      map.getCanvas().style.cursor = 'pointer';
      const isArc = f.layer.id === 'a2m-arc-line';
      const p = f.properties || {};
      let html;
      if (isArc) {
        html = popupHtml({ agents: p.agents, from: p.from, to: p.to, dashed: p.dashed, active: p.opacity > 0.5 }, live());
      } else if (f.layer.id === 'a2m-observed') {
        html = popupHtml({ kind: 'observed', label: p.label, plane: p.plane, basis: p.basis, precision: p.precision,
          agents: p.agents, hosts: p.hosts, vendors: p.vendors, source: p.source });
      } else if ((f.layer.id || '').indexOf('a2m-grid') === 0) {
        html = popupHtml({ kind: 'grid', label: p.label, sub: p.sub });
      } else if (f.layer.id === 'a2m-host-dot') {
        const h = state.model && state.model.hostNode;
        html = popupHtml({ kind: 'node', label: (h && h.label) || 'host',
          source: (h && h.source) || 'host-config', stale: !!(h && h.stale),
          agents: ((state.model && state.model.arcs) || []).flatMap((a) => a.agents).filter((v, i, a) => a.indexOf(v) === i).join(',') }, live());
      } else {
        html = popupHtml({ kind: 'node', label: p.label, source: p.source,
          approx: p.source === 'approx', stale: !!p.stale, edge: p.edge, observed: p.observed, agents: agentListFor(p.id) }, live());
      }
      pop.setLngLat(e.lngLat).setHTML(html).addTo(map);
    });
    map.on('mouseleave', () => { const pop = state.popup; if (pop) pop.remove(); });
    map.on('click', (e) => {
      const agentBtn = e.originalEvent && e.originalEvent.target &&
        e.originalEvent.target.closest && e.originalEvent.target.closest('[data-geo-agent]');
      if (agentBtn) {
        selectAgent(agentBtn.getAttribute('data-geo-agent'), live());
        return;
      }
      const f = describe(e);
      if (!f) { selectAgent(null, live()); return; }
      const p = f.properties || {};
      const first = String(f.layer.id === 'a2m-arc-line' ? p.agents : agentListFor(p.id)).split(',').filter(Boolean)[0];
      if (first) selectAgent(first, live());
    });
    for (const ev of ['dragstart', 'zoomstart', 'rotatestart', 'mousedown', 'touchstart', 'wheel']) {
      map.on(ev, () => { state.lastInteract = performance.now(); });
    }
  }

  function agentListFor(providerId) {
    const arcs = (state.model && state.model.arcs) || [];
    const out = [];
    for (const a of arcs) {
      if (a.to === providerId || a.from === providerId) {
        for (const id of a.agents) if (!out.includes(id)) out.push(id);
      }
    }
    return out.join(',');
  }

  function selectAgent(id, ctx) {
    state.selectedAgent = id || null;
    if (ctx) ctx.selectedAgent = state.selectedAgent;
    if (state.map && state.model) applyData(state.map, state.model, ctx || {});
    if (id && ctx && typeof ctx.onAgentClick === 'function') {
      try { ctx.onAgentClick(id); } catch { /* host handles row highlight */ }
    }
  }

  // Re-style the basemap when the dashboard theme changes. Custom
  // sources/layers and data are re-applied on style.load; the camera is
  // preserved because setStyle keeps the view. Returns true on switch.
  function syncTheme() {
    try {
      const url = styleUrlFor(resolvedTheme());
      if (!state.map || typeof state.map.setStyle !== 'function') return false;
      if (url === state.styleUrl) {
        // Same basemap, but overlay colors are theme tokens: repaint them.
        applyThemeToMap(state.map);
        if (state.model) {
          try { applyData(state.map, state.model, state.ctx || {}); } catch { /* cosmetic */ }
        }
        return false;
      }
      state.styleUrl = url;
      state.map.setStyle(url);
      return true;
    } catch { return false; }
  }

  // Sun mode: live UTC clock or accelerated preview sweep. Persists to
  // localStorage; the sweep restarts from the current real time.
  function setSunMode(mode) {
    const m = mode === 'preview' ? 'preview' : 'live';
    storeSet(STORE_SUN, m);
    state.sunMs = 0;
    if (state.map) {
      try {
        if (state.map.isStyleLoaded && state.map.isStyleLoaded()) refreshShade(state.map);
      } catch { /* paint on next update */ }
    }
    return m;
  }

  // Background override for the basemap (auto = follow the style).
  // Persists to localStorage and repaints immediately when loaded.
  function setBackgroundMode(mode) {
    const m = Object.hasOwn(BG_PRESETS, mode) ? mode : 'auto';
    storeSet(STORE_BG, m);
    if (state.map) {
      try {
        if (state.map.isStyleLoaded && state.map.isStyleLoaded()) applyThemeToMap(state.map);
      } catch { /* paint on next load */ }
    }
    return m;
  }

  /*
   * Mount or refresh the map inside `host`.
   * snapshot: server geo snapshot { host, endpoints, arcs, unknown }.
   * providers/bindings: registry records for the curated approx fallback.
   * ctx: { busy:Set, agentMeta, tokenDelta, selectedAgent, onAgentClick }.
   * Returns true when the WebGL map owns the host, false to use the SVG fallback.
   */
  function update(host, snapshot, providers, bindings, ctx) {
    try {
      if (!host || !supported()) return false;
      state.motionOK = motionAllowed();
      const key = JSON.stringify([snapshot, (ctx && [...(ctx.busy || [])].sort()) || [],
        (ctx && ctx.selectedAgent) || null, projection()]);
      const mounted = state.map && state.host === host && host.contains(state.map.getCanvas());
      if (mounted && key === state.snapshotKey) return true;

      if (!mounted) {
        destroy();
        host.innerHTML = '';
        const styleUrl = styleUrlFor(resolvedTheme());
        const map = new root.maplibregl.Map({
          container: host,
          style: styleUrl,
          center: [20, GLOBE_LAT],
          zoom: projection() === 'flat' ? 1.4 : globeFitZoom(host, GLOBE_LAT),
          attributionControl: { compact: true },
          fadeDuration: state.motionOK ? 200 : 0
        });
        state.styleUrl = styleUrl;
        try { map.addControl(new root.maplibregl.NavigationControl({ showCompass: false }), 'top-right'); }
        catch { /* controls optional */ }
        // (The compact attribution control comes from the Map option above.)
        state.map = map;
        state.host = host;
        state.lastInteract = 0;
        // The basemap style references sprite icons (e.g. "circle-11") its sprite
        // sheet lacks; give those POI markers a blank pixel instead of a console warning.
        map.on('styleimagemissing', (e) => {
          try {
            if (!map.hasImage(e.id)) map.addImage(e.id, { width: 1, height: 1, data: new Uint8Array(4) });
          } catch { /* cosmetic only */ }
        });
        map.on('load', () => {
          try {
            map.setProjection({ type: projection() === 'flat' ? 'mercator' : 'globe' });
          } catch { /* older style: keep default */ }
          ensureSources(map);
          ensureLayers(map);
          hideLabelsBelowZoom3(map);
          applyThemeToMap(map);
          if (state.model) applyData(map, state.model, state.ctx || {});
        });
        // setStyle() wipes custom sources/layers and can drop the projection
        // back to Mercator: re-assert globe/flat, re-apply everything, then
        // refit — immediately and once idle (measurements mid-swap lie).
        // This keeps every theme pixel- and motion-identical to the default.
        map.on('style.load', () => {
          try {
            try { map.setProjection({ type: projection() === 'flat' ? 'mercator' : 'globe' }); }
            catch { /* older MapLibre: keep default */ }
            ensureSources(map);
            ensureLayers(map);
            hideLabelsBelowZoom3(map);
            applyThemeToMap(map);
            if (state.model) {
              applyData(map, state.model, state.ctx || {});
              fitToNodes(map, state.model, true);
            }
            map.once('idle', () => {
              try { if (state.map === map && state.model) fitToNodes(map, state.model, true); }
              catch { /* mid-transition */ }
            });
          } catch { /* style-owned layers: best effort */ }
        });
        map.on('styledata', () => hideLabelsBelowZoom3(map));
        map.on('resize', () => { if (state.model) fitToNodes(map, state.model); });
        wireInteractions(map, ctx || {});
        if (!state.observer && root.IntersectionObserver) {
          state.observer = new root.IntersectionObserver((entries) => {
            state.visible = entries.some((x) => x.isIntersecting);
            if (state.visible && state.docVisible) loop();
          }, { threshold: 0.05 });
        }
        try { state.observer && state.observer.observe(host); } catch { /* observer optional */ }
      }
      state.ctx = ctx || {};
      state.snapshotKey = key;
      state.model = buildModel(snapshot, providers, bindings, ctx);
      state.selectedAgent = (ctx && ctx.selectedAgent) || null;
      if (state.map.isStyleLoaded && state.map.isStyleLoaded()) {
        ensureSources(state.map);
        ensureLayers(state.map);
        applyThemeToMap(state.map);
        applyData(state.map, state.model, ctx || {});
      } else {
        state.map.once('load', () => {
          ensureSources(state.map);
          ensureLayers(state.map);
          applyThemeToMap(state.map);
          applyData(state.map, state.model, state.ctx || {});
        });
      }
      try {
        state.map.setProjection({ type: projection() === 'flat' ? 'mercator' : 'globe' });
      } catch { /* not loaded yet; load handler applies */ }
      document.addEventListener('visibilitychange', onVisibility);
      loop();
      return true;
    } catch {
      return false;
    }
  }

  function onVisibility() {
    state.docVisible = document.visibilityState === 'visible';
    if (state.visible && state.docVisible) loop();
  }

  function setProjectionMode(mode) {
    storeSet(STORE_PROJECTION, mode === 'flat' ? 'flat' : 'globe');
    state.snapshotKey = ''; // force re-apply incl. projection
    if (state.map) {
      try { state.map.setProjection({ type: mode === 'flat' ? 'mercator' : 'globe' }); }
      catch { /* mid-load */ }
      if (state.model) fitToNodes(state.map, state.model, true);
      loop();
    }
  }

  function setMotionMode(mode) {
    storeSet(STORE_MOTION, mode === 'reduced' ? 'reduced' : 'full');
    state.motionOK = motionAllowed();
    state.snapshotKey = '';
    if (state.map && state.model) applyData(state.map, state.model, state.ctx || {});
    loop();
  }

  // Failure pulse: red ring at a provider node for 2s.
  function pulse(providerId) {
    try {
      const n = (state.model && state.model.nodes.find((x) => x.id === providerId)) || null;
      if (!n || !state.map) return;
      state.pulses.push({ lon: n.lon, lat: n.lat, born: performance.now() });
      loop();
    } catch { /* decorative only */ }
  }

  // Dispatch burst: fast particles from the orchestrator ring along the agent's arc.
  function burst(agentId) {
    try {
      if (!state.map || !state.model) return;
      const arc = state.model.arcs.find((a) => (a.agents || []).includes(agentId));
      if (!arc) return;
      const from = state.model.nodes.find((n) => n.id === arc.from);
      const to = state.model.nodes.find((n) => n.id === arc.to);
      const accent = cssVar('--accent', '#56ccf2');
      for (let i = 0; i < 5 && state.particles.length < MAX_PARTICLES; i++) {
        state.particles.push({ from, to, t: i * 0.04, speed: 0.35, color: accent, burst: 1 });
      }
      loop();
    } catch { /* decorative only */ }
  }

  function unknownList() {
    return (state.model && state.model.unknown) || [];
  }

  function destroy() {
    try {
      if (state.raf) cancelAnimationFrame(state.raf);
      state.raf = 0;
      document.removeEventListener('visibilitychange', onVisibility);
      if (state.observer && state.host) state.observer.unobserve(state.host);
      if (state.map) state.map.remove();
    } catch { /* teardown best effort */ }
    state.map = null;
    state.running = false;
    state.fitKey = '';
    state.host = null;
    state.model = null;
    state.particles = [];
    state.pulses = [];
  }

  root.A2MGeoMap = {
    STYLE_URL,
    STYLES,
    BG_MODES: Object.keys(BG_PRESETS),
    supported,
    update,
    setProjectionMode,
    setMotionMode,
    currentProjection: projection,
    currentBackground: backgroundMode,
    currentStyle: () => state.styleUrl || styleUrlFor(resolvedTheme()),
    currentSun: sunMode,
    syncTheme,
    setBackgroundMode,
    setSunMode,
    // Test seam for the sun engine's pure geometry.
    _sun: { subsolarPoint, buildShadeGeo, buildGridGeo, utcLabel, destPoint },
    // Test seam for snapshot -> map model shaping (observed pins, providers, arcs).
    _model: { buildModel },
    motionReduced: () => !motionAllowed(),
    pulse,
    burst,
    selectAgent,
    unknownList,
    destroy
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
