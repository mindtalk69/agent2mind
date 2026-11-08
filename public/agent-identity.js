/*
 * Shared agent identity registry.
 *
 * Every agent panel gets a stable, theme-aware identity from its persistent
 * agent ID — never from display name, position or model. Assignments persist
 * (localStorage, versioned), so adding, removing or reordering agents never
 * recolors an existing one. New agents take the free palette slot farthest
 * from the agents already displayed; Hermes and JEV keep their reserved
 * orchestration colors and never enter the worker palette.
 *
 * The palette is curated, not generated: each entry carries coordinated dark
 * and light accents, and the tint/border/glow tokens derive from the accent
 * through the same color-mix formulas the stylesheet uses. When agents
 * outnumber palette slots, colors are reused thoughtfully (preferring slots
 * with no displayed holder) and supplemented with marker shapes — identity
 * never relies on color alone, and names and logos always stay visible.
 *
 * Pure allocator + pluggable store: the browser attaches it to
 * `window.AGENT_IDENTITY`; `node:test` imports it directly. Rendering code
 * needs no per-agent branches: the applier writes `--identity-accent` and
 * `data-identity-marker` onto each panel, and the existing token-driven
 * styles, working timeline and packets follow automatically. Status
 * (waiting/success/error labels and icons) is untouched.
 */
