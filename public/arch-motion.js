/*
 * Architecture motion model + packet controller.
 *
 * Pure helpers (packet timing, activity mapping, compact labels, burst keys)
 * are testable in node:test. The DOM controller coordinates sender → packet →
 * recipient sequences with GSAP core only (no plugins), using CSS classes for
 * theme-aware visuals. Animation callbacks never change backend task state.
 *
 * Timing (visual only, never delays execution):
 *   sender ack: 320ms · packet: 1000–1500ms by length · recipient: 650ms
 *   completion settle: 1100ms. State always lands before visual feedback.
 *
 * Browser code attaches it to `window.ARCH_MOTION`; `node:test` imports it directly.
 */
(function (root) {
  'use strict';

  const PACKET_MIN_MS = 1000;
  const PACKET_MAX_MS = 1500;
  const SENDER_MS = 320;
  const RECIPIENT_MS = 650;
  const SETTLE_MS = 1100;
  const BURST_WINDOW_MS = 350;
  const MAX_PACKETS_TOTAL = 12;
  const MAX_PACKETS_PER_EDGE = 2;
  const GHOSTS = 5;
  const GHOST_STEP = 0.022;

  // Longer connections get more travel time, clamped to the motion budget.
  function packetDuration(lengthPx) {
    const len = Number(lengthPx);
    if (!Number.isFinite(len) || len <= 0) return PACKET_MIN_MS;
    const t = PACKET_MIN_MS + Math.max(0, (len - 120) * 0.6);
    return Math.round(Math.max(PACKET_MIN_MS, Math.min(PACKET_MAX_MS, t)));
  }

  const ACTIVITY_FOR_TASK = {
    queued: 'queued',
    assigned: 'queued',
    running: 'working',
    waiting: 'waiting',
    cancelling: 'cancelling',
    completed: 'completed',
    failed: 'failed',
    cancelled: 'cancelled'
  };

  const ACTIVE_TASKS = new Set(['assigned', 'running', 'waiting', 'cancelling']);

  // Disconnected backends must not show endless working animation.
  function activityForTask(taskState, connection) {
    if (!taskState) return 'idle';
    const conn = String(connection || 'connected');
    if ((conn === 'disconnected' || conn === 'unavailable') && ACTIVE_TASKS.has(taskState)) return 'unknown';
    return ACTIVITY_FOR_TASK[taskState] || 'idle';
  }

  const ACTIVITY_LABELS = {
    idle: 'Idle',
    queued: 'Queued',
    working: 'Working',
    waiting: 'Waiting',
    cancelling: 'Cancelling',
    completed: 'Completed',
    failed: 'Failed',
    cancelled: 'Cancelled',
    unknown: 'State unknown'
  };

  // Compact packet labels. Full content stays in the activity timeline.
  function labelForFx(fx) {
    if (!fx || !fx.kind) return '';
    switch (fx.kind) {
      case 'objective':
        return 'Objective';
      case 'orchestrator-dispatch':
        return fx.to === 'jev' ? 'Context' : 'Objective';
      case 'collab':
        return fx.from === 'jev' ? 'Decision' : 'Routing check';
      case 'assign':
        return fx.retry ? 'Reassigning' : 'Assigning task';
      case 'return':
        return 'Result';
      case 'handoff':
        return 'Handoff';
      case 'tool':
        return 'Tool';
      default:
        return '';
    }
  }

  // Bursts of the same communication share one representative packet + count.
  function coalesceKey(fx) {
    if (!fx || !fx.kind) return '';
    switch (fx.kind) {
      case 'orchestrator-dispatch':
        return 'orch:' + (fx.to || '');
      case 'collab':
        return 'collab:' + (fx.from || '') + '>' + (fx.to || '');
      case 'assign':
      case 'return':
      case 'complete':
      case 'fail':
      case 'tool':
      case 'handoff':
        return fx.kind + ':' + (fx.agent || fx.taskId || '');
      default:
        return fx.kind;
    }
  }

  function hasGsap() {
    try {
      const g = root && root.gsap;
      if (!g || typeof g.timeline !== 'function' || typeof g.to !== 'function') return false;
      const major = parseFloat(String(g.version || '0'));
      return Number.isFinite(major) && major >= 3;
    } catch {
      return false;
    }
  }

  // Browser-only packet controller. All methods are no-ops without a DOM.
  function createController() {
    const state = {
      timelines: new Set(),
      perEdge: new Map(),
      lastAt: new Map(),
      burstCount: new Map(),
      total: 0
    };

    const doc = () => (typeof document === 'undefined' ? null : document);

    function track(tl) {
      state.timelines.add(tl);
      const untrack = () => state.timelines.delete(tl);
      if (tl && typeof tl.eventCallback === 'function') {
        const prev = tl.eventCallback('onComplete');
        tl.eventCallback('onComplete', function () {
          untrack();
          if (typeof prev === 'function') prev();
        });
      } else {
        setTimeout(untrack, 2000);
      }
      return tl;
    }

    function pulseClass(el, cls, ms) {
      if (!el || !el.classList) return;
      el.classList.remove(cls);
      void el.offsetWidth;
      el.classList.add(cls);
      setTimeout(() => el.classList.remove(cls), ms);
    }

    function edgeKey(kind, agent) {
      return kind + ':' + String(agent || '');
    }

    function canPacket(key) {
      if (state.total >= MAX_PACKETS_TOTAL) return false;
      return (state.perEdge.get(key) || 0) < MAX_PACKETS_PER_EDGE;
    }

    function burst(key) {
      const now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
      const last = state.lastAt.get(key) || 0;
      if (now - last < BURST_WINDOW_MS) {
        state.burstCount.set(key, (state.burstCount.get(key) || 1) + 1);
        return state.burstCount.get(key);
      }
      state.lastAt.set(key, now);
      state.burstCount.set(key, 1);
      return 1;
    }

    function packetLabel(text, count) {
      if (!text) return '';
      return count > 1 ? text + ' ×' + count : text;
    }

    // Animate a head + soft trail along an SVG path using GSAP core only.
    // getPointAtLength is the geometry source; no MotionPathPlugin is needed.
    // `color` tints the packet with the sender's identity accent; the tone
    // class stays as the shape/label fallback.
    function travel({ pathEl, layer, tone, color, label, duration, reverse, onDone }) {
      const d = doc();
      if (!d || !pathEl || !layer) {
        if (typeof onDone === 'function') onDone();
        return null;
      }
      let len = 0;
      try {
        len = pathEl.getTotalLength();
      } catch {
        if (typeof onDone === 'function') onDone();
        return null;
      }
      if (!len) {
        if (typeof onDone === 'function') onDone();
        return null;
      }
      const NS = 'http://www.w3.org/2000/svg';
      const group = d.createElementNS(NS, 'g');
      group.setAttribute('class', 'a2m-packet t-' + (tone || 'flow') + (color ? ' tint' : ''));
      if (color) group.style.setProperty('--packet-color', String(color));
      group.setAttribute('aria-hidden', 'true');
      const trail = d.createElementNS(NS, 'circle');
      trail.setAttribute('r', '5.5');
      trail.setAttribute('class', 'a2m-trail');
      const head = d.createElementNS(NS, 'circle');
      head.setAttribute('r', '3');
      head.setAttribute('class', 'a2m-head');
      group.appendChild(trail);
      // Comet tail: fading ghosts behind the head show direction at a glance.
      const ghosts = [];
      for (let i = 0; i < GHOSTS; i++) {
        const ghost = d.createElementNS(NS, 'circle');
        ghost.setAttribute('r', String(Math.max(0.8, 2.6 - i * 0.42)));
        ghost.setAttribute('class', 'a2m-trail a2m-ghost');
        ghost.style.opacity = String(Math.max(0.06, 0.5 - i * 0.1));
        group.appendChild(ghost);
        ghosts.push(ghost);
      }
      group.appendChild(head);
      let tag = null;
      let tagBg = null;
      if (label) {
        tagBg = d.createElementNS(NS, 'rect');
        tagBg.setAttribute('class', 'a2m-tag-bg');
        tagBg.setAttribute('rx', '4');
        tag = d.createElementNS(NS, 'text');
        tag.setAttribute('class', 'a2m-tag');
        tag.textContent = label;
        group.appendChild(tagBg);
        group.appendChild(tag);
      }
      layer.appendChild(group);

      const place = (p) => {
        let point = null;
        let back = null;
        try {
          const q = reverse ? 1 - p : p;
          point = pathEl.getPointAtLength(Math.max(0, Math.min(1, q)) * len);
          const qb = reverse ? Math.min(1, q + 0.07) : Math.max(0, q - 0.07);
          back = pathEl.getPointAtLength(qb * len);
        } catch {
          return;
        }
        if (point) {
          head.setAttribute('cx', String(point.x));
          head.setAttribute('cy', String(point.y));
          if (tag) {
            tag.setAttribute('x', String(point.x + 9));
            tag.setAttribute('y', String(point.y - 9));
            try {
              const box = tag.getBBox();
              tagBg.setAttribute('x', String(box.x - 4));
              tagBg.setAttribute('y', String(box.y - 2));
              tagBg.setAttribute('width', String(box.width + 8));
              tagBg.setAttribute('height', String(box.height + 4));
            } catch {
              tagBg.setAttribute('x', String(point.x + 5));
              tagBg.setAttribute('y', String(point.y - 22));
              tagBg.setAttribute('width', '64');
              tagBg.setAttribute('height', '14');
            }
          }
        }
        if (back) {
          trail.setAttribute('cx', String(back.x));
          trail.setAttribute('cy', String(back.y));
        }
        for (let i = 0; i < ghosts.length; i++) {
          try {
            const q = reverse ? 1 - p : p;
            const off = (i + 1) * GHOST_STEP;
            const qg = Math.max(0, Math.min(1, reverse ? q + off : q - off));
            const g = pathEl.getPointAtLength(qg * len);
            ghosts[i].setAttribute('cx', String(g.x));
            ghosts[i].setAttribute('cy', String(g.y));
          } catch { break; }
        }
      };

      place(0);
      const g = root && root.gsap;
      if (!g || typeof g.to !== 'function') {
        setTimeout(() => {
          group.remove();
          if (typeof onDone === 'function') onDone();
        }, Math.min(120, duration));
        return null;
      }
      const prog = { p: 0 };
      const tl = g.timeline({ onComplete: () => { group.remove(); if (typeof onDone === 'function') onDone(); } });
      track(tl);
      tl.to(prog, {
        p: 1,
        duration: Math.max(0.12, duration / 1000),
        ease: 'power1.inOut',
        onUpdate: () => place(prog.p)
      });
      tl.to(group, { opacity: 0, duration: 0.16, ease: 'power1.out' }, '-=0.16');
      return tl;
    }

    // Optional identity colors: the sender pulse and the recipient ack read
    // in the participants' accents. Vars are cleared with the pulse classes.
    function tintVar(el, name, color, ms) {
      if (!el || !el.style || !color) return;
      el.style.setProperty(name, String(color));
      setTimeout(() => el.style.removeProperty(name), ms);
    }

    function senderPulse(el, color) {
      pulseClass(el, 'is-sending', SENDER_MS + 60);
      tintVar(el, '--send-accent', color, SENDER_MS + 80);
      const chip = el && el.querySelector ? el.querySelector('.state-chip, .coord-mark, .orch-dispatch-anchor') : null;
      if (chip) pulseClass(chip, 'is-sending', SENDER_MS + 60);
    }

    function recipientAck(el, color) {
      pulseClass(el, 'is-receiving', RECIPIENT_MS + 80);
      tintVar(el, '--ack-accent', color, RECIPIENT_MS + 100);
    }

    function staticLink(edgeGroup) {
      if (!edgeGroup || !edgeGroup.classList) return;
      edgeGroup.classList.add('is-static-flash');
      setTimeout(() => edgeGroup.classList.remove('is-static-flash'), 850);
    }

    function motionAllowed() {
      const d = doc();
      if (!d || d.hidden) return false;
      try {
        if (d.body && d.body.classList.contains('motion-off')) return false;
      } catch {}
      return true;
    }

    // Full sender → packet → recipient sequence. Falls back to static
    // highlights when motion is off, GSAP is missing, or the tab is hidden.
    // `color` is the sender's accent for the traveling packet; `ackColor` is
    // the recipient's accent for the arrival acknowledgment.
    function send({ fromEl, toEl, pathEl, edgeGroup, edgeId, tone, color, ackColor, label, motion = true, reverse = false }) {
      const d = doc();
      if (!d) return;
      const key = edgeId || coalesceKey({ kind: 'packet', agent: label });
      const count = burst(key);
      const text = packetLabel(label, count);
      senderPulse(fromEl, color);
      if (!motion || !motionAllowed() || !hasGsap()) {
        if (edgeGroup) staticLink(edgeGroup);
        setTimeout(() => recipientAck(toEl, ackColor), 120);
        return;
      }
      if (!pathEl) {
        setTimeout(() => recipientAck(toEl, ackColor), SENDER_MS);
        return;
      }
      const layer = d.querySelector('#arch-pulse-layer');
      if (!layer || !canPacket(key)) {
        if (edgeGroup) staticLink(edgeGroup);
        setTimeout(() => recipientAck(toEl, ackColor), SENDER_MS);
        return;
      }
      let len = 0;
      try {
        len = pathEl.getTotalLength();
      } catch {
        len = 0;
      }
      const duration = packetDuration(len);
      state.perEdge.set(key, (state.perEdge.get(key) || 0) + 1);
      state.total += 1;
      const release = () => {
        state.perEdge.set(key, Math.max(0, (state.perEdge.get(key) || 1) - 1));
        state.total = Math.max(0, state.total - 1);
      };
      const g = root.gsap;
      const tl = g.timeline({ onComplete: release });
      track(tl);
      tl.call(() => {}, null, SENDER_MS / 1000);
      tl.add(() => {
        travel({
          pathEl,
          layer,
          tone,
          color,
          label: text,
          duration,
          reverse,
          onDone: () => recipientAck(toEl, ackColor)
        });
      });
      // Keep the timeline alive until the packet lands so cancelFor() can
      // interrupt it and the per-edge budget is released exactly once.
      tl.to({}, { duration: duration / 1000 + 0.2 });
    }

    function settle(el, ok) {
      if (!el) return;
      const d = doc();
      if (!d) return;
      pulseClass(el, ok ? 'is-settling-ok' : 'is-settling-bad', SETTLE_MS + 120);
      if (!hasGsap() || !motionAllowed()) return;
      try {
        const chip = el.querySelector ? el.querySelector('.state-chip') : null;
        const target = chip || el;
        const tl = root.gsap.timeline();
        track(tl);
        tl.fromTo(target, { scale: 0.96 }, { scale: 1, duration: SETTLE_MS / 1000, ease: 'power2.out', clearProps: 'scale' });
      } catch {}
    }

    function cancelFor(predicate) {
      for (const tl of [...state.timelines]) {
        try {
          if (typeof predicate === 'function' && !predicate(tl)) continue;
          if (tl && typeof tl.kill === 'function') tl.kill();
        } catch {}
        state.timelines.delete(tl);
      }
      const d = doc();
      if (!d) return;
      d.querySelectorAll('#arch-pulse-layer .a2m-packet').forEach((n) => n.remove());
      state.perEdge.clear();
      state.total = 0;
      d.querySelectorAll('.is-sending, .is-receiving').forEach((n) => {
        n.classList.remove('is-sending', 'is-receiving');
        if (n.style) { n.style.removeProperty('--send-accent'); n.style.removeProperty('--ack-accent'); }
      });
    }

    function clear() {
      cancelFor();
      state.lastAt.clear();
      state.burstCount.clear();
    }

    return {
      send,
      settle,
      senderPulse,
      recipientAck,
      staticLink,
      cancelFor,
      clear,
      burst,
      motionAllowed
    };
  }

  let singleton = null;
  function motion() {
    if (!singleton) singleton = createController();
    return singleton;
  }

  const api = {
    PACKET_MIN_MS,
    PACKET_MAX_MS,
    SENDER_MS,
    RECIPIENT_MS,
    SETTLE_MS,
    BURST_WINDOW_MS,
    MAX_PACKETS_TOTAL,
    MAX_PACKETS_PER_EDGE,
    packetDuration,
    activityForTask,
    ACTIVITY_FOR_TASK,
    ACTIVITY_LABELS,
    labelForFx,
    coalesceKey,
    hasGsap,
    createController,
    motion
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.ARCH_MOTION = api;
})(typeof window !== 'undefined' ? window : globalThis);
