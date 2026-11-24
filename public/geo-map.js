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

  const SATELLITE_TILES = ['https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2020_3857/default/g/{z}/{y}/{x}.jpg'];

  const STORE_SUN = 'a2m-geo-sun';
  // live = real UTC clock; preview = accelerated sunrise sweep starting with
  // Southeast Asia just before dawn so daylight visibly crosses Indonesia.
  const SUN_MODES = { live: 1, preview: 1080 };
  const PREVIEW_START_UTC_H = 20.9; // ~20:54 UTC: Indonesia just before sunrise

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
  const STORE_ACTIVITY = 'a2m-geo-activity';
  const STORE_SPEED = 'a2m-geo-speed';
  // Packet choreography speed multiplier (dashboard setting, persisted).
  // 1× matches the documented timing table: ~2–3 s flights, 450 ms launch
  // flash, 900 ms arrival ripple, 800–1350 ms completion halo.
  const SPEED_MODES = { '0.5': 0.5, 1: 1, 2: 2 };
  const MAX_PARTICLES = 40;
  const ARC_POINTS = 64;
  const PULSE_MS = 2000;
  // An inference glow ends on the task's response or failure. If that event never
  // reaches the page (worker killed, stream dropped), the glow expires instead of
  // marking the server busy forever.
  const BREATH_MAX_MS = 15 * 60 * 1000;
  const GLOBE_LON = 115;       // initial center: Indonesia / Maritime Continent
  const GLOBE_LAT = 1;         // frames Indonesia & SE Asia right in the hero center
  const GLOBE_PITCH = 10;      // slightly angled orbital perspective
  const GLOBE_BEARING = -8;    // gentle tilt so the dawn arc curves naturally
  const SPIN_DEG_PER_S = 1.25; // calm slow orbital rotation (~4.8 min/rev)

  // Activity stage visual palette:
  // 1. Dispatch (cyan), 2. Inference (violet), 3. Response (mint), 4. Failure (amber).
  const STAGE_STYLES = {
    dispatch:  { color: '#38bdf8', core: '#e0f2fe', cls: 'is-dispatch',  tag: 'DISPATCH' },
    inference: { color: '#a855f7', core: '#f3e8ff', cls: 'is-inference', tag: 'INFERENCE' },
    response:  { color: '#34d399', core: '#d1fae5', cls: 'is-response',  tag: 'RESPONSE' },
    fail:      { color: '#f59e0b', core: '#fef3c7', cls: 'is-fail',      tag: 'FAILED' },
    collab:    { color: '#60a5fa', core: '#dbeafe', cls: 'is-dispatch',  tag: 'COORD' }
  };

  // Trail shapes. Inference (worker → provider) flies as a shooting star: a
  // white-hot head with a wide bloom and a long tail that narrows to a point,
  // fading from near-white into the stage color. Other stages keep a compact
  // comet. span = tail length as a fraction of the route; whiteUntil = how far
  // down the tail the near-white core color blends out.
  const TRAIL_STYLES = {
    comet: { span: 0.12, segs: 6, headWidth: 2.8, tailWidth: 0.6, headAlpha: 0.82, whiteUntil: 0,
      glowPad: 3, glowAlpha: 0.28, blur: 2, headRadius: 3.6, headGlowPad: 4.5, headGlowAlpha: 0.45 },
    star: { span: 0.38, segs: 18, headWidth: 5.4, tailWidth: 0.25, headAlpha: 0.96, whiteUntil: 0.45,
      glowPad: 7, glowAlpha: 0.32, blur: 4, headRadius: 4.4, headGlowPad: 11, headGlowAlpha: 0.62 }
  };
  const trailStyleFor = (tr) => {
    const trail = tr && tr.trail;
    if (trail === 'star' || trail === 'comet') return TRAIL_STYLES[trail];
    return (tr && tr.stage === 'inference') ? TRAIL_STYLES.star : TRAIL_STYLES.comet;
  };

  const COORDINATOR_RING = [
    { id: 'claude', role: 'Orchestrator', color: '#38bdf8' },
    { id: 'hermes', role: 'Agent Coordinator', color: '#c084fc' },
    { id: 'jev',    role: 'Orchestration Partner', color: '#34d399' }
  ];

  const WORKER_ORDER = ['codex', 'agy', 'muse', 'dsh', 'pi', 'goose', 'opencode', 'kimi', 'grok', 'qwen', 'cline', 'codebuddy'];

  const state = {
    map: null,
    host: null, // container element the map is mounted in
    hudEl: null, // overlay container for floating node status labels & telemetry chips
    styleUrl: '', // basemap style currently applied to state.map
    snapshotKey: '',
    raf: 0,
    running: false,
    visible: true,
    docVisible: true,
    lastInteract: 0,
    particles: [],
    pulses: [],
    transfers: [], // active directional light pulses with fading comet trails
    drains: [], // landed shots whose tail is still sliding into the target
    fx: [], // launch flashes, arrival ripples, completion halos, amber flickers
    breathing: new Map(), // key -> { nodeId, agent, serverId, color, label, started }
    routeActivity: new Map(), // routeKey -> { fromId, toId, stage, color, until, steady, label, agents }
    nodeStatus: new Map(), // nodeId -> { stage, cls, title, detail, agent, server, at, badgeUntil }
    telemetry: [], // recent transfer summaries for the bottom-left HUD
    activeWorkers: new Set(), // workers with visible satellite markers on the host ring
    activityMode: 'live', // 'live' | 'complete' | 'failed' | 'concurrent'
    previewTimers: [],
    hoveredNodeId: null,
    coordAngle: 0,
    lastFrame: 0,
    popup: null,
    selectedAgent: null,
    sunBaseMs: 0, // fixed preview-mode start timestamp (SE Asia pre-dawn)
    sunMs: 0, // preview-mode simulated clock offset ahead of sunBaseMs
    sunSub: null, // latest { lat, lon } subsolar point for the WebGL shader
    sunShaderActive: false, // true once the per-pixel WebGL shader renders
    lastShade: 0, // last frame the day/night overlay was repainted
    lastGridKey: '', // last camera key the hemisphere-clipped grid used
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

  // Real current time is the default. A persisted 'preview' (the accelerated
  // sunrise demo) is reset to live on load so the globe and the flat map always
  // open at the actual current UTC time — the terminator and the solar-time grid
  // match "now" in both views. Preview stays available as a per-session demo via
  // the Sun control; it just never persists as the startup mode.
  try { if (storeGet(STORE_SUN) === 'preview') storeSet(STORE_SUN, 'live'); } catch { /* default live */ }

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

  // Anchor timestamp for sunrise preview: computed for the current day's
  // solar declination so the morning terminator starts just east of Papua
  // (~144°E), placing Indonesia and Southeast Asia cleanly just before sunrise.
  function previewStartMs(now) {
    const d = now instanceof Date ? now : new Date(now || Date.now());
    const n = dayOfYear(d);
    const b = (2 * Math.PI * (n - 81)) / 364;
    const eot = 9.87 * Math.sin(2 * b) - 7.53 * Math.cos(b) - 1.5 * Math.sin(b);
    const decl = -23.44 * Math.cos((2 * Math.PI * (n + 10)) / 365);
    const latR = (-2 * Math.PI) / 180;
    const declR = (decl * Math.PI) / 180;
    const cosHA = Math.max(-0.95, Math.min(0.95, -Math.tan(latR) * Math.tan(declR)));
    // Morning terminator at ~146°E (just east of Papua): subsolar lon is
    // haDeg east of 146°E; back off 10° (~40 min) so Papua sits just before dawn.
    const haDeg = (Math.acos(cosHA) * 180) / Math.PI;
    const targetSubLon = 146 + haDeg + 10;
    const ut = (((180 - targetSubLon) / 15 - eot / 60) % 24 + 24) % 24;
    const dayStart = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, 0, 0);
    return Math.round(dayStart + ut * 3600 * 1000);
  }

  // Simulated clock: real UTC time in live mode; in preview mode starts at
  // SE Asia pre-dawn (anchored once so reduced-motion freezes cleanly).
  function sunTime() {
    try {
      if (sunMode() === 'preview') {
        if (!state.sunBaseMs) state.sunBaseMs = previewStartMs();
        return new Date(state.sunBaseMs + (state.sunMs || 0));
      }
      return new Date();
    } catch { return new Date(); }
  }

  // Unit vector on MapLibre's globe sphere for (lat, lon) in degrees:
  // +X = 90°E, +Y = 90°N, +Z = 0°E (matches MapLibre projectToSphere).
  function latLonToSphere(latDeg, lonDeg) {
    const la = (latDeg * Math.PI) / 180;
    const lo = (lonDeg * Math.PI) / 180;
    const c = Math.cos(la);
    return [Math.sin(lo) * c, Math.sin(la), Math.cos(lo) * c];
  }

  // Convert the single subsolar point into MapLibre's light.position
  // [radial, azimuthalDeg, polarDeg] (anchor: 'map') so the built-in
  // Rayleigh/Mie atmosphere halo matches the exact sunlit edge.
  // Note: MapLibre's sphericalToCartesian shifts azimuth by +90° (x = -sin(a)*sin(p),
  // y = cos(a)*sin(p), z = cos(p)) and the atmosphere shader negates position,
  // so o = -sunDir requires azim = atan2(-o.x, o.y) = atan2(+sx, -sy).
  function sunToLightPosition(sub) {
    const [sx, sy, sz] = latLonToSphere(sub.lat, sub.lon);
    const ox = -sx, oy = -sy, oz = -sz;
    const polar = (Math.acos(Math.max(-1, Math.min(1, oz))) * 180) / Math.PI;
    const azim = ((Math.atan2(-ox, oy) * 180) / Math.PI + 360) % 360;
    return [1.5, azim, polar];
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

  // Great-circle geometry for the fallback / unit-tested shade sources.
  // When WebGL is active, the per-pixel a2m-sun-shader custom layer paints
  // the continuous smooth terminator and narrow sunrise glow instead.
  function buildShadeGeo(sub) {
    const anti = { lat: -sub.lat, lon: sub.lon > 0 ? sub.lon - 180 : sub.lon + 180 };
    return {
      night: polyFeature(ringGeo(anti, 90, 128), { kind: 'shade' }),
      twilight: polyFeature(bandGeo(sub, 90, 102, 270, 180, 96), { kind: 'shade' }),
      amber: polyFeature(bandGeo(sub, 89.0, 91.2, 270, 72, 64), { kind: 'shade' })
    };
  }

  function utcLabel(lon) {
    const h = Math.round(lon / 15);
    return 'UTC' + (h >= 0 ? '+' : '') + h;
  }

  // Solar time grid: equator plus one meridian per hour of solar time (15°).
  // Sampled every 2° so hemisphere clipping terminates cleanly at the limb.
  function buildGridGeo() {
    if (state.gridGeo) return state.gridGeo;
    const eq = [];
    for (let lon = -180; lon <= 180; lon += 2) eq.push([lon, 0]);
    const meridians = [];
    for (let lon = -180; lon < 180; lon += 15) {
      const line = [];
      for (let lat = -84; lat <= 84; lat += 2) line.push([lon, lat]);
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

  // Clip a geographic polyline [lon, lat][] strictly to the visible front
  // hemisphere around center { lat, lon } where dot(P, Center) >= minCos.
  // Returns an array of visible segment arrays (each >= 2 points) with exact
  // interpolated boundary crossings so lines never overhang the globe limb.
  function clipLineToHemisphere(coords, center, minCos) {
    if (!coords || coords.length < 2) return [];
    const c = latLonToSphere(center.lat, center.lon);
    const thr = Number.isFinite(minCos) ? minCos : 0.24;
    const dotOf = (pt) => {
      const v = latLonToSphere(pt[1], pt[0]);
      return v[0] * c[0] + v[1] * c[1] + v[2] * c[2];
    };
    const interp = (a, b, da, db) => {
      const denom = db - da;
      const t = Math.abs(denom) < 1e-9 ? 0.5 : Math.max(0, Math.min(1, (thr - da) / denom));
      let dLon = b[0] - a[0];
      if (dLon > 180) dLon -= 360;
      if (dLon < -180) dLon += 360;
      const lon = (((a[0] + dLon * t) + 540) % 360) - 180;
      return [lon, a[1] + (b[1] - a[1]) * t];
    };
    const segs = [];
    let cur = [];
    let prev = coords[0];
    let prevD = dotOf(prev);
    if (prevD >= thr) cur.push(prev);
    for (let i = 1; i < coords.length; i++) {
      const pt = coords[i];
      const d = dotOf(pt);
      if (prevD >= thr && d >= thr) {
        cur.push(pt);
      } else if (prevD >= thr && d < thr) {
        cur.push(interp(prev, pt, prevD, d));
        if (cur.length >= 2) segs.push(cur);
        cur = [];
      } else if (prevD < thr && d >= thr) {
        cur = [interp(prev, pt, prevD, d), pt];
      }
      prev = pt;
      prevD = d;
    }
    if (cur.length >= 2) segs.push(cur);
    return segs;
  }

  // Clip all 25 solar grid features to the visible hemisphere in globe mode.
  // Preserves all 25 features (invisible back-hemisphere lines become empty
  // MultiLineStrings) and keeps single-segment lines as LineStrings.
  function clipGridToHemisphere(grid, center, minCos) {
    const clipFeat = (f) => {
      const segs = clipLineToHemisphere(f.geometry.coordinates, center, minCos);
      if (segs.length === 1) {
        return { type: 'Feature', properties: f.properties,
          geometry: { type: 'LineString', coordinates: segs[0] } };
      }
      return { type: 'Feature', properties: f.properties,
        geometry: { type: 'MultiLineString', coordinates: segs } };
    };
    return [clipFeat(grid.equator), ...grid.meridians.map(clipFeat)];
  }

  // Estimate cosine of the visible spherical cap radius for the globe's
  // current camera distance so grid lines terminate cleanly inside the limb.
  function globeHorizonCos(map) {
    try {
      const el = state.host;
      const c = map.getCenter && map.getCenter();
      if (!el || !c || typeof map.project !== 'function') return 0.24;
      const h = el.clientHeight || 420;
      const mid = map.project([c.lng, c.lat]);
      const probe = map.project([c.lng + 30, c.lat]);
      const rPx = Math.abs(probe.x - mid.x) / Math.sin((30 * Math.PI) / 180);
      if (!Number.isFinite(rPx) || rPx < 10) return 0.24;
      // MapLibre default vertical FOV is ~36.87 deg (tan(fov/2) ~= 0.333).
      const tanBeta = (rPx / (h * 0.5)) * 0.3333;
      const sinBeta = tanBeta / Math.sqrt(1 + tanBeta * tanBeta);
      // Add a small margin so strokes never overhang the curved horizon.
      return Math.max(0.08, Math.min(0.42, sinBeta + 0.035));
    } catch { return 0.24; }
  }

  function refreshGrid(map, force) {
    try {
      const s = map && map.getSource && map.getSource('a2m-grid');
      if (!s) return;
      const grid = buildGridGeo();
      if (projection() === 'flat') {
        if (!force && state.lastGridKey === 'flat') return;
        state.lastGridKey = 'flat';
        s.setData({ type: 'FeatureCollection', features: [grid.equator, ...grid.meridians] });
        return;
      }
      const c = (map.getCenter && map.getCenter()) || { lng: GLOBE_LON, lat: GLOBE_LAT };
      const minCos = globeHorizonCos(map);
      const key = `${Math.round(c.lng * 2)},${Math.round(c.lat * 2)},${Math.round(minCos * 100)}`;
      if (!force && key === state.lastGridKey) return;
      state.lastGridKey = key;
      s.setData({ type: 'FeatureCollection',
        features: clipGridToHemisphere(grid, { lat: c.lat, lon: c.lng }, minCos) });
    } catch { /* source gone mid-swap */ }
  }

  // ---- per-pixel WebGL spherical sun & atmosphere limb shader ----
  // Renders a subdivided Mercator sphere mesh via MapLibre v5's projectTile()
  // right above the satellite/basemap and below the grid, arcs and markers:
  // single Sun direction, smooth deep-navy night, gentle curved twilight,
  // narrow soft sunrise amber kiss, and a thin blue sunlit limb glow.
  function buildSphereMesh(cols, rows) {
    const maxLat = 85.05112878;
    const latToMy = (lat) => {
      const r = (lat * Math.PI) / 180;
      return 0.5 - Math.log(Math.tan(Math.PI / 4 + r / 2)) / (2 * Math.PI);
    };
    const verts = []; // [mx, my, rawX, rawY, nx, ny, nz]
    const pushV = (mx, my, rx, ry, latDeg, lonDeg) => {
      const [nx, ny, nz] = latLonToSphere(latDeg, lonDeg);
      verts.push(mx, my, rx, ry, nx, ny, nz);
    };
    for (let r = 0; r <= rows; r++) {
      const v = r / rows;
      const lat = maxLat - v * (2 * maxLat);
      const my = latToMy(lat);
      for (let c = 0; c <= cols; c++) {
        const u = c / cols;
        const lon = -180 + u * 360;
        pushV(u, my, 0, 0, lat, lon);
      }
    }
    const stride = cols + 1;
    const indices = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const a = r * stride + c;
        const b = a + 1;
        const d = a + stride;
        const e = d + 1;
        indices.push(a, d, b, b, d, e);
      }
    }
    // Polar caps using MapLibre's sentinel rawPos.y (-32768 = N, +32767 = S)
    // so the globe poles close seamlessly without gaps.
    const northIdx = verts.length / 7;
    pushV(0.5, 0, 0, -32768, 90, 0);
    for (let c = 0; c < cols; c++) indices.push(northIdx, c, c + 1);
    const southIdx = verts.length / 7;
    pushV(0.5, 1, 0, 32767, -90, 0);
    const lastRow = rows * stride;
    for (let c = 0; c < cols; c++) indices.push(southIdx, lastRow + c + 1, lastRow + c);
    return { vertices: new Float32Array(verts), indices: new Uint16Array(indices) };
  }

  function createSunShaderLayer() {
    return {
      id: 'a2m-sun-shader',
      type: 'custom',
      renderingMode: '3d',
      _shaders: new Map(),
      _vbo: null,
      _ibo: null,
      _count: 0,
      _map: null,
      onAdd(map, gl) {
        this._map = map;
        try {
          const mesh = buildSphereMesh(96, 48);
          this._vbo = gl.createBuffer();
          gl.bindBuffer(gl.ARRAY_BUFFER, this._vbo);
          gl.bufferData(gl.ARRAY_BUFFER, mesh.vertices, gl.STATIC_DRAW);
          this._ibo = gl.createBuffer();
          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this._ibo);
          gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
          this._count = mesh.indices.length;
        } catch {
          this._count = 0;
        }
      },
      onRemove(map, gl) {
        try {
          if (gl) {
            if (this._vbo) gl.deleteBuffer(this._vbo);
            if (this._ibo) gl.deleteBuffer(this._ibo);
            for (const p of this._shaders.values()) gl.deleteProgram(p);
          }
        } catch { /* teardown best effort */ }
        this._shaders.clear();
        this._vbo = null;
        this._ibo = null;
        this._count = 0;
        state.sunShaderActive = false;
      },
      _program(gl, shaderData) {
        const key = (shaderData && shaderData.variantName) || 'default';
        if (this._shaders.has(key)) return this._shaders.get(key);
        const vsSrc = `#version 300 es
          ${shaderData.vertexShaderPrelude || ''}
          ${shaderData.define || ''}
          in vec2 a_pos;
          in vec2 a_raw;
          in vec3 a_normal;
          out vec3 v_normal;
          void main() {
            v_normal = a_normal;
            gl_Position = projectTile(a_pos, a_raw);
          }
        `;
        const fsSrc = `#version 300 es
          precision highp float;
          in vec3 v_normal;
          uniform vec3 u_sun_dir;
          uniform vec3 u_view_dir;
          uniform float u_is_globe;
          uniform float u_is_light;
          out vec4 fragColor;
          void main() {
            vec3 N = normalize(v_normal);
            vec3 L = normalize(u_sun_dir);
            vec3 V = normalize(u_view_dir);
            float ndotl = dot(N, L);

            // Smooth orbital day -> twilight -> deep navy night curve.
            float nightWeight = 1.0 - smoothstep(-0.26, 0.22, ndotl);
            // Gentle Lambertian curvature across the sunlit dome so daylight
            // visibly models the sphere while keeping land & ocean crisp.
            float dayShade = (1.0 - smoothstep(0.0, 0.65, max(0.0, ndotl))) * 0.16;
            float twilightBell = exp(-pow((ndotl + 0.04) / 0.15, 2.0));

            // Deep orbital navy night + indigo-slate twilight transition.
            vec3 deepNavy = mix(vec3(0.011, 0.027, 0.080), vec3(0.032, 0.065, 0.155), u_is_light);
            vec3 twilightCol = vec3(0.044, 0.095, 0.235);
            vec3 darkTint = mix(deepNavy, twilightCol, twilightBell * 0.38);
            float maxNightAlpha = mix(0.87, 0.56, u_is_light);
            float darkAlpha = clamp(nightWeight * maxNightAlpha + dayShade * (1.0 - nightWeight) * mix(0.45, 0.22, u_is_light), 0.0, 0.90);

            // Very narrow, soft amber accent near the sunrise horizon:
            // whisper-soft across the interior terminator, warming gently
            // toward the curved limb where sunlight grazes the atmosphere.
            float cosLat = length(vec2(N.x, N.z));
            vec3 east = cosLat > 1e-4 ? vec3(N.z / cosLat, 0.0, -N.x / cosLat) : vec3(1.0, 0.0, 0.0);
            float dawnSide = smoothstep(0.10, 0.50, dot(L, east)) * smoothstep(0.16, 0.55, cosLat);
            float ndotv = max(0.0, dot(N, V));
            float horizonBias = mix(0.24, 1.0, pow(1.0 - ndotv, 1.5));
            float sunriseGauss = exp(-pow((ndotl - 0.005) / 0.036, 2.0));
            float amberStrength = sunriseGauss * dawnSide * horizonBias * mix(0.24, 0.14, u_is_light);
            vec3 amberCol = vec3(0.95, 0.50, 0.18);

            // Thin blue atmospheric scattering rim along the sunlit edge,
            // fading cleanly out toward the night side.
            float fresnel = pow(1.0 - ndotv, 4.6);
            float sunlitEdge = smoothstep(-0.16, 0.30, ndotl);
            float rimStrength = fresnel * sunlitEdge * u_is_globe * mix(0.72, 0.42, u_is_light);
            vec3 rimCol = vec3(0.32, 0.70, 1.0);

            // Subtle crisp daylight lift on the sunlit face so islands and
            // ocean coastlines pop cleanly as sunrise sweeps across them.
            float dayGlow = smoothstep(0.06, 0.72, ndotl) * mix(0.06, 0.02, u_is_light);
            vec3 dayCol = vec3(0.52, 0.74, 0.96);

            // Premultiplied alpha composite: out = src.rgb + dst.rgb * (1 - src.a).
            vec3 rgb = darkTint * darkAlpha
              + amberCol * amberStrength
              + rimCol * rimStrength
              + dayCol * dayGlow;
            float alpha = clamp(darkAlpha + amberStrength * 0.18 + rimStrength * 0.14, 0.0, 0.92);
            fragColor = vec4(rgb, alpha);
          }
        `;
        const compile = (type, src) => {
          const sh = gl.createShader(type);
          gl.shaderSource(sh, src);
          gl.compileShader(sh);
          if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
            gl.deleteShader(sh);
            return null;
          }
          return sh;
        };
        const vs = compile(gl.VERTEX_SHADER, vsSrc);
        const fs = compile(gl.FRAGMENT_SHADER, fsSrc);
        if (!vs || !fs) return null;
        const prog = gl.createProgram();
        gl.attachShader(prog, vs);
        gl.attachShader(prog, fs);
        gl.linkProgram(prog);
        gl.deleteShader(vs);
        gl.deleteShader(fs);
        if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
          gl.deleteProgram(prog);
          return null;
        }
        this._shaders.set(key, prog);
        return prog;
      },
      render(gl, args) {
        if (!this._count || !args || !args.shaderData || !args.defaultProjectionData) return;
        const prog = this._program(gl, args.shaderData);
        if (!prog) return;
        if (!state.sunShaderActive) {
          state.sunShaderActive = true;
          hideFallbackShadeLayers(this._map);
        }
        const pd = args.defaultProjectionData;
        gl.useProgram(prog);

        const setMat4 = (name, val) => {
          const loc = gl.getUniformLocation(prog, name);
          if (loc !== null && val) gl.uniformMatrix4fv(loc, false, val);
        };
        setMat4('u_projection_matrix', pd.mainMatrix);
        setMat4('u_projection_fallback_matrix', pd.fallbackMatrix);
        const locTile = gl.getUniformLocation(prog, 'u_projection_tile_mercator_coords');
        if (locTile !== null && pd.tileMercatorCoords) {
          gl.uniform4fv(locTile, pd.tileMercatorCoords);
        }
        const locClip = gl.getUniformLocation(prog, 'u_projection_clipping_plane');
        if (locClip !== null && pd.clippingPlane) {
          gl.uniform4fv(locClip, pd.clippingPlane);
        }
        const locTrans = gl.getUniformLocation(prog, 'u_projection_transition');
        const trans = Number.isFinite(pd.projectionTransition) ? pd.projectionTransition : (projection() === 'globe' ? 1 : 0);
        if (locTrans !== null) gl.uniform1f(locTrans, trans);

        const sub = state.sunSub || subsolarPoint(sunTime());
        const sunVec = latLonToSphere(sub.lat, sub.lon);
        gl.uniform3f(gl.getUniformLocation(prog, 'u_sun_dir'), sunVec[0], sunVec[1], sunVec[2]);

        const c = (this._map && this._map.getCenter && this._map.getCenter()) || { lng: GLOBE_LON, lat: GLOBE_LAT };
        const viewVec = latLonToSphere(c.lat, c.lng);
        gl.uniform3f(gl.getUniformLocation(prog, 'u_view_dir'), viewVec[0], viewVec[1], viewVec[2]);
        gl.uniform1f(gl.getUniformLocation(prog, 'u_is_globe'), trans);
        gl.uniform1f(gl.getUniformLocation(prog, 'u_is_light'), resolvedTheme() === 'light' ? 1.0 : 0.0);

        gl.bindBuffer(gl.ARRAY_BUFFER, this._vbo);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this._ibo);
        const stride = 7 * 4;
        const bindAttr = (name, size, offset) => {
          const loc = gl.getAttribLocation(prog, name);
          if (loc >= 0) {
            gl.enableVertexAttribArray(loc);
            gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride, offset);
          }
        };
        bindAttr('a_pos', 2, 0);
        bindAttr('a_raw', 2, 8);
        bindAttr('a_normal', 3, 16);

        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.depthMask(false);
        gl.disable(gl.CULL_FACE);
        gl.drawElements(gl.TRIANGLES, this._count, gl.UNSIGNED_SHORT, 0);
      }
    };
  }

  function hideFallbackShadeLayers(map) {
    if (!map || typeof map.setPaintProperty !== 'function') return;
    for (const id of ['a2m-shade-night', 'a2m-shade-twilight', 'a2m-shade-amber']) {
      try { if (map.getLayer(id)) map.setPaintProperty(id, 'fill-opacity', 0); } catch { /* ignore */ }
    }
  }

  // Paint the day/night overlay and directional atmosphere light from the
  // single subsolar point. Marker layers sit above these fills, so their glow
  // stays crisp and legible in both shadow and daylight.
  function refreshShade(map) {
    const sub = subsolarPoint(sunTime());
    state.sunSub = sub;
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
    if (map && typeof map.setLight === 'function') {
      try {
        map.setLight({ anchor: 'map', position: sunToLightPosition(sub), color: '#cfe4ff', intensity: 0.5 });
      } catch { /* older MapLibre */ }
    }
    if (map && typeof map.triggerRepaint === 'function') {
      try { map.triggerRepaint(); } catch { /* optional */ }
    }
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

  // Paint the basemap background layer, satellite toning, atmosphere sky and
  // quiet grid palette from the dashboard theme plus any background override.
  // Best effort: style-owned layers may be absent or read-only.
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
      const hasLayer = (id) => !!(layers || []).some((l) => l && l.id === id);
      if (hasLayer('background')) {
        if (preset) {
          try { map.setPaintProperty('background', 'background-color', preset); } catch { /* read-only style */ }
        } else if (theme === 'dark') {
          try { map.setPaintProperty('background', 'background-color', '#243a50'); } catch { /* read-only style */ }
        }
      }
      if (theme === 'dark' && hasLayer('water')) {
        try { map.setPaintProperty('water', 'fill-color', '#102642'); } catch { /* read-only style */ }
      }
      for (const bid of ['boundary_country_z0-4', 'boundary_country_z5-']) {
        if (hasLayer(bid)) {
          try {
            map.setPaintProperty(bid, 'line-color', theme === 'light' ? 'rgba(60,82,108,0.32)' : 'rgba(155,192,224,0.22)');
            map.setPaintProperty(bid, 'line-opacity', 0.45);
          } catch { /* read-only style */ }
        }
      }
      if (map.getLayer && map.getLayer('a2m-satellite')) {
        try {
          map.setPaintProperty('a2m-satellite', 'raster-brightness-max', theme === 'light' ? 0.98 : 0.90);
          map.setPaintProperty('a2m-satellite', 'raster-saturation', theme === 'light' ? -0.04 : -0.06);
          map.setPaintProperty('a2m-satellite', 'raster-contrast', theme === 'light' ? 0.08 : 0.16);
          map.setPaintProperty('a2m-satellite', 'raster-opacity', theme === 'light' ? 0.94 : 0.98);
        } catch { /* style mid-swap */ }
      }
      if (map.getLayer && map.getLayer('a2m-grid-meridians')) {
        try {
          map.setPaintProperty('a2m-grid-meridians', 'line-color', theme === 'light' ? '#4a647e' : '#6b829e');
          map.setPaintProperty('a2m-grid-meridians', 'line-opacity', theme === 'light' ? 0.14 : 0.13);
          map.setPaintProperty('a2m-grid-equator', 'line-color', theme === 'light' ? '#2c7d8b' : '#4da1ae');
          map.setPaintProperty('a2m-grid-equator', 'line-opacity', theme === 'light' ? 0.28 : 0.28);
          map.setPaintProperty('a2m-grid-prime', 'line-color', theme === 'light' ? '#587696' : '#8ba8c7');
          map.setPaintProperty('a2m-grid-prime', 'line-opacity', theme === 'light' ? 0.22 : 0.22);
        } catch { /* style mid-swap */ }
      }
      if (typeof map.setFog === 'function') {
        try {
          const base = preset || (theme === 'light' ? '#dfe7f2' : '#0b1526');
          map.setFog({ color: base, 'horizon-blend': 0.12,
            'space-color': shade(base, -0.55), 'star-intensity': theme === 'light' ? 0 : 0.55 });
        } catch { /* older MapLibre */ }
      }
      // Native MapLibre globe atmosphere (Rayleigh/Mie scattering), following the
      // official "display a globe with an atmosphere" example: full atmosphere
      // at orbital zoom, fading out smoothly by zoom 7 as the camera descends.
      // The Sun engine then aims the halo via setLight() in refreshShade(); the
      // static official light below is the fallback until the first shade paint.
      if (typeof map.setSky === 'function') {
        try {
          map.setSky({
            'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 5, 1, 7, 0],
            'sky-color': theme === 'light' ? '#d8e6f5' : '#050811',
            'horizon-color': theme === 'light' ? 'rgba(110,168,255,0.35)' : 'rgba(96,165,250,0.45)',
            'fog-color': theme === 'light' ? '#dfe7f2' : '#081122',
            'fog-ground-blend': 0.35
          });
        } catch { /* older MapLibre */ }
      }
      if (typeof map.setLight === 'function') {
        try {
          map.setLight({ anchor: 'map', position: [1.5, 90, 80] });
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

  // Packet choreography speed: persisted dashboard setting, 1× default.
  // Flight durations and node-effect durations are divided by this.
  function speedMultiplier() {
    try {
      const v = Number(storeGet(STORE_SPEED));
      if (v === 0.5 || v === 1 || v === 2) return v;
      return 1;
    } catch { return 1; }
  }

  function setSpeedMode(mode) {
    const v = Number(mode);
    const m = v === 0.5 ? '0.5' : v === 2 ? '2' : '1';
    storeSet(STORE_SPEED, m);
    return Number(m);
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

  // ---- flat (Web Mercator) routes: straight on screen ----
  const MERC_LAT_MAX = 85;
  function mercY(lat) {
    const la = (Math.max(-MERC_LAT_MAX, Math.min(MERC_LAT_MAX, lat)) * Math.PI) / 180;
    return Math.log(Math.tan(Math.PI / 4 + la / 2));
  }
  function mercLat(y) {
    return ((2 * Math.atan(Math.exp(y)) - Math.PI / 2) * 180) / Math.PI;
  }
  function wrapLon(lon) {
    return ((((lon + 180) % 360) + 360) % 360) - 180;
  }

  // Straight line on the flat map between two points (a rhumb line: linear in
  // Mercator x/y), taking the shorter way around the world. Points are evenly
  // spaced on screen, so a packet stepping along them moves at a steady visual
  // speed. Longitudes are wrapped to [-180, 180]; the flat clipper splits the
  // route at the seam so it leaves one edge and re-enters the other.
  function rhumbLine(a, b, n) {
    const count = n || ARC_POINTS;
    let dLon = b.lon - a.lon;
    if (dLon > 180) dLon -= 360;
    else if (dLon < -180) dLon += 360;
    const y1 = mercY(a.lat);
    const y2 = mercY(b.lat);
    const pts = [];
    for (let i = 0; i <= count; i++) {
      const t = i / count;
      pts.push([wrapLon(a.lon + dLon * t), mercLat(y1 + (y2 - y1) * t)]);
    }
    return pts;
  }

  // Point at a fractional index along a curve, interpolated so a slow packet
  // glides instead of stepping vertex to vertex. Wrap-aware: a pair straddling
  // the flat seam never interpolates across the whole map.
  function curvePointAt(curve, f) {
    const max = curve.length - 1;
    if (max <= 0) return curve[0] ? curve[0].slice() : null;
    const x = Math.max(0, Math.min(max, f));
    const i = Math.min(max - 1, Math.floor(x));
    const k = x - i;
    const a = curve[i];
    const b = curve[i + 1];
    let dLon = b[0] - a[0];
    if (dLon > 180) dLon -= 360;
    else if (dLon < -180) dLon += 360;
    return [wrapLon(a[0] + dLon * k), a[1] + (b[1] - a[1]) * k];
  }

  // The stretch of a curve between fractional indices f0 < f1: both
  // interpolated ends plus every whole vertex in between.
  function curveSlice(curve, f0, f1) {
    const out = [curvePointAt(curve, f0)];
    for (let i = Math.floor(f0) + 1; i < f1; i++) out.push(curve[i]);
    out.push(curvePointAt(curve, f1));
    return out;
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
    if (!map.getSource('a2m-satellite')) {
      try {
        map.addSource('a2m-satellite', {
          type: 'raster',
          tiles: SATELLITE_TILES,
          tileSize: 256,
          maxzoom: 12,
          attribution: '© EOX Sentinel-2 cloudless'
        });
      } catch { /* mock or style without raster support */ }
    }
    for (const id of ['a2m-host', 'a2m-coords', 'a2m-workers', 'a2m-providers', 'a2m-approx', 'a2m-arcs',
      'a2m-pulse-trails', 'a2m-particles', 'a2m-node-fx', 'a2m-pulses',
      'a2m-observed', 'a2m-observed-links',
      'a2m-shade-night', 'a2m-shade-twilight', 'a2m-shade-amber', 'a2m-grid']) {
      if (!map.getSource(id)) {
        map.addSource(id, { type: 'geojson', data: empty });
      }
    }
  }

  function ensureLayers(map) {
    if (map.getLayer('a2m-arc-line')) return;
    state.sunShaderActive = false;
    // Orbital Sentinel-2 cloudless Earth surface (inserted below subtle
    // national borders and high-zoom labels when those layers exist).
    if (map.getSource('a2m-satellite') && !map.getLayer('a2m-satellite')) {
      let beforeId;
      try {
        const layers = (map.getStyle && map.getStyle().layers) || [];
        const border = layers.find((l) => l && (l.id === 'boundary_country_z0-4' || l.type === 'symbol'));
        if (border) beforeId = border.id;
      } catch { /* append at current top */ }
      try {
        const satLayer = {
          id: 'a2m-satellite',
          type: 'raster',
          source: 'a2m-satellite',
          paint: {
            'raster-brightness-min': 0,
            'raster-brightness-max': 0.88,
            'raster-saturation': -0.10,
            'raster-contrast': 0.14,
            'raster-opacity': 0.97
          }
        };
        if (beforeId) map.addLayer(satLayer, beforeId);
        else map.addLayer(satLayer);
      } catch { /* optional raster layer */ }
    }
    // Fallback polygon shade layers (zeroed out once the per-pixel WebGL
    // a2m-sun-shader renders; kept in layer order for non-WebGL / unit tests).
    map.addLayer({ id: 'a2m-shade-night', type: 'fill', source: 'a2m-shade-night',
      paint: { 'fill-color': '#040a1a', 'fill-opacity': 0.78 } });
    map.addLayer({ id: 'a2m-shade-twilight', type: 'fill', source: 'a2m-shade-twilight',
      paint: { 'fill-color': '#14224a', 'fill-opacity': 0.22 } });
    map.addLayer({ id: 'a2m-shade-amber', type: 'fill', source: 'a2m-shade-amber',
      paint: { 'fill-color': '#f4a24c', 'fill-opacity': 0.16 } });
    // Continuous per-pixel WebGL spherical sun, twilight, narrow sunrise glow
    // and sunlit-edge blue atmospheric rim (below grid, arcs and markers).
    try { map.addLayer(createSunShaderLayer()); } catch { /* fallback fills remain active */ }
    // Quiet solar time grid: fine muted teal equator, low-contrast blue-gray
    // 15° meridians, prime meridian only slightly brighter.
    map.addLayer({ id: 'a2m-grid-meridians', type: 'line', source: 'a2m-grid',
      filter: ['==', ['get', 'line'], 'meridian'],
      paint: { 'line-color': '#6b829e', 'line-width': 0.75, 'line-opacity': 0.13 } });
    map.addLayer({ id: 'a2m-grid-equator', type: 'line', source: 'a2m-grid',
      filter: ['==', ['get', 'line'], 'equator'],
      paint: { 'line-color': '#4da1ae', 'line-width': 1.0, 'line-opacity': 0.28 } });
    map.addLayer({ id: 'a2m-grid-prime', type: 'line', source: 'a2m-grid',
      filter: ['==', ['get', 'line'], 'prime'],
      paint: { 'line-color': '#8ba8c7', 'line-width': 1.0, 'line-opacity': 0.22 } });
    // Soft neon under-glow for active routes (idle connections stay faint).
    map.addLayer({ id: 'a2m-arc-glow', type: 'line', source: 'a2m-arcs',
      paint: {
        'line-color': ['get', 'color'],
        'line-width': ['+', ['get', 'width'], 6],
        'line-opacity': ['coalesce', ['get', 'glowOpacity'], 0.22],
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
    // Compact fading comet trails behind traveling light pulses.
    map.addLayer({ id: 'a2m-pulse-trail-glow', type: 'line', source: 'a2m-pulse-trails',
      paint: {
        'line-color': ['get', 'color'],
        'line-width': ['+', ['get', 'width'], ['coalesce', ['get', 'glowPad'], 3]],
        'line-opacity': ['*', ['get', 'opacity'], ['coalesce', ['get', 'glowAlpha'], 0.28]],
        'line-blur': ['coalesce', ['get', 'blur'], 2.0]
      } });
    map.addLayer({ id: 'a2m-pulse-trail', type: 'line', source: 'a2m-pulse-trails',
      paint: {
        'line-color': ['get', 'color'],
        'line-width': ['get', 'width'],
        'line-opacity': ['get', 'opacity']
      } });
    // Soft breathing glow on running servers/workers, launch flashes & completion halos.
    map.addLayer({ id: 'a2m-node-glow', type: 'circle', source: 'a2m-node-fx',
      paint: {
        'circle-radius': ['get', 'radius'],
        'circle-color': ['get', 'color'],
        'circle-opacity': ['get', 'fillOpacity'],
        'circle-blur': ['coalesce', ['get', 'blur'], 0.65],
        'circle-stroke-width': ['coalesce', ['get', 'strokeWidth'], 1.5],
        'circle-stroke-color': ['get', 'color'],
        'circle-stroke-opacity': ['coalesce', ['get', 'strokeOpacity'], 0]
      } });
    map.addLayer({ id: 'a2m-particle-glow', type: 'circle', source: 'a2m-particles',
      paint: { 'circle-radius': ['+', ['coalesce', ['get', 'radius'], 3.5], ['coalesce', ['get', 'glowPad'], 4.5]],
        'circle-color': ['coalesce', ['get', 'glowColor'], ['get', 'color']],
        'circle-opacity': ['coalesce', ['get', 'glowOpacity'], 0.45], 'circle-blur': 0.85 } });
    map.addLayer({ id: 'a2m-particles', type: 'circle', source: 'a2m-particles',
      paint: { 'circle-radius': ['coalesce', ['get', 'radius'], 3.5],
        'circle-color': ['coalesce', ['get', 'core'], '#ffffff'], 'circle-stroke-width': 1.6,
        'circle-stroke-color': ['get', 'color'], 'circle-opacity': 0.98 } });
    map.addLayer({ id: 'a2m-pulses', type: 'circle', source: 'a2m-pulses',
      paint: { 'circle-radius': ['get', 'radius'],
        'circle-color': ['coalesce', ['get', 'fill'], 'transparent'],
        'circle-opacity': ['coalesce', ['get', 'fillOpacity'], 0],
        'circle-stroke-width': ['coalesce', ['get', 'strokeWidth'], 2.2],
        'circle-stroke-color': ['coalesce', ['get', 'color'], '#ff5d5d'],
        'circle-stroke-opacity': ['get', 'opacity'] } });
    map.addLayer({ id: 'a2m-approx', type: 'line', source: 'a2m-approx',
      paint: { 'line-color': '#9fb3c8', 'line-width': 1.5, 'line-opacity': 0.65,
        'line-dasharray': [3, 2] } });
    // Observed pins (fleet-geo): dashed host links, small amber EDGE PoPs, solid ORIGIN pins.
    map.addLayer({ id: 'a2m-observed-links', type: 'line', source: 'a2m-observed-links',
      paint: { 'line-color': ['get', 'color'], 'line-width': 1.0, 'line-opacity': 0.26,
        'line-dasharray': [1.5, 1.5] } });
    map.addLayer({ id: 'a2m-observed', type: 'circle', source: 'a2m-observed',
      paint: { 'circle-radius': ['get', 'radius'], 'circle-color': ['get', 'fill'],
        'circle-stroke-width': 2, 'circle-stroke-color': ['get', 'color'] } });
    map.addLayer({ id: 'a2m-providers', type: 'circle', source: 'a2m-providers',
      paint: { 'circle-radius': 5, 'circle-color': '#071224',
        'circle-stroke-width': 2.5, 'circle-stroke-color': ['get', 'color'] } });
    map.addLayer({ id: 'a2m-workers', type: 'circle', source: 'a2m-workers',
      paint: { 'circle-radius': ['coalesce', ['get', 'radius'], 3.8],
        'circle-color': ['coalesce', ['get', 'fill'], '#081528'],
        'circle-stroke-width': 1.8,
        'circle-stroke-color': ['coalesce', ['get', 'color'], '#38bdf8'] } });
    map.addLayer({ id: 'a2m-host-ring', type: 'circle', source: 'a2m-host',
      paint: { 'circle-radius': 11, 'circle-color': 'transparent',
        'circle-stroke-width': 2.5, 'circle-stroke-color': ['get', 'color'],
        'circle-stroke-opacity': 0.9, 'circle-blur': 1.5 } });
    map.addLayer({ id: 'a2m-host-dot', type: 'circle', source: 'a2m-host',
      paint: { 'circle-radius': 5, 'circle-color': ['get', 'color'],
        'circle-stroke-width': 1.5, 'circle-stroke-color': '#050c1a' } });
    map.addLayer({ id: 'a2m-coords', type: 'circle', source: 'a2m-coords',
      paint: { 'circle-radius': ['coalesce', ['get', 'radius'], 3.0],
        'circle-color': ['coalesce', ['get', 'color'], '#c084fc'],
        'circle-stroke-width': 1.3, 'circle-stroke-color': '#050c1a' } });
  }

  function hideLabelsBelowZoom3(map) {
    try {
      const style = map.getStyle();
      for (const layer of (style && style.layers) || []) {
        if (!layer) continue;
        if (layer.id === 'boundary_state') {
          map.setLayerZoomRange(layer.id, Math.max(4, layer.minzoom || 0), layer.maxzoom || 22);
          continue;
        }
        if (layer.type !== 'symbol') continue;
        const min = Math.max(3, layer.minzoom || 0);
        map.setLayerZoomRange(layer.id, min, layer.maxzoom || 22);
      }
    } catch { /* style-owned layers: best effort only */ }
  }

  // ---- strategy-game activity engine: dispatch, inference, response, fail ----

  function workerAngle(agentId) {
    const id = String(agentId || 'worker').toLowerCase();
    const idx = WORKER_ORDER.indexOf(id);
    if (idx >= 0) return (idx / WORKER_ORDER.length) * Math.PI * 2 + 0.35;
    let h = 2166136261;
    for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
    return ((h >>> 0) % 360) * (Math.PI / 180);
  }

  function hostAnchor(model) {
    const m = model || state.model;
    if (m && m.hostNode) return { lon: m.hostNode.lon, lat: m.hostNode.lat, id: m.hostNode.id, label: m.hostNode.label || 'host' };
    if (state.coordCenter) return { lon: state.coordCenter.lon, lat: state.coordCenter.lat, id: 'host', label: 'host' };
    return { lon: 103.82, lat: 1.35, id: 'host', label: 'Singapore (host)' };
  }

  // Resolve a coordinator ('claude'|'hermes'|'jev'), a worker ('codex'|'agy'|...),
  // or a server/node ID to its current geographic position on the globe.
  function resolveActorNode(actorId, model) {
    const m = model || state.model;
    const raw = String(actorId || '').trim();
    const low = raw.replace(/^(coord:|worker:)/, '').toLowerCase();
    const h = hostAnchor(m);

    // 1. Coordinator on the inner orbit ring around the host.
    const cIdx = COORDINATOR_RING.findIndex((c) => c.id === low);
    if (cIdx >= 0 || raw.startsWith('coord:')) {
      const idx = cIdx >= 0 ? cIdx : 1;
      const info = COORDINATOR_RING[idx];
      const a = state.coordAngle + (idx * Math.PI * 2) / 3;
      return {
        id: 'coord:' + info.id,
        actor: info.id,
        label: info.id,
        role: info.role,
        kind: 'coordinator',
        color: info.color,
        lon: h.lon + Math.cos(a) * 3.1,
        lat: h.lat + Math.sin(a) * 2.1,
        sharedHost: true
      };
    }

    // 2. Explicit provider or observed server node in model.nodes.
    if (m && Array.isArray(m.nodes)) {
      const match = m.nodes.find((n) => n.id === raw || n.id === low ||
        String(n.label || '').toLowerCase() === low ||
        String(n.label || '').toLowerCase().startsWith(low));
      if (match && match.kind !== 'host') return match;
    }

    // 3. Worker satellite slot on the outer host ring (shared host location).
    if (low && low !== 'host' && (!m || !m.hostNode || raw !== m.hostNode.id)) {
      state.activeWorkers.add(low);
      const a = workerAngle(low);
      return {
        id: 'worker:' + low,
        actor: low,
        label: low,
        kind: 'worker',
        color: '#38bdf8',
        lon: h.lon + Math.cos(a) * 5.8,
        lat: h.lat + Math.sin(a) * 3.9,
        sharedHost: true
      };
    }

    return { id: h.id, label: h.label, kind: 'host', lon: h.lon, lat: h.lat };
  }

  // Resolve the inference server node for a worker from explicit event data,
  // configured provider bindings/arcs, or fleet-geo observed ORIGIN/EDGE pins.
  // Returns null when the dashboard only knows that the worker is running.
  function resolveServerNode(agentId, explicitServer, model) {
    const m = model || state.model;
    if (!m || !Array.isArray(m.nodes)) return null;
    const exp = String(explicitServer || '').trim();
    if (exp) {
      const low = exp.toLowerCase();
      const byExact = m.nodes.find((n) => n.kind !== 'host' && (n.id === exp || n.id.toLowerCase() === low ||
        String(n.label || '').toLowerCase() === low || String(n.label || '').toLowerCase().includes(low)));
      if (byExact) return byExact;
    }
    const ag = String(agentId || '').trim().toLowerCase();
    if (!ag) return null;
    const arc = (m.arcs || []).find((a) => (a.agents || []).some((x) => String(x).toLowerCase() === ag));
    if (arc) {
      const target = m.nodes.find((n) => n.id === arc.to && n.kind !== 'host');
      if (target) return target;
    }
    const origin = m.nodes.find((n) => n.kind === 'observed' && n.plane === 'ORIGIN' &&
      (n.agents || []).some((x) => String(x).toLowerCase() === ag));
    if (origin) return origin;
    const edge = m.nodes.find((n) => n.kind === 'observed' && n.plane === 'EDGE' &&
      (n.agents || []).some((x) => String(x).toLowerCase() === ag));
    if (edge) return edge;
    return null;
  }

  // Curved path between two nodes: spherical great circle for long routes,
  // arched local trajectory when two participants share or orbit the same host.
  function buildTransferCurve(fromNode, toNode, n) {
    const count = n || 48;
    // Flat map: connect the two points directly. The globe keeps its arcs.
    if (projection() === 'flat') return rhumbLine(fromNode, toNode, count);
    const dLon = toNode.lon - fromNode.lon;
    const dLat = toNode.lat - fromNode.lat;
    const dist = Math.hypot(dLon, dLat);
    if (dist > 11) return gcArc(fromNode, toNode, count);
    const pts = [];
    const arch = Math.max(1.6, dist * 0.42);
    const nx = dist > 1e-4 ? -dLat / dist : 0;
    const ny = dist > 1e-4 ? dLon / dist : 1;
    for (let i = 0; i <= count; i++) {
      const t = i / count;
      const lift = Math.sin(t * Math.PI) * arch;
      pts.push([
        fromNode.lon + dLon * t + nx * lift,
        fromNode.lat + dLat * t + ny * lift * 0.72
      ]);
    }
    return pts;
  }

  function isPointVisibleOnGlobe(lon, lat, map) {
    if (projection() === 'flat') return true;
    const m = map || state.map;
    const c = (m && m.getCenter && m.getCenter()) || { lng: GLOBE_LON, lat: GLOBE_LAT };
    const minCos = globeHorizonCos(m);
    const p = latLonToSphere(lat, lon);
    const v = latLonToSphere(c.lat, c.lng);
    return p[0] * v[0] + p[1] * v[1] + p[2] * v[2] >= minCos - 0.02;
  }

  function recordNodeStatus(node, info) {
    if (!node || !node.id) return;
    const now = performance.now();
    const st = STAGE_STYLES[info.stage] || STAGE_STYLES.dispatch;
    const entry = {
      nodeId: node.id,
      nodeLabel: node.label || node.id,
      lon: node.lon,
      lat: node.lat,
      stage: info.stage || 'dispatch',
      cls: st.cls,
      tag: st.tag,
      color: st.color,
      title: info.title || `${st.tag} · ${node.label || node.id}`,
      detail: info.detail || '',
      agent: info.agent || null,
      server: info.server || null,
      taskId: info.taskId || null,
      at: now,
      badgeUntil: now + (info.holdMs || 4200)
    };
    state.nodeStatus.set(node.id, entry);
    if (info.telemetry !== false) {
      const chipKey = `${entry.stage}:${entry.title}`;
      const existing = state.telemetry.find((t) => t.key === chipKey && now - t.at < 900);
      if (existing) {
        existing.count = (existing.count || 1) + 1;
        existing.at = now;
        existing.until = now + 6500;
      } else {
        state.telemetry.unshift({
          key: chipKey,
          stage: entry.stage,
          cls: entry.cls,
          tag: entry.tag,
          text: entry.title,
          detail: entry.detail,
          count: 1,
          at: now,
          until: now + 6500
        });
        if (state.telemetry.length > 4) state.telemetry.length = 4;
      }
    }
  }

  function touchRouteActivity(fromNode, toNode, stage, opts = {}) {
    if (!fromNode || !toNode) return;
    const st = STAGE_STYLES[stage] || STAGE_STYLES.dispatch;
    const key = [fromNode.id, toNode.id].sort().join('↔');
    const now = performance.now();
    state.routeActivity.set(key, {
      key,
      fromId: fromNode.id,
      toId: toNode.id,
      fromNode,
      toNode,
      stage,
      color: st.color,
      born: now,
      until: now + (opts.durationMs || 2600),
      steady: !!opts.steady,
      label: opts.label || `${fromNode.label || fromNode.id} → ${toNode.label || toNode.id}`,
      agents: opts.agent ? [opts.agent] : []
    });
  }

  function spawnNodeFx(node, kind, stage, opts = {}) {
    if (!node || !Number.isFinite(node.lon) || !Number.isFinite(node.lat)) return;
    const st = STAGE_STYLES[stage] || STAGE_STYLES.dispatch;
    const now = performance.now();
    // Node activation (flash 450 ms), destination ack (ripple 900 ms) and
    // completion fade (halo 1350 ms) at 1×; scaled by the speed setting.
    const durations = { flash: 450, ripple: 900, halo: 1350, flicker: 1800 };
    state.fx.push({
      id: `${kind}:${node.id}:${now}:${Math.random().toString(36).slice(2, 6)}`,
      nodeId: node.id,
      actor: node.actor || null,
      kind, // 'flash' | 'ripple' | 'halo' | 'flicker'
      stage,
      color: opts.color || st.color,
      core: st.core,
      lon: node.lon,
      lat: node.lat,
      born: now,
      duration: (opts.duration || durations[kind] || 700) / speedMultiplier()
    });
  }

  // Launch a directional packet burst: launch flash -> bright tip with a short
  // tapered trail -> arrival ripple. The route itself stays clear: only the
  // packet and its immediate trail ever glow, and the trail fades behind the
  // tip so the map is empty again between transfers. Same-location hops
  // (shared host cluster, unknown server) collapse to a local ripple instead
  // of a zero-length shot.
  // Aggregates bursts on the same route within 350ms and staggers simultaneous
  // nearby launches so concurrent tasks remain easy to read.
  function launchTransfer(opts) {
    const now = performance.now();
    const fromNode = opts.fromNode;
    const toNode = opts.toNode;
    if (!fromNode || !toNode) return null;
    const stage = opts.stage || 'dispatch';
    const st = STAGE_STYLES[stage] || STAGE_STYLES.dispatch;
    const routeId = `${fromNode.id}->${toNode.id}:${stage}`;

    // Same node (or effectively co-located): a local ripple reads better than
    // a zero-length bolt, and it never touches the route layer.
    if (fromNode.id === toNode.id ||
      Math.hypot(toNode.lon - fromNode.lon, toNode.lat - fromNode.lat) < 0.75) {
      spawnNodeFx(fromNode, 'ripple', stage);
      spawnNodeFx(toNode === fromNode ? fromNode : toNode, 'halo', stage, { duration: 800 });
      if (typeof opts.onArrive === 'function' && state.motionOK) {
        try { opts.onArrive(toNode); } catch { /* callback best effort */ }
      } else if (typeof opts.onArrive === 'function') {
        try { opts.onArrive(); } catch { /* callback best effort */ }
      }
      loop();
      return null;
    }

    // 1. Aggregate same-route bursts fired within 350ms.
    const same = state.transfers.find((tr) => tr.routeId === routeId && now - tr.queuedAt < 350 && tr.t < 0.35);
    if (same) {
      same.count += 1;
      same.label = `${opts.baseLabel || same.baseLabel} (×${same.count})`;
      if (opts.onArrive) same.callbacks.push(opts.onArrive);
      spawnNodeFx(fromNode, 'flash', stage);
      return same;
    }

    // 2. Stagger simultaneous nearby pulses so concurrent trails stay distinct.
    let staggerIndex = 0;
    if ( opts.stagger !== false ) {
      for (const tr of state.transfers) {
        if (now - tr.queuedAt > 480) continue;
        const nearFrom = Math.hypot(tr.fromNode.lon - fromNode.lon, tr.fromNode.lat - fromNode.lat) < 10;
        const nearTo = Math.hypot(tr.toNode.lon - toNode.lon, tr.toNode.lat - toNode.lat) < 10;
        if (nearFrom || nearTo) staggerIndex += 1;
      }
    }
    const speed = speedMultiplier();
    const delayMs = ((opts.delayMs || 0) + Math.min(4, staggerIndex) * 185) / speed;
    const dist = Math.hypot(toNode.lon - fromNode.lon, toNode.lat - fromNode.lat);
    // One readable shot is slow enough to follow end to end: short host-cluster
    // hops take ~2s, and the packet speeds up gently with distance so the
    // longest trans-Pacific arcs land near 3s. The viewer can watch a packet
    // leave one marker, travel across the map, and arrive without losing it.
    // The dashboard speed setting (0.5×/1×/2×) divides flight time.
    const duration = (opts.duration || (dist <= 11 ? 2000 : Math.min(3000, Math.max(2200, 2000 + dist * 6)))) / speed;
    const baseLabel = opts.label || `${fromNode.label || fromNode.id} → ${toNode.label || toNode.id}`;

    // Under reduced motion: skip flight animation, apply immediate steady state
    // and execute arrival state transition right away.
    if (!state.motionOK) {
      touchRouteActivity(fromNode, toNode, stage, { durationMs: 6000, steady: true, label: baseLabel, agent: opts.agent });
      spawnNodeFx(fromNode, 'halo', stage, { duration: 4000 });
      spawnNodeFx(toNode, 'halo', stage, { duration: 4000 });
      if (typeof opts.onArrive === 'function') {
        try { opts.onArrive(); } catch { /* callback best effort */ }
      }
      loop();
      return null;
    }

    const tr = {
      id: `tr:${routeId}:${now}:${Math.random().toString(36).slice(2, 6)}`,
      routeId,
      stage,
      trail: opts.trail,
      color: st.color,
      core: st.core,
      fromNode,
      toNode,
      agent: opts.agent || null,
      taskId: opts.taskId || null,
      baseLabel,
      label: baseLabel,
      count: 1,
      queuedAt: now,
      born: now + delayMs,
      duration,
      t: 0,
      launched: false,
      callbacks: opts.onArrive ? [opts.onArrive] : []
    };
    state.transfers.push(tr);
    // No persistent route highlight in full-motion mode: the burst and its
    // short trail are the only glow. (Reduced motion takes the steady-highlight
    // branch above instead of flying a packet.)
    loop();
    return tr;
  }

  // A response that arrives while this task's outbound shot is still in flight
  // waits for the landing so both directions stay readable: the return is
  // chained onto the outbound arrival instead of overlapping it mid-arc.
  function queueBehindInflight(agent, taskId, launchFn) {
    if (!agent || !taskId || typeof launchFn !== 'function') return false;
    const ag = String(agent).toLowerCase();
    const inflight = state.transfers.find((tr) =>
      tr.taskId === taskId && tr.agent === ag && tr.t < 1 &&
      (tr.stage === 'inference' || tr.stage === 'dispatch'));
    if (!inflight) return false;
    inflight.callbacks.push(() => { launchFn(); });
    return true;
  }

  // Main entry point for real dashboard task/inference/coordination events
  // and labeled preview scenarios.
  function handleEvent(ev) {
    try {
      if (!ev || !ev.kind) return false;
      const model = state.model || { hostNode: hostAnchor(null), nodes: [], arcs: [], unknown: [] };
      const now = performance.now();
      const kind = String(ev.kind).toLowerCase();
      const agent = ev.agent ? String(ev.agent).toLowerCase() : null;
      const taskKey = ev.taskId || agent || 'task';

      if (kind === 'collab') {
        const fromNode = resolveActorNode(ev.from || 'claude', model);
        const toNode = resolveActorNode(ev.to || 'hermes', model);
        const stage = ev.stage || 'dispatch';
        const title = `${fromNode.label} → ${toNode.label} · ${ev.label || 'coordination'}`;
        recordNodeStatus(fromNode, { stage, title, detail: ev.label || '', agent });
        launchTransfer({
          fromNode,
          toNode,
          stage,
          agent,
          label: title,
          onArrive() {
            spawnNodeFx(toNode, 'ripple', stage);
            if (fromNode.sharedHost && toNode.sharedHost) {
              spawnNodeFx(hostAnchor(model), 'ripple', stage);
            }
            recordNodeStatus(toNode, { stage, title, detail: 'received' });
          }
        });
        return true;
      }

      if (kind === 'dispatch') {
        const senderId = ev.from || 'hermes';
        const fromNode = resolveActorNode(senderId, model);
        const workerNode = resolveActorNode('worker:' + (agent || 'codex'), model);
        const title = `${fromNode.label} → ${workerNode.label} · task dispatched`;
        recordNodeStatus(fromNode, { stage: 'dispatch', title, detail: ev.label || '', agent, taskId: ev.taskId });
        launchTransfer({
          fromNode,
          toNode: workerNode,
          stage: 'dispatch',
          agent,
          taskId: ev.taskId,
          label: title,
          onArrive() {
            spawnNodeFx(workerNode, 'ripple', 'dispatch');
            if (fromNode.sharedHost && workerNode.sharedHost) {
              spawnNodeFx(hostAnchor(model), 'ripple', 'dispatch');
            }
            recordNodeStatus(workerNode, { stage: 'dispatch', title, detail: ev.label || 'assigned to worker', agent, taskId: ev.taskId });
            if (ev.startInference) {
              handleEvent({
                kind: 'inference',
                agent,
                server: ev.server || ev.provider || null,
                taskId: ev.taskId,
                label: ev.label || 'inference running'
              });
            }
          }
        });
        return true;
      }

      if (kind === 'inference') {
        const workerNode = resolveActorNode('worker:' + (agent || 'codex'), model);
        const serverNode = resolveServerNode(agent, ev.server || ev.provider, model);
        if (serverNode) {
          const title = `${workerNode.label} → ${serverNode.label} · inference request`;
          recordNodeStatus(workerNode, { stage: 'inference', title, detail: ev.label || 'sending request', agent, server: serverNode.label, taskId: ev.taskId });
          launchTransfer({
            fromNode: workerNode,
            toNode: serverNode,
            stage: 'inference',
            agent,
            taskId: ev.taskId,
            label: title,
            onArrive() {
              spawnNodeFx(serverNode, 'ripple', 'inference');
              // Processing pause: the receiving node breathes softly while
              // work is pending, and the route stays clear until the return.
              state.breathing.set(taskKey, {
                key: taskKey,
                nodeId: serverNode.id,
                node: serverNode,
                workerNode,
                agent,
                serverId: serverNode.id,
                color: STAGE_STYLES.inference.color,
                label: `${workerNode.label} → ${serverNode.label} · inference running`,
                started: performance.now()
              });
              recordNodeStatus(serverNode, {
                stage: 'inference',
                title: `${workerNode.label} → ${serverNode.label} · running`,
                detail: ev.label || 'inference active on server',
                agent,
                server: serverNode.label,
                taskId: ev.taskId,
                holdMs: 8000
              });
            }
          });
        } else {
          // Server unknown: show the slow breathing glow on the worker itself.
          const title = `${workerNode.label} · worker running (server location unconfigured)`;
          spawnNodeFx(workerNode, 'ripple', 'inference');
          state.breathing.set(taskKey, {
            key: taskKey,
            nodeId: workerNode.id,
            node: workerNode,
            workerNode,
            agent,
            serverId: null,
            color: STAGE_STYLES.inference.color,
            label: title,
            started: now
          });
          recordNodeStatus(workerNode, {
            stage: 'inference',
            title,
            detail: 'dashboard confirms worker is running',
            agent,
            taskId: ev.taskId,
            holdMs: 8000
          });
        }
        loop();
        return true;
      }

      if (kind === 'response') {
        const breath = state.breathing.get(taskKey) || (agent && state.breathing.get(agent)) || null;
        state.breathing.delete(taskKey);
        if (agent) state.breathing.delete(agent);
        const workerNode = resolveActorNode('worker:' + (agent || 'codex'), model);
        const serverNode = resolveServerNode(agent, ev.server || ev.provider || (breath && breath.serverId), model);
        const toCoordId = ev.toCoordinator || null;
        const finishAtWorkerOrCoord = () => {
          if (toCoordId) {
            const coordNode = resolveActorNode('coord:' + toCoordId, model);
            const hopTitle = `${workerNode.label} → ${coordNode.label} · result returned`;
            launchTransfer({
              fromNode: workerNode,
              toNode: coordNode,
              stage: 'response',
              agent,
              taskId: ev.taskId,
              label: hopTitle,
              onArrive() {
                spawnNodeFx(coordNode, 'ripple', 'response');
                spawnNodeFx(coordNode, 'halo', 'response', { duration: 1100 });
                recordNodeStatus(coordNode, {
                  stage: 'response',
                  title: `${serverNode ? serverNode.label + ' → ' : ''}${workerNode.label} → ${coordNode.label} · completed`,
                  detail: ev.label || 'result verified & delivered',
                  agent,
                  server: serverNode ? serverNode.label : null,
                  taskId: ev.taskId,
                  holdMs: 5200
                });
              }
            });
          } else {
            // Result landed back at the original sender: a small ripple marks
            // the arrival, then a soft halo confirms completion.
            spawnNodeFx(workerNode, 'ripple', 'response');
            spawnNodeFx(workerNode, 'halo', 'response', { duration: 1100 });
            recordNodeStatus(workerNode, {
              stage: 'response',
              title: `${serverNode ? serverNode.label + ' → ' : ''}${workerNode.label} · completed`,
              detail: ev.label || 'response received',
              agent,
              server: serverNode ? serverNode.label : null,
              taskId: ev.taskId,
              holdMs: 5200
            });
          }
        };

        if (serverNode) {
          const title = `${serverNode.label} → ${workerNode.label} · response`;
          const fireReturn = (delayMs) => {
            recordNodeStatus(serverNode, { stage: 'response', title, detail: '200 OK · response sent', agent, server: serverNode.label, taskId: ev.taskId, telemetry: false });
            launchTransfer({
              fromNode: serverNode,
              toNode: workerNode,
              stage: 'response',
              trail: 'star',
              agent,
              taskId: ev.taskId,
              label: title,
              delayMs: delayMs || 0,
              onArrive() {
                spawnNodeFx(workerNode, 'ripple', 'response');
                finishAtWorkerOrCoord();
              }
            });
          };
          // A very quick response still lets the outbound shot land first so
          // both directions read instead of overlapping mid-arc.
          // The outbound landing runs its own onArrive first (it starts the breathing
          // glow and records "running"), so the chained return must clear that glow
          // again or a finished task keeps breathing until BREATH_MAX_MS.
          const chained = () => {
            state.breathing.delete(taskKey);
            if (agent) state.breathing.delete(agent);
            fireReturn(120);
          };
          if (ev.taskId && state.motionOK && queueBehindInflight(agent, ev.taskId, chained)) {
            // Return chained onto the outbound landing (+120ms beat).
          } else {
            fireReturn(0);
          }
        } else {
          finishAtWorkerOrCoord();
        }
        loop();
        return true;
      }

      if (kind === 'fail') {
        const breath = state.breathing.get(taskKey) || (agent && state.breathing.get(agent)) || null;
        state.breathing.delete(taskKey);
        if (agent) state.breathing.delete(agent);
        const workerNode = agent ? resolveActorNode('worker:' + agent, model) : null;
        const serverNode = resolveServerNode(agent, ev.server || ev.provider || (breath && breath.serverId), model);
        const actorNode = ev.actor ? resolveActorNode(ev.actor, model) : null;
        const targetNode = serverNode || actorNode || workerNode || hostAnchor(model);
        const reason = ev.reason || ev.detail || 'request failed or timed out';
        const who = agent ? (serverNode ? `${agent} → ${serverNode.label}` : agent) : (targetNode.label || targetNode.id);
        const title = `${who} · ${reason}`;

        // Fail: a brief amber pulse at the associated node only — no route line.
        // The recorded status stays visible on hover/focus via the node badge.
        spawnNodeFx(targetNode, 'flicker', 'fail', { duration: 1650 });
        if (workerNode && targetNode.id !== workerNode.id) {
          spawnNodeFx(workerNode, 'flicker', 'fail', { duration: 1200 });
        }
        recordNodeStatus(targetNode, {
          stage: 'fail',
          title,
          detail: reason,
          agent,
          server: serverNode ? serverNode.label : null,
          taskId: ev.taskId,
          holdMs: 6500
        });
        loop();
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  function clearPreviewTimers() {
    for (const id of state.previewTimers) clearTimeout(id);
    state.previewTimers = [];
  }

  function ensurePreviewNodes(targetModel, reapply = true) {
    const m = targetModel || state.model;
    if (!m) return;
    if (!m.hostNode) {
      m.hostNode = { id: 'host:sg', label: 'Singapore (host)', lat: 1.35, lon: 103.82, source: 'host-config', kind: 'host' };
      if (!m.nodes.some((n) => n.id === m.hostNode.id)) m.nodes.unshift(m.hostNode);
      state.coordCenter = { lon: m.hostNode.lon, lat: m.hostNode.lat };
    }
    const sampleEndpoints = [
      { id: 'tokyo', label: 'Tokyo · JP', lat: 35.7, lon: 139.7, source: 'configured', kind: 'provider', agents: ['codex'] },
      { id: 'jakarta-edge', label: 'Jakarta · ID', lat: -6.2, lon: 106.85, source: 'configured', kind: 'provider', agents: ['agy', 'muse'] },
      { id: 'observed:ORIGIN:CN', label: 'China', lat: 31.23, lon: 121.47, source: 'provider-documented', kind: 'observed', plane: 'ORIGIN', precision: 'country', basis: 'provider-documented', agents: ['dsh'], hosts: ['api.deepseek.com'], vendors: ['DeepSeek'] },
      { id: 'sydney', label: 'Sydney · AU', lat: -33.9, lon: 151.2, source: 'configured', kind: 'provider', agents: ['pi'] }
    ];
    let added = false;
    for (const ep of sampleEndpoints) {
      if (!m.nodes.some((n) => n.id === ep.id || n.label === ep.label)) {
        m.nodes.push(ep);
        added = true;
      }
      if (ep.kind === 'provider' && !m.arcs.some((a) => a.to === ep.id)) {
        m.arcs.push({ from: m.hostNode.id, to: ep.id, agents: ep.agents, active: false, stale: false });
        added = true;
      }
    }
    if (reapply && added && state.map && state.map.isStyleLoaded && state.map.isStyleLoaded()) {
      applyData(state.map, m, state.ctx || {});
    }
  }

  // Clearly labeled simulation replays for visual review
  // ('live' | 'complete' | 'failed' | 'concurrent'). Each replay shows a violet
  // request shot, a noticeable processing pause with the receiver breathing
  // and the route clear, then a mint-green return — never a persistent line.
  function runActivityPreview(mode) {
    clearPreviewTimers();
    const m = ['complete', 'failed', 'concurrent'].includes(mode) ? mode : 'live';
    state.activityMode = m;
    storeSet(STORE_ACTIVITY, m);
    state.transfers = [];
    state.drains = [];
    state.fx = [];
    state.breathing.clear();
    state.routeActivity.clear();
    state.nodeStatus.clear();
    state.telemetry = [];
    if (m === 'live') {
      loop();
      return m;
    }
    ensurePreviewNodes();
    const after = (ms, fn) => {
      const id = setTimeout(() => { if (state.activityMode === m) fn(); }, ms);
      state.previewTimers.push(id);
    };

    const runCycle = () => {
      if (state.activityMode !== m) return;
      if (m === 'complete') {
        // Each hop now flies for ~2s (short) to ~2.3s (worker→server), so the
        // steps are spaced to let one shot land before the next launches. 1. the
        // coordinator handshake claude → hermes → jev → hermes (cyan/violet/mint).
        handleEvent({ kind: 'collab', from: 'claude', to: 'hermes', stage: 'dispatch', label: 'plan authorized' });
        after(2300, () => handleEvent({ kind: 'collab', from: 'hermes', to: 'jev', stage: 'inference', label: 'JEV routing check' }));
        after(4600, () => handleEvent({ kind: 'collab', from: 'jev', to: 'hermes', stage: 'response', label: 'JEV approved (p=0.92)' }));
        after(6900, () => handleEvent({ kind: 'dispatch', from: 'hermes', agent: 'codex', server: 'tokyo', taskId: 'preview-1', label: 'p4e-routing → codex' }));
        // 2. Inference: codex -> Tokyo (violet pulse + server breathing glow)
        after(9100, () => handleEvent({ kind: 'inference', agent: 'codex', server: 'tokyo', taskId: 'preview-1', label: 'gpt-6.1-sol @ Tokyo' }));
        // 3. Response: Tokyo -> codex -> hermes (mint-green reverse + arrival
        // ripple at the original sender, then a completion halo). The inference
        // lands ~11.4s; a ~1.2s processing hold (the breathing glow) then the
        // return keeps the full exchange easy to watch end to end.
        after(12600, () => handleEvent({ kind: 'response', agent: 'codex', server: 'tokyo', toCoordinator: 'hermes', taskId: 'preview-1', label: 'verified · 0 errors' }));
        after(19000, runCycle);
      } else if (m === 'failed') {
        // 1. Dispatch -> 2. Inference -> 4. Amber failure flicker + status label
        handleEvent({ kind: 'dispatch', from: 'hermes', agent: 'agy', server: 'jakarta-edge', taskId: 'preview-fail', label: 'ui-globe → agy' });
        after(2300, () => handleEvent({ kind: 'inference', agent: 'agy', server: 'jakarta-edge', taskId: 'preview-fail', label: 'gemini-3.8-flash @ Jakarta' }));
        after(5700, () => handleEvent({ kind: 'fail', agent: 'agy', server: 'jakarta-edge', taskId: 'preview-fail', reason: 'upstream timeout (504)' }));
        after(9000, runCycle);
      } else if (m === 'concurrent') {
        // Two crossing exchanges: codex<->Tokyo runs northeast while dsh<->China
        // runs on a nearby but distinct heading, so a violet request and a
        // mint-green return are briefly in flight in opposite directions and
        // must stay readable as separate shots (staggered launches help).
        handleEvent({ kind: 'dispatch', from: 'hermes', agent: 'codex', server: 'tokyo', taskId: 'conc-a1', label: 'core-api → codex' });
        handleEvent({ kind: 'dispatch', from: 'hermes', agent: 'dsh', server: 'observed:ORIGIN:CN', taskId: 'conc-b1', label: 'review-audit → dsh' });
        after(2400, () => {
          // Two rapid inference requests on codex->Tokyo aggregate into a (×2) burst,
          // while dsh->China staggers cleanly beside it.
          handleEvent({ kind: 'inference', agent: 'codex', server: 'tokyo', taskId: 'conc-a1', label: 'batch 1 @ Tokyo' });
          handleEvent({ kind: 'inference', agent: 'codex', server: 'tokyo', taskId: 'conc-a1', label: 'batch 2 @ Tokyo' });
          handleEvent({ kind: 'inference', agent: 'dsh', server: 'observed:ORIGIN:CN', taskId: 'conc-b1', label: 'deepseek-flash @ China' });
        });
        // After a ~1.2s processing hold, stagger the returns so the two
        // mint-green shots cross without fully overlapping: codex answers
        // first, dsh follows one beat later.
        after(6100, () => {
          handleEvent({ kind: 'response', agent: 'codex', server: 'tokyo', toCoordinator: 'hermes', taskId: 'conc-a1', label: 'codex batch complete' });
        });
        after(6800, () => {
          handleEvent({ kind: 'response', agent: 'dsh', server: 'observed:ORIGIN:CN', toCoordinator: 'hermes', taskId: 'conc-b1', label: 'dsh review accepted' });
        });
        after(13500, runCycle);
      }
    };
    runCycle();
    loop();
    return m;
  }

  function currentActivityMode() {
    return state.activityMode || 'live';
  }

  function activeActivityState() {
    return {
      mode: state.activityMode,
      motionReduced: !state.motionOK,
      transfers: state.transfers.map((t) => ({ id: t.id, stage: t.stage, from: t.fromNode.id, to: t.toNode.id, count: t.count, t: t.t, label: t.label })),
      breathing: [...state.breathing.values()].map((b) => ({ key: b.key, nodeId: b.nodeId, agent: b.agent, serverId: b.serverId, label: b.label })),
      fx: state.fx.map((f) => ({ kind: f.kind, stage: f.stage, nodeId: f.nodeId })),
      statuses: [...state.nodeStatus.values()].map((s) => ({ nodeId: s.nodeId, stage: s.stage, title: s.title, detail: s.detail })),
      telemetry: state.telemetry.map((t) => ({ stage: t.stage, tag: t.tag, text: t.text, count: t.count }))
    };
  }

  function ensureHudElement() {
    if (!state.host || !root.document || typeof root.document.createElement !== 'function') return null;
    if (state.hudEl && state.host.contains && state.host.contains(state.hudEl)) return state.hudEl;
    try {
      const el = root.document.createElement('div');
      el.className = 'geo-hud-layer';
      el.setAttribute('aria-live', 'polite');
      if (typeof state.host.appendChild === 'function') state.host.appendChild(el);
      state.hudEl = el;
      return el;
    } catch { return null; }
  }

  function renderHudOverlay(map, now) {
    const hud = ensureHudElement();
    if (!hud) return;
    const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    state.telemetry = state.telemetry.filter((t) => now < t.until);

    // Show floating on-globe status labels on hover/focus, on active failure
    // flicker nodes, or in reduced-motion mode — de-overlapped so labels never
    // stack on top of each other or cover the host cluster pulses.
    const candidates = [];
    for (const st of state.nodeStatus.values()) {
      const isHovered = state.hoveredNodeId === st.nodeId;
      const isSelected = state.selectedAgent && (st.agent === state.selectedAgent || st.nodeId === 'worker:' + state.selectedAgent);
      const isFail = st.stage === 'fail' && now < st.badgeUntil;
      const isReducedActive = !state.motionOK && now < st.badgeUntil;
      if (!isHovered && !isSelected && !isFail && !isReducedActive) continue;
      if (!isPointVisibleOnGlobe(st.lon, st.lat, map)) continue;
      let pt = null;
      try { pt = map && map.project && map.project([st.lon, st.lat]); } catch { pt = null; }
      if (!pt || (!pt.x && !pt.y)) continue;
      const prio = isHovered || isSelected ? 3 : isFail ? 2 : 1;
      candidates.push({ st, x: Math.round(pt.x), y: Math.round(pt.y), prio });
    }
    candidates.sort((a, b) => b.prio - a.prio || b.st.at - a.st.at);

    const placed = [];
    const badges = [];
    for (const c of candidates) {
      if (badges.length >= (state.motionOK ? 1 : 2)) break;
      let y = c.y;
      for (const p of placed) {
        if (Math.abs(c.x - p.x) < 150 && Math.abs(y - p.y) < 28) {
          y = p.y - 28;
        }
      }
      placed.push({ x: c.x, y });
      badges.push(
        `<div class="geo-node-badge ${esc(c.st.cls)}" style="left:${c.x}px;top:${y}px">` +
        `${esc(c.st.title)}</div>`
      );
    }

    const modeTag = state.activityMode !== 'live'
      ? `<span class="geo-telemetry-tag">Simulation · replay ${esc(state.activityMode)}</span>`
      : (!state.motionOK ? `<span class="geo-telemetry-tag">Steady · reduced motion</span>` : '');
    const chips = state.telemetry.slice(0, 2).map((t) =>
      `<span class="geo-telemetry-chip ${esc(t.cls)}"><i class="geo-stage-dot"></i>` +
      `<b>${esc(t.tag)}</b><span>${esc(t.text)}${t.count > 1 ? ' ×' + t.count : ''}</span></span>`
    ).join('');
    const bar = (modeTag || chips)
      ? `<div class="geo-telemetry-bar">${modeTag}${chips}</div>`
      : '';
    const html = badges.join('') + bar;
    if (hud._lastHtml !== html) {
      hud.innerHTML = html;
      hud._lastHtml = html;
    }
  }

  function paintActivityFrame(map, now, dt) {
    for (const [key, b] of state.breathing) {
      if (now - b.started > BREATH_MAX_MS) state.breathing.delete(key);
    }
    if (!map || !state.model) return;
    const model = state.model;
    const motion = state.motionOK;
    const isGlobe = projection() === 'globe';
    const c = (map.getCenter && map.getCenter()) || { lng: GLOBE_LON, lat: GLOBE_LAT };
    const viewCenter = { lat: c.lat, lon: c.lng };
    const minCos = isGlobe ? globeHorizonCos(map) : -1;
    const clipCoords = (coords) => {
      // Globe: Earth hides the part of the route behind it — clip every
      // segment to the visible hemisphere so nothing crosses the far side.
      if (isGlobe) return clipLineToHemisphere(coords, viewCenter, minCos);
      // Flat: split at the antimeridian so a Pacific crossing renders as two
      // short stubs at opposite edges, never a bolt across the whole screen.
      // The lon/lat curve stays attached to both endpoints under pan/zoom
      // because it is rebuilt from live node positions every frame.
      const parts = [];
      let cur = [];
      for (const pt of coords) {
        const prev = cur[cur.length - 1];
        if (prev) {
          const d = pt[0] - prev[0];
          if (Math.abs(d) > 180) {
            // Crossing the seam: end this piece exactly on the map edge and
            // start the next on the opposite edge at the same latitude, so the
            // shot exits one side and re-enters the other without a gap.
            const edge = d > 0 ? -180 : 180;
            const ptU = pt[0] + (d > 0 ? -360 : 360);
            const f = (edge - prev[0]) / ((ptU - prev[0]) || 1);
            const lat = prev[1] + (pt[1] - prev[1]) * f;
            cur.push([edge, lat]);
            if (cur.length >= 2) parts.push(cur);
            cur = [[-edge, lat]];
          }
        }
        cur.push(pt);
      }
      if (cur.length >= 2) parts.push(cur);
      // A 2-point hop that lands exactly on the seam still draws as a dot hop.
      if (!parts.length && coords.length >= 2) parts.push(coords.slice(0, 2));
      return parts;
    };

    // 1. Coordinators & active worker satellite nodes around the host ring.
    if (state.coordCenter) {
      state.coordAngle += motion ? dt * 0.75 : 0;
      const coordFeats = [];
      COORDINATOR_RING.forEach((info, i) => {
        const a = state.coordAngle + (i * Math.PI * 2) / 3;
        const lon = state.coordCenter.lon + Math.cos(a) * 3.1;
        const lat = state.coordCenter.lat + Math.sin(a) * 2.1;
        if (!isPointVisibleOnGlobe(lon, lat, map)) return;
        const st = state.nodeStatus.get('coord:' + info.id);
        const active = st && now < st.badgeUntil;
        coordFeats.push({
          type: 'Feature',
          properties: {
            id: 'coord:' + info.id,
            name: info.id,
            role: info.role,
            color: active ? st.color : info.color,
            radius: active ? 4.2 : 3.0
          },
          geometry: { type: 'Point', coordinates: [lon, lat] }
        });
      });
      try { map.getSource('a2m-coords').setData({ type: 'FeatureCollection', features: coordFeats }); } catch {}

      const workerFeats = [];
      for (const ag of state.activeWorkers) {
        const wNode = resolveActorNode('worker:' + ag, model);
        if (!isPointVisibleOnGlobe(wNode.lon, wNode.lat, map)) continue;
        const st = state.nodeStatus.get(wNode.id);
        const isBreathing = state.breathing.has(ag) || [...state.breathing.values()].some((b) => b.agent === ag);
        const color = isBreathing ? STAGE_STYLES.inference.color : (st && now < st.badgeUntil ? st.color : '#38bdf8');
        workerFeats.push({
          type: 'Feature',
          properties: {
            id: wNode.id,
            label: ag,
            agent: ag,
            color,
            fill: isBreathing ? '#1e1038' : '#081528',
            radius: isBreathing || (st && now < st.badgeUntil) ? 4.4 : 3.6
          },
          geometry: { type: 'Point', coordinates: [wNode.lon, wNode.lat] }
        });
      }
      try {
        const ws = map.getSource('a2m-workers');
        if (ws) ws.setData({ type: 'FeatureCollection', features: workerFeats });
      } catch {}
    }

    // 2. Advance in-flight shots: an interpolated head that glides along the
    // route, plus a tail that narrows to a point and fades out. Landed shots
    // keep drawing their tail while it slides into the target, so the route
    // clears smoothly instead of the streak vanishing on arrival.
    const liveTransfers = [];
    const trailFeats = [];
    const headFeats = [];
    // vt: progress of the head along the route (0..1; above 1 while draining).
    const drawShot = (tr, vt, withHead) => {
      const style = trailStyleFor(tr);
      const fromNow = tr.fromNode.actor ? resolveActorNode(tr.fromNode.id, model) : tr.fromNode;
      const toNow = tr.toNode.actor ? resolveActorNode(tr.toNode.id, model) : tr.toNode;
      const curve = buildTransferCurve(fromNow, toNow, 48);
      const maxIdx = curve.length - 1;
      if (maxIdx < 1) return;
      const boost = 1 + Math.min(2, tr.count - 1) * 0.2; // aggregated (×n) shots read heavier
      if (withHead) {
        const headPt = curvePointAt(curve, Math.min(1, vt) * maxIdx);
        if (headPt && isPointVisibleOnGlobe(headPt[0], headPt[1], map)) {
          headFeats.push({
            type: 'Feature',
            properties: {
              color: tr.color,
              core: tr.core,
              radius: style.headRadius * boost,
              glowPad: style.headGlowPad,
              glowOpacity: style.headGlowAlpha,
              glowColor: style.whiteUntil ? shade(tr.color, 0.45) : tr.color,
              label: tr.label
            },
            geometry: { type: 'Point', coordinates: headPt }
          });
        }
      }
      // Tail: thin slices from the head back along the route; each is a little
      // narrower, dimmer and (for the shooting star) less white than the last.
      for (let s = 0; s < style.segs; s++) {
        const u0 = s / style.segs;
        const u1 = (s + 1) / style.segs;
        const a = Math.max(0, Math.min(1, vt - u1 * style.span));
        const b = Math.max(0, Math.min(1, vt - u0 * style.span));
        if (b - a < 1e-4) continue;
        const um = (u0 + u1) / 2;
        const width = (style.headWidth + (style.tailWidth - style.headWidth) * um) * boost;
        const opacity = style.headAlpha * Math.pow(1 - um, 1.35);
        const color = style.whiteUntil && um < style.whiteUntil
          ? shade(tr.color, 0.8 * (1 - um / style.whiteUntil))
          : tr.color;
        for (const clipped of clipCoords(curveSlice(curve, a * maxIdx, b * maxIdx))) {
          trailFeats.push({
            type: 'Feature',
            properties: { color, width, opacity, glowPad: style.glowPad, glowAlpha: style.glowAlpha, blur: style.blur },
            geometry: { type: 'LineString', coordinates: clipped }
          });
        }
      }
    };

    // Landed shots: the tail keeps moving at flight speed into the target.
    const liveDrains = [];
    for (const d of state.drains) {
      const vt = 1 + (now - d.landedAt) / d.tr.duration;
      if (vt - trailStyleFor(d.tr).span >= 1) continue;
      drawShot(d.tr, vt, false);
      liveDrains.push(d);
    }
    state.drains = liveDrains;

    for (const tr of state.transfers) {
      if (now < tr.born) {
        liveTransfers.push(tr);
        continue;
      }
      if (!tr.launched) {
        tr.launched = true;
        const fNow = tr.fromNode.actor ? resolveActorNode(tr.fromNode.id, model) : tr.fromNode;
        spawnNodeFx(fNow, 'flash', tr.stage);
      }
      tr.t = Math.min(1, (now - tr.born) / tr.duration);
      drawShot(tr, tr.t, true);

      if (tr.t >= 1) {
        state.drains.push({ tr, landedAt: now });
        const arrNode = tr.toNode.actor ? resolveActorNode(tr.toNode.id, model) : tr.toNode;
        for (const cb of tr.callbacks) {
          try { cb(arrNode); } catch { /* callback best effort */ }
        }
      } else {
        liveTransfers.push(tr);
      }
    }
    state.transfers = liveTransfers;

    // Include any legacy particles injected via state.particles.
    if (motion && state.particles.length) {
      for (const p of state.particles) {
        p.t += dt * p.speed * (p.burst > 0 ? 3 : 1);
        if (p.t >= 1) {
          if (p.burst > 0) { p.burst -= 1; p.t = 0; if (p.burst <= 0) p.dead = true; }
          else p.t %= 1;
        }
        if (!p.dead && p.from && p.to) {
          const pt = gcPoint(p.from, p.to, p.t);
          if (pt && isPointVisibleOnGlobe(pt[0], pt[1], map)) {
            headFeats.push({
              type: 'Feature',
              properties: { color: p.color, core: '#ffffff', radius: 3.2 },
              geometry: { type: 'Point', coordinates: pt }
            });
          }
        }
      }
      state.particles = state.particles.filter((p) => !p.dead);
    }

    try {
      const ts = map.getSource('a2m-pulse-trails');
      if (ts) ts.setData({ type: 'FeatureCollection', features: trailFeats });
      const ps = map.getSource('a2m-particles');
      if (ps) ps.setData({ type: 'FeatureCollection', features: headFeats });
    } catch {}

    // 3. Node effects: launch flashes, arrival ripples, slow breathing glows,
    // completion halos, and amber failure flickers.
    const glowFeats = [];
    const ringFeats = [];

    // Slow breathing glow on active inference servers (or workers when server is unknown).
    for (const b of state.breathing.values()) {
      const node = b.node && b.node.actor ? resolveActorNode(b.node.id, model) : b.node;
      if (!node || !isPointVisibleOnGlobe(node.lon, node.lat, map)) continue;
      const wave = motion ? 0.5 + 0.5 * Math.sin((now - b.started) / 360) : 0.75;
      glowFeats.push({
        type: 'Feature',
        properties: {
          color: b.color,
          radius: motion ? 11 + wave * 6.5 : 14,
          fillOpacity: motion ? 0.16 + wave * 0.22 : 0.26,
          blur: 0.85,
          strokeWidth: 1.8,
          strokeOpacity: motion ? 0.35 + wave * 0.45 : 0.75
        },
        geometry: { type: 'Point', coordinates: [node.lon, node.lat] }
      });
    }

    // Transient node effects (flash, ripple, halo, flicker).
    const liveFx = [];
    for (const f of state.fx) {
      const age = (now - f.born) / f.duration;
      if (age >= 1) continue;
      liveFx.push(f);
      const pos = f.actor ? resolveActorNode(f.nodeId, model) : f;
      if (!isPointVisibleOnGlobe(pos.lon, pos.lat, map)) continue;

      if (f.kind === 'flash') {
        const ease = 1 - age;
        glowFeats.push({
          type: 'Feature',
          properties: {
            color: f.color,
            radius: 4 + age * 10,
            fillOpacity: 0.78 * ease,
            blur: 0.45,
            strokeWidth: 2,
            strokeOpacity: 0.9 * ease
          },
          geometry: { type: 'Point', coordinates: [pos.lon, pos.lat] }
        });
      } else if (f.kind === 'ripple') {
        const ease = 1 - Math.pow(age, 0.85);
        ringFeats.push({
          type: 'Feature',
          properties: {
            color: f.color,
            fill: 'transparent',
            fillOpacity: 0,
            radius: 5 + age * 18,
            strokeWidth: 2.2 * ease + 0.5,
            opacity: 0.92 * ease
          },
          geometry: { type: 'Point', coordinates: [pos.lon, pos.lat] }
        });
      } else if (f.kind === 'halo') {
        const bell = Math.sin(age * Math.PI);
        glowFeats.push({
          type: 'Feature',
          properties: {
            color: f.color,
            radius: motion ? 8 + age * 12 : 13,
            fillOpacity: motion ? 0.34 * bell : 0.25,
            blur: 0.7,
            strokeWidth: 2.0,
            strokeOpacity: motion ? 0.82 * (1 - age) : 0.8
          },
          geometry: { type: 'Point', coordinates: [pos.lon, pos.lat] }
        });
      } else if (f.kind === 'flicker') {
        // Multi-beat amber flicker: 3 distinct intensity pulses.
        const beat = motion ? (0.35 + 0.65 * Math.abs(Math.sin(age * Math.PI * 5.5))) * (1 - age * 0.75) : 0.85;
        glowFeats.push({
          type: 'Feature',
          properties: {
            color: f.color,
            radius: motion ? 9 + beat * 7 : 14,
            fillOpacity: 0.38 * beat,
            blur: 0.55,
            strokeWidth: 2.4,
            strokeOpacity: 0.95 * beat
          },
          geometry: { type: 'Point', coordinates: [pos.lon, pos.lat] }
        });
        ringFeats.push({
          type: 'Feature',
          properties: {
            color: f.color,
            fill: 'transparent',
            fillOpacity: 0,
            radius: 6 + (age * 2 % 1) * 14,
            strokeWidth: 2.2,
            opacity: 0.88 * beat
          },
          geometry: { type: 'Point', coordinates: [pos.lon, pos.lat] }
        });
      }
    }
    state.fx = liveFx;

    // Legacy state.pulses support.
    if (state.pulses.length) {
      const liveP = [];
      for (const pu of state.pulses) {
        const age = (now - pu.born) / PULSE_MS;
        if (age >= 1) continue;
        liveP.push(pu);
        if (!isPointVisibleOnGlobe(pu.lon, pu.lat, map)) continue;
        ringFeats.push({
          type: 'Feature',
          properties: {
            color: pu.color || '#f59e0b',
            radius: motion ? 6 + ageOf(now, pu) * 22 : 14,
            opacity: motion ? 0.9 * (1 - ageOf(now, pu)) : 0.75
          },
          geometry: { type: 'Point', coordinates: [pu.lon, pu.lat] }
        });
      }
      state.pulses = liveP;
    }

    try {
      const nf = map.getSource('a2m-node-fx');
      if (nf) nf.setData({ type: 'FeatureCollection', features: glowFeats });
      const pf = map.getSource('a2m-pulses');
      if (pf) pf.setData({ type: 'FeatureCollection', features: ringFeats });
    } catch {}

    // 4. Binding arcs stay faint context lines; activity itself is packets only.
    // In full-motion mode the activity route is invisible between shots — only
    // the burst tip and its short trail glow. Steady route highlights exist
    // solely in reduced-motion mode, where nothing flies.
    const dim = cssVar('--dim', '#8fa3bd');
    const accent = cssVar('--accent', '#38bdf8');
    const selected = state.selectedAgent;
    const showSteadyRoutes = !motion;
    const arcFeats = [];
    const seenPairs = new Set();

    const pushClippedArc = (fromNode, toNode, props) => {
      if (!fromNode || !toNode) return;
      const rawCurve = buildTransferCurve(fromNode, toNode, ARC_POINTS);
      for (const seg of clipCoords(rawCurve)) {
        arcFeats.push({
          type: 'Feature',
          properties: props,
          geometry: { type: 'LineString', coordinates: seg }
        });
      }
    };

    for (const a of model.arcs || []) {
      const from = model.nodes.find((n) => n.id === a.from);
      const to = model.nodes.find((n) => n.id === a.to);
      if (!from || !to) continue;
      const pairKey = [from.id, to.id].sort().join('↔');
      seenPairs.add(pairKey);
      const act = showSteadyRoutes ? state.routeActivity.get(pairKey) : null;
      const actAlive = act && (act.steady || now < act.until);
      const actFade = actAlive ? (act.steady ? 1 : Math.min(1, (act.until - now) / 1100)) : 0;
      const lit = selected && (a.agents || []).includes(selected);
      const color = lit ? '#ffffff' : actAlive ? act.color : a.active ? accent : dim;
      const width = lit ? 2.8 : actAlive ? 1.3 + 1.1 * actFade : a.active ? 1.8 : 1.1;
      const opacity = lit ? 0.95 : actAlive ? 0.14 + 0.62 * actFade : a.active ? 0.45 : a.stale ? 0.22 : 0.12;
      const glowOpacity = lit ? 0.28 : actAlive ? 0.24 * actFade : a.active ? 0.12 : 0.0;
      pushClippedArc(from, to, {
        from: a.from,
        to: a.to,
        agents: (a.agents || []).join(','),
        dashed: !!a.stale,
        color,
        width,
        opacity,
        glowOpacity
      });
    }

    // Transient activity routes exist only as reduced-motion steady highlights.
    // Full-motion mode never populates routeActivity, so nothing lingers here.
    if (!showSteadyRoutes) state.routeActivity.clear();
    for (const [key, act] of state.routeActivity.entries()) {
      if (!showSteadyRoutes) continue;
      const alive = act.steady || now < act.until;
      if (!alive) {
        state.routeActivity.delete(key);
        continue;
      }
      if (seenPairs.has(key)) continue;
      const fade = act.steady ? 1 : Math.min(1, (act.until - now) / 1100);
      const fNode = act.fromNode.actor ? resolveActorNode(act.fromNode.id, model) : act.fromNode;
      const tNode = act.toNode.actor ? resolveActorNode(act.toNode.id, model) : act.toNode;
      pushClippedArc(fNode, tNode, {
        from: fNode.label || fNode.id,
        to: tNode.label || tNode.id,
        agents: (act.agents || []).join(','),
        dashed: false,
        color: act.color,
        width: 1.2 + 1.1 * fade,
        opacity: 0.12 + 0.64 * fade,
        glowOpacity: 0.22 * fade
      });
    }

    try {
      const as = map.getSource('a2m-arcs');
      if (as) as.setData({ type: 'FeatureCollection', features: arcFeats });
    } catch {}

    // Hemisphere-clip observed links too so nothing passes behind Earth.
    const host = model.hostNode;
    if (host) {
      const obs = model.nodes.filter((n) => n.kind === 'observed');
      const obsColor = (n) => (n.plane === 'ORIGIN' ? '#4ade80' : '#f5a524');
      const obsLinks = [];
      for (const n of obs) {
        const route = isGlobe ? gcArc(host, n, ARC_POINTS) : rhumbLine(host, n, ARC_POINTS);
        for (const seg of clipCoords(route)) {
          obsLinks.push({
            type: 'Feature',
            properties: { color: obsColor(n) },
            geometry: { type: 'LineString', coordinates: seg }
          });
        }
      }
      try {
        const ols = map.getSource('a2m-observed-links');
        if (ols) ols.setData({ type: 'FeatureCollection', features: obsLinks });
      } catch {}
    }

    renderHudOverlay(map, now);
  }

  function applyData(map, model, ctx) {
    if (state.activityMode !== 'live') ensurePreviewNodes(model, false);
    const accent = cssVar('--accent', '#56ccf2');
    const dim = cssVar('--dim', '#8fa3bd');

    const host = model.hostNode;
    if (host) {
      map.getSource('a2m-host').setData({ type: 'FeatureCollection', features: [
        { type: 'Feature', properties: { color: accent }, geometry: { type: 'Point', coordinates: [host.lon, host.lat] } }
      ] });
    } else {
      map.getSource('a2m-host').setData({ type: 'FeatureCollection', features: [] });
    }
    state.coordCenter = host ? { lon: host.lon, lat: host.lat } : null;

    for (const id of (ctx && ctx.busy) || []) state.activeWorkers.add(String(id).toLowerCase());
    for (const a of model.arcs || []) {
      for (const id of a.agents || []) state.activeWorkers.add(String(id).toLowerCase());
    }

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

    state.model = model;
    fitToNodes(map, model);
    refreshGrid(map, true);
    refreshShade(map);
    paintActivityFrame(map, performance.now(), 0.016);
  }

  // Zoom at which the whole globe fits the panel with a small margin. MapLibre's
  // globe radius is worldSize / 2π (worldSize = 512·2^z), enlarged by 1/cos(lat)
  // so the centre keeps Mercator scale.
  function globeFitZoom(el, lat) {
    const w = (el && el.clientWidth) || 600, h = (el && el.clientHeight) || 420;
    const diameter = Math.min(w, h) * 0.88;
    return Math.log2(diameter * Math.PI * Math.cos((lat || 0) * Math.PI / 180) / 512);
  }

  const NO_PADDING = { top: 0, bottom: 0, left: 0, right: 0 };

  // With the camera pitched, the Earth's centre lies behind the point the camera
  // looks at, so the disc draws about R*sin(pitch) below the panel centre. Bottom
  // padding of twice that lifts the look-at point and centres the disc.
  function globeCenterPadding(radiusPx) {
    const bottom = Math.round(2 * radiusPx * Math.sin(GLOBE_PITCH * Math.PI / 180));
    return { top: 0, bottom, left: 0, right: 0 };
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
      try {
        // Measure at pitch 0 / bearing 0 so the projected limb radius is exact,
        // then apply the slightly angled orbital framing centered on Indonesia.
        map.jumpTo({ center: [GLOBE_LON, GLOBE_LAT], pitch: 0, bearing: 0, padding: NO_PADDING });
        const mid = map.project([GLOBE_LON, GLOBE_LAT]);
        const radius = Math.abs(map.project([GLOBE_LON + 90, 0]).x - mid.x);
        const target = Math.min(el.clientWidth || 600, el.clientHeight || 420) * 0.80;
        const zoom = radius > 1 ? map.getZoom() + Math.log2(target / (2 * radius)) : globeFitZoom(el, GLOBE_LAT);
        map.jumpTo({ center: [GLOBE_LON, GLOBE_LAT], zoom, pitch: GLOBE_PITCH, bearing: GLOBE_BEARING,
          padding: globeCenterPadding(target / 2) });
        // Let the slow spin resume shortly after the refit.
        state.lastInteract = performance.now() - 4000;
        refreshGrid(map, true);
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
      map.jumpTo({ padding: NO_PADDING });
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
        refreshGrid(map);
      } catch { /* mid-transition */ }
    }

    paintActivityFrame(map, now, dt);

    // Simulated sun: live mode tracks the real UTC clock (repainted at most
    // every 30 s — the terminator barely moves); preview mode sweeps from
    // SE Asia pre-dawn through sunrise and daylight. Reduced motion freezes
    // the sun for a still globe with lighting and grid intact.
    if (state.motionOK && state.model) {
      try {
        if (sunMode() === 'preview') state.sunMs = (state.sunMs || 0) + dt * 1000 * SUN_MODES.preview;
        const interval = sunMode() === 'preview' ? 50 : 30000;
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

  function statusBannerHtml(nodeId, esc) {
    const st = nodeId && state.nodeStatus.get(nodeId);
    if (!st) return '';
    return `<div class="geo-tip-status ${esc(st.cls)}">${esc(st.title)}${st.detail ? ' · ' + esc(st.detail) : ''}</div>`;
  }

  function popupHtml(props, ctx) {
    const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    if (props.kind === 'grid') {
      return `<div class="geo-tip"><b>${esc(props.label || 'Solar time grid')}</b>` +
        `<div class="geo-tip-dim">${esc(props.sub || 'Solar time grid')}</div></div>`;
    }
    const banner = statusBannerHtml(props.id, esc);
    if (props.kind === 'coordinator' || props.kind === 'worker') {
      return `<div class="geo-tip">${banner}<b>${esc(props.label)}</b>` +
        `<div class="geo-tip-dim">${esc(props.role || 'worker agent on host cluster')}</div></div>`;
    }
    if (props.kind === 'observed') {
      const edge = props.plane !== 'ORIGIN';
      return `<div class="geo-tip">${banner}<b>${esc(edge ? 'edge · ' : 'origin · ')}${esc(props.label)}</b>` +
        `<div class="geo-tip-dim">${esc(edge
          ? 'measured PoP where TLS ends' + (props.vendors ? ' (' + props.vendors + ')' : '') + ' — not where inference runs'
          : props.basis === 'provider-documented'
            ? 'processing location documented by the provider' + (props.precision ? ' (' + props.precision + '-level)' : '')
            : 'anchored inference location' + (props.precision ? ' (' + props.precision + '-level)' : ''))}</div>` +
        `<div class="geo-tip-dim">agents · ${esc(props.agents)}</div>` +
        `<div class="geo-tip-dim">hosts · ${esc(props.hosts)}</div>` +
        (props.source ? `<div class="geo-tip-dim">source · ${esc(props.source)} (fleet-geo)</div>` : '') + '</div>';
    }
    const meta = (ctx && ctx.agentMeta) || {};
    if (props.kind === 'node') {
      const agents = String(props.agents || '').split(',').filter(Boolean);
      const rows = agents.map((id) => {
        const m = meta[id] || {};
        return `<div class="geo-tip-agent"><button type="button" data-geo-agent="${esc(id)}">${esc(id)}</button>` +
          `<span>${esc(m.model || 'model unknown')} · ${esc(m.status || 'idle')} · headroom ${esc(m.headroom || 'unknown')}</span></div>`;
      }).join('') || '<div class="geo-tip-dim">no bound agents</div>';
      return `<div class="geo-tip">${banner}<b>${esc(props.label)}</b>` +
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
    return `<div class="geo-tip">${banner}<b>${esc(props.from)} → ${esc(props.to)}</b>` +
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
      const feats = map.queryRenderedFeatures(e.point, { layers: ['a2m-coords', 'a2m-workers', 'a2m-observed', 'a2m-providers', 'a2m-host-dot', 'a2m-arc-line',
        'a2m-grid-prime', 'a2m-grid-equator', 'a2m-grid-meridians'] });
      return feats && feats[0];
    };
    const live = () => state.ctx || ctx || {};
    map.on('mousemove', (e) => {
      const f = describe(e);
      const pop = popup();
      if (!pop) return;
      if (!f) {
        state.hoveredNodeId = null;
        pop.remove();
        map.getCanvas().style.cursor = '';
        return;
      }
      map.getCanvas().style.cursor = 'pointer';
      const isArc = f.layer.id === 'a2m-arc-line';
      const p = f.properties || {};
      state.hoveredNodeId = p.id || null;
      let html;
      if (isArc) {
        html = popupHtml({ agents: p.agents, from: p.from, to: p.to, dashed: p.dashed, active: p.opacity > 0.35 }, live());
      } else if (f.layer.id === 'a2m-coords') {
        html = popupHtml({ kind: 'coordinator', id: p.id, label: p.name, role: p.role });
      } else if (f.layer.id === 'a2m-workers') {
        html = popupHtml({ kind: 'worker', id: p.id, label: p.label, role: 'worker agent on host cluster' });
      } else if (f.layer.id === 'a2m-observed') {
        html = popupHtml({ kind: 'observed', id: p.id, label: p.label, plane: p.plane, basis: p.basis, precision: p.precision,
          agents: p.agents, hosts: p.hosts, vendors: p.vendors, source: p.source });
      } else if ((f.layer.id || '').indexOf('a2m-grid') === 0) {
        html = popupHtml({ kind: 'grid', label: p.label, sub: p.sub });
      } else if (f.layer.id === 'a2m-host-dot') {
        const h = state.model && state.model.hostNode;
        html = popupHtml({ kind: 'node', id: h && h.id, label: (h && h.label) || 'host',
          source: (h && h.source) || 'host-config', stale: !!(h && h.stale),
          agents: ((state.model && state.model.arcs) || []).flatMap((a) => a.agents).filter((v, i, a) => a.indexOf(v) === i).join(',') }, live());
      } else {
        html = popupHtml({ kind: 'node', id: p.id, label: p.label, source: p.source,
          approx: p.source === 'approx', stale: !!p.stale, edge: p.edge, observed: p.observed, agents: agentListFor(p.id) }, live());
      }
      pop.setLngLat(e.lngLat).setHTML(html).addTo(map);
    });
    map.on('mouseleave', () => { state.hoveredNodeId = null; const pop = state.popup; if (pop) pop.remove(); });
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
      const first = p.agent || String(f.layer.id === 'a2m-arc-line' ? p.agents : agentListFor(p.id)).split(',').filter(Boolean)[0];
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

  // Smoothly center the selected agent's node (explicit map clicks only):
  // a short ease, never a jump, and the idle spin stays paused afterwards
  // so the focus holds instead of drifting away.
  function focusOnSelection(id) {
    try {
      if (!id || !state.map || !state.model || !state.motionOK) return;
      if (typeof state.map.easeTo !== 'function') return;
      const node = resolveActorNode(id, state.model);
      if (!node || !Number.isFinite(node.lon) || !Number.isFinite(node.lat)) return;
      state.map.easeTo({ center: [node.lon, node.lat], duration: 900 });
      state.lastInteract = performance.now();
    } catch { /* camera assist only */ }
  }

  function selectAgent(id, ctx) {
    state.selectedAgent = id || null;
    if (ctx) ctx.selectedAgent = state.selectedAgent;
    if (state.map && state.model) applyData(state.map, state.model, ctx || {});
    if (id) focusOnSelection(id);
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

  // Sun mode: live UTC clock or sunrise preview starting with Southeast Asia
  // just before dawn. Persists to localStorage.
  function setSunMode(mode) {
    const m = mode === 'preview' ? 'preview' : 'live';
    storeSet(STORE_SUN, m);
    state.sunBaseMs = m === 'preview' ? previewStartMs() : 0;
    state.sunMs = 0;
    state.lastShade = 0;
    if (state.map) {
      try {
        if (m === 'preview' && projection() === 'globe' && typeof state.map.jumpTo === 'function') {
          state.map.jumpTo({ center: [GLOBE_LON, GLOBE_LAT], pitch: GLOBE_PITCH, bearing: GLOBE_BEARING });
          state.lastInteract = performance.now() - 4000;
          refreshGrid(state.map, true);
        }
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

  // A lost WebGL context (GPU reset, tab pressure) must never leave a frozen
  // globe: freeze the loop, show a small notice, and rebuild cleanly once the
  // context is back — the dashboard's next update() call remounts the map.
  function onContextLost() {
    try {
      state.running = false;
      if (state.raf) cancelAnimationFrame(state.raf);
      state.raf = 0;
      if (state.glNote || !state.host || !root.document ||
        typeof root.document.createElement !== 'function') return;
      const el = root.document.createElement('div');
      el.className = 'geo-glcontext';
      el.setAttribute('role', 'status');
      el.textContent = '3D globe paused — graphics context lost. It resumes automatically.';
      if (typeof state.host.appendChild === 'function') state.host.appendChild(el);
      state.glNote = el;
    } catch { /* notice is cosmetic */ }
  }

  function onContextRestored() {
    try {
      if (state.glNote && typeof state.glNote.remove === 'function') state.glNote.remove();
    } catch { /* teardown best effort */ }
    state.glNote = null;
    destroy();
  }

  function wireContextLoss(map) {
    try {
      const cv = map && map.getCanvas && map.getCanvas();
      if (!cv || typeof cv.addEventListener !== 'function') return;
      cv.addEventListener('webglcontextlost', (e) => {
        try { if (e && e.preventDefault) e.preventDefault(); } catch { /* keep default */ }
        onContextLost();
      });
      cv.addEventListener('webglcontextrestored', () => onContextRestored());
    } catch { /* canvas events optional */ }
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
          center: [GLOBE_LON, GLOBE_LAT],
          zoom: projection() === 'flat' ? 1.4 : globeFitZoom(host, GLOBE_LAT),
          pitch: projection() === 'flat' ? 0 : GLOBE_PITCH,
          bearing: projection() === 'flat' ? 0 : GLOBE_BEARING,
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
        wireContextLoss(map);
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
        map.on('move', () => refreshGrid(map));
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

  // Failure pulse: amber flicker + ring at a provider/worker node.
  function pulse(providerId, reason) {
    try {
      if (!state.map || !state.model) return;
      handleEvent({ kind: 'fail', server: providerId, reason: reason || 'provider failure' });
      const n = state.model.nodes.find((x) => x.id === providerId) || null;
      if (n) state.pulses.push({ lon: n.lon, lat: n.lat, born: performance.now(), color: '#f59e0b' });
      loop();
    } catch { /* decorative only */ }
  }

  // Dispatch burst: cyan dispatch pulse from hermes -> worker, chaining violet inference.
  function burst(agentId, serverId) {
    try {
      if (!state.map || !state.model) return;
      handleEvent({ kind: 'dispatch', from: 'hermes', agent: agentId, server: serverId || null, startInference: true });
      loop();
    } catch { /* decorative only */ }
  }

  function unknownList() {
    return (state.model && state.model.unknown) || [];
  }

  function destroy() {
    clearPreviewTimers();
    try {
      if (state.raf) cancelAnimationFrame(state.raf);
      state.raf = 0;
      document.removeEventListener('visibilitychange', onVisibility);
      if (state.observer && state.host) state.observer.unobserve(state.host);
      if (state.map) state.map.remove();
      if (state.glNote && typeof state.glNote.remove === 'function') state.glNote.remove();
    } catch { /* teardown best effort */ }
    state.glNote = null;
    state.map = null;
    state.hudEl = null;
    state.running = false;
    state.fitKey = '';
    state.lastGridKey = '';
    state.sunShaderActive = false;
    state.sunSub = null;
    state.sunBaseMs = 0;
    state.sunMs = 0;
    state.host = null;
    state.model = null;
    state.particles = [];
    state.pulses = [];
    state.transfers = [];
    state.drains = [];
    state.fx = [];
    state.breathing.clear();
    state.routeActivity.clear();
    state.nodeStatus.clear();
    state.telemetry = [];
    state.activeWorkers.clear();
  }

  root.A2MGeoMap = {
    STYLE_URL,
    STYLES,
    BG_MODES: Object.keys(BG_PRESETS),
    SPEED_MODES: Object.keys(SPEED_MODES),
    STAGE_STYLES,
    supported,
    update,
    setProjectionMode,
    setMotionMode,
    setSpeedMode,
    currentProjection: projection,
    currentBackground: backgroundMode,
    currentSpeed: speedMultiplier,
    currentStyle: () => state.styleUrl || styleUrlFor(resolvedTheme()),
    currentSun: sunMode,
    currentActivityMode,
    syncTheme,
    setBackgroundMode,
    setSunMode,
    handleEvent,
    runActivityPreview,
    activeActivityState,
    // Test seam for the sun engine's pure geometry & camera helpers.
    _sun: {
      subsolarPoint,
      buildShadeGeo,
      buildGridGeo,
      utcLabel,
      destPoint,
      latLonToSphere,
      sunToLightPosition,
      clipLineToHemisphere,
      clipGridToHemisphere,
      previewStartMs,
      setClockOffsetMs(ms) {
        state.sunMs = Number(ms) || 0;
        state.lastShade = 0;
        if (state.map && state.map.isStyleLoaded && state.map.isStyleLoaded()) refreshShade(state.map);
      }
    },
    // Test seam for the activity engine (actor/server resolution, curves, state).
    _activity: {
      resolveActorNode,
      resolveServerNode,
      buildTransferCurve,
      isPointVisibleOnGlobe,
      ensurePreviewNodes
    },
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
