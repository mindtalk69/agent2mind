/*
 * ATOMIC view — live orbital fleet visualization.
 *
 * Third fleet-panel view alongside Cards and Characters. The orchestrator is a
 * compact nucleus; Hermes, JEV and Reviewer are selectable satellites; workers
 * ride 2–3 tilted elliptical orbits and revolve a full 360 degrees at a slow
 * pace. Every recorded send grows a luminous dot that travels a curved route
 * to the real recipient; returns, reviews, escalations and failures ride the
 * same machinery with the active theme's status styling.
 *
 * Pure geometry/routing helpers are testable in node:test. The DOM controller
 * coordinates the scene with requestAnimationFrame and CSS variables (theme
 * tokens only, no hardcoded palette). Animation never changes task state.
 *
 * Motion budget (visual only):
 *   ring revolution: 80–140 s per 360 deg at 1x (slow atomic drift)
 *   dot travel:      1500–2000 ms by route length at 1x (÷ speed)
 *   sender brighten: 320 ms · receive ripple: 650 ms · settle: 1100 ms
 *
 * Browser code attaches to `window.ATOMIC_VIEW`; `node:test` imports it directly.
 */
(function (root) {
  'use strict';

  /* ---------- pure helpers ------------------------------------------------ */

  // FNV-1a: stable home sector per agent identity across refreshes.
  function hashStr(value) {
    const s = String(value == null ? '' : value);
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return h >>> 0;
  }

  // Stable home angle (radians) for an agent identity.
  function homePhase(agentId) {
    return (hashStr(agentId) % 360) * (Math.PI / 180);
  }

  // Ring assignment: small fleets use 2 orbits, larger ones 3. Stable per id.
  function orbitFor(agentId, ringCount) {
    const rings = ringCount >= 3 ? 3 : 2;
    return hashStr('ring:' + String(agentId)) % rings;
  }

  function ringCountFor(total) {
    return Number(total) > 8 ? 3 : 2;
  }

  // Base revolution period per ring at 1x: slow atomic pace, outer rings slower.
  var RING_PERIOD_MS = [80000, 110000, 140000];
  function ringPeriodMs(ring) {
    return RING_PERIOD_MS[Math.max(0, Math.min(RING_PERIOD_MS.length - 1, ring | 0))] || 80000;
  }

  // Orbit ellipse for a ring inside a w×h box. Radii are solved from the
  // available space around the nucleus — wide on desktop, taller in a narrow
  // panel — with a reserved clear area for the nucleus and role satellites.
  // Tilt gives overlapping orbital planes. The nucleus and labels stay clear
  // through outward label placement and nucleus-on-top z-order, not by
  // shrinking orbits into the corners.
  var RING_TILT_DEG = [-8, 6, -4];
  var RING_FRAC = [0.62, 0.82, 1.0];
  var RING_FRAC_NARROW = [0.70, 0.85, 1.0];
  function orbitParams(ring, w, h) {
    const W = Math.max(1, Number(w) || 1);
    const H = Math.max(1, Number(h) || 1);
    const narrow = W < 640;
    const n = nucleusPos(W, H);
    const r = Math.max(0, Math.min(2, ring | 0));
    const frac = (narrow ? RING_FRAC_NARROW : RING_FRAC)[r];
    const padX = narrow ? 56 : 72; // avatar + label + edge margin
    const availX = Math.max(60, W / 2 - padX);
    const spanY = Math.max(48, Math.min(n.y - 40, H - n.y - 56));
    const rx = Math.max(72, availX * frac);
    const ry = Math.max(64, spanY * (narrow ? [0.55, 0.80, 1.0][r] : frac));
    const tilt = (RING_TILT_DEG[r] || 0) * (Math.PI / 180);
    return { rx, ry, tilt };
  }

  // Estimated half-width of a worker node (avatar + horizontal label) for
  // collision checks. Labels stay horizontal, so width is text-driven.
  function labelHalf(label) {
    const len = String(label == null ? '' : label).length;
    return Math.max(20, 8 + len * 3.4);
  }

  // Uniform scale so content (nodes, labels, nucleus, margin) fits the canvas.
  // Only ever shrinks toward fit, capped slightly above 1 for small fleets.
  function fitScale(contentW, contentH, w, h) {
    const cw = Math.max(1, Number(contentW) || 1);
    const ch = Math.max(1, Number(contentH) || 1);
    const W = Math.max(1, Number(w) || 1);
    const H = Math.max(1, Number(h) || 1);
    return Math.max(0.3, Math.min(1.12, W / cw, H / ch));
  }

  // Label-aware angular separation for nodes sharing a ring. Returns a
  // Map(id -> offset radians); deterministic per frame so positions stay
  // stable across status refreshes. Steady (selected/focused) nodes keep
  // offset 0 and the movers absorb the shift.
  function separateAngles(items, radius) {
    const out = new Map();
    if (!Array.isArray(items) || items.length < 2) return out;
    const R = Math.max(40, Number(radius) || 40);
    const sorted = items.slice().sort((a, b) => (a.angle - b.angle) || (String(a.id) < String(b.id) ? -1 : 1));
    const offs = new Map(sorted.map((s) => [s.id, 0]));
    const gap = (a, b) => (a.half + b.half + 8) / R;
    for (let pass = 0; pass < 3; pass++) {
      for (let i = 0; i < sorted.length; i++) {
        const a = sorted[i];
        const b = sorted[(i + 1) % sorted.length];
        let d = (b.angle + (offs.get(b.id) || 0)) - (a.angle + (offs.get(a.id) || 0));
        if (i === sorted.length - 1) d += Math.PI * 2;
        const need = gap(a, b);
        if (d < need) {
          const push = (need - d) / 2;
          const aSteady = !!a.steady;
          const bSteady = !!b.steady;
          if (aSteady && bSteady) continue;
          if (aSteady) offs.set(b.id, (offs.get(b.id) || 0) + push * 2);
          else if (bSteady) offs.set(a.id, (offs.get(a.id) || 0) - push * 2);
          else {
            offs.set(a.id, (offs.get(a.id) || 0) - push);
            offs.set(b.id, (offs.get(b.id) || 0) + push);
          }
        }
      }
    }
    for (const [id, off] of offs) if (off) out.set(id, off);
    return out;
  }

  // Full-revolution angle: every node circles 360 deg at a slow pace.
  // tMs is scene time (frozen when stale/reduced-motion/paused).
  function orbitAngle(home, tMs, periodMs, direction) {
    const period = Math.max(1, Number(periodMs) || 80000);
    const dir = direction < 0 ? -1 : 1;
    return home + dir * 2 * Math.PI * ((Number(tMs) || 0) / period);
  }

  // Position on a tilted ellipse for an angle. workPull in [0,1] glides the
  // node inward while it works (0 = home orbit, 1 = fully tucked in).
  function nodePos(params, angle, cx, cy, workPull) {
    const pull = Math.max(0, Math.min(1, Number(workPull) || 0));
    const k = 1 - 0.20 * pull;
    const ex = Math.cos(angle) * params.rx * k;
    const ey = Math.sin(angle) * params.ry * k;
    const cos = Math.cos(params.tilt);
    const sin = Math.sin(params.tilt);
    return { x: cx + ex * cos - ey * sin, y: cy + ex * sin + ey * cos };
  }

  // Nucleus placement: centered on wide canvas, shifted up on narrow panels
  // so worker orbits keep room below.
  function nucleusPos(w, h) {
    const W = Math.max(1, Number(w) || 1);
    const H = Math.max(1, Number(h) || 1);
    return { x: W / 2, y: W < 640 ? H * 0.34 : H * 0.46 };
  }

  // Consistent accent per task across its whole journey.
  var ACCENTS = ['#45D9FF', '#A78BFA', '#42D6A4', '#FFB86B', '#FF7EB6', '#7EE081'];
  function accentFor(taskId) {
    if (taskId == null || taskId === '') return ACCENTS[0];
    return ACCENTS[hashStr('task:' + String(taskId)) % ACCENTS.length];
  }

  // Travel time for a handoff dot: ~1.5–2 s at 1x, divided by speed.
  function travelDuration(lengthPx, speed) {
    const len = Number(lengthPx);
    const base = !Number.isFinite(len) || len <= 0 ? 1500
      : Math.round(Math.max(1500, Math.min(2000, 1500 + (len - 120) * 0.6)));
    const sp = Number(speed);
    return Math.round(base / (Number.isFinite(sp) && sp > 0 ? sp : 1));
  }

  // Route classification for a normalized handoff {from, to, kind, tone}.
  function routeKind(h) {
    const kind = String((h && h.kind) || '');
    const to = String((h && h.to) || '');
    if (kind === 'return' || kind === 'result') {
      if (to === 'reviewer') return 'review';
      if (to === 'hermes') return 'return-hermes';
      if (to === 'jev') return 'escalation';
      return 'return';
    }
    if (kind === 'fail' || kind === 'failed' || kind === 'failure' || kind === 'task.failed' || /failed$/.test(kind)) return 'failure';
    if (kind === 'escalation' || to === 'jev') return kind === 'collab' ? 'collab' : 'escalation';
    if (kind === 'collab') return 'collab';
    if (kind === 'review') return 'review';
    if (kind === 'handoff' && to && to !== 'reviewer' && to !== 'hermes' && to !== 'jev') return 'peer';
    if (kind === 'assign' || kind === 'dispatch') return 'dispatch';
    return 'dispatch';
  }

  // Dedupe across refreshes/reconnects: stable key per recorded event.
  function dedupeKey(ev) {
    if (!ev) return '';
    if (ev.id) return String(ev.id);
    return [ev.type || ev.kind, ev.taskId, ev.agent, ev.from, ev.to, ev.at].map(String).join('|');
  }

  // Narrow panels: group excess idle agents behind a "+N idle" node,
  // prioritizing agents with active work. Returns {visible, overflow}.
  function groupNodes(nodes, maxVisible) {
    const list = Array.isArray(nodes) ? nodes.slice() : [];
    const max = Math.max(1, Number(maxVisible) || list.length);
    if (list.length <= max) return { visible: list, overflow: [] };
    const rank = (n) => (n && n.active ? 0 : 1);
    const sorted = list.slice().sort((a, b) => rank(a) - rank(b));
    return { visible: sorted.slice(0, max), overflow: sorted.slice(max) };
  }

  function maxVisibleFor(width, total) {
    const w = Number(width) || 0;
    if (w >= 640) return Number(total) || 0;
    if (w >= 460) return 5;
    return 4;
  }

  function reducedMotionEnv() {
    try {
      if (typeof document !== 'undefined' && document.body && document.body.classList.contains('motion-off')) return true;
      if (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches) return true;
    } catch {}
    return false;
  }

  var api = {
    hashStr, homePhase, orbitFor, ringCountFor, ringPeriodMs, orbitParams,
    orbitAngle, nodePos, nucleusPos, accentFor, travelDuration, routeKind,
    dedupeKey, groupNodes, maxVisibleFor, reducedMotionEnv,
    labelHalf, fitScale, separateAngles,
    RING_PERIOD_MS
  };

  /* ---------- DOM controller ---------------------------------------------- */

  var NS = 'http://www.w3.org/2000/svg';
  var DOT_MIN = 1500;
  var MAX_DOTS = 14;

  function el(tag, cls, attrs) {
    const node = document.createElementNS(NS, tag);
    if (cls) node.setAttribute('class', cls);
    if (attrs) for (const k in attrs) node.setAttribute(k, attrs[k]);
    return node;
  }

  function createController(opts) {
    opts = opts || {};
    const getAgents = opts.getAgents || (() => []);
    const getOrch = opts.getOrch || (() => ({}));
    const getRoles = opts.getRoles || defaultRoles;
    const onSelect = opts.onSelect || (() => {});
    const getSpeed = opts.getSpeed || (() => 1);
    const isStale = opts.isStale || (() => false);
    const motionAllowed = opts.motionAllowed || (() => !reducedMotionEnv());

    const state = {
      root: null, svg: null, linkLayer: null, dotLayer: null, fxLayer: null,
      nodeLayer: null, veil: null, overflowBtn: null,
      nodes: new Map(), // id -> {agent, btn, dot, label, ring, home, workPull, active, x, y}
      roles: new Map(), // hermes|jev|reviewer -> {btn, angle, x, y}
      nucleus: null, nucleusCore: null,
      seen: new Set(),
      dots: [],
      pairLanes: new Map(),
      raf: 0, lastT: 0, sceneT: 0,
      w: 0, h: 0, stale: false,
      selected: null, focused: null,
      ro: null,
      fitK: 1, fitCount: -1, fitWH: '', totalAgents: 0
    };

    function defaultRoles() {
      return [
        { id: 'hermes', label: 'Hermes', sub: 'dispatch' },
        { id: 'jev', label: 'JEV', sub: 'decisions' },
        { id: 'reviewer', label: 'Reviewer', sub: 'review' }
      ];
    }

    function mount(root) {
      // A full map re-render replaces the world: drop detached nodes and rebuild.
      state.nodes.clear();
      state.roles.clear();
      state.overflowBtn = null;
      state.nucleus = null;
      state.nucleusCore = null;
      state.root = root;
      root.classList.add('atomic');
      root.innerHTML =
        '<div class="atomic-stage" role="group" aria-label="Atomic fleet view: orchestrator nucleus with orbiting agents">' +
        '<svg class="atomic-svg" aria-hidden="true"></svg>' +
        '<div class="atomic-nodes"></div>' +
        '<div class="atomic-veil" hidden><span>Stale — showing last-known layout</span></div>' +
        '</div>';
      state.svg = root.querySelector('.atomic-svg');
      state.nodeLayer = root.querySelector('.atomic-nodes');
      state.veil = root.querySelector('.atomic-veil');
      state.linkLayer = el('g', 'atomic-links');
      state.dotLayer = el('g', 'atomic-dots');
      state.fxLayer = el('g', 'atomic-fx');
      const guides = el('g', 'atomic-guides');
      guides.appendChild(el('ellipse', 'atomic-guide g0'));
      guides.appendChild(el('ellipse', 'atomic-guide g1'));
      guides.appendChild(el('ellipse', 'atomic-guide g2'));
      guides.appendChild(el('path', 'atomic-arc'));
      state.svg.appendChild(guides);
      state.guides = guides;
      state.svg.appendChild(state.linkLayer);
      state.svg.appendChild(state.dotLayer);
      state.svg.appendChild(state.fxLayer);
      buildNucleus();
      buildRoles();
      measure();
      try {
        state.ro = new ResizeObserver(() => {
          measure();
          if (state.fitWH !== state.w + 'x' + state.h) fit();
          layout(true);
        });
        state.ro.observe(root);
      } catch {}
      state.lastT = performance.now();
      fit();
      loop(state.lastT);
    }

    function buildNucleus() {
      const wrap = document.createElement('div');
      wrap.className = 'atomic-nucleus';
      wrap.style.zIndex = 6; // nucleus stays readable above passing workers
      wrap.innerHTML =
        '<button type="button" class="atomic-core" data-atomic-select="orchestrator" aria-label="Orchestrator nucleus — open details">' +
        '<span class="atomic-core-glow" aria-hidden="true"></span>' +
        '<span class="atomic-core-id" data-atomic-orch-id>Orchestrator</span>' +
        '<span class="atomic-core-status" data-atomic-orch-status>idle</span>' +
        '</button>';
      wrap.querySelector('[data-atomic-select]').addEventListener('click', () => onSelect('orchestrator', 'orchestrator'));
      state.nodeLayer.appendChild(wrap);
      state.nucleus = wrap;
      state.nucleusCore = wrap.querySelector('.atomic-core');
    }

    function buildRoles() {
      const defs = getRoles();
      defs.forEach((role, i) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'atomic-role';
        btn.dataset.atomicRole = role.id;
        btn.dataset.atomicSelect = role.id;
        btn.setAttribute('aria-label', role.label + ' — open details');
        btn.style.zIndex = 5;
        btn.innerHTML = '<span class="atomic-role-id">' + escapeHtml(role.label) + '</span>' +
          '<span class="atomic-role-sub">' + escapeHtml(role.sub || '') + '</span>' +
          '<span class="atomic-role-anchor" aria-hidden="true"></span>';
        btn.addEventListener('click', () => onSelect('role', role.id));
        btn.addEventListener('focus', () => { state.focused = role.id; });
        btn.addEventListener('blur', () => { if (state.focused === role.id) state.focused = null; });
        state.nodeLayer.appendChild(btn);
        state.roles.set(role.id, { def: role, btn, home: (i / Math.max(1, defs.length)) * Math.PI * 2, x: 0, y: 0 });
      });
    }

    function escapeHtml(s) {
      return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }

    function measure() {
      if (!state.root) return;
      const rect = state.root.getBoundingClientRect();
      state.w = Math.max(200, rect.width || state.root.clientWidth || 560);
      state.h = Math.max(220, rect.height || state.root.clientHeight || 420);
      state.svg.setAttribute('viewBox', '0 0 ' + state.w + ' ' + state.h);
      state.svg.setAttribute('width', state.w);
      state.svg.setAttribute('height', state.h);
    }

    /* ----- fleet sync: refresh the existing scene, never reshuffle ---------- */
    // New agents join at their stable home sector; departed ones leave; order
    // is untouched so a status refresh never reshuffles the fleet.

    function sync() {
      const agents = getAgents();
      // Ring count follows total membership (not the visible slice) so orbit
      // assignment, guides and fit always agree, including behind +N idle.
      state.totalAgents = agents.length;
      const orch = getOrch() || {};
      const idEl = state.nucleus && state.nucleus.querySelector('[data-atomic-orch-id]');
      const stEl = state.nucleus && state.nucleus.querySelector('[data-atomic-orch-status]');
      if (idEl) idEl.textContent = orch.title || 'Orchestrator';
      if (stEl) {
        stEl.textContent = orch.stage || 'idle';
        stEl.dataset.tone = orch.tone || 'idle';
      }
      if (state.nucleusCore) {
        state.nucleusCore.classList.toggle('is-active', !!orch.active);
        state.nucleusCore.dataset.activity = orch.active ? 'working' : 'idle';
      }
      const rings = ringCountFor(agents.length);
      const maxVisible = maxVisibleFor(state.w, agents.length);
      const grouped = groupNodes(agents.map((a) => ({
        id: a.id, label: a.label || a.id, tone: a.tone || 'idle',
        active: !!a.active, working: !!a.working, pending: !!a.pending,
        state: a.state || 'idle', provider: a.provider || '',
        alert: !!a.alert
      })), maxVisible);
      const live = new Set(grouped.visible.map((a) => a.id));
      for (const [id, node] of state.nodes) {
        if (!live.has(id)) {
          if (node.btn && node.btn.parentNode) node.btn.parentNode.removeChild(node.btn);
          state.nodes.delete(id);
        }
      }
      for (const a of grouped.visible) {
        let node = state.nodes.get(a.id);
        if (!node) {
          node = {
            id: a.id, ring: orbitFor(a.id, rings), home: homePhase(a.id),
            workPull: 0, workTarget: 0, active: false, x: 0, y: 0, btn: null
          };
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'atomic-node';
          btn.dataset.atomicSelect = a.id;
          btn.innerHTML = '<span class="atomic-workring" aria-hidden="true"></span>' +
            '<span class="atomic-emblem" aria-hidden="true"><i></i></span>' +
            '<span class="atomic-name"></span>' +
            '<span class="atomic-flag" hidden></span>';
          btn.addEventListener('click', () => onSelect('agent', a.id));
          btn.addEventListener('focus', () => { state.focused = a.id; });
          btn.addEventListener('blur', () => { if (state.focused === a.id) state.focused = null; });
          node.btn = btn;
          state.nodeLayer.appendChild(btn);
          state.nodes.set(a.id, node);
        }
        node.agent = a;
        node.workTarget = a.working ? 1 : 0;
        node.active = a.active;
        const name = node.btn.querySelector('.atomic-name');
        if (name && name.textContent !== a.label) name.textContent = a.label;
        node.btn.dataset.tone = a.tone || 'idle';
        node.btn.dataset.state = a.state || 'idle';
        node.btn.classList.toggle('is-active', !!a.active);
        node.btn.classList.toggle('is-working', !!a.working);
        node.btn.classList.toggle('is-pending', !!a.pending);
        node.btn.classList.toggle('has-notice-alert', !!a.alert);
        node.btn.setAttribute('aria-label', a.label + ' — ' + (a.state || 'idle') + ', open details');
        const emblem = node.btn.querySelector('.atomic-emblem i');
        if (emblem && emblem.textContent !== String(a.label || a.id).charAt(0).toUpperCase()) {
          emblem.textContent = String(a.label || a.id).charAt(0).toUpperCase();
        }
        const flag = node.btn.querySelector('.atomic-flag');
        if (flag) {
          const txt = a.pending ? 'pending' : (a.working ? (a.state || 'working') : '');
          flag.hidden = !txt;
          if (txt && flag.textContent !== txt) flag.textContent = txt;
        }
      }
      renderOverflow(grouped.overflow);
      if (state.nodes.size !== state.fitCount) fit();
      layout(false);
    }

    // Fit the entire fleet — every orbit, node, label and the nucleus, plus
    // a small edge margin — into the canvas. Computed from orbit extents
    // (static for a given membership and size), so it never oscillates with
    // the revolution. Runs on entry, when membership changes, and on resize;
    // never on plain status refreshes, which preserves pan/zoom and positions.
    function fit() {
      const w = state.w;
      const h = state.h;
      const n = nucleusPos(w, h);
      const counts = ringCountFor(state.totalAgents || state.nodes.size);
      const M = 14;
      let maxHalf = 20;
      for (const [, node] of state.nodes) {
        maxHalf = Math.max(maxHalf, labelHalf((node.agent && node.agent.label) || node.id));
      }
      let ex = 70; // nucleus half-width
      let ey = 46; // nucleus half-height
      for (let r = 0; r < counts; r++) {
        const p = orbitParams(r, w, h);
        // Exact axis-aligned extents of the tilted ellipse, plus the node.
        const cos = Math.cos(p.tilt);
        const sin = Math.sin(p.tilt);
        ex = Math.max(ex, Math.sqrt((p.rx * cos) ** 2 + (p.ry * sin) ** 2) + maxHalf);
        ey = Math.max(ey, Math.sqrt((p.rx * sin) ** 2 + (p.ry * cos) ** 2) + 46);
      }
      state.fitK = Math.max(0.3, Math.min(1.12,
        w / (ex * 2 + M * 2),
        n.y / (ey + M),
        (h - n.y) / (ey + M)));
      state.fitCount = state.nodes.size;
      state.fitWH = w + 'x' + h;
    }

    // DOM element for a selection, so camera Focus centers atomic nodes.
    function elementFor(kind, id) {
      if (kind === 'agent' && state.nodes.has(id)) return state.nodes.get(id).btn || null;
      if ((kind === 'hermes' || kind === 'jev' || kind === 'reviewer') && state.roles.has(kind)) {
        const r = state.roles.get(kind);
        return (r && r.btn) || null;
      }
      if (kind === 'orchestrator') return state.nucleusCore;
      if (kind === 'idle-group') return state.overflowBtn;
      return null;
    }

    // B2b: an alerted agent folded behind "+N idle" (narrow panel) keeps no
    // individual node, so the overflow button itself carries the ring and
    // names the alerted ids. paintNoticeRings re-derives the ring live from
    // the stored ids when the alert set changes between syncs.
    function renderOverflow(overflow) {
      const list = Array.isArray(overflow) ? overflow : [];
      state.overflowIds = list.map((a) => a.id);
      const n = list.length;
      if (!n) {
        if (state.overflowBtn && state.overflowBtn.parentNode) {
          state.overflowBtn.parentNode.removeChild(state.overflowBtn);
          state.overflowBtn = null;
        }
        return;
      }
      if (!state.overflowBtn) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'atomic-overflow';
        btn.dataset.atomicSelect = '__idle';
        btn.addEventListener('click', () => onSelect('idle-group', '__idle', { ids: state.overflowIds || [] }));
        state.nodeLayer.appendChild(btn);
        state.overflowBtn = btn;
      }
      const alertIds = list.filter((a) => a && a.alert).map((a) => String(a.id));
      state.overflowBtn.dataset.overflowIds = list.map((a) => String(a.id)).join(' ');
      state.overflowBtn.classList.toggle('has-notice-alert', alertIds.length > 0);
      const label = n + ' idle agents grouped — activate to inspect';
      state.overflowBtn.textContent = '+' + n + ' idle';
      state.overflowBtn.title = alertIds.length
        ? label + ' — notice alert for ' + alertIds.join(', ')
        : label;
      state.overflowBtn.setAttribute('aria-label', alertIds.length
        ? label + ' — notice alert for ' + alertIds.join(', ')
        : label);
    }

    /* ----- layout: full 360 deg slow revolution ----------------------------- */
    // Every node circles its orbit continuously (angle advances with scene
    // time, slowest ring ≈140 s per revolution at 1x). The selected or
    // keyboard-focused node holds steady so inspection never chases it.

    function layout(snap) {
      const w = state.w;
      const h = state.h;
      const n = nucleusPos(w, h);
      const t = state.sceneT;
      const speed = getSpeed() || 1;
      if (state.nucleus) {
        state.nucleus.style.transform = 'translate(' + n.x.toFixed(1) + 'px,' + n.y.toFixed(1) + 'px)';
      }
      const guides = state.guides ? state.guides.children : [];
      const counts = ringCountFor(state.totalAgents || state.nodes.size);
      const scaledParams = (r) => {
        const p = orbitParams(r, w, h);
        return { rx: p.rx * state.fitK, ry: p.ry * state.fitK, tilt: p.tilt };
      };
      for (let r = 0; r < 3; r++) {
        const g = guides[r];
        if (!g) continue;
        const p = scaledParams(r);
        g.setAttribute('cx', n.x.toFixed(1));
        g.setAttribute('cy', n.y.toFixed(1));
        g.setAttribute('rx', p.rx.toFixed(1));
        g.setAttribute('ry', p.ry.toFixed(1));
        g.setAttribute('transform', 'rotate(' + (RING_TILT_DEG[r] || 0) + ' ' + n.x.toFixed(1) + ' ' + n.y.toFixed(1) + ')');
        g.style.display = r < counts ? '' : 'none';
      }
      const arc = guides[3];
      if (arc) {
        const p = scaledParams(counts - 1);
        arc.setAttribute('d', arcPath(n, p, RING_TILT_DEG[counts - 1] || 0));
        arc.style.display = '';
      }
      // Role satellites revolve slowly around the nucleus (full 360 deg).
      const roleR = Math.max(44, Math.min(w, h) * 0.13);
      const rolePeriod = 60000 / speed;
      let ri = 0;
      for (const [, role] of state.roles) {
        const steady = state.selected === role.def.id || state.focused === role.def.id;
        const ang = steady && role.x ? Math.atan2(role.y - n.y, role.x - n.x)
          : orbitAngle(role.home, t, rolePeriod, 1);
        role.x = n.x + Math.cos(ang) * roleR;
        role.y = n.y + Math.sin(ang) * roleR * 0.72;
        role.btn.style.transform = 'translate(' + role.x.toFixed(1) + 'px,' + role.y.toFixed(1) + 'px)';
        role.btn.classList.toggle('is-held', !!steady);
        ri++;
      }
      // Worker nodes: drift = continuous 360 deg revolution; working nodes
      // glide inward and ease back when done. Angles are staged per ring,
      // separated with label widths in mind, then placed — deterministic per
      // frame, so ordinary status updates never reshuffle the fleet.
      const staged = [];
      for (const [, node] of state.nodes) {
        const steady = state.selected === node.id || state.focused === node.id;
        const period = ringPeriodMs(node.ring) / speed;
        // A steady node holds its exact rendered angle; others revolve.
        let ang;
        if (steady) {
          if (node.frozenAngle != null) ang = node.frozenAngle;
          else if (node.angle != null) ang = node.frozenAngle = node.angle;
          else ang = node.frozenAngle = orbitAngle(node.home, t, period, 1);
        } else {
          ang = orbitAngle(node.home, t, period, 1);
          node.frozenAngle = null;
        }
        node.workPull += (node.workTarget - node.workPull) * (snap ? 1 : 0.06);
        if (Math.abs(node.workTarget - node.workPull) < 0.002) node.workPull = node.workTarget;
        node.stagedAngle = ang;
        node.stagedSteady = steady;
        staged.push(node);
      }
      const seps = new Map();
      for (let r = 0; r < 3; r++) {
        const onRing = staged.filter((nd) => nd.ring === r);
        if (onRing.length < 2) continue;
        const p = scaledParams(r);
        for (const [id, off] of separateAngles(onRing.map((nd) => ({
          id: nd.id,
          angle: nd.stagedAngle,
          half: labelHalf((nd.agent && nd.agent.label) || nd.id),
          steady: nd.stagedSteady
        })), Math.max(p.rx, p.ry))) seps.set(id, off);
      }
      for (const node of staged) {
        const p = scaledParams(node.ring);
        const ang = node.stagedAngle + (node.stagedSteady ? 0 : (seps.get(node.id) || 0));
        const pos = nodePos(p, ang, n.x, n.y, node.workPull);
        node.x = pos.x; node.y = pos.y; node.angle = node.stagedAngle;
        node.btn.style.transform = 'translate(' + pos.x.toFixed(1) + 'px,' + pos.y.toFixed(1) + 'px)';
        node.btn.style.zIndex = pos.y > n.y ? 3 : 1;
        // Labels sit outward from the nucleus and stay horizontal.
        node.btn.classList.toggle('is-above', pos.y < n.y - 24);
      }
      if (state.overflowBtn) {
        state.overflowBtn.style.transform = 'translate(' + (w - 64).toFixed(1) + 'px,' + (h - 40).toFixed(1) + 'px)';
      }
      drawLinks(n);
    }

    // Brighter foreground arc: front half of the outer orbit.
    function arcPath(n, p, tiltDeg) {
      const tilt = tiltDeg * Math.PI / 180;
      const pt = (a) => {
        const ex = Math.cos(a) * p.rx;
        const ey = Math.sin(a) * p.ry;
        return [n.x + ex * Math.cos(tilt) - ey * Math.sin(tilt), n.y + ex * Math.sin(tilt) + ey * Math.cos(tilt)];
      };
      const a0 = pt(0.15 * Math.PI);
      const a1 = pt(0.85 * Math.PI);
      return 'M ' + a0[0].toFixed(1) + ' ' + a0[1].toFixed(1) +
        ' A ' + p.rx.toFixed(1) + ' ' + p.ry.toFixed(1) + ' ' + tiltDeg + ' 0 1 ' +
        a1[0].toFixed(1) + ' ' + a1[1].toFixed(1);
    }

    // Faint links for known relationships; the active route brightens.
    function drawLinks(n) {
      while (state.linkLayer.firstChild) state.linkLayer.removeChild(state.linkLayer.firstChild);
      const activePairs = new Set(state.dots.map((d) => d.pairKey));
      const link = (x0, y0, x1, y1, on) => {
        const path = el('path', 'atomic-link' + (on ? ' is-live' : ''), {
          d: 'M ' + x0.toFixed(1) + ' ' + y0.toFixed(1) + ' Q ' +
            ((x0 + x1) / 2).toFixed(1) + ' ' + (Math.min(y0, y1) - 34).toFixed(1) + ' ' +
            x1.toFixed(1) + ' ' + y1.toFixed(1)
        });
        state.linkLayer.appendChild(path);
      };
      for (const [, role] of state.roles) {
        const key = 'nucleus:' + role.def.id;
        link(n.x, n.y, role.x, role.y, activePairs.has(key));
      }
      for (const [, node] of state.nodes) {
        const key = 'hermes:' + node.id;
        const hr = state.roles.get('hermes');
        const from = hr || { x: n.x, y: n.y };
        link(from.x, from.y, node.x, node.y, activePairs.has(key));
      }
    }

    /* ----- traffic: the complete send-and-return journey -------------------- */

    function anchorFor(id) {
      if (!id) return null;
      if (id === 'orchestrator' || id === 'nucleus') {
        const n = nucleusPos(state.w, state.h);
        return { x: n.x, y: n.y, node: null };
      }
      if (state.roles.has(id)) {
        const r = state.roles.get(id);
        return { x: r.x, y: r.y, node: r.btn };
      }
      if (state.nodes.has(id)) {
        const nd = state.nodes.get(id);
        return { x: nd.x, y: nd.y, node: nd.btn };
      }
      if (id === 'reviewer' || id === 'review-gate') {
        const r = state.roles.get('reviewer');
        if (r) return { x: r.x, y: r.y, node: r.btn };
      }
      const n = nucleusPos(state.w, state.h);
      return { x: n.x, y: n.y, node: null };
    }

    function brighten(elm, color, ms) {
      if (!elm || !elm.style) return;
      elm.style.setProperty('--atomic-flash', color);
      elm.classList.remove('is-flash');
      void elm.offsetWidth;
      elm.classList.add('is-flash');
      setTimeout(() => elm.classList.remove('is-flash'), ms || 320);
    }

    function ripple(x, y, color) {
      if (!state.fxLayer) return;
      const c = el('circle', 'atomic-ripple', { cx: x.toFixed(1), cy: y.toFixed(1), r: '6' });
      if (color) c.style.setProperty('--atomic-flash', color);
      state.fxLayer.appendChild(c);
      setTimeout(() => { if (c.parentNode) c.parentNode.removeChild(c); }, 700);
    }

    function statusTag(x, y, text, tone) {
      if (!state.nodeLayer || !text) return;
      const tag = document.createElement('span');
      tag.className = 'atomic-tag';
      tag.dataset.tone = tone || 'flow';
      tag.textContent = text;
      tag.style.transform = 'translate(' + x.toFixed(1) + 'px,' + (y - 34).toFixed(1) + 'px)';
      state.nodeLayer.appendChild(tag);
      setTimeout(() => { if (tag.parentNode) tag.parentNode.removeChild(tag); }, 2400);
    }

    // Launch one luminous dot from sender to recipient. The path is computed
    // against live node positions each frame so it lands on a moving node,
    // even mid-transit during a resize.
    function launch(h) {
      if (!h || !h.from || !h.to) return;
      if (state.stale || state.dots.length >= MAX_DOTS) return;
      const color = h.accent || accentFor(h.taskId);
      const kind = routeKind(h);
      const reduced = reducedMotionEnv() || !motionAllowed();
      const a = anchorFor(h.from);
      const b = anchorFor(h.to);
      const pairKey = h.from + ':' + h.to;
      const lane = (state.pairLanes.get(pairKey) || 0) + 1;
      state.pairLanes.set(pairKey, lane);
      setTimeout(() => {
        const cur = (state.pairLanes.get(pairKey) || 1) - 1;
        if (cur <= 0) state.pairLanes.delete(pairKey);
        else state.pairLanes.set(pairKey, cur);
      }, 2600);
      const bend = (lane % 2 === 0 ? -1 : 1) * (8 + 10 * Math.ceil(lane / 2));
      if (a && a.node) brighten(senderElm(h.from), color, 320);
      if (reduced) {
        if (b && b.node) brighten(b.node, color, 650);
        if (h.label) statusTag(b ? b.x : state.w / 2, b ? b.y : state.h / 2, h.label, toneFor(kind));
        if (h.pending) statusTag(b ? b.x : state.w / 2, (b ? b.y : state.h / 2) + 18, 'pending', 'amber');
        return;
      }
      const dot = {
        h, kind, color, pairKey, t0: performance.now(),
        dur: Math.max(300, travelDuration(300, getSpeed() || 1)),
        bend, elm: null, ghosts: []
      };
      const g = el('g', 'atomic-dot t-' + toneFor(kind));
      g.style.setProperty('--atomic-flash', color);
      for (let i = 0; i < 4; i++) {
        const gh = el('circle', 'atomic-ghost', { r: String(4.5 - i) });
        gh.style.opacity = String(0.35 - i * 0.08);
        g.appendChild(gh);
        dot.ghosts.push(gh);
      }
      const head = el('circle', 'atomic-head', { r: '3.4' });
      g.appendChild(head);
      if (h.label) {
        const tag = el('text', 'atomic-dot-label', {});
        tag.textContent = h.label;
        g.appendChild(tag);
        dot.tag = tag;
      }
      state.dotLayer.appendChild(g);
      dot.elm = g;
      state.dots.push(dot);
    }

    function senderElm(id) {
      if (state.nodes.has(id)) return state.nodes.get(id).btn;
      if (state.roles.has(id)) return state.roles.get(id).btn;
      return state.nucleusCore;
    }

    function toneFor(kind) {
      switch (kind) {
        case 'failure': return 'coral';
        case 'review': return 'mint';
        case 'return-hermes': return 'cyan';
        case 'escalation': return 'amber';
        case 'collab': return 'flow';
        case 'peer': return 'violet';
        default: return 'flow';
      }
    }

    function stepDots(now) {
      if (!state.dots.length) return;
      const keep = [];
      for (const dot of state.dots) {
        const a = anchorFor(dot.h.from);
        const b = anchorFor(dot.h.to);
        const p = Math.min(1, (now - dot.t0) / dot.dur);
        const e = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
        const mx = (a.x + b.x) / 2;
        const my = Math.min(a.y, b.y) - 44 + dot.bend;
        const x = (1 - e) * (1 - e) * a.x + 2 * (1 - e) * e * mx + e * e * b.x;
        const y = (1 - e) * (1 - e) * a.y + 2 * (1 - e) * e * my + e * e * b.y;
        const bx = (1 - Math.max(0, e - 0.09)) * (1 - Math.max(0, e - 0.09)) * a.x +
          2 * (1 - Math.max(0, e - 0.09)) * Math.max(0, e - 0.09) * mx +
          Math.max(0, e - 0.09) * Math.max(0, e - 0.09) * b.x;
        const by = (1 - Math.max(0, e - 0.09)) * (1 - Math.max(0, e - 0.09)) * a.y +
          2 * (1 - Math.max(0, e - 0.09)) * Math.max(0, e - 0.09) * my +
          Math.max(0, e - 0.09) * Math.max(0, e - 0.09) * b.y;
        const kids = dot.elm.childNodes;
        for (let i = 0; i < dot.ghosts.length; i++) {
          const f = Math.max(0, e - (i + 1) * 0.045);
          const gx = (1 - f) * (1 - f) * a.x + 2 * (1 - f) * f * mx + f * f * b.x;
          const gy = (1 - f) * (1 - f) * a.y + 2 * (1 - f) * f * my + f * f * b.y;
          dot.ghosts[i].setAttribute('cx', gx.toFixed(1));
          dot.ghosts[i].setAttribute('cy', gy.toFixed(1));
        }
        const head = kids[kids.length - (dot.tag ? 2 : 1)];
        if (head && head.setAttribute) { head.setAttribute('cx', x.toFixed(1)); head.setAttribute('cy', y.toFixed(1)); }
        if (dot.tag) { dot.tag.setAttribute('x', (x + 10).toFixed(1)); dot.tag.setAttribute('y', (y - 10).toFixed(1)); }
        if (p >= 1) {
          // Absorb into the receiver: one ripple, then settle.
          ripple(b.x, b.y, dot.color);
          if (b.node) brighten(b.node, dot.color, 650);
          if (dot.h.label) statusTag(b.x, b.y, dot.h.label, toneFor(dot.kind));
          if (dot.h.pending) statusTag(b.x, b.y + 18, 'pending', 'amber');
          if (dot.h.working && state.nodes.has(dot.h.to)) {
            const nd = state.nodes.get(dot.h.to);
            nd.workTarget = 1;
          }
          if (dot.elm.parentNode) dot.elm.parentNode.removeChild(dot.elm);
          setTimeout(() => {
            const cur = (state.pairLanes.get(dot.pairKey) || 1) - 1;
            if (cur <= 0) state.pairLanes.delete(dot.pairKey);
            else state.pairLanes.set(dot.pairKey, cur);
          }, 300);
        } else keep.push(dot);
      }
      state.dots = keep;
    }

    /* ----- main loop -------------------------------------------------------- */

    function loop(now) {
      state.raf = requestAnimationFrame(loop);
      const stale = !!isStale();
      if (stale !== state.stale) {
        state.stale = stale;
        if (state.veil) state.veil.hidden = !stale;
        if (state.root) state.root.classList.toggle('is-stale', stale);
      }
      const reduced = reducedMotionEnv() || !motionAllowed();
      const dt = Math.min(100, now - (state.lastT || now));
      state.lastT = now;
      // Stale, disconnected, or reduced-motion: retain the last-known layout
      // and stop live traffic; highlights still communicate handoffs.
      if (!state.stale && !reduced) state.sceneT += dt * (getSpeed() || 1);
      if (!state.stale) stepDots(now);
      layout(false);
    }

    function destroy() {
      cancelAnimationFrame(state.raf);
      if (state.ro) { try { state.ro.disconnect(); } catch {} }
      state.nodes.clear();
      state.roles.clear();
      state.dots = [];
      state.seen = new Set();
    }

    // Normalize exec-model / live-store effects into handoffs and launch dots.
    // Already-seen ids are skipped so refreshes and reconnects never replay.
    function ingest(list) {
      if (!Array.isArray(list) || state.stale) return;
      for (const raw of list) {
        const key = dedupeKey(raw);
        if (!key || state.seen.has(key)) continue;
        state.seen.add(key);
        if (state.seen.size > 1200) {
          const first = state.seen.values().next().value;
          state.seen.delete(first);
        }
        const h = normalize(raw);
        if (h) launch(h);
      }
    }

    function normalize(raw) {
      if (!raw) return null;
      const kind = String(raw.kind || raw.type || '');
      const taskId = raw.taskId || raw.task || '';
      const accent = accentFor(taskId);
      const label = raw.label || shortTask(taskId);
      if (kind === 'orchestrator-dispatch') {
        const to = raw.to === 'jev' ? 'jev' : 'hermes';
        return { from: 'orchestrator', to, kind: 'dispatch', taskId, label, accent };
      }
      if (kind === 'collab') {
        const from = raw.from === 'jev' ? 'jev' : 'hermes';
        return { from, to: from === 'jev' ? 'hermes' : 'jev', kind: 'collab', taskId, label, accent };
      }
      if (kind === 'assign' || kind === 'task.assigned') {
        const agent = raw.agent || raw.to;
        if (!agent) return null;
        return { from: 'hermes', to: agent, kind: 'dispatch', taskId, label, accent, working: true };
      }
      if (kind === 'return' || kind === 'task.completed' || kind === 'result' || kind === 'result.reported') {
        const agent = raw.agent || raw.from;
        if (!agent) return null;
        const to = raw.to || 'reviewer';
        return { from: agent, to, kind: 'return', taskId, label, accent };
      }
      if (kind === 'fail' || kind === 'task.failed') {
        const agent = raw.agent || raw.from;
        if (!agent) return null;
        return { from: agent, to: raw.to || 'reviewer', kind: 'failure', taskId, label: label || 'failed', accent };
      }
      if (kind === 'handoff' || kind === 'handoff.received') {
        const from = raw.fromAgent || raw.from;
        const to = raw.agent || raw.to;
        if (!from || !to) {
          // Assignment known but receipt/reply unknown: show only what is known.
          if (to) return { from: 'hermes', to, kind: 'dispatch', taskId, label, accent, pending: true };
          return null;
        }
        return { from, to, kind: 'handoff', taskId, label, accent };
      }
      if (kind === 'review' || kind === 'escalation' || kind === 'assignment.verified' || kind === 'jev.check.requested' || kind === 'orchestrator.decision') {
        return {
          from: raw.from || 'hermes', to: raw.to || (kind === 'review' ? 'reviewer' : 'jev'),
          kind: kind === 'review' ? 'review' : 'escalation', taskId, label, accent
        };
      }
      return null;
    }

    function shortTask(taskId) {
      const s = String(taskId || '');
      return s.length > 18 ? s.slice(0, 17) + '…' : (s || 'task');
    }

    function setSelected(id) {
      state.selected = id || null;
    }

    return { mount, sync, ingest, layout, fit, elementFor, setSelected, destroy, state };
  }

  api.createController = createController;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.ATOMIC_VIEW = api;
})(typeof window !== 'undefined' ? window : globalThis);

