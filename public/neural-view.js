/*
 * Neural Task Network (NTN) — living orchestration graph.
 *
 * An additional fleet view alongside cards/characters/atomic. The orchestrator
 * is a stable central neural core; Hermes, JEV and Reviewer occupy distinct
 * regions; execution agents are discovered dynamically (never hardcoded) and
 * reposition through a role-anchored force layout with task attraction,
 * repulsion, collision, damping and hysteresis.
 *
 * Every visual packet is tied to a real event + task id; a labelled demo mode
 * may inject synthetic traffic. Animation never drives task state.
 *
 * Pure helpers are testable in node:test. The DOM controller uses SVG for
 * edges/packets and DOM buttons for nodes (keyboard accessible, theme tokens
 * only, no hardcoded palette).
 *
 * Motion budget (visual only, scaled by speed):
 *   packet travel:   1800–3500 ms at 1x (÷ speed)
 *   arrival ripple:  400–700 ms
 *   node activation: 500–800 ms
 *   reposition:      2–5 s (spring convergence, not a tween)
 *   edge fade in:    600–1000 ms · fade out: 1500–3000 ms
 *   idle breathing:  4–6 s
 *
 * Browser code attaches to `window.NEURAL_VIEW`; `node:test` imports it directly.
 */
(function (root) {
  'use strict';

  /* ---------- pure helpers ----------------------------------------------- */

  function hashStr(value) {
    const s = String(value == null ? '' : value);
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return h >>> 0;
  }

  var ACCENTS = ['#45D9FF', '#A78BFA', '#42D6A4', '#FFB86B', '#FF7EB6', '#7EE081'];
  function accentFor(taskId) {
    if (taskId == null || taskId === '') return ACCENTS[0];
    return ACCENTS[hashStr('task:' + String(taskId)) % ACCENTS.length];
  }

  // Semantic colors: shape/labels carry meaning too; color never stands alone.
  // Returns a CSS var so both themes stay readable.
  var SEMANTIC = {
    dispatch: 'var(--cyan)', decision: 'var(--violet)', collab: 'var(--selection)',
    result: 'var(--warning)', review: 'var(--mint)', revision: 'var(--warning)',
    failure: 'var(--coral)', idle: 'var(--faint)', waiting: 'var(--warning)'
  };
  // Raw hex fallbacks for SVG strokes in headless probes (no CSS vars).
  var SEMANTIC_HEX = {
    dispatch: '#45D9FF', decision: '#A78BFA', collab: '#5AA9FF',
    result: '#F5BE62', review: '#42D6A4', revision: '#FF9E5E',
    failure: '#FF7185', idle: '#7E91B0', waiting: '#F5BE62'
  };
  function semanticColor(category, forSvg) {
    const key = String(category || 'idle');
    if (forSvg) return SEMANTIC_HEX[key] || SEMANTIC_HEX.idle;
    return SEMANTIC[key] || SEMANTIC.idle;
  }

  // Edge categories carried by the network.
  var EDGE_CATS = ['orchestration', 'dispatch', 'decision', 'execution', 'collaboration',
    'data', 'result', 'review', 'revision', 'dependency'];
  function edgeCategory(raw) {
    const kind = String((raw && (raw.kind || raw.type || raw.cat)) || '').toLowerCase();
    if (!kind) return 'orchestration';
    if (/(review|approv|valid)/.test(kind)) return /reject|revision|rework/.test(kind) ? 'revision' : 'review';
    if (/(revision|rework|reject)/.test(kind)) return 'revision';
    if (/(fail|error|critical)/.test(kind)) return 'revision';
    if (/(dispatch|assign)/.test(kind)) return 'dispatch';
    if (/(decision|jev|check)/.test(kind)) return 'decision';
    if (/(collab|peer|agent-)/.test(kind)) return 'collaboration';
    if (/(result|return|submit|handoff)/.test(kind)) return 'result';
    if (/(depend|waiting|block)/.test(kind)) return 'dependency';
    if (/(orchestrat)/.test(kind)) return 'orchestration';
    if (/(data|output|tool)/.test(kind)) return 'data';
    if (/(execut|run|work)/.test(kind)) return 'execution';
    return 'orchestration';
  }

  function categoryTone(cat) {
    switch (cat) {
      case 'dispatch': return 'dispatch';
      case 'decision': return 'decision';
      case 'collaboration': case 'data': case 'execution': return 'collab';
      case 'result': case 'dependency': return 'result';
      case 'review': return 'review';
      case 'revision': return 'revision';
      default: return 'idle';
    }
  }

  // Packet travel: cinematic 1.8–3.5 s at 1x, divided by speed.
  function packetDuration(lengthPx, speed) {
    const len = Number(lengthPx);
    const base = !Number.isFinite(len) || len <= 0 ? 2400
      : Math.round(Math.max(1800, Math.min(3500, 1800 + (len - 120) * 1.1)));
    const sp = Number(speed);
    return Math.round(base / (Number.isFinite(sp) && sp > 0 ? sp : 1));
  }

  // Role anchor regions (fractions of w×h): orchestrator stays central;
  // Hermes / JEV / Reviewer hold separate quadrants; agents default to a ring.
  function anchorFor(id, w, h, index, total) {
    const W = Math.max(1, Number(w) || 1);
    const H = Math.max(1, Number(h) || 1);
    if (id === 'orchestrator') return { x: W * 0.5, y: H * 0.48 };
    if (id === 'hermes') return { x: W * 0.20, y: H * 0.30 };
    if (id === 'jev') return { x: W * 0.80, y: H * 0.30 };
    if (id === 'reviewer') return { x: W * 0.80, y: H * 0.74 };
    const n = Math.max(1, Number(total) || 1);
    const i = Number(index) || 0;
    const ang = (i / n) * Math.PI * 2 - Math.PI / 2;
    const rx = W * 0.34;
    const ry = H * 0.36;
    return { x: W * 0.5 + Math.cos(ang) * rx, y: H * 0.52 + Math.sin(ang) * ry };
  }

  // One force-integration step. Mutates positions/velocities in place.
  // nodes: [{id,x,y,vx,vy,ax,ay,pull,charge,mass,pinned}]
  // links: [{a,b,weight}] — weight 0..1 task attraction.
  function graphStep(nodes, links, opts) {
    const o = opts || {};
    const kAnchor = o.kAnchor != null ? o.kAnchor : 0.012;
    const kLink = o.kLink != null ? o.kLink : 0.020;
    const repulse = o.repulse != null ? o.repulse : 2600;
    const minDist = o.minDist != null ? o.minDist : 74;
    const damp = o.damp != null ? o.damp : 0.86;
    const maxV = o.maxV != null ? o.maxV : 3.2;
    const list = Array.isArray(nodes) ? nodes : [];
    const byId = new Map(list.map((n) => [n.id, n]));
    for (const n of list) {
      if (n.pinned) { n.vx = 0; n.vy = 0; continue; }
      const pull = Math.max(0, Math.min(1, Number(n.pull) || 0));
      const k = kAnchor * (n.role ? 1.6 : (1 + pull * 1.4));
      n.vx = (n.vx || 0) + ((n.ax - n.x) * k);
      n.vy = (n.vy || 0) + ((n.ay - n.y) * k);
    }
    for (const l of (Array.isArray(links) ? links : [])) {
      const a = byId.get(l.a);
      const b = byId.get(l.b);
      if (!a || !b) continue;
      const wgt = Math.max(0, Math.min(1, Number(l.weight) || 0));
      if (wgt <= 0) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const fx = dx * kLink * wgt;
      const fy = dy * kLink * wgt;
      if (!a.pinned) { a.vx += fx / (a.mass || 1); a.vy += fy / (a.mass || 1); }
      if (!b.pinned) { b.vx -= fx / (b.mass || 1); b.vy -= fy / (b.mass || 1); }
    }
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        let dx = a.x - b.x;
        let dy = a.y - b.y;
        let d2 = dx * dx + dy * dy;
        if (d2 < 1) { dx = (hashStr(a.id) % 20) - 10; dy = (hashStr(b.id) % 20) - 10; d2 = dx * dx + dy * dy || 1; }
        const d = Math.sqrt(d2);
        const f = Math.min(2.4, repulse / Math.max(400, d2));
        const ux = dx / d;
        const uy = dy / d;
        if (!a.pinned) { a.vx += ux * f; a.vy += uy * f; }
        if (!b.pinned) { b.vx -= ux * f; b.vy -= uy * f; }
        if (d < minDist) {
          const push = (minDist - d) / 2 * 0.08;
          if (!a.pinned) { a.vx += ux * push * 8; a.vy += uy * push * 8; }
          if (!b.pinned) { b.vx -= ux * push * 8; b.vy -= uy * push * 8; }
        }
      }
    }
    for (const n of list) {
      if (n.pinned) continue;
      n.vx = (n.vx || 0) * damp;
      n.vy = (n.vy || 0) * damp;
      const sp = Math.hypot(n.vx, n.vy);
      if (sp > maxV) { n.vx = n.vx / sp * maxV; n.vy = n.vy / sp * maxV; }
      // Hysteresis: ignore sub-pixel jitter so idle nodes rest.
      if (Math.abs(n.vx) < 0.015) n.vx = 0;
      if (Math.abs(n.vy) < 0.015) n.vy = 0;
      n.x += n.vx;
      n.y += n.vy;
    }
    return list;
  }

  function dedupeKey(ev) {
    if (!ev) return '';
    if (ev.id) return String(ev.id);
    return [ev.type || ev.kind, ev.taskId, ev.agent, ev.from, ev.to, ev.at].map(String).join('|');
  }

  // Normalize a live/sim effect into a graph packet {from,to,cat,taskId,label}.
  function normalizeEvent(raw) {
    if (!raw) return null;
    const kind = String(raw.kind || raw.type || '');
    const taskId = raw.taskId || raw.task || '';
    const label = raw.label || shortTask(taskId);
    const accent = accentFor(taskId);
    if (kind === 'orchestrator-dispatch' || kind === 'orchestrator.dispatch') {
      const to = raw.to === 'jev' ? 'jev' : 'hermes';
      return { from: 'orchestrator', to, cat: to === 'jev' ? 'decision' : 'dispatch', taskId, label, accent };
    }
    if (kind === 'collab') {
      const from = raw.from === 'jev' ? 'jev' : 'hermes';
      return { from, to: from === 'jev' ? 'hermes' : 'jev', cat: 'decision', taskId, label, accent };
    }
    if (kind === 'assign' || kind === 'task.assigned') {
      const agent = raw.agent || raw.to;
      if (!agent) return null;
      return { from: 'hermes', to: agent, cat: 'dispatch', taskId, label, accent, working: true };
    }
    if (kind === 'handoff' || kind === 'handoff.received') {
      const from = raw.fromAgent || raw.from;
      const to = raw.agent || raw.to;
      if (from && to) return { from, to, cat: 'collaboration', taskId, label, accent };
      if (to) return { from: 'hermes', to, cat: 'dispatch', taskId, label, accent, pending: true };
      return null;
    }
    if (kind === 'return' || kind === 'task.completed' || kind === 'result' || kind === 'result.reported') {
      const agent = raw.agent || raw.from;
      if (!agent) return null;
      return { from: agent, to: raw.to || 'reviewer', cat: 'result', taskId, label, accent };
    }
    if (kind === 'review.approved' || kind === 'review') {
      return { from: raw.from || 'reviewer', to: raw.to || 'orchestrator', cat: 'review', taskId, label, accent };
    }
    if (kind === 'review.rejected' || kind === 'revision' || kind === 'revision.requested') {
      return { from: raw.from || 'reviewer', to: raw.to || raw.agent || 'hermes', cat: 'revision', taskId, label, accent };
    }
    if (kind === 'fail' || kind === 'task.failed' || kind === 'task.failed.') {
      const agent = raw.agent || raw.from;
      if (!agent) return null;
      return { from: agent, to: raw.to || 'reviewer', cat: 'revision', taskId, label: label || 'failed', accent };
    }
    if (kind === 'escalation' || kind === 'assignment.verified' || kind === 'jev.check.requested' || kind === 'orchestrator.decision' || kind === 'jev.check.completed') {
      return { from: raw.from || 'orchestrator', to: raw.to || 'jev', cat: 'decision', taskId, label, accent };
    }
    if (kind === 'output' || kind === 'tool' || kind === 'tool.started') return null;
    return null;
  }

  function shortTask(taskId) {
    const s = String(taskId || '');
    return s.length > 18 ? s.slice(0, 17) + '…' : (s || 'task');
  }

  // Telemetry row for the panel. Unknown values stay "unavailable", never invented.
  function telemetryFor(task) {
    if (!task) return null;
    const na = 'unavailable';
    return {
      id: task.id || na,
      name: task.label || task.id || na,
      source: task.from || task.source || na,
      dest: task.to || task.dest || na,
      agent: task.agent || na,
      stage: task.stage || task.state || na,
      status: task.status || task.state || na,
      inTokens: task.inTokens != null ? task.inTokens : na,
      outTokens: task.outTokens != null ? task.outTokens : na,
      totalTokens: task.totalTokens != null ? task.totalTokens : na,
      duration: task.duration != null ? task.duration : na,
      review: task.review || task.reviewStatus || na,
      revisions: task.revisions != null ? task.revisions : (task.attempt != null && task.attempt > 1 ? task.attempt - 1 : 0)
    };
  }

  var SPEEDS = [0.25, 0.5, 0.75, 1, 1.5, 2];
  function clampSpeed(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return 0.75;
    let best = SPEEDS[0];
    for (const s of SPEEDS) if (Math.abs(s - n) < Math.abs(best - n)) best = s;
    return best;
  }

  function filterGraph(state, mode, sel) {
    // mode: fleet | active | lifecycle. Returns {dim:Set(ids)} — dimmed, never removed.
    const dim = new Set();
    if (!state) return { dim };
    if (mode === 'fleet') return { dim };
    const activeTasks = new Set();
    for (const [tid, info] of (state.tasks || new Map())) {
      if (info && info.active) activeTasks.add(tid);
    }
    if (mode === 'active') {
      if (!activeTasks.size) return { dim };
      const keep = new Set(['orchestrator', 'hermes', 'jev', 'reviewer']);
      for (const tid of activeTasks) {
        const info = state.tasks.get(tid);
        for (const a of (info && info.agents) || []) keep.add(a);
      }
      for (const [id] of state.nodes) if (!keep.has(id)) dim.add(id);
      return { dim };
    }
    // lifecycle: one selected task keeps its whole journey; everything else dims.
    const tid = sel && sel.taskId;
    if (!tid || !state.tasks.has(tid)) return { dim };
    const info = state.tasks.get(tid);
    const keep = new Set(['orchestrator', 'hermes', 'jev', 'reviewer', ...((info && info.agents) || [])]);
    for (const [id] of state.nodes) if (!keep.has(id)) dim.add(id);
    return { dim };
  }

  var api = {
    hashStr, accentFor, semanticColor, SEMANTIC, SEMANTIC_HEX, edgeCategory, EDGE_CATS,
    categoryTone, packetDuration, anchorFor, graphStep, dedupeKey, normalizeEvent,
    shortTask, telemetryFor, SPEEDS, clampSpeed, filterGraph
  };

  /* ---------- DOM controller ------------------------------------------------ */

  var NS = 'http://www.w3.org/2000/svg';
  var MAX_PACKETS = 16;

  function el(tag, cls, attrs) {
    const node = document.createElementNS(NS, tag);
    if (cls) node.setAttribute('class', cls);
    if (attrs) for (const k in attrs) node.setAttribute(k, attrs[k]);
    return node;
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function reducedMotionEnv() {
    try {
      if (typeof document !== 'undefined' && document.body && document.body.classList.contains('motion-off')) return true;
      if (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches) return true;
    } catch {}
    return false;
  }

  function createController(opts) {
    opts = opts || {};
    const getAgents = opts.getAgents || (() => []);
    const getTasks = opts.getTasks || (() => []);
    const getOrch = opts.getOrch || (() => ({}));
    const onSelect = opts.onSelect || (() => {});
    const getSpeed = opts.getSpeed || (() => 0.75);
    const isStale = opts.isStale || (() => false);
    const motionAllowed = opts.motionAllowed || (() => !reducedMotionEnv());
    const demoGen = opts.demoGen || null; // () => synthetic event, demo mode only

    const state = {
      root: null, svg: null, edgeLayer: null, packetLayer: null, fxLayer: null,
      nodeLayer: null, veil: null, toolbar: null, tele: null, teleList: null,
      nodes: new Map(), // id -> {def, sim:{...}, btn, x,y, pinned, taskIds:Set}
      edges: new Map(), // key -> {a,b,cat,weight,target,elm}
      tasks: new Map(), // taskId -> {agents:Set, color, active, stage, label}
      seen: new Set(), packets: [],
      pairLanes: new Map(), raf: 0, lastT: 0,
      w: 0, h: 0, stale: false, demo: false,
      playing: true, speed: 0.75, mode: 'fleet', // fleet | active | lifecycle
      selected: null, selTask: null, showLabels: true,
      filterAgent: '', filterCat: '', activeOnly: false,
      view: { k: 1, x: 0, y: 0 },
      ro: null
    };

    function defaultRoles() {
      return [
        { id: 'hermes', label: 'Hermes', sub: 'dispatch' },
        { id: 'jev', label: 'JEV · Decision', sub: 'decisions' },
        { id: 'reviewer', label: 'Reviewer', sub: 'review' }
      ];
    }

    function mount(root) {
      state.nodes.clear(); state.edges.clear(); state.packets = [];
      state.root = root;
      root.classList.add('neural');
      root.innerHTML =
        '<div class="neural-stage" role="group" aria-label="Neural task network: live orchestration graph">' +
        '<svg class="neural-svg" aria-hidden="true"></svg>' +
        '<div class="neural-nodes"></div>' +
        '<div class="neural-toolbar" role="toolbar" aria-label="Network controls"></div>' +
        '<div class="neural-tele" hidden><div class="neural-tele-head"><b>Task telemetry</b>' +
        '<button type="button" class="neural-tele-close" aria-label="Close telemetry">×</button></div>' +
        '<div class="neural-tele-list" aria-live="polite"></div></div>' +
        '<div class="neural-veil" hidden><span>Stale — showing last-known layout</span></div>' +
        '</div>';
      state.svg = root.querySelector('.neural-svg');
      state.nodeLayer = root.querySelector('.neural-nodes');
      state.toolbar = root.querySelector('.neural-toolbar');
      state.tele = root.querySelector('.neural-tele');
      state.teleList = root.querySelector('.neural-tele-list');
      state.veil = root.querySelector('.neural-veil');
      state.edgeLayer = el('g', 'neural-edges');
      state.packetLayer = el('g', 'neural-packets');
      state.fxLayer = el('g', 'neural-fx');
      state.grid = el('g', 'neural-grid');
      state.svg.appendChild(state.grid);
      state.svg.appendChild(state.edgeLayer);
      state.svg.appendChild(state.packetLayer);
      state.svg.appendChild(state.fxLayer);
      buildToolbar();
      buildNodes();
      measure();
      try {
        state.ro = new ResizeObserver(() => { measure(); reanchor(); });
        state.ro.observe(root);
      } catch {}
      bindGestures();
      state.lastT = (typeof performance !== 'undefined' ? performance.now() : Date.now());
      state.speed = clampSpeed(getSpeed() || 0.75);
      loop(state.lastT);
    }

    function measure() {
      if (!state.root) return;
      const rect = state.root.getBoundingClientRect();
      state.w = Math.max(220, rect.width || state.root.clientWidth || 560);
      state.h = Math.max(240, rect.height || state.root.clientHeight || 420);
      state.svg.setAttribute('viewBox', '0 0 ' + state.w + ' ' + state.h);
      state.svg.setAttribute('width', state.w);
      state.svg.setAttribute('height', state.h);
      drawGrid();
    }

    function drawGrid() {
      if (!state.grid) return;
      while (state.grid.firstChild) state.grid.removeChild(state.grid.firstChild);
      const step = 34;
      for (let x = step / 2; x < state.w; x += step) {
        state.grid.appendChild(el('line', 'neural-grid-line', { x1: x, y1: 0, x2: x, y2: state.h }));
      }
      for (let y = step / 2; y < state.h; y += step) {
        state.grid.appendChild(el('line', 'neural-grid-line', { x1: 0, y1: y, x2: state.w, y2: y }));
      }
    }

    function buildNodes() {
      addNode('orchestrator', { label: 'agent2mind', sub: 'orchestrator', role: true, kind: 'orchestrator' });
      for (const r of defaultRoles()) addNode(r.id, { label: r.label, sub: r.sub, role: true, kind: r.id });
      syncAgents();
    }

    function addNode(id, def) {
      if (state.nodes.has(id)) return state.nodes.get(id);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'neural-node kind-' + (def.kind || 'agent');
      btn.dataset.neuralSelect = id;
      btn.innerHTML = '<span class="neural-ring" aria-hidden="true"></span>' +
        '<span class="neural-core" aria-hidden="true"><i></i></span>' +
        '<span class="neural-name"></span>' +
        '<span class="neural-flag" hidden></span>';
      btn.addEventListener('click', () => selectNode(id));
      btn.addEventListener('keydown', (ev) => {
        if (ev.key === 'p' || ev.key === 'P') { togglePin(id); ev.preventDefault(); }
      });
      enableDrag(btn, id);
      state.nodeLayer.appendChild(btn);
      const anchor = anchorFor(id, state.w || 560, state.h || 420, state.nodes.size, 8);
      const entry = {
        id, def, btn,
        x: anchor.x, y: anchor.y, vx: 0, vy: 0, ax: anchor.x, ay: anchor.y,
        pinned: false, workPull: 0, workTarget: 0, taskIds: new Set(), flash: 0
      };
      state.nodes.set(id, entry);
      paintNode(entry);
      return entry;
    }

    function syncAgents() {
      const agents = getAgents() || [];
      const live = new Set(['orchestrator', 'hermes', 'jev', 'reviewer']);
      agents.forEach((a, i) => {
        const id = a.id;
        live.add(id);
        let n = state.nodes.get(id);
        if (!n) {
          n = addNode(id, { label: a.label || id, sub: a.provider || 'agent', role: false, kind: 'agent' });
          // Enter near its anchor so it never teleports across the graph.
          const an = anchorFor(id, state.w, state.h, i, agents.length);
          n.x = an.x; n.y = an.y; n.ax = an.x; n.ay = an.y;
        }
        n.def.label = a.label || id;
        n.def.sub = a.state || 'idle';
        n.def.tone = a.tone || 'idle';
        n.def.provider = a.provider || '';
        n.def.model = a.model || '';
        n.workTarget = a.working ? 1 : 0;
        n.def.active = !!a.active;
        n.def.alert = !!a.alert;
        paintNode(n);
      });
      for (const [id, n] of state.nodes) {
        if (!live.has(id) && !n.def.role) {
          if (n.btn && n.btn.parentNode) n.btn.parentNode.removeChild(n.btn);
          state.nodes.delete(id);
        }
      }
      reanchor();
    }

    function reanchor() {
      const agents = [...state.nodes.values()].filter((n) => !n.def.role && n.id !== 'orchestrator');
      let i = 0;
      for (const [id, n] of state.nodes) {
        const an = n.def.role || id === 'orchestrator'
          ? anchorFor(id, state.w, state.h, 0, 1)
          : anchorFor(id, state.w, state.h, i++, Math.max(1, agents.length));
        // Task pull glides the anchor toward the active cluster, bounded so
        // attraction never yanks a node across the graph.
        const t = taskPull(n);
        n.ax = an.x + t.dx;
        n.ay = an.y + t.dy;
      }
    }

    function taskPull(n) {
      if (!n.taskIds.size) return { dx: 0, dy: 0 };
      let dx = 0;
      let dy = 0;
      for (const tid of n.taskIds) {
        const info = state.tasks.get(tid);
        if (!info || !info.active) continue;
        const c = clusterCenter(tid);
        dx += (c.x - n.ax) * 0.10;
        dy += (c.y - n.ay) * 0.10;
      }
      const m = Math.hypot(dx, dy);
      const cap = 90;
      if (m > cap) { dx = dx / m * cap; dy = dy / m * cap; }
      return { dx, dy };
    }

    function clusterCenter() {
      // Active clusters gather between Hermes and the fleet center.
      return { x: state.w * 0.38, y: state.h * 0.55 };
    }

    function paintNode(n) {
      const name = n.btn.querySelector('.neural-name');
      const flag = n.btn.querySelector('.neural-flag');
      const emblem = n.btn.querySelector('.neural-core i');
      if (name && name.textContent !== n.def.label) name.textContent = n.def.label;
      n.btn.dataset.tone = n.def.tone || 'idle';
      n.btn.dataset.state = n.def.sub || 'idle';
      n.btn.classList.toggle('has-notice-alert', !!n.def.alert);
      n.btn.classList.toggle('is-active', !!n.def.active);
      n.btn.classList.toggle('is-working', n.workTarget === 1);
      n.btn.classList.toggle('is-pinned', !!n.pinned);
      n.btn.classList.toggle('hide-label', !state.showLabels);
      if (emblem && emblem.textContent !== String(n.def.label || n.id).charAt(0).toUpperCase()) {
        emblem.textContent = String(n.def.label || n.id).charAt(0).toUpperCase();
      }
      if (flag) {
        const txt = n.pinned ? 'pinned' : (n.workTarget ? (n.def.sub || 'working') : '');
        flag.hidden = !txt;
        if (txt && flag.textContent !== txt) flag.textContent = txt;
      }
      const tip = n.def.role
        ? `${n.def.label} — ${n.def.sub || ''}`
        : `${n.def.label} — ${n.def.sub || 'idle'}${n.def.model ? ' · ' + n.def.model : ''}${n.def.provider ? ' · ' + n.def.provider : ''}`;
      n.btn.setAttribute('aria-label', tip + ' — open details. Press P to pin.');
      n.btn.title = n.def.model || n.def.provider
        ? `${n.def.label} · ${n.def.model || 'model unavailable'} · ${n.def.provider || 'provider unavailable'} · ${n.def.sub || 'idle'}`
        : `${n.def.label} · ${n.def.sub || 'idle'}`;
    }

    function selectNode(id) {
      state.selected = id || null;
      for (const [, n] of state.nodes) n.btn.classList.toggle('is-selected', n.id === id);
      const kind = id === 'orchestrator' ? 'orchestrator'
        : (id === 'hermes' || id === 'jev' || id === 'reviewer') ? 'role' : 'agent';
      try { onSelect(kind, id); } catch {}
      renderTelemetry();
    }

    function togglePin(id) {
      const n = state.nodes.get(id);
      if (!n) return;
      n.pinned = !n.pinned;
      paintNode(n);
    }

    /* ----- toolbar / telemetry ------------------------------------------ */

    function buildToolbar() {
      const t = state.toolbar;
      t.innerHTML =
        '<button type="button" data-nt="play" aria-pressed="true" title="Play or pause animation (space)">Pause</button>' +
        '<label title="Animation speed — visual playback only, never task execution">speed <select data-nt="speed" aria-label="Animation speed">' +
        SPEEDS.map((s) => `<option value="${s}">${s}×</option>`).join('') + '</select></label>' +
        '<label title="Visualization mode">mode <select data-nt="mode" aria-label="Visualization mode">' +
        '<option value="fleet">Fleet Network</option><option value="active">Active Task Network</option><option value="lifecycle">Task Lifecycle</option></select></label>' +
        '<button type="button" data-nt="fit" title="Fit graph to viewport (0)">Fit</button>' +
        '<button type="button" data-nt="reset" title="Reset layout and unpin nodes (1)">Reset</button>' +
        '<label title="Toggle labels"><input type="checkbox" data-nt="labels" checked /> labels</label>' +
        '<label title="Show active tasks only"><input type="checkbox" data-nt="activeOnly" /> active only</label>' +
        '<label title="Filter by communication type">type <select data-nt="cat" aria-label="Filter by communication type"><option value="">all</option>' +
        EDGE_CATS.map((c) => `<option value="${c}">${c}</option>`).join('') + '</select></label>' +
        '<button type="button" data-nt="demo" aria-pressed="false" title="Labeled demonstration mode with synthetic traffic">Demo</button>' +
        '<button type="button" data-nt="telemetry" title="Toggle task telemetry (T)">Telemetry</button>';
      const speed = t.querySelector('[data-nt="speed"]');
      speed.value = String(state.speed);
      speed.addEventListener('change', () => {
        state.speed = clampSpeed(speed.value);
        try { localStorage.setItem('a2m-neural-speed', String(state.speed)); } catch {}
      });
      try {
        const saved = localStorage.getItem('a2m-neural-speed');
        if (saved) { state.speed = clampSpeed(saved); speed.value = String(state.speed); }
      } catch {}
      t.querySelector('[data-nt="play"]').addEventListener('click', (ev) => {
        state.playing = !state.playing;
        ev.currentTarget.textContent = state.playing ? 'Pause' : 'Play';
        ev.currentTarget.setAttribute('aria-pressed', String(state.playing));
      });
      t.querySelector('[data-nt="mode"]').addEventListener('change', (ev) => {
        state.mode = ev.target.value;
        renderTelemetry();
      });
      t.querySelector('[data-nt="fit"]').addEventListener('click', () => fit());
      t.querySelector('[data-nt="reset"]').addEventListener('click', () => {
        for (const [, n] of state.nodes) { n.pinned = false; paintNode(n); }
        reanchor();
        fit();
      });
      t.querySelector('[data-nt="labels"]').addEventListener('change', (ev) => {
        state.showLabels = !!ev.target.checked;
        for (const [, n] of state.nodes) paintNode(n);
      });
      t.querySelector('[data-nt="activeOnly"]').addEventListener('change', (ev) => {
        state.activeOnly = !!ev.target.checked;
        renderTelemetry();
      });
      t.querySelector('[data-nt="cat"]').addEventListener('change', (ev) => {
        state.filterCat = ev.target.value;
      });
      t.querySelector('[data-nt="demo"]').addEventListener('click', (ev) => {
        state.demo = !state.demo;
        ev.currentTarget.setAttribute('aria-pressed', String(state.demo));
        ev.currentTarget.classList.toggle('is-on', state.demo);
      });
      t.querySelector('[data-nt="telemetry"]').addEventListener('click', () => {
        state.tele.hidden = !state.tele.hidden;
        if (!state.tele.hidden) renderTelemetry();
      });
      state.tele.querySelector('.neural-tele-close').addEventListener('click', () => {
        state.tele.hidden = true;
      });
      state.teleList.addEventListener('click', (ev) => {
        const row = ev.target.closest('[data-task]');
        if (!row) return;
        state.selTask = state.selTask === row.dataset.task ? null : row.dataset.task;
        if (state.mode !== 'lifecycle' && state.selTask) {
          state.mode = 'lifecycle';
          t.querySelector('[data-nt="mode"]').value = 'lifecycle';
        }
        renderTelemetry();
      });
    }

    function renderTelemetry() {
      if (state.tele.hidden) return;
      const tasks = getTasks() || [];
      const list = tasks.filter((tk) => !state.activeOnly || !/completed|cancelled|failed/i.test(String(tk.state || '')));
      state.teleList.innerHTML = list.length ? list.slice(0, 24).map((tk) => {
        const r = telemetryFor({
          id: tk.id, label: tk.label, agent: tk.agent, stage: tk.state, state: tk.state,
          source: tk.from, dest: tk.to
        });
        const sel = state.selTask === tk.id ? ' is-sel' : '';
        return `<button type="button" class="neural-tele-row${sel}" data-task="${esc(r.id)}" title="Task ${esc(r.id)} — status: ${esc(String(r.status))}. Input tokens: ${esc(String(r.inTokens))}. Output tokens: ${esc(String(r.outTokens))}. Duration: ${esc(String(r.duration))}. Review: ${esc(String(r.review))}. Revisions: ${esc(String(r.revisions))}. Select to highlight its network.">` +
          `<b>${esc(String(r.name))}</b><span>${esc(String(r.agent))} · ${esc(String(r.stage))} · review ${esc(String(r.review))}</span></button>`;
      }).join('') : '<span class="neural-tele-empty">No tasks — unknown values show as unavailable.</span>';
    }

    /* ----- edges & packets ------------------------------------------------ */

    function edgeKey(a, b, cat) {
      return a + '→' + b + ':' + cat;
    }

    function ensureEdge(a, b, cat, weight) {
      if (!state.nodes.has(a)) addNode(a, { label: a, sub: 'agent', role: false, kind: 'agent' });
      if (!state.nodes.has(b)) addNode(b, { label: b, sub: 'agent', role: false, kind: 'agent' });
      const key = edgeKey(a, b, cat);
      let e = state.edges.get(key);
      if (!e) {
        e = { a, b, cat, weight: 0, target: 0, elm: null, born: Date.now() };
        state.edges.set(key, e);
      }
      e.target = Math.max(e.target, Math.max(0.15, Math.min(1, Number(weight) || 0.6)));
      return e;
    }

    // Permanent faint pathways for known relationships; task edges brighten.
    function baseEdges() {
      ensureEdge('orchestrator', 'hermes', 'orchestration', 0.12);
      ensureEdge('orchestrator', 'jev', 'decision', 0.10);
      ensureEdge('hermes', 'jev', 'decision', 0.08);
      for (const [id] of state.nodes) {
        if (id === 'orchestrator' || id === 'hermes' || id === 'jev' || id === 'reviewer') continue;
        ensureEdge('hermes', id, 'dispatch', 0.06);
        ensureEdge(id, 'reviewer', 'result', 0.05);
      }
      ensureEdge('reviewer', 'orchestrator', 'review', 0.10);
    }

    function noteTask(packet) {
      if (!packet.taskId) return;
      let info = state.tasks.get(packet.taskId);
      if (!info) {
        info = { agents: new Set(), color: packet.accent || accentFor(packet.taskId), active: true, stage: packet.cat, label: packet.label };
        state.tasks.set(packet.taskId, info);
      }
      info.active = !/completed|failed|cancelled/.test(String(packet.cat)) || info.active;
      info.stage = packet.cat;
      if (state.nodes.has(packet.from) && !state.nodes.get(packet.from).def.role) info.agents.add(packet.from);
      if (state.nodes.has(packet.to) && !state.nodes.get(packet.to).def.role) info.agents.add(packet.to);
      const f = state.nodes.get(packet.from);
      const tt = state.nodes.get(packet.to);
      if (f) f.taskIds.add(packet.taskId);
      if (tt) tt.taskIds.add(packet.taskId);
      if (packet.cat === 'review' && /orchestrator/.test(packet.to)) info.active = false;
      if (info.agents.size > 1) {
        const arr = [...info.agents];
        for (let i = 0; i < arr.length; i++) {
          for (let j = i + 1; j < arr.length; j++) {
            ensureEdge(arr[i], arr[j], 'collaboration', 0.5);
          }
        }
      }
      if (packet.cat === 'result') {
        ensureEdge(packet.from, packet.to, 'result', 0.7);
        ensureEdge(packet.to, packet.from, 'revision', 0.3);
      } else if (packet.cat === 'revision') {
        ensureEdge(packet.from, packet.to, 'revision', 0.7);
      } else if (packet.cat === 'decision') {
        ensureEdge(packet.from, packet.to, 'decision', 0.55);
      } else if (packet.cat === 'dispatch') {
        ensureEdge(packet.from, packet.to, 'dispatch', 0.65);
      }
      reanchor();
    }

    function completeTask(taskId) {
      const info = state.tasks.get(taskId);
      if (!info) return;
      info.active = false;
      for (const [, e] of state.edges) {
        if (e.target > 0.14 && (e.a === taskId || e.b === taskId)) e.target = 0.14;
      }
      // Gradually release task attraction; nodes drift home via anchors.
      setTimeout(() => {
        for (const [, n] of state.nodes) n.taskIds.delete(taskId);
        reanchor();
      }, 2500);
    }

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
        const p = normalizeEvent(raw);
        if (p) {
          noteTask(p);
          launch(p);
          if (p.cat === 'review') completeTask(p.taskId);
        }
      }
    }

    function demoTick() {
      if (!state.demo || !state.playing || state.stale || typeof demoGen !== 'function') return;
      if (state.packets.length >= 4) return;
      if (Math.random() > 0.02) return;
      try {
        const raw = demoGen();
        const p = raw && raw.from ? raw : normalizeEvent(raw);
        if (p && p.from && p.to) { noteTask(p); launch({ ...p, demo: true }); }
      } catch {}
    }

    function pos(id) {
      const n = state.nodes.get(id);
      if (n) return { x: n.x, y: n.y, node: n.btn };
      return { x: state.w / 2, y: state.h / 2, node: null };
    }

    function brighten(elm, color, ms) {
      if (!elm || !elm.style) return;
      elm.style.setProperty('--neural-flash', color);
      elm.classList.remove('is-flash');
      void elm.offsetWidth;
      elm.classList.add('is-flash');
      setTimeout(() => elm.classList.remove('is-flash'), ms || 500);
    }

    function ripple(x, y, color) {
      if (!state.fxLayer) return;
      const c = el('circle', 'neural-ripple', { cx: x.toFixed(1), cy: y.toFixed(1), r: '6' });
      if (color) c.style.setProperty('--neural-flash', color);
      state.fxLayer.appendChild(c);
      setTimeout(() => { if (c.parentNode) c.parentNode.removeChild(c); }, 700);
    }

    function launch(p) {
      if (!p || !p.from || !p.to) return;
      if (state.stale || state.packets.length >= MAX_PACKETS) return;
      const color = p.accent || accentFor(p.taskId);
      const reduced = reducedMotionEnv() || !motionAllowed() || !state.playing;
      const a = pos(p.from);
      const b = pos(p.to);
      const pairKey = p.from + ':' + p.to;
      const lane = (state.pairLanes.get(pairKey) || 0) + 1;
      state.pairLanes.set(pairKey, lane);
      setTimeout(() => {
        const cur = (state.pairLanes.get(pairKey) || 1) - 1;
        if (cur <= 0) state.pairLanes.delete(pairKey);
        else state.pairLanes.set(pairKey, cur);
      }, 2600);
      const bend = (lane % 2 === 0 ? -1 : 1) * (14 + 12 * Math.ceil(lane / 2));
      const snd = state.nodes.get(p.from);
      if (snd) { snd.flash = 1; if (a.node) brighten(a.node, color, 500); }
      if (reduced) {
        if (b.node) brighten(b.node, color, 650);
        const dst = state.nodes.get(p.to);
        if (dst) dst.flash = 1;
        return;
      }
      const g = el('g', 'neural-packet tone-' + categoryTone(p.cat));
      g.style.setProperty('--neural-flash', color);
      const trail = [];
      for (let i = 0; i < 5; i++) {
        const t = el('circle', 'neural-trail', { r: String(4 - i * 0.6) });
        t.style.opacity = String(0.4 - i * 0.07);
        g.appendChild(t);
        trail.push(t);
      }
      const halo = el('circle', 'neural-halo', { r: '7' });
      g.appendChild(halo);
      const head = el('circle', 'neural-head', { r: '3.2' });
      g.appendChild(head);
      if (p.label) {
        const tag = el('text', 'neural-packet-label', {});
        tag.textContent = p.label;
        g.appendChild(tag);
        p._tag = tag;
      }
      state.packetLayer.appendChild(g);
      const dist = Math.hypot(b.x - a.x, b.y - a.y);
      state.packets.push({
        p, color, bend, elm: g, trail, head, halo,
        t0: (typeof performance !== 'undefined' ? performance.now() : Date.now()),
        dur: Math.max(500, packetDuration(dist, state.speed))
      });
    }

    function curve(a, b, bend) {
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2 - 30 + bend * 0.4;
      // Slight perpendicular offset per lane so opposite directions separate.
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const m = Math.hypot(dx, dy) || 1;
      const ox = -dy / m * bend * 0.35;
      const oy = dx / m * bend * 0.35;
      return { mx: mx + ox, my: my + oy };
    }

    function qpoint(a, m, b, t) {
      const u = 1 - t;
      return {
        x: u * u * a.x + 2 * u * t * m.x + t * t * b.x,
        y: u * u * a.y + 2 * u * t * m.y + t * t * b.y
      };
    }

    function stepPackets(now) {
      if (!state.packets.length) return;
      const keep = [];
      for (const d of state.packets) {
        const a = pos(d.p.from);
        const b = pos(d.p.to);
        const rawP = Math.min(1, (now - d.t0) / d.dur);
        // Smooth accel/decel so the impulse reads as a projectile, not a dash.
        const e = rawP < 0.5 ? 4 * rawP * rawP * rawP : 1 - Math.pow(-2 * rawP + 2, 3) / 2;
        const m = curve(a, b, d.bend);
        const pt = qpoint(a, m, b, e);
        // Light pulse along the edge while the packet travels.
        const edge = state.edges.get(edgeKey(d.p.from, d.p.to, d.p.cat));
        if (edge) edge.weight = Math.max(edge.weight, 0.9);
        for (let i = 0; i < d.trail.length; i++) {
          const f = Math.max(0, e - (i + 1) * 0.05);
          const g = qpoint(a, m, b, f);
          d.trail[i].setAttribute('cx', g.x.toFixed(1));
          d.trail[i].setAttribute('cy', g.y.toFixed(1));
        }
        d.head.setAttribute('cx', pt.x.toFixed(1));
        d.head.setAttribute('cy', pt.y.toFixed(1));
        d.halo.setAttribute('cx', pt.x.toFixed(1));
        d.halo.setAttribute('cy', pt.y.toFixed(1));
        if (d.p._tag) { d.p._tag.setAttribute('x', (pt.x + 10).toFixed(1)); d.p._tag.setAttribute('y', (pt.y - 10).toFixed(1)); }
        if (rawP >= 1) {
          ripple(b.x, b.y, d.color);
          if (b.node) brighten(b.node, d.color, 650);
          const dst = state.nodes.get(d.p.to);
          if (dst) { dst.flash = 1; dst.workTarget = dst.workTarget; }
          if (d.elm.parentNode) d.elm.parentNode.removeChild(d.elm);
          setTimeout(() => {
            const cur = (state.pairLanes.get(d.p.from + ':' + d.p.to) || 1) - 1;
            if (cur <= 0) state.pairLanes.delete(d.p.from + ':' + d.p.to);
            else state.pairLanes.set(d.p.from + ':' + d.p.to, cur);
          }, 300);
        } else keep.push(d);
      }
      state.packets = keep;
    }

    function drawEdges() {
      while (state.edgeLayer.firstChild) state.edgeLayer.removeChild(state.edgeLayer.firstChild);
      const { dim } = filterGraph(state, state.mode, state.selTask ? { taskId: state.selTask } : null);
      const livePairs = new Set(state.packets.map((d) => d.p.from + ':' + d.p.to));
      for (const [, e] of state.edges) {
        if (state.filterCat && e.cat !== state.filterCat) continue;
        const a = state.nodes.get(e.a);
        const b = state.nodes.get(e.b);
        if (!a || !b) continue;
        if (state.activeOnly && e.target < 0.3 && !livePairs.has(e.a + ':' + e.b)) continue;
        const m = curve(a, b, 10);
        const path = el('path', 'neural-edge cat-' + e.cat + (e.weight > 0.35 || livePairs.has(e.a + ':' + e.b) ? ' is-live' : ''), {
          d: 'M ' + a.x.toFixed(1) + ' ' + a.y.toFixed(1) + ' Q ' + m.mx.toFixed(1) + ' ' + m.my.toFixed(1) + ' ' + b.x.toFixed(1) + ' ' + b.y.toFixed(1)
        });
        path.style.setProperty('--neural-flash', semanticColor(categoryTone(e.cat)));
        if (dim.has(e.a) || dim.has(e.b)) path.classList.add('is-dim');
        state.edgeLayer.appendChild(path);
        e.elm = path;
      }
      for (const [, n] of state.nodes) {
        n.btn.classList.toggle('is-dim', dim.has(n.id));
      }
    }

    /* ----- gestures: drag+pin, wheel zoom, background pan ------------------ */

    function enableDrag(btn, id) {
      let dragging = false;
      let sx = 0;
      let sy = 0;
      btn.addEventListener('pointerdown', (ev) => {
        dragging = true; sx = ev.clientX; sy = ev.clientY;
        try { btn.setPointerCapture(ev.pointerId); } catch {}
      });
      btn.addEventListener('pointermove', (ev) => {
        if (!dragging) return;
        const n = state.nodes.get(id);
        if (!n) return;
        const dx = (ev.clientX - sx) / state.view.k;
        const dy = (ev.clientY - sy) / state.view.k;
        if (Math.hypot(dx, dy) < 2) return;
        n.x += dx; n.y += dy; n.ax = n.x; n.ay = n.y;
        sx = ev.clientX; sy = ev.clientY;
      });
      const up = () => {
        if (!dragging) return;
        dragging = false;
        const n = state.nodes.get(id);
        if (n && Math.hypot(n.x - n.ax, n.y - n.ay) > 4) { n.pinned = true; paintNode(n); }
      };
      btn.addEventListener('pointerup', up);
      btn.addEventListener('pointercancel', () => { dragging = false; });
      btn.addEventListener('dblclick', () => togglePin(id));
    }

    function bindGestures() {
      const stage = state.root.querySelector('.neural-stage');
      stage.addEventListener('wheel', (ev) => {
        ev.preventDefault();
        const f = ev.deltaY < 0 ? 1.08 : 0.93;
        state.view.k = Math.max(0.5, Math.min(2.2, state.view.k * f));
        applyView();
      }, { passive: false });
      let pan = null;
      stage.addEventListener('pointerdown', (ev) => {
        if (ev.target !== state.svg && ev.target !== stage) return;
        pan = { x: ev.clientX, y: ev.clientY, vx: state.view.x, vy: state.view.y };
      });
      window.addEventListener('pointermove', (ev) => {
        if (!pan) return;
        state.view.x = pan.vx + (ev.clientX - pan.x);
        state.view.y = pan.vy + (ev.clientY - pan.y);
        applyView();
      });
      window.addEventListener('pointerup', () => { pan = null; });
      state.root.addEventListener('keydown', (ev) => {
        if (ev.key === ' ') { state.playing = !state.playing; ev.preventDefault(); }
        else if (ev.key === '0') fit();
        else if (ev.key === '1') {
          for (const [, n] of state.nodes) { n.pinned = false; paintNode(n); }
          reanchor(); fit();
        }
        else if (ev.key.toLowerCase() === 't') { state.tele.hidden = !state.tele.hidden; renderTelemetry(); }
      });
    }

    function applyView() {
      state.svg.style.transform = `translate(${state.view.x}px,${state.view.y}px) scale(${state.view.k})`;
      state.svg.style.transformOrigin = 'center center';
      state.nodeLayer.style.transform = `translate(${state.view.x}px,${state.view.y}px) scale(${state.view.k})`;
      state.nodeLayer.style.transformOrigin = 'center center';
    }

    function fit() {
      state.view = { k: 1, x: 0, y: 0 };
      applyView();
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
      const orch = getOrch() || {};
      const orchNode = state.nodes.get('orchestrator');
      if (orchNode) {
        orchNode.def.sub = orch.stage || 'idle';
        orchNode.workTarget = orch.active ? 1 : 0;
        paintNode(orchNode);
      }
      if (!state.stale && state.playing && !reduced) {
        // Ease workload pull toward live activity (breathing responds to load).
        for (const [, n] of state.nodes) {
          n.workPull += (n.workTarget - n.workPull) * 0.05;
          if (Math.abs(n.workTarget - n.workPull) < 0.003) n.workPull = n.workTarget;
          if (n.flash > 0) n.flash = Math.max(0, n.flash - 0.04);
        }
        const sim = [...state.nodes.values()].map((n) => ({
          id: n.id, x: n.x, y: n.y, vx: n.vx || 0, vy: n.vy || 0,
          ax: n.ax, ay: n.ay, pull: n.workPull, role: !!n.def.role, mass: n.def.role ? 2.2 : 1, pinned: n.pinned
        }));
        const links = [...state.edges.values()].map((e) => ({ a: e.a, b: e.b, weight: e.weight }));
        graphStep(sim, links, {});
        for (const s of sim) {
          const n = state.nodes.get(s.id);
          if (!n) continue;
          n.x = Math.max(30, Math.min(state.w - 30, s.x));
          n.y = Math.max(30, Math.min(state.h - 30, s.y));
          n.vx = s.vx; n.vy = s.vy;
          n.btn.style.transform = 'translate(' + n.x.toFixed(1) + 'px,' + n.y.toFixed(1) + 'px)';
        }
        // Edge weights relax toward their targets (fade in/out per spec).
        for (const [, e] of state.edges) {
          const goal = e.target;
          e.weight += (goal - e.weight) * (goal > e.weight ? 0.06 : 0.015);
          if (Math.abs(goal - e.weight) < 0.004) e.weight = goal;
        }
        stepPackets(now);
        drawEdges();
        demoTick();
      } else if (!state.stale) {
        stepPackets(now);
        drawEdges();
      }
      state.speed = clampSpeed(getSpeed() || state.speed || 0.75);
    }

    function sync() {
      syncAgents();
      baseEdges();
      const orch = getOrch() || {};
      const orchNode = state.nodes.get('orchestrator');
      if (orchNode) {
        orchNode.def.label = orch.title || 'agent2mind';
        orchNode.def.sub = orch.stage || 'idle';
        paintNode(orchNode);
      }
      renderTelemetry();
    }

    function destroy() {
      cancelAnimationFrame(state.raf);
      if (state.ro) { try { state.ro.disconnect(); } catch {} }
      state.nodes.clear(); state.edges.clear(); state.packets = [];
      state.seen = new Set();
    }

    function setSelected(id) {
      state.selected = id || null;
      for (const [, n] of state.nodes) n.btn.classList.toggle('is-selected', n.id === id);
    }

    // Operator notices (B2): refresh the cached alert flags without a full
    // sync, so a live ring cannot be cleared by the next paintNode (pin,
    // labels, drag). Reads the same agent ids paintNoticeRings toggles.
    function syncAlerts(alerts) {
      const has = (id) => {
        if (alerts instanceof Set) return alerts.has(id);
        if (Array.isArray(alerts)) return alerts.indexOf(id) !== -1;
        return false;
      };
      for (const [id, n] of state.nodes) {
        // B5: role nodes (hermes, jev, reviewer) are marked by the dashboard
        // too — keep their cached def in agreement so a repaint keeps the ring.
        if (!n || !n.def || id === 'orchestrator') continue;
        const on = has(id);
        if (!!n.def.alert !== on || n.btn.classList.contains('has-notice-alert') !== on) {
          n.def.alert = on;
          paintNode(n);
        }
      }
    }

    return { mount, sync, ingest, destroy, setSelected, syncAlerts, state, fit };
  }

  api.createController = createController;
  api.reducedMotionEnv = reducedMotionEnv;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NEURAL_VIEW = api;
})(typeof window !== 'undefined' ? window : globalThis);
