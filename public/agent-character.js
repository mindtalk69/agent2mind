/*
 * Agent character registry, preference store and state -> pose mapper.
 *
 * Pure functions + pluggable storage: attaches `window.AGENT_CHARACTER` in the
 * browser and exports directly under `node:test`. No top-level DOM access, and
 * nothing here writes to `LIVE_STORE`, `EXEC_MODEL` or task records.
 */
(function (root) {
  'use strict';

  const STORE_KEY = 'a2m-characters/v1';
  const STORE_VERSION = 1;

  const ARCHETYPES = Object.freeze([
    'orbital-drone',
    'rounded-explorer',
    'geometric-sentinel',
    'floating-prism',
    'compact-assistant'
  ]);

  const VALID_CATEGORIES = new Set([
    'implementation',
    'research',
    'testing',
    'review',
    'documentation',
    'integration'
  ]);

  const STATE_TO_BASE = Object.freeze({
    queued: 'queued',
    verifying_assignment: 'queued',
    dispatching: 'queued',
    assigned: 'queued',
    running: 'working',
    waiting: 'paused',
    blocked: 'paused',
    verifying: 'paused',
    awaiting_review: 'paused',
    cancelling: 'paused',
    awaiting_orchestrator: 'decision',
    awaiting_human: 'decision'
  });

  // FNV-1a 32-bit unsigned hash.
  function fnv1a(str) {
    const s = String(str || '');
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h >>> 0;
  }

  function archetypeFor(agentId, overrides) {
    const id = String(agentId || '');
    if (overrides && typeof overrides === 'object') {
      const candidate = overrides[id];
      if (ARCHETYPES.includes(candidate)) return candidate;
    }
    return ARCHETYPES[fnv1a(id) % ARCHETYPES.length];
  }

  function variantFor(attemptId) {
    if (!attemptId) return 0;
    return fnv1a(String(attemptId)) % 3;
  }

  function memoryStore() {
    const data = {};
    return {
      getItem: (k) => (Object.prototype.hasOwnProperty.call(data, k) ? data[k] : null),
      setItem: (k, v) => { data[k] = String(v); },
      removeItem: (k) => { delete data[k]; }
    };
  }

  function defaultStorage() {
    try {
      if (typeof localStorage !== 'undefined' && localStorage) return localStorage;
    } catch {}
    return memoryStore();
  }

  function validView(v) {
    return v === 'character' ? 'character' : 'card';
  }

  function loadState(storage) {
    const fallback = { version: STORE_VERSION, default: 'card', agents: {} };
    if (!storage || typeof storage.getItem !== 'function') return fallback;
    let raw = null;
    try { raw = storage.getItem(STORE_KEY); } catch { return fallback; }
    if (!raw) return fallback;
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || parsed.version !== STORE_VERSION) return fallback;
      const def = validView(parsed.default);
      const agents = {};
      if (parsed.agents && typeof parsed.agents === 'object') {
        for (const [id, v] of Object.entries(parsed.agents)) {
          if (v === 'card' || v === 'character') agents[id] = v;
        }
      }
      return { version: STORE_VERSION, default: def, agents };
    } catch {
      return fallback;
    }
  }

  function createPrefs(storage) {
    const store = storage || defaultStorage();
    let state = loadState(store);

    const persist = () => {
      try {
        if (store && typeof store.setItem === 'function') {
          store.setItem(STORE_KEY, JSON.stringify(state));
        }
      } catch {}
    };

    const viewFor = (id) => {
      const key = String(id || '');
      if (key && Object.prototype.hasOwnProperty.call(state.agents, key)) {
        return state.agents[key];
      }
      return state.default;
    };

    const setAgent = (id, view) => {
      const key = String(id || '');
      if (!key) return;
      state.agents[key] = validView(view);
      persist();
    };

    const setAll = (view) => {
      state = { version: STORE_VERSION, default: validView(view), agents: {} };
      persist();
    };

    const globalState = (ids) => {
      const list = Array.isArray(ids) ? ids.filter(Boolean) : [];
      if (!list.length) return 'none';
      let charCount = 0;
      for (const id of list) {
        if (viewFor(id) === 'character') charCount += 1;
      }
      if (charCount === 0) return 'none';
      if (charCount === list.length) return 'all';
      return 'mixed';
    };

    const snapshot = () => ({
      version: STORE_VERSION,
      default: state.default,
      agents: { ...state.agents }
    });

    return { viewFor, setAgent, setAll, globalState, snapshot };
  }

  function inferActivity(src) {
    const s = src && typeof src === 'object' ? src : {};
    const lane = String(s.lane || '');
    const agentId = String(s.agentId || s.agent || '').toLowerCase();
    const taskText = String(s.taskText || s.task || s.reason || '');
    const hay = `${lane} ${taskText}`;
    // Whole words only: a bare /ui/ or /ci/ also matches "build", "quick", "decision".
    if (/\b(ui|frontend|core|impl\w*)\b/i.test(hay) || ['codex', 'agy', 'cline', 'qwen'].includes(agentId)) return 'implementation';
    if (/\b(tests?|testing|ci|qa|verif\w*)\b/i.test(hay) || agentId === 'pi') return 'testing';
    if (/\b(perf\w*|refactor\w*|review\w*|audit\w*|second opinion)\b/i.test(hay) || ['grok', 'codebuddy', 'kimi'].includes(agentId)) return 'review';
    if (/\b(docs?|documentation|migrat\w*|scribe)\b/i.test(hay) || agentId === 'muse') return 'documentation';
    if (/\b(api|integrat\w*)\b/i.test(hay) || ['opencode', 'goose'].includes(agentId)) return 'integration';
    if (/\b(research\w*|tail|scan\w*)\b/i.test(hay) || agentId === 'dsh') return 'research';
    return null;
  }

  function poseFor(input) {
    const src = input && typeof input === 'object' ? input : {};
    const count = Math.max(0, Number(src.activeCount) || 0);
    const variant = variantFor(src.attemptId || null);
    const reasonText = src.reason ? String(src.reason) : '';

    if (src.known === false) {
      return {
        base: 'unknown',
        activity: null,
        variant,
        label: src.freshnessLabel || src.stateLabel || 'Unknown',
        reasonText,
        count,
        known: false,
        showPass: false,
        showTool: false
      };
    }

    const rawState = typeof src.state === 'string' ? src.state.trim() : '';
    let base = STATE_TO_BASE[rawState] || null;
    if (!base) {
      const terminal = src.lastResult || rawState;
      if (terminal === 'completed') base = 'settled';
      else if (terminal === 'failed') base = 'fault';
      else base = 'idle';
    }

    let activity = null;
    if (base === 'working') {
      if (VALID_CATEGORIES.has(src.category)) activity = src.category;
      else activity = inferActivity(src) || 'neutral';
    }

    const showPass = base === 'working' && activity === 'testing' && src.verification === 'passed';
    const showTool = base === 'working' && !!(src.tool && src.tool.label);
    const label = src.stateLabel || (rawState === 'cancelling' ? 'Cancelling' : '');

    return {
      base,
      activity,
      variant,
      label,
      reasonText,
      count,
      known: true,
      showPass,
      showTool
    };
  }

  function reactionFor(prevBase, nextBase, opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    if (o.replay) return null;
    if (!prevBase || !nextBase || prevBase === nextBase) return null;
    if (nextBase === 'queued' && (prevBase === 'idle' || prevBase === 'settled' || prevBase === 'fault')) {
      return 'acknowledge';
    }
    if (nextBase === 'settled') return 'success';
    if (nextBase === 'fault') return 'fault';
    if (nextBase === 'idle' && (prevBase === 'working' || prevBase === 'paused' || prevBase === 'queued')) {
      return 'wind-down';
    }
    return null;
  }

  function badgeFor(input, logos) {
    const src = input && typeof input === 'object' ? input : {};
    const map = logos && typeof logos === 'object' ? logos : (root && root.LOGOS) || {};
    const text = typeof src.model === 'string' && src.model.trim() ? src.model.trim() : '';
    if (!text) {
      return { glyph: null, text: 'Model not configured', neutral: true };
    }
    const provider = typeof src.provider === 'string' ? src.provider.trim() : '';
    if (provider && Object.prototype.hasOwnProperty.call(map, provider) && map[provider]) {
      return { glyph: provider, text, neutral: false };
    }
    return { glyph: null, text, neutral: true };
  }

  function perfVerdict(frameMs) {
    if (!Array.isArray(frameMs) || frameMs.length < 30) return 'ok';
    const sorted = frameMs
      .map((n) => Number(n))
      .filter((n) => Number.isFinite(n) && n >= 0)
      .sort((a, b) => a - b);
    if (sorted.length < 30) return 'ok';
    const mid = Math.floor(sorted.length / 2);
    const median = sorted.length % 2 === 1
      ? sorted[mid]
      : (sorted[mid - 1] + sorted[mid]) / 2;
    return median > 24 ? 'reduce' : 'ok';
  }

  function hasGsap() {
    const g = root && root.gsap;
    return !!(g && typeof g.timeline === 'function' && typeof g.to === 'function');
  }

  function createController(options) {
    const opts = options && typeof options === 'object' ? options : {};
    const prefs = opts.prefs || createPrefs();
    const rootEl = opts.root || null;
    const onResume = typeof opts.onResume === 'function' ? opts.onResume : null;
    const schedule = typeof opts.schedule === 'function' ? opts.schedule : (fn, ms) => setTimeout(fn, ms);
    const cancel = typeof opts.cancel === 'function' ? opts.cancel : (id) => clearTimeout(id);
    const activeTweens = new Set();
    const reactTweens = new Map();
    const timers = new Map();
    const lastBase = new Map();
    const lastPose = new Map();
    const observedPanels = new Set();
    let io = null;
    let visBound = false;
    let perfSampled = false;
    let perfRaf = null;

    if (rootEl && rootEl.dataset && !rootEl.dataset.charMotion) {
      rootEl.dataset.charMotion = 'full';
    }

    const motionAllowedFor = (el) => {
      if (el && el.dataset && el.dataset.charPaused === 'true') return false;
      const r = rootEl || (el && el.closest ? el.closest('#arch-root') : null);
      if (r && r.dataset) {
        if (r.dataset.charMotion === 'static' || r.dataset.motion === 'off' || r.dataset.paused === 'true') return false;
      }
      if (typeof document !== 'undefined' && document.body && document.body.classList.contains('motion-off')) return false;
      return true;
    };

    const startPerfSample = () => {
      if (perfSampled) return;
      if (typeof requestAnimationFrame !== 'function' || typeof performance === 'undefined') return;
      if (typeof document !== 'undefined' && document.hidden) return;
      const r = rootEl || (typeof document !== 'undefined' ? document.querySelector('#arch-root') : null);
      if (r && r.dataset && (r.dataset.charMotion === 'static' || r.dataset.motion === 'off')) return;
      perfSampled = true;
      const samples = [];
      let startAt = 0;
      let prevAt = 0;
      const step = (now) => {
        perfRaf = null;
        if (!startAt) {
          startAt = now;
          prevAt = now;
        } else {
          const dt = now - prevAt;
          prevAt = now;
          if (dt > 0 && dt < 250) samples.push(dt);
        }
        if (now - startAt < 2000) {
          perfRaf = requestAnimationFrame(step);
          return;
        }
        if (perfVerdict(samples) === 'reduce') {
          const targetRoot = rootEl || (typeof document !== 'undefined' ? document.querySelector('#arch-root') : null);
          if (targetRoot && targetRoot.dataset) targetRoot.dataset.charMotion = 'static';
          if (typeof document !== 'undefined') {
            const note = document.getElementById('arch-char-perf-note');
            if (note) note.hidden = false;
          }
        }
      };
      perfRaf = requestAnimationFrame(step);
    };

    const handleVisibilityChange = () => {
      if (typeof document === 'undefined') return;
      const hidden = !!document.hidden;
      for (const panel of [...observedPanels]) {
        if (!panel || (panel.isConnected === false)) {
          observedPanels.delete(panel);
          continue;
        }
        if (hidden) {
          if (panel.dataset) panel.dataset.charPaused = 'true';
        } else {
          const wasPaused = panel.dataset && panel.dataset.charPaused === 'true';
          if (panel.dataset) panel.dataset.charPaused = 'false';
          if (wasPaused) {
            if (onResume) onResume(panel);
            else {
              const id = panel.dataset && panel.dataset.archAgent;
              const pose = id ? lastPose.get(id) : null;
              if (pose) applyPose(panel, pose, { replay: true });
            }
          }
        }
      }
    };

    const ensureObservers = () => {
      if (!visBound && typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
        visBound = true;
        document.addEventListener('visibilitychange', handleVisibilityChange);
      }
      if (!io && typeof IntersectionObserver === 'function') {
        io = new IntersectionObserver((entries) => {
          for (const entry of entries) {
            const panel = entry.target;
            if (!panel || !panel.dataset) continue;
            const shouldPause = !entry.isIntersecting || (typeof document !== 'undefined' && !!document.hidden);
            const wasPaused = panel.dataset.charPaused === 'true';
            panel.dataset.charPaused = shouldPause ? 'true' : 'false';
            if (wasPaused && !shouldPause) {
              if (onResume) onResume(panel);
              else {
                const id = panel.dataset.archAgent;
                const pose = id ? lastPose.get(id) : null;
                if (pose) applyPose(panel, pose, { replay: true });
              }
            }
          }
        }, { threshold: 0.01 });
      }
    };

    const observePanel = (el) => {
      if (!el || !el.dataset) return;
      ensureObservers();
      observedPanels.add(el);
      if (!el.dataset.charPaused) {
        el.dataset.charPaused = (typeof document !== 'undefined' && document.hidden) ? 'true' : 'false';
      }
      if (io) {
        try { io.observe(el); } catch {}
      }
    };

    const stopReaction = (animation) => {
      if (!animation) return;
      try {
        if (typeof animation.cancel === 'function') animation.cancel();
        else if (typeof animation.kill === 'function') animation.kill();
      } catch {}
      activeTweens.delete(animation);
    };

    const nativeReaction = (reactWrap, reaction) => {
      if (!reactWrap || typeof reactWrap.animate !== 'function') return null;
      const sequences = {
        acknowledge: [
          { transform: 'translateY(0) scale(1) rotate(0deg)' },
          { transform: 'translateY(2px) scale(1.04,.96) rotate(-3deg)', offset: .22 },
          { transform: 'translateY(-5px) scale(.97,1.05) rotate(3deg)', offset: .58 },
          { transform: 'translateY(0) scale(1) rotate(0deg)' }
        ],
        success: [
          { transform: 'translateY(0) scale(1) rotate(0deg)' },
          { transform: 'translateY(2px) scale(1.06,.94) rotate(-2deg)', offset: .16 },
          { transform: 'translateY(-9px) scale(.95,1.07) rotate(4deg)', offset: .46 },
          { transform: 'translateY(-2px) scale(1.02,.98) rotate(-1deg)', offset: .76 },
          { transform: 'translateY(0) scale(1) rotate(0deg)' }
        ],
        fault: [
          { transform: 'translate(0,0) rotate(0deg)' },
          { transform: 'translate(-3px,2px) rotate(-4deg)', offset: .2 },
          { transform: 'translate(4px,1px) rotate(4deg)', offset: .4 },
          { transform: 'translate(-2px,1px) rotate(-2deg)', offset: .62 },
          { transform: 'translate(0,0) rotate(0deg)' }
        ],
        'wind-down': [
          { transform: 'translateY(-2px) scale(1)' },
          { transform: 'translateY(3px) scale(1.03,.96)', offset: .48 },
          { transform: 'translateY(0) scale(1)' }
        ]
      };
      const durations = { acknowledge: 900, success: 1200, fault: 1000, 'wind-down': 900 };
      const frames = sequences[reaction];
      if (!frames) return null;
      try {
        return reactWrap.animate(frames, {
          duration: durations[reaction],
          easing: 'cubic-bezier(.22,.75,.24,1)',
          fill: 'none'
        });
      } catch {
        return null;
      }
    };

    const defaultPlay = (el, reaction) => {
      if (!el || !reaction || !motionAllowedFor(el)) return;
      const reactWrap = el.querySelector ? el.querySelector('.char-react') : null;
      if (!reactWrap) return;
      const prev = reactTweens.get(reactWrap);
      if (prev) {
        stopReaction(prev);
        reactTweens.delete(reactWrap);
      }
      const native = nativeReaction(reactWrap, reaction);
      if (native) {
        activeTweens.add(native);
        reactTweens.set(reactWrap, native);
        if (native.finished && typeof native.finished.then === 'function') {
          native.finished.then(() => {
            activeTweens.delete(native);
            if (reactTweens.get(reactWrap) === native) reactTweens.delete(reactWrap);
          }).catch(() => {});
        }
        return;
      }
      if (!hasGsap()) return;
      const g = root.gsap;
      try {
        const tl = g.timeline({
          onComplete: () => {
            activeTweens.delete(tl);
            if (reactTweens.get(reactWrap) === tl) reactTweens.delete(reactWrap);
          }
        });
        activeTweens.add(tl);
        reactTweens.set(reactWrap, tl);
        // Reactions target only .char-react; CSS owns loops on inner SVG groups.
        // Short anticipation -> action -> settle sequences add playfulness without
        // delaying or changing the underlying execution state.
        if (reaction === 'acknowledge') {
          tl.to(reactWrap, { y: 2, scaleX: 1.05, scaleY: 0.94, rotation: -4, duration: 0.09, ease: 'power2.in' })
            .to(reactWrap, { y: -5, scaleX: 0.96, scaleY: 1.06, rotation: 4, duration: 0.14, ease: 'back.out(2)' })
            .to(reactWrap, { y: 0, scaleX: 1, scaleY: 1, rotation: 0, duration: 0.18, ease: 'bounce.out', clearProps: 'transform' });
        } else if (reaction === 'success') {
          tl.to(reactWrap, { y: 2, scaleX: 1.08, scaleY: 0.92, rotation: -3, duration: 0.1, ease: 'power2.in' })
            .to(reactWrap, { y: -10, scaleX: 0.94, scaleY: 1.08, rotation: 5, duration: 0.18, ease: 'back.out(2.2)' })
            .to(reactWrap, { y: 0, scaleX: 1.06, scaleY: 0.94, rotation: -2, duration: 0.12, ease: 'power2.in' })
            .to(reactWrap, { y: -2, scaleX: 1, scaleY: 1, rotation: 0, duration: 0.14, ease: 'power2.out' })
            .to(reactWrap, { y: 0, duration: 0.16, ease: 'bounce.out', clearProps: 'transform' });
        } else if (reaction === 'fault') {
          tl.to(reactWrap, { x: -3, y: 2, scaleX: 1.04, scaleY: 0.96, rotation: -5, duration: 0.07, ease: 'power1.inOut' })
            .to(reactWrap, { x: 4, rotation: 5, duration: 0.075, ease: 'power1.inOut' })
            .to(reactWrap, { x: -3, rotation: -3, duration: 0.075, ease: 'power1.inOut' })
            .to(reactWrap, { x: 2, rotation: 2, duration: 0.075, ease: 'power1.inOut' })
            .to(reactWrap, { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, duration: 0.16, ease: 'power2.out', clearProps: 'transform' });
        } else if (reaction === 'wind-down') {
          tl.to(reactWrap, { y: 3, scaleX: 1.03, scaleY: 0.96, rotation: 0, duration: 0.16, ease: 'power2.out' })
            .to(reactWrap, { y: 0, scaleX: 1, scaleY: 1, duration: 0.22, ease: 'power2.inOut', clearProps: 'transform' });
        }
      } catch {}
    };

    const defaultKill = () => {
      for (const tl of activeTweens) {
        stopReaction(tl);
      }
      activeTweens.clear();
      reactTweens.clear();
    };

    const play = typeof opts.play === 'function' ? opts.play : defaultPlay;
    const kill = typeof opts.kill === 'function' ? opts.kill : defaultKill;

    const lockCardHeight = (el) => {
      if (!el || !el.style || typeof el.offsetHeight !== 'number') return;
      const prevView = el.dataset ? el.dataset.view : 'card';
      const stage = el.querySelector ? el.querySelector('.char-stage') : null;
      const prevHeight = el.style.height;
      const prevMinHeight = el.style.minHeight;
      el.style.height = '';
      el.style.minHeight = '';
      if (prevView !== 'card') {
        if (el.dataset) el.dataset.view = 'card';
        if (stage) stage.hidden = true;
      }
      const h = el.offsetHeight;
      if (prevView !== 'card') {
        if (el.dataset) el.dataset.view = prevView;
        if (stage) stage.hidden = prevView !== 'character';
      }
      if (h > 0) {
        if (el.dataset) el.dataset.cardHeight = String(h);
        el.style.minHeight = `${h}px`;
        el.style.height = `${h}px`;
      } else {
        el.style.height = prevHeight;
        el.style.minHeight = prevMinHeight;
      }
    };

    const setView = (el, view, viewOpts) => {
      if (!el || !el.dataset) return;
      const targetView = validView(view);
      const animate = !!(viewOpts && viewOpts.animate);
      observePanel(el);
      if (targetView === 'character') {
        lockCardHeight(el);
        startPerfSample();
      } else if (el.dataset.cardHeight) {
        el.style.minHeight = `${el.dataset.cardHeight}px`;
        el.style.height = '';
      }
      el.dataset.view = targetView;
      const stage = el.querySelector ? el.querySelector('.char-stage') : null;
      if (stage) stage.hidden = targetView !== 'character';
      const input = el.querySelector ? el.querySelector('[data-char-toggle]') : null;
      if (input) input.checked = targetView === 'character';

      if (animate && motionAllowedFor(el) && hasGsap()) {
        const g = root.gsap;
        const reactWrap = el.querySelector ? el.querySelector('.char-react') : null;
        const cardWrap = el.querySelector ? el.querySelector('.agent-logo-wrap') : null;
        const target = targetView === 'character' ? reactWrap : cardWrap;
        if (target) {
          try {
            const tl = g.timeline({
              onComplete: () => activeTweens.delete(tl)
            });
            activeTweens.add(tl);
            tl.fromTo(
              target,
              { opacity: 0, scale: 0.92 },
              { opacity: 1, scale: 1, duration: 0.24, ease: 'power2.out', clearProps: 'opacity,transform' }
            );
          } catch {}
        }
      }
    };

    const syncUseHref = (el, flatOverride) => {
      if (!el || !el.dataset || !el.querySelector) return;
      const svgEl = el.querySelector('.char-body');
      const useEl = el.querySelector('.char-body use');
      if (!useEl) return;
      const id = el.dataset.archAgent || '';
      const arch = el.dataset.charArchetype || archetypeFor(id);
      const art = root && root.CHARACTER_ART;
      const artId = art && typeof art.has === 'function' && art.has(arch) ? arch : 'rounded-explorer';
      const world = el.closest ? el.closest('.map-world') : null;
      const flat = flatOverride != null ? !!flatOverride : !!(world && world.dataset && world.dataset.zoomTier === 'overview');
      const href = `#char-${artId}${flat ? '-flat' : ''}`;
      const needsInline = svgEl && !svgEl.querySelector('.char-part-float') && !flat;
      if (useEl.getAttribute('href') !== href || needsInline) {
        if (svgEl && art && typeof art.render === 'function') {
          svgEl.innerHTML = art.render(artId, { flat });
        } else {
          useEl.setAttribute('href', href);
        }
      }
    };

    const syncZoomTier = (worldEl) => {
      const container = worldEl || rootEl || (typeof document !== 'undefined' ? document.querySelector('#arch-world') : null);
      if (!container || !container.querySelectorAll) return;
      const flat = !!(container.dataset && container.dataset.zoomTier === 'overview');
      container.querySelectorAll('[data-arch-agent]').forEach((el) => syncUseHref(el, flat));
    };

    const writePoseAttrs = (el, pose) => {
      if (!el || !el.dataset || !pose) return;
      if (pose.base === 'unknown') {
        const reactWrap = el.querySelector ? el.querySelector('.char-react') : null;
        const active = reactWrap ? reactTweens.get(reactWrap) : null;
        if (active) {
          stopReaction(active);
          reactTweens.delete(reactWrap);
        }
      }
      const id = el.dataset.archAgent || '';
      const arch = el.dataset.charArchetype || archetypeFor(id);
      el.dataset.charArchetype = arch;
      el.dataset.charBase = pose.base || 'idle';
      if (pose.activity) el.dataset.charActivity = pose.activity;
      else delete el.dataset.charActivity;
      el.dataset.charVariant = String(pose.variant ?? 0);
      if (pose.showPass) el.dataset.charPass = 'true';
      else delete el.dataset.charPass;
      if (pose.showTool) el.dataset.charTool = 'true';
      else delete el.dataset.charTool;
      if (id) lastPose.set(id, pose);
      syncUseHref(el);
    };

    const commitPose = (el, pose, applyOpts) => {
      if (!el || !el.dataset || !pose) return;
      const id = el.dataset.archAgent || '';
      const nextBase = pose.base || 'idle';
      const prevBase = lastBase.get(id);
      writePoseAttrs(el, pose);
      lastBase.set(id, nextBase);
      const rx = reactionFor(prevBase, nextBase, applyOpts);
      if (rx) play(el, rx);
    };

    const apply = (el, pose, applyOpts) => {
      if (!el || !el.dataset || !pose) return;
      const id = el.dataset.archAgent || '';
      if (id) lastPose.set(id, pose);
      if (timers.has(id)) {
        cancel(timers.get(id));
        timers.delete(id);
      }
      const tid = schedule(() => {
        timers.delete(id);
        commitPose(el, pose, applyOpts);
      }, 250);
      timers.set(id, tid);
    };

    const applyPose = (el, pose, applyOpts) => {
      observePanel(el);
      writePoseAttrs(el, pose);
      apply(el, pose, applyOpts);
    };

    const reset = () => {
      for (const tid of timers.values()) {
        try { cancel(tid); } catch {}
      }
      timers.clear();
      lastBase.clear();
      lastPose.clear();
    };

    const destroy = () => {
      reset();
      if (perfRaf && typeof cancelAnimationFrame === 'function') {
        try { cancelAnimationFrame(perfRaf); } catch {}
        perfRaf = null;
      }
      if (io) {
        try { io.disconnect(); } catch {}
        io = null;
      }
      if (visBound && typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
        visBound = false;
        try { document.removeEventListener('visibilitychange', handleVisibilityChange); } catch {}
      }
      observedPanels.clear();
      try { kill(); } catch {}
      if (kill !== defaultKill) defaultKill();
    };

    return {
      prefs,
      play,
      observePanel,
      syncZoomTier,
      startPerfSample,
      lockCardHeight,
      setView,
      apply,
      applyPose,
      reset,
      destroy
    };
  }

  const api = {
    STORE_KEY,
    STORE_VERSION,
    ARCHETYPES,
    fnv1a,
    archetypeFor,
    variantFor,
    memoryStore,
    createPrefs,
    inferActivity,
    poseFor,
    reactionFor,
    badgeFor,
    perfVerdict,
    createController
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.AGENT_CHARACTER = api;
})(typeof window !== 'undefined' ? window : globalThis);
