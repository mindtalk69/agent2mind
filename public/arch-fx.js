/*
 * Architecture effects layer: state-driven, never decorative on its own.
 *
 * Everything here is a *reader* of the map the app already painted from the
 * live store. It observes #arch-world and turns real DOM changes into visual
 * feedback:
 *
 *   - a value that changed in place        -> a short highlight on that value
 *   - an agent whose execution state moved -> a ring on its panel + a ripple
 *   - a packet arriving / a task settling  -> a ripple at the recipient
 *   - how many agents are really working   -> the pace of the ambient field
 *   - a stale or disconnected source       -> the field freezes and greys out
 *
 * It never writes text, never changes a state attribute and never touches the
 * live store, so it cannot show a value the backend did not report. With
 * motion off, reduced motion, a hidden tab or a paused map it does nothing
 * but add the static highlight class.
 *
 * Pure helpers are testable in node:test; the browser attaches `ARCH_FX`.
 */
(function (root) {
  'use strict';

  const FLASH_MS = 900;
  const FLASH_GAP_MS = 400;
  const MAX_RIPPLES = 14;
  const FRAME_MS = 1000 / 30;

  // A streaming output line ticks quietly; it is not a state change.
  const TICK_SELECTOR = '.exec-out';
  // Values compared between one settled paint and the next.
  const RENDER_PARTS = ['.agent-top .state-chip', '.agent-task', '.agent-model', '.agent-active-count', '.exec-badge'];
  const RENDER_SHARED = '.gate-stat, .cco-counts, .cco-top .state-chip, .coord-panel .state-chip, #exec-run-chip, .claude-chip';
  const IGNORE_SELECTOR = '#arch-edges, .panel-sweep, .map-fx, [data-fx-skip]';

  // Which token colors a ripple for an execution state; null means no ripple.
  const STATE_TOKENS = {
    running: '--status-running-fg',
    dispatching: '--status-running-fg',
    verifying_assignment: '--status-queued-fg',
    queued: '--status-queued-fg',
    assigned: '--status-queued-fg',
    cancelling: '--status-waiting-fg',
    waiting: '--status-waiting-fg',
    blocked: '--status-waiting-fg',
    awaiting_review: '--status-waiting-fg',
    awaiting_orchestrator: '--status-waiting-fg',
    awaiting_human: '--status-waiting-fg',
    completed: '--status-completed-fg',
    failed: '--status-failed-fg',
    cancelled: '--status-idle-fg'
  };

  function tokenForState(state) {
    return STATE_TOKENS[String(state || '')] || null;
  }

  // A state move is news only when both sides were painted and differ. An
  // empty state is a painted "no task", so idle -> running counts.
  function isStateShift(prev, next) {
    if (prev === undefined || prev === null || next === undefined || next === null) return false;
    return String(prev) !== String(next);
  }

  // One highlight per element per gap, so a burst of patches reads as one.
  function shouldFlash(lastAt, now, gap) {
    const g = Number.isFinite(gap) ? gap : FLASH_GAP_MS;
    if (!Number.isFinite(lastAt)) return true;
    return now - lastAt >= g;
  }

  // Ambient pace follows real work. A source that is not connected is not
  // "calm", it is unknown: the field stops instead of idling.
  function energyFor(working, connection) {
    const conn = String(connection || 'connected');
    if (conn === 'disconnected' || conn === 'unavailable' || conn === 'stale') return 0;
    const n = Math.max(0, Math.min(6, Number(working) || 0));
    const base = conn === 'connected' ? 0.22 : 0.1;
    return Math.round((base + n * 0.13) * 100) / 100;
  }

  function particleCount(width, height, calm) {
    const area = Math.max(0, Number(width) || 0) * Math.max(0, Number(height) || 0);
    const n = Math.round(area / 16000);
    return Math.max(12, Math.min(calm ? 36 : 72, n));
  }

  // Rings scale with the panel but stay local: a wide panel must not wash the map.
  function rippleReach(width, height, big) {
    const side = Math.max(Number(width) || 0, Number(height) || 0);
    return Math.round(Math.max(40, Math.min(big ? 190 : 130, side * (big ? 0.7 : 0.5))));
  }

  function gained(oldValue, nextValue, cls) {
    const had = (' ' + String(oldValue || '') + ' ').includes(' ' + cls + ' ');
    const has = (' ' + String(nextValue || '') + ' ').includes(' ' + cls + ' ');
    return has && !had;
  }

  function createController() {
    const doc = typeof document === 'undefined' ? null : document;
    const state = {
      world: null, viewport: null, rootEl: null, layer: null, canvas: null, ctx: null,
      observer: null, themeObserver: null, resize: null,
      lastFlash: new WeakMap(), states: new Map(), values: new Map(), scope: '', pending: 0,
      particles: [], ripples: [], colors: null, raf: 0, lastFrame: 0, scan: 0,
      width: 0, height: 0, dpr: 1, started: false
    };

    const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

    function motionAllowed() {
      if (!doc || doc.hidden) return false;
      const r = state.rootEl;
      if (!r || r.dataset.motion === 'off' || r.dataset.paused === 'true') return false;
      if (doc.body.classList.contains('motion-off')) return false;
      if (!doc.body.classList.contains('motion-forced') && root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
      return !!(state.viewport && state.viewport.offsetParent !== null);
    }

    function connection() {
      const el = doc.querySelector('#exec-conn');
      const r = state.rootEl;
      if (r && r.dataset.exec === 'sim') return 'connected';
      if (!el) return 'connected';
      if (el.classList.contains('bad')) return 'disconnected';
      const text = (el.textContent || '').toLowerCase();
      if (text.includes('stale')) return 'stale';
      if (text.includes('connecting')) return 'reconnecting';
      return 'connected';
    }

    function readColors() {
      const cs = getComputedStyle(doc.documentElement);
      const v = (name, fallback) => (cs.getPropertyValue(name) || '').trim() || fallback;
      state.colors = {
        a: v('--selection', '#45D9FF'),
        b: v('--orchestrator', '#79AFFF'),
        mute: v('--text-secondary', '#94A6C2'),
        light: doc.documentElement.dataset.theme === 'light'
      };
    }

    function colorFrom(el, names) {
      if (!el) return state.colors.a;
      const cs = getComputedStyle(el);
      for (const name of names) {
        const value = (cs.getPropertyValue(name) || '').trim();
        if (value) return value;
      }
      return state.colors.a;
    }

    /* ---------- highlights ------------------------------------------------------------- */

    function restart(el, cls, ms) {
      el.classList.remove(cls);
      void el.offsetWidth;
      el.classList.add(cls);
      setTimeout(() => el.classList.remove(cls), ms);
    }

    function flash(el) {
      const t = now();
      if (!shouldFlash(state.lastFlash.get(el), t)) return;
      state.lastFlash.set(el, t);
      restart(el, 'fx-flash', FLASH_MS);
    }

    function ripple(el, color, big) {
      if (!state.canvas || !motionAllowed() || !el || !el.getBoundingClientRect) return;
      const box = el.getBoundingClientRect();
      const frame = state.canvas.getBoundingClientRect();
      const x = box.left + box.width / 2 - frame.left;
      const y = box.top + box.height / 2 - frame.top;
      if (x < -80 || y < -80 || x > state.width + 80 || y > state.height + 80) return;
      if (state.ripples.length >= MAX_RIPPLES) state.ripples.shift();
      state.ripples.push({ x, y, color, born: now(), life: big ? 1100 : 800, reach: rippleReach(box.width, box.height, big) });
      wake();
    }

    function shift(panel, next) {
      const token = tokenForState(next);
      if (!token) return;
      const color = colorFrom(doc.documentElement, [token]);
      panel.style.setProperty('--fx-color', color);
      restart(panel, 'fx-shift', 950);
      ripple(panel, color, next === 'completed' || next === 'failed');
    }

    function rememberStates() {
      const seen = new Map();
      state.world.querySelectorAll('[data-arch-agent]').forEach((el) => seen.set(el.dataset.archAgent, { el, value: el.dataset.execState || '' }));
      return seen;
    }

    // Text of the values worth a highlight, keyed so one paint can be compared
    // with the paint before it.
    function rememberValues() {
      const seen = new Map();
      state.world.querySelectorAll('[data-arch-agent]').forEach((panel) => {
        for (const part of RENDER_PARTS) {
          const el = panel.querySelector(part);
          if (el) seen.set(panel.dataset.archAgent + '|' + part, { el, text: el.textContent });
        }
      });
      state.world.querySelectorAll(RENDER_SHARED).forEach((el, index) => seen.set('shared|' + index, { el, text: el.textContent }));
      return seen;
    }

    function scopeKey(states) {
      return (state.rootEl.dataset.exec || '') + '|' + [...states.keys()].join(',');
    }

    // One comparison per frame, whatever produced the change: a full repaint,
    // an in-place patch, or a repaint that is patched straight after. Only the
    // settled picture is compared with the last settled picture, so one real
    // change is one highlight. A different scope (project, source, simulator)
    // is a new picture, not news.
    function commit() {
      state.pending = 0;
      const states = rememberStates();
      const values = rememberValues();
      const scope = scopeKey(states);
      const sameScope = scope === state.scope && state.states.size > 0;
      if (sameScope) {
        states.forEach((entry, id) => {
          const before = state.states.get(id);
          if (before && isStateShift(before.value, entry.value)) shift(entry.el, entry.value);
        });
        const sharedBefore = [...state.values.keys()].filter((k) => k.startsWith('shared|')).length;
        const sharedNow = [...values.keys()].filter((k) => k.startsWith('shared|')).length;
        values.forEach((entry, key) => {
          if (key.startsWith('shared|') && sharedBefore !== sharedNow) return;
          const before = state.values.get(key);
          if (before && before.text !== entry.text) flash(entry.el);
        });
      }
      state.scope = scope;
      state.states = states;
      state.values = values;
    }

    function schedule() {
      if (state.pending) return;
      state.pending = doc.hidden ? setTimeout(commit, 0) : root.requestAnimationFrame(commit);
    }

    function onMutations(records) {
      let changed = false;
      const ticks = new Set();
      for (const m of records) {
        const target = m.target.nodeType === 1 ? m.target : m.target.parentElement;
        if (!target) continue;
        if (target !== state.world && target.closest(IGNORE_SELECTOR)) continue;
        if (m.type === 'attributes' && m.attributeName === 'class') {
          const cls = target.getAttribute('class') || '';
          if (gained(m.oldValue, cls, 'is-receiving')) ripple(target, colorFrom(target, ['--ack-accent', '--identity-accent']), false);
          else if (gained(m.oldValue, cls, 'is-settling-ok')) ripple(target, colorFrom(doc.documentElement, ['--status-completed-fg']), true);
          else if (gained(m.oldValue, cls, 'is-settling-bad')) ripple(target, colorFrom(doc.documentElement, ['--status-failed-fg']), true);
          continue;
        }
        changed = true;
        if (m.type !== 'attributes') {
          const tick = target.closest(TICK_SELECTOR);
          if (tick) ticks.add(tick);
        }
      }
      if (changed) schedule();
      ticks.forEach((el) => restart(el, 'fx-tick', 500));
    }

    /* ---------- ambient field ---------------------------------------------------------- */

    function seed() {
      const calm = state.rootEl && state.rootEl.dataset.fxDensity === 'calm';
      const want = particleCount(state.width, state.height, calm);
      while (state.particles.length < want) {
        state.particles.push({
          x: Math.random() * state.width, y: Math.random() * state.height,
          vx: (Math.random() - 0.5) * 0.6, vy: (Math.random() - 0.5) * 0.6,
          r: 0.6 + Math.random() * 1.1, tone: Math.random() < 0.7 ? 'a' : 'b'
        });
      }
      state.particles.length = want;
    }

    function size() {
      if (!state.canvas || !state.viewport) return;
      const w = state.viewport.clientWidth;
      const h = state.viewport.clientHeight;
      if (!w || !h) return;
      state.dpr = Math.min(2, root.devicePixelRatio || 1);
      state.width = w;
      state.height = h;
      state.canvas.width = Math.round(w * state.dpr);
      state.canvas.height = Math.round(h * state.dpr);
      state.canvas.style.width = w + 'px';
      state.canvas.style.height = h + 'px';
      seed();
      draw(0, energyFor(0, connection()), connection());
    }

    function draw(step, energy, conn) {
      const ctx = state.ctx;
      if (!ctx) return;
      const { width: w, height: h, colors } = state;
      ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const frozen = energy === 0;
      const strength = (colors.light ? 0.55 : 1) * (frozen ? 0.45 : 1);
      const tone = (p) => (frozen ? colors.mute : colors[p.tone]);

      for (const p of state.particles) {
        p.x += p.vx * energy * step;
        p.y += p.vy * energy * step;
        if (p.x < -10) p.x = w + 10; else if (p.x > w + 10) p.x = -10;
        if (p.y < -10) p.y = h + 10; else if (p.y > h + 10) p.y = -10;
      }
      // Links: nearby points join, so more activity reads as a denser mesh.
      const reach = 118;
      ctx.lineWidth = 1;
      for (let i = 0; i < state.particles.length; i++) {
        const a = state.particles[i];
        for (let j = i + 1; j < state.particles.length; j++) {
          const b = state.particles[j];
          const dx = a.x - b.x;
          const dy = a.y - b.y;
          const d2 = dx * dx + dy * dy;
          if (d2 > reach * reach) continue;
          ctx.globalAlpha = (1 - Math.sqrt(d2) / reach) * 0.16 * strength;
          ctx.strokeStyle = tone(a);
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
      }
      for (const p of state.particles) {
        ctx.globalAlpha = 0.5 * strength;
        ctx.fillStyle = tone(p);
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
      }
      // Scan band: one slow sweep while the source is connected.
      if (!frozen && conn === 'connected') {
        state.scan = (state.scan + 0.5 * step * (0.6 + energy)) % (h + 260);
        const y = state.scan - 130;
        const band = ctx.createLinearGradient(0, y - 90, 0, y + 6);
        band.addColorStop(0, 'transparent');
        band.addColorStop(1, colors.a);
        ctx.globalAlpha = 0.05 * strength;
        ctx.fillStyle = band;
        ctx.fillRect(0, y - 90, w, 96);
      }
      // Ripples: one per real arrival, settle or state move.
      const t = now();
      state.ripples = state.ripples.filter((r) => t - r.born < r.life);
      for (const r of state.ripples) {
        const k = (t - r.born) / r.life;
        const eased = 1 - Math.pow(1 - k, 3);
        ctx.strokeStyle = r.color;
        for (let ring = 0; ring < 2; ring++) {
          const kk = Math.max(0, eased - ring * 0.18);
          if (!kk) continue;
          ctx.globalAlpha = (1 - k) * (ring ? 0.14 : 0.36) * (colors.light ? 0.8 : 1);
          ctx.lineWidth = ring ? 1 : 1.6;
          ctx.beginPath();
          ctx.arc(r.x, r.y, 14 + r.reach * kk, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
    }

    function frame(t) {
      state.raf = 0;
      if (!motionAllowed()) return;
      const elapsed = t - state.lastFrame;
      if (elapsed >= FRAME_MS) {
        state.lastFrame = t;
        const conn = connection();
        const working = state.world.querySelectorAll('[data-arch-agent][data-activity="working"]').length;
        draw(Math.min(3, elapsed / 16.7), energyFor(working, conn), conn);
      }
      state.raf = root.requestAnimationFrame(frame);
    }

    function wake() {
      if (state.raf || !state.ctx || !motionAllowed()) return;
      state.lastFrame = now();
      state.raf = root.requestAnimationFrame(frame);
    }

    /* ---------- pointer spotlight -------------------------------------------------------- */

    function onPointer(event) {
      const panel = event.target.closest ? event.target.closest('.agent-panel, .orchestrator-panel, .gate-panel') : null;
      if (!panel) return;
      const box = panel.getBoundingClientRect();
      const scale = box.width / (panel.offsetWidth || box.width || 1);
      panel.style.setProperty('--mx', ((event.clientX - box.left) / scale).toFixed(1) + 'px');
      panel.style.setProperty('--my', ((event.clientY - box.top) / scale).toFixed(1) + 'px');
    }

    /* ---------- lifecycle ---------------------------------------------------------------- */

    function start() {
      if (!doc || state.started) return false;
      state.world = doc.querySelector('#arch-world');
      state.viewport = doc.querySelector('#arch-canvas');
      state.rootEl = doc.querySelector('#arch-root');
      if (!state.world || !state.viewport || !state.rootEl) return false;
      state.started = true;
      readColors();

      state.layer = doc.createElement('div');
      state.layer.className = 'map-fx';
      state.layer.setAttribute('aria-hidden', 'true');
      state.canvas = doc.createElement('canvas');
      state.layer.appendChild(state.canvas);
      // The field sits behind the scroll container, so it stays put while the
      // map pans; the frame takes over the viewport's backdrop (see style.css).
      const frame = state.viewport.parentElement;
      frame.insertBefore(state.layer, state.viewport);
      frame.classList.add('has-fx');
      try { state.ctx = state.canvas.getContext('2d'); } catch { state.ctx = null; }

      commit();
      state.observer = new MutationObserver(onMutations);
      state.observer.observe(state.world, {
        subtree: true, childList: true, characterData: true,
        attributes: true, attributeOldValue: true, attributeFilter: ['class', 'data-exec-state']
      });

      // Theme, motion toggle and pause all change what the field may draw.
      state.themeObserver = new MutationObserver(() => { readColors(); size(); wake(); });
      state.themeObserver.observe(doc.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
      state.themeObserver.observe(state.rootEl, { attributes: true, attributeFilter: ['data-motion', 'data-paused', 'data-fx-density'] });
      state.themeObserver.observe(doc.body, { attributes: true, attributeFilter: ['class'] });
      if (typeof ResizeObserver !== 'undefined') {
        state.resize = new ResizeObserver(() => { size(); wake(); });
        state.resize.observe(state.viewport);
      }
      doc.addEventListener('visibilitychange', wake);
      state.world.addEventListener('pointermove', onPointer, { passive: true });
      size();
      wake();
      return true;
    }

    return { start, wake, flash, ripple, motionAllowed };
  }

  let singleton = null;
  function fx() {
    if (!singleton) singleton = createController();
    return singleton;
  }

  const api = {
    FLASH_MS, FLASH_GAP_MS, RENDER_PARTS, RENDER_SHARED, TICK_SELECTOR, STATE_TOKENS,
    tokenForState, isStateShift, shouldFlash, energyFor, particleCount, rippleReach, gained,
    createController, fx
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.ARCH_FX = api;
  if (typeof document !== 'undefined') {
    const boot = () => fx().start();
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
    else boot();
  }
})(typeof window !== 'undefined' ? window : globalThis);