(function (root) {
  'use strict';

  const STORE_KEY = 'a2m-identities/v1';
  const STORE_VERSION = 1;

  // Slots 0–9 preserve the established worker identities; 10–13 extend the
  // same cool family for newcomers. Order is allocation tie-break only.
  const PALETTE = [
    { id: 'blue', dark: '#79ADFF', light: '#315FC5' },
    { id: 'violet', dark: '#C49AFF', light: '#8245BD' },
    { id: 'indigo', dark: '#8E9CFF', light: '#535EC4' },
    { id: 'cyan', dark: '#60D7E8', light: '#087C90' },
    { id: 'rose', dark: '#E69BCB', light: '#A33F80' },
    { id: 'mint', dark: '#6BD5B4', light: '#167C60' },
    { id: 'slate', dark: '#A9B9E8', light: '#596B9C' },
    { id: 'sky', dark: '#8DCBE8', light: '#356F91' },
    { id: 'sage', dark: '#B7C989', light: '#65782F' },
    { id: 'sand', dark: '#D8B68D', light: '#876033' },
    { id: 'leaf', dark: '#8FD694', light: '#2F7A3D' },
    { id: 'orchid', dark: '#C77FE0', light: '#9333A8' },
    { id: 'clay', dark: '#D8958A', light: '#96502F' },
    { id: 'steel', dark: '#A3AEC2', light: '#5A6678' }
  ];

  // Reserved orchestration identities. The allocator never assigns these.
  const RESERVED = {
    hermes: { dark: '#B69AFF', light: '#7040BE' },
    jev: { dark: '#48DDC5', light: '#087F72' }
  };

  // Explicit overrides pin established identities to their slots. Simulator
  // agents carry fixed demo colors instead: they never co-display with live
  // workers, so they consume no palette slot.
  const OVERRIDES = {
    codex: { slot: 0 }, agy: { slot: 1 }, dsh: { slot: 2 }, pi: { slot: 3 },
    grok: { slot: 4 }, muse: { slot: 5 }, opencode: { slot: 6 },
    codebuddy: { slot: 7 }, kimi: { slot: 8 }, goose: { slot: 9 },
    'sim-a': { colors: { dark: '#79ADFF', light: '#315FC5' } },
    'sim-b': { colors: { dark: '#6BD5B4', light: '#167C60' } },
    'sim-c': { colors: { dark: '#C49AFF', light: '#8245BD' } },
    'sim-d': { colors: { dark: '#E69BCB', light: '#A33F80' } },
    'sim-e': { colors: { dark: '#8FA0B8', light: '#5B6B82' } }
  };

  // Marker shapes supplement color when a slot is shared. `dot` is the
  // default; reuse walks the list per slot.
  const MARKERS = ['dot', 'ring', 'square', 'diamond'];

  const isHex = (v) => typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v);

  /* ---------- perceptual distance (CIE76 in CIELAB, dark variants) ---------- */

  function hexToRgb(hex) {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function hexToLab(hex) {
    const [r, g, b] = hexToRgb(hex).map((v) => {
      const s = v / 255;
      return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    });
    const x = (r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047;
    const y = (r * 0.2126 + g * 0.7152 + b * 0.0722) / 1.0;
    const z = (r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883;
    const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
    return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
  }

  function colorDistance(aHex, bHex) {
    const a = hexToLab(aHex);
    const b = hexToLab(bHex);
    return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  }

  const slotDistance = (i, j) => {
    if (i === j) return 0;
    return colorDistance(PALETTE[i].dark, PALETTE[j].dark);
  };

  /* ---------- coordinated tokens ---------- */

  // One accent plus the derived surface tint, border and glow. The formulas
  // match the stylesheet's `--identity-*` derivations so inline and static
  // application agree.
  function tokensForAccent(accent) {
    return {
      accent,
      tint: `color-mix(in srgb, ${accent} 8%, var(--surface))`,
      border: `color-mix(in srgb, ${accent} 34%, var(--border))`,
      glow: `color-mix(in srgb, ${accent} 30%, transparent)`
    };
  }

  function tokensForSlot(slot, theme) {
    const entry = PALETTE[slot];
    if (!entry) return null;
    return { slot, ...tokensForAccent(theme === 'light' ? entry.light : entry.dark) };
  }

  /* ---------- persistent store (pluggable; localStorage by default) ---------- */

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

  function loadAssignments(storage) {
    const store = storage || defaultStorage();
    let raw = null;
    try { raw = store.getItem(STORE_KEY); } catch { raw = null; }
    if (!raw) return {};
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || parsed.version !== STORE_VERSION || !parsed.assignments) return {};
      const out = {};
      for (const [id, value] of Object.entries(parsed.assignments)) {
        if (!value || !Number.isInteger(value.slot) || value.slot < 0 || value.slot >= PALETTE.length) continue;
        out[id] = { slot: value.slot, marker: MARKERS.includes(value.marker) ? value.marker : 'dot' };
      }
      return out;
    } catch {
      return {};
    }
  }

  function saveAssignments(storage, assignments) {
    const store = storage || defaultStorage();
    try {
      store.setItem(STORE_KEY, JSON.stringify({ version: STORE_VERSION, assignments }));
      return true;
    } catch {
      return false;
    }
  }

  /* ---------- allocator (pure) ---------- */

  // Resolve every id to an identity. Overrides and stored assignments never
  // move; unknown ids (sorted for determinism) take the free slot farthest
  // from the slots already displayed. Past palette exhaustion, reuse the
  // least-burdened slot — preferring one with no displayed holder — with the
  // next marker shape for that slot.
  function allocate(ids, options) {
    const opts = options || {};
    const stored = opts.stored || {};
    const displayed = new Set(opts.displayed || ids || []);
    const unique = [...new Set((ids || []).filter((id) => typeof id === 'string' && id))].sort();
    const resolved = {};
    const taken = new Map(); // slot -> [{ id, displayed }]
    const claim = (id, slot, marker, kind) => {
      resolved[id] = { kind, slot, marker };
      if (!taken.has(slot)) taken.set(slot, []);
      taken.get(slot).push({ id, displayed: displayed.has(id) });
    };

    for (const id of unique) {
      const override = OVERRIDES[id];
      if (override && override.colors) {
        resolved[id] = { kind: 'override-colors', slot: null, marker: 'dot', colors: override.colors };
      } else if (override && Number.isInteger(override.slot)) {
        claim(id, override.slot, 'dot', 'override');
      } else if (stored[id] && Number.isInteger(stored[id].slot) && PALETTE[stored[id].slot]) {
        claim(id, stored[id].slot, MARKERS.includes(stored[id].marker) ? stored[id].marker : 'dot', 'stored');
      }
    }

    const pickMarker = (slot) => {
      const used = new Set((taken.get(slot) || []).map((holder) => resolved[holder.id] && resolved[holder.id].marker));
      return MARKERS.find((m) => !used.has(m)) || MARKERS[(taken.get(slot) || []).length % MARKERS.length];
    };

    const displayedSlots = () => {
      const slots = new Set();
      for (const [slot, holders] of taken) {
        if (holders.some((h) => h.displayed)) slots.add(slot);
      }
      return slots;
    };

    for (const id of unique) {
      if (resolved[id]) continue;
      const free = PALETTE.map((_, slot) => slot).filter((slot) => !taken.has(slot));
      if (free.length) {
        const near = displayedSlots();
        let best = free[0];
        let bestScore = -1;
        for (const slot of free) {
          let min = Infinity;
          for (const other of near) min = Math.min(min, slotDistance(slot, other));
          if (min === Infinity) min = 1000 + slot; // nothing displayed yet: stable order
          const score = min - slot * 1e-6; // deterministic tie-break: lowest slot
          if (score > bestScore) { bestScore = score; best = slot; }
        }
        claim(id, best, 'dot', 'allocated');
      } else {
        // Exhausted: reuse the least-burdened slot, preferring one whose
        // holders are all off-screen, with the next marker shape.
        const byBurden = PALETTE.map((_, slot) => slot).sort((a, b) => {
          const ha = taken.get(a) || [];
          const hb = taken.get(b) || [];
          const da = ha.some((h) => h.displayed) ? 1 : 0;
          const db = hb.some((h) => h.displayed) ? 1 : 0;
          return da - db || ha.length - hb.length || a - b;
        });
        const slot = byBurden[0];
        claim(id, slot, pickMarker(slot), 'reused');
      }
    }
    return resolved;
  }

  /* ---------- registry (stateful, persisted) ---------- */

  function createRegistry(options) {
    const opts = options || {};
    const storage = opts.storage || defaultStorage();
    let assignments = loadAssignments(storage);

    const ensure = (ids, displayed) => {
      const resolved = allocate(ids, { stored: assignments, displayed: displayed || ids });
      let changed = false;
      for (const [id, value] of Object.entries(resolved)) {
        if (value.kind !== 'allocated' && value.kind !== 'reused') continue;
        const prev = assignments[id];
        if (!prev || prev.slot !== value.slot || prev.marker !== value.marker) {
          assignments[id] = { slot: value.slot, marker: value.marker };
          changed = true;
        }
      }
      if (changed) saveAssignments(storage, assignments);
      return resolved;
    };

    const identityFor = (id, theme) => {
      const override = OVERRIDES[id];
      if (override && override.colors) {
        const accent = theme === 'light' ? override.colors.light : override.colors.dark;
        return { kind: 'override-colors', slot: null, marker: 'dot', ...tokensForAccent(accent) };
      }
      const slot = override && Number.isInteger(override.slot)
        ? override.slot
        : (assignments[id] && assignments[id].slot);
      if (slot == null || !PALETTE[slot]) return null;
      const marker = (override && override.slot != null)
        ? 'dot'
        : (assignments[id] && assignments[id].marker) || 'dot';
      const accent = theme === 'light' ? PALETTE[slot].light : PALETTE[slot].dark;
      return { kind: override ? 'override' : 'assigned', slot, marker, ...tokensForAccent(accent) };
    };

    return {
      ensure,
      identityFor,
      assignments: () => ({ ...assignments }),
      reload: () => { assignments = loadAssignments(storage); }
    };
  }

  /* ---------- browser applier ---------- */

  let singleton = null;
  function registry(options) {
    if (!singleton || (options && options.storage)) {
      singleton = createRegistry(options);
    }
    return singleton;
  }

  function resolvedTheme() {
    try {
      return root && root.document && root.document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  }

  // Paint one panel from the registry. Only the accent travels inline; the
  // tint/border/glow derive from it in CSS, so all four tokens stay
  // coordinated by construction. Marker shapes supplement reused colors.
  function applyToPanel(el, reg, theme) {
    if (!el || !reg) return false;
    const id = el.dataset ? el.dataset.archAgent : null;
    if (!id) return false;
    const identity = reg.identityFor(id, theme || resolvedTheme());
    if (!identity) return false;
    el.style.setProperty('--identity-accent', identity.accent);
    if (identity.marker && identity.marker !== 'dot') el.dataset.identityMarker = identity.marker;
    else if (el.dataset) delete el.dataset.identityMarker;
    const label = el.querySelector ? el.querySelector('.agent-id b') : null;
    if (label && identity.marker && identity.marker !== 'dot') {
      label.title = `${id} · shares its accent (marker: ${identity.marker})`;
    }
    return true;
  }

  function collectIds(doc) {
    const ids = new Set();
    if (!doc || !doc.querySelectorAll) return [];
    doc.querySelectorAll('#arch-world [data-arch-agent]').forEach((el) => {
      if (el.dataset.archAgent) ids.add(el.dataset.archAgent);
    });
    return [...ids];
  }

  function applyToDocument(reg, doc) {
    const d = doc || (typeof document !== 'undefined' ? document : null);
    if (!d) return 0;
    const r = reg || registry();
    const theme = resolvedTheme();
    let count = 0;
    d.querySelectorAll('#arch-world [data-arch-agent]').forEach((el) => {
      if (applyToPanel(el, r, theme)) count += 1;
    });
    return count;
  }

  const api = {
    STORE_KEY,
    STORE_VERSION,
    PALETTE,
    RESERVED,
    OVERRIDES,
    MARKERS,
    colorDistance,
    slotDistance,
    tokensForAccent,
    tokensForSlot,
    loadAssignments,
    saveAssignments,
    allocate,
    createRegistry,
    registry,
    applyToPanel,
    applyToDocument,
    collectIds,
    resolvedTheme
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.AGENT_IDENTITY = api;
})(typeof window !== 'undefined' ? window : globalThis);
