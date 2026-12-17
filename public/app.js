let S = null;
let ARCH_PROJECT = '';
let ARCH_TIMER = null;
let ARCH_PLAN = null;
let ARCH_CONTROLLER = 'opus';
try { const c = localStorage.getItem('a2m-controller'); if (c === 'opus' || c === 'fable') ARCH_CONTROLLER = c; } catch {}

// Architecture command center. The view model is pure (public/arch-model.js);
// this object only owns things that must survive a re-render: selection, map
// pan/zoom, the activity poll, and the real in-flight control actions.
const AM = (typeof window !== 'undefined' && window.ARCH_MODEL) || null;
const ARCH_UI = {
  mounted: false,
  mode: 'canvas',
  viewKey: '',
  view: { scale: 1, x: 0, y: 0, manual: false },
  viewMode: 'read',
  selection: { kind: 'orchestrator', id: 'orchestrator' },
  selectionExplicit: false,
  activity: { name: '', data: null, at: 0, loading: false, error: null, gen: 0 },
  model: null,
  paused: false,
  drag: null,
  suppressClick: false,
  motion: true,
  motionOverride: false,
  interactTimer: null,
  // Drawer visibility is independent of selection: only explicit Details
  // actions and the toggle open it; selection merely updates its content.
  drawerOpen: false,
  drawerOpener: null,
  // Inline expansion per coordination component. Hermes, JEV and the parent
  // expand independently and never auto-expand on events.
  expanded: { orch: false, hermes: false, jev: false, reviewer: false },
  activeOnly: false,
  hideInactiveEdges: false,
  fleetView: 'cards', // 'cards' | 'characters' | 'atomic' | 'neural' | 'runtree' — Cards/Characters preserved, Atomic/Neural/RunTree added
  atomicSpeed: 1,
  atomicExpanded: false, // ATOMIC summary strip → full coordination panel
  neuralSpeed: 0.75,
  runtree: { collapsed: {} } // Run Tree collapsed branches by task id; selection rides ARCH_UI.selection
};
try {
  const savedView = localStorage.getItem('a2m-fleet-view');
  if (savedView === 'cards' || savedView === 'characters' || savedView === 'atomic' || savedView === 'neural' || savedView === 'runtree') ARCH_UI.fleetView = savedView;
  const savedAtomicSpeed = Number(localStorage.getItem('a2m-atomic-speed'));
  if (Number.isFinite(savedAtomicSpeed) && savedAtomicSpeed > 0) ARCH_UI.atomicSpeed = savedAtomicSpeed;
} catch {}
try {
  // Historical values ('expanded'/'collapsed') predate the drawer and mean
  // shut; only an explicit recent 'open' reopens it.
  ARCH_UI.drawerOpen = localStorage.getItem('a2m-inspector') === 'open';
} catch {}
const ARCH_SESSION = { deploy: null, project: '' };
let ARCH_OP_GEN = 0;
let ARCH_EVENTS = [];

// Per-project viewport memory: switching maps restores the previous pan, zoom
// and selection instead of refitting. Entries are small and bounded by the
// project count, so no eviction is needed.
const ARCH_VIEWS = new Map();
function archExpansionDefaults() {
  // Only called at runtime, once ARCH_LAYOUT is initialized.
  const full = ARCH_LAYOUT.density === 'full';
  return { orch: full, hermes: full, jev: full, reviewer: full };
}
function archSaveView(key) {
  if (!key) return;
  ARCH_VIEWS.set(key, {
    view: { ...ARCH_UI.view },
    viewMode: ARCH_UI.viewMode,
    selection: { ...(ARCH_UI.selection || { kind: null, id: null }) },
    selectionExplicit: !!ARCH_UI.selectionExplicit,
    expanded: { ...ARCH_UI.expanded },
    runtree: { collapsed: { ...((ARCH_UI.runtree && ARCH_UI.runtree.collapsed) || {}) } }
  });
}
function archRestoreView(key) {
  const saved = key ? ARCH_VIEWS.get(key) : null;
  if (saved) {
    ARCH_UI.view = { ...saved.view };
    ARCH_UI.viewMode = saved.viewMode === 'fit' ? 'fit' : 'read';
    ARCH_UI.selection = { ...saved.selection };
    ARCH_UI.selectionExplicit = !!saved.selectionExplicit;
    ARCH_UI.expanded = { ...archExpansionDefaults(), ...(saved.expanded || {}) };
    ARCH_UI.runtree = { collapsed: { ...((saved.runtree && saved.runtree.collapsed) || {}) } };
    return true;
  }
  ARCH_UI.view = { scale: 1, x: 0, y: 0, manual: false };
  ARCH_UI.viewMode = 'read';
  ARCH_UI.selection = { kind: 'orchestrator', id: 'orchestrator' };
  ARCH_UI.selectionExplicit = false;
  ARCH_UI.expanded = archExpansionDefaults();
  return false;
}

// Interface chrome animation (tab indicator, drawer, acknowledgments) runs on
// GSAP when it is available and motion is allowed, and degrades to an instant
// final state otherwise. This never touches execution state or packet motion,
// which arch-motion.js owns.
function uiAnimAllowed() {
  if (!ARCH_UI.motion) return false;
  try {
    if (!ARCH_UI.motionOverride && typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
  } catch {}
  return true;
}
function uiGsap() {
  if (!uiAnimAllowed()) return null;
  const g = typeof window !== 'undefined' ? window.gsap : null;
  return g && typeof g.to === 'function' ? g : null;
}

// Theme modes: dark | light | system, plus an optional named preset. The boot
// script in index.html resolves both before the first paint; this controller
// keeps the selectors, OS follower and theme-color metadata in sync without
// touching app state. dataset.theme stays a dark|light polarity for
// back-compat; dataset.themePreset names the palette. "default" follows the
// mode's own palette; a pinned preset forces its own polarity.
const THEME_MODES = new Set(['dark', 'light', 'system']);
const THEME_KEY = 'a2m-theme';
const THEME_PRESET_KEY = 'a2m-theme-preset';
const THEME_PRESETS = {
  'default': { polarity: null, darkBg: '#080D19', lightBg: '#F4F7FC' },
  'perspectives': { polarity: 'dark', bg: '#141218' },
  'cosmos-horizon': { polarity: 'dark', bg: '#1E152A' },
  'aether-spatial': { polarity: 'light', bg: '#F0F4FA' },
  'aurora-glacier': { polarity: 'light', bg: '#EBF1F5' },
  'solaris-titanium': { polarity: 'light', bg: '#F4F2ED' }
};
const themeMedia = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: light)') : null;
let themeTweenTimer = null;

function themeMode() {
  const mode = document.documentElement.dataset.themeMode;
  return THEME_MODES.has(mode) ? mode : 'dark';
}

function themePreset() {
  const preset = document.documentElement.dataset.themePreset;
  return THEME_PRESETS[preset] ? preset : 'default';
}

function themeResolved(mode, preset = themePreset()) {
  if (preset !== 'default' && THEME_PRESETS[preset]) return THEME_PRESETS[preset].polarity;
  if (mode !== 'system') return mode === 'light' ? 'light' : 'dark';
  return themeMedia && themeMedia.matches ? 'light' : 'dark';
}

function themeTransitionAllowed() {
  if (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
  return ARCH_UI.motion !== false;
}

function syncThemeOptions(mode) {
  document.querySelectorAll('input[name="theme-mode"]').forEach((input) => {
    input.checked = input.value === mode;
  });
  const select = document.querySelector('#theme-preset');
  if (select) select.value = themePreset();
  const group = document.querySelector('.theme-switch');
  if (group) group.setAttribute('aria-label', mode === 'system' ? 'Theme: System, follows the operating system' : `Theme: ${mode}`);
}

function themeColorFor(preset, resolved) {
  if (preset !== 'default' && THEME_PRESETS[preset]) return THEME_PRESETS[preset].bg;
  return resolved === 'light' ? THEME_PRESETS.default.lightBg : THEME_PRESETS.default.darkBg;
}

function applyThemeMode(mode, { persist = true, animate = true } = {}) {
  const selected = THEME_MODES.has(mode) ? mode : 'dark';
  const preset = themePreset();
  const resolved = themeResolved(selected, preset);
  document.documentElement.dataset.theme = resolved;
  document.documentElement.dataset.themeMode = selected;
  document.documentElement.dataset.themePreset = preset;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', themeColorFor(preset, resolved));
  syncThemeOptions(selected);
  // Inline identity accents are theme-specific; repaint them with the switch.
  // Positions, selection and run state are untouched — this is not a re-render.
  try {
    const aid = (typeof window !== 'undefined' && window.AGENT_IDENTITY) || null;
    if (aid) aid.applyToDocument();
  } catch {}
  // The WebGL basemap is theme-owned too: swap bright/dark styles so the
  // map never clashes with the selected theme.
  try {
    if (typeof window !== 'undefined' && window.A2MGeoMap && window.A2MGeoMap.syncTheme) window.A2MGeoMap.syncTheme();
  } catch { /* map is optional */ }
  if (persist) { try { localStorage.setItem(THEME_KEY, selected); } catch {} }
  if (animate && themeTransitionAllowed()) {
    document.documentElement.classList.add('theme-tween');
    clearTimeout(themeTweenTimer);
    themeTweenTimer = setTimeout(() => document.documentElement.classList.remove('theme-tween'), 280);
  }
}

function applyThemePreset(preset, { persist = true, animate = true } = {}) {
  const name = THEME_PRESETS[preset] ? preset : 'default';
  document.documentElement.dataset.themePreset = name;
  if (persist) { try { localStorage.setItem(THEME_PRESET_KEY, name); } catch {} }
  applyThemeMode(themeMode(), { persist: false, animate });
}

function initTheme() {
  const mode = themeMode();
  if (!THEME_PRESETS[document.documentElement.dataset.themePreset]) {
    document.documentElement.dataset.themePreset = 'default';
  }
  applyThemeMode(mode, { persist: false, animate: false });
  document.querySelectorAll('input[name="theme-mode"]').forEach((input) => {
    input.addEventListener('change', () => {
      if (input.checked) applyThemeMode(input.value, { persist: true, animate: true });
    });
  });
  const presetSelect = document.querySelector('#theme-preset');
  if (presetSelect) {
    presetSelect.addEventListener('change', () => {
      applyThemePreset(presetSelect.value, { persist: true, animate: true });
    });
  }
  if (themeMedia) {
    const onSystemChange = () => {
      if (themeMode() === 'system') applyThemeMode('system', { persist: false, animate: true });
    };
    if (themeMedia.addEventListener) themeMedia.addEventListener('change', onSystemChange);
    else if (themeMedia.addListener) themeMedia.addListener(onSystemChange);
  }
}

try {
  const savedMotion = localStorage.getItem('a2m-motion');
  const prefersReduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (savedMotion === 'on' || savedMotion === 'off') {
    ARCH_UI.motion = savedMotion === 'on';
    ARCH_UI.motionOverride = true;
  } else {
    ARCH_UI.motion = !prefersReduced;
  }
} catch {}
const ORID = (id) => (id || '').replace(/^openrouter\//, '');
const orModel = (id) => (S?.openrouter?.models?.models || []).find((m) => m.id === ORID(id));
// Human-set rates in data/strategy.json are a real source, not a guess; prefer
// the live catalog price, then fall back to these USD-per-1M-token rates.
const strategyPrice = (id) => {
  const prices = S?.strategy?.prices || {};
  const p = id && (prices[ORID(id)] || prices[id]);
  if (!p || !Number.isFinite(Number(p.in)) || !Number.isFinite(Number(p.out))) return null;
  return { promptPerM: Number(p.in), completionPerM: Number(p.out), free: false };
};
const fmt$ = (n) => '$' + (n >= 100 ? n.toFixed(0) : n >= 1 ? n.toFixed(2) : n.toFixed(3));
const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const human = (n) => (n >= 1e9 ? (n / 1e9).toFixed(2) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(n ?? 0));
const short = (v, n = 26) => { const s = String(v ?? '—'); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const WHY = {
  billing: 'top up credits, or move the lane to a free/hosted model',
  auth: 're-login that CLI, then re-run one tiny task to confirm',
  model: 'model removed or at capacity — pick another id',
  timeout: 'task too large: split it, or raise --timeout',
  process: 'read the worker log before resending the same task',
  scope: 'brief too vague: name the exact files and acceptance check',
  repair: 'you repaired it by hand — tighten the acceptance criteria',
  slow: 'not a failure, but budget the time'
};

let CAP_PROFILES = null;
let CAP_LAST_FETCH = 0;
let CAP_INFLIGHT = null;
let CAP_FAILED_AT = 0;
let CAP_BACKOFF_MS = 60000;
let CAP_RENDERED_VERSION = null;
const CAP_TTL_MS = 60000;
const CAP_BACKOFF_MAX_MS = 15 * 60000;

function capSnapshotVersion() {
  return CAP_PROFILES && CAP_PROFILES.snapshot ? CAP_PROFILES.snapshot.version : null;
}

// Re-render the map (cards and drawer) only when the snapshot version changed.
// An unchanged version re-renders nothing, keeping drawer scroll position and focus.
function refreshArchForCapabilities() {
  if (capSnapshotVersion() === CAP_RENDERED_VERSION) return;
  renderArchitecture();
}

async function fetchCapabilities(force) {
  // Overlapping callers share one request.
  if (CAP_INFLIGHT) return CAP_INFLIGHT;
  const now = Date.now();
  // The window applies to every call; only the user Refresh control sets force.
  if (!force && CAP_PROFILES && (now - CAP_LAST_FETCH < CAP_TTL_MS)) return CAP_PROFILES;
  // After a failure, wait out the capped backoff (60 s, doubling, max 15 min).
  if (!force && CAP_FAILED_AT && (now - CAP_FAILED_AT < CAP_BACKOFF_MS)) return CAP_PROFILES;
  if (force) {
    CAP_FAILED_AT = 0;
    CAP_BACKOFF_MS = CAP_TTL_MS;
  }
  CAP_INFLIGHT = (async () => {
    try {
      const r = await fetch('/api/capabilities/profiles', { signal: AbortSignal.timeout(8000) });
      const data = r.ok ? await r.json() : null;
      if (data && data.ok) {
        CAP_PROFILES = data;
        CAP_LAST_FETCH = Date.now();
        CAP_FAILED_AT = 0;
        CAP_BACKOFF_MS = CAP_TTL_MS;
        return CAP_PROFILES;
      }
      throw new Error('capability profiles unavailable');
    } catch {
      // Keep the last good body; retry on an escalating, capped backoff.
      CAP_BACKOFF_MS = CAP_FAILED_AT
        ? Math.min(CAP_BACKOFF_MS * 2, CAP_BACKOFF_MAX_MS)
        : CAP_TTL_MS;
      CAP_FAILED_AT = Date.now();
    } finally {
      CAP_INFLIGHT = null;
    }
    return CAP_PROFILES;
  })();
  return CAP_INFLIGHT;
}

setInterval(() => {
  fetchCapabilities().then(refreshArchForCapabilities).catch(() => {});
  if (typeof document === 'undefined' || !document.hidden) fetchNotices().catch(() => {});
}, 60000);

/* ---------- operator notices (GET /api/notices) ----------------------------------- */
// The feed is one plain-words list for every agent (src/notices.mjs). The bell
// shows the unread count, Fleet cards get a pill, Architecture nodes get a ring.
let NOTICES = { notices: [], unread: 0, at: null };
let NOTICES_INFLIGHT = null;
let NOTICE_ALERTS = new Set();
// B1: every GET /api/notices takes the next sequence number; a response
// applies only if newer than the last applied one and past the dismiss
// floor, so a poll started before a dismiss can never overwrite the state
// fetched after it — even when the forced refresh fails.
let NOTICES_SEQ = 0;
let NOTICES_APPLIED = 0;
let NOTICES_FLOOR = 0;

function noticeView() {
  return (typeof A2M_NOTICES !== 'undefined' && A2M_NOTICES) || null;
}

function noticeBadgeHtml(nb) {
  if (!nb) return '';
  const view = noticeView();
  const label = view ? view.kindLabel(nb.kind) : nb.kind;
  return `<span class="notice-badge ${nb.severity === 'high' ? 'high' : 'medium'}" title="${esc(nb.title || '')}">${esc(label)}${nb.count > 1 ? ` · ${nb.count}` : ''}</span>`;
}

async function fetchNotices(force) {
  // Overlapping callers share one request.
  if (NOTICES_INFLIGHT && !force) return NOTICES_INFLIGHT;
  const seq = ++NOTICES_SEQ;
  // B3: register the shared promise before any request code runs, so a
  // synchronous setup throw (already-settled promise, finally already run)
  // cannot leave a stale promise registered — the next non-forced poll
  // always starts a new request.
  let settle = null;
  const mine = new Promise((resolve) => { settle = resolve; });
  NOTICES_INFLIGHT = mine;
  (async () => {
    try {
      const r = await fetch('/api/notices', { signal: AbortSignal.timeout(8000) });
      const data = r.ok ? await r.json() : null;
      const view = noticeView();
      const fresh = view && typeof view.shouldApply === 'function'
        ? view.shouldApply(seq, NOTICES_APPLIED, NOTICES_FLOOR)
        : (seq > NOTICES_APPLIED && seq > NOTICES_FLOOR);
      if (data && data.ok && fresh) {
        NOTICES = {
          notices: Array.isArray(data.notices) ? data.notices : [],
          unread: Number(data.unread) || 0,
          at: data.at || null
        };
        NOTICE_ALERTS = view ? view.archAlerts(NOTICES.notices).alerts : new Set();
        NOTICES_APPLIED = seq;
        paintNotices();
      }
    } catch {
      // Keep the last good feed; the next poll retries.
    } finally {
      if (NOTICES_INFLIGHT === mine) NOTICES_INFLIGHT = null;
    }
    return NOTICES;
  })().then(settle, settle);
  return mine;
}

function paintNotices() {
  const view = noticeView();
  if (!view) return;
  const countEl = $('#notices-count');
  if (countEl) {
    const label = view.bellLabel(NOTICES.unread);
    countEl.textContent = label;
    countEl.hidden = !label;
  }
  paintNoticesPop();
  paintFleetNoticeBadges();
  paintNoticeRings();
}

// N1: a poll must not collapse the open panel — keep open <details> groups
// open and restore focus to the same notice/control. A dismiss may rebuild,
// so a control that no longer exists simply leaves focus where it is.
function paintNoticesPop() {
  const view = noticeView();
  const pop = $('#notices-pop');
  if (!view || !pop || pop.hidden) return;
  const openGroups = new Set(
    [...pop.querySelectorAll('details')].filter((d) => d.open).map((d) => d.className)
  );
  const active = document.activeElement;
  let focusKey = null;
  if (active && pop.contains(active)) {
    if (active.dataset && active.dataset.dismiss) focusKey = 'dismiss:' + active.dataset.dismiss;
    else if (active.hasAttribute && active.hasAttribute('data-dismiss-all')) focusKey = 'dismiss-all';
    // N1: the group summaries are focusable controls too — track them by
    // their stable key so a poll keeps focus on Weekly audits / Dismissed.
    else if (active.dataset && active.dataset.focusKey) focusKey = 'focus:' + active.dataset.focusKey;
  }
  pop.innerHTML = view.panelHtml(NOTICES.notices, { esc, now: Date.now() });
  pop.querySelectorAll('details').forEach((d) => {
    if (openGroups.has(d.className)) d.open = true;
  });
  if (focusKey) {
    let target = null;
    if (focusKey === 'dismiss-all') target = pop.querySelector('[data-dismiss-all]');
    else if (focusKey.startsWith('dismiss:')) target = pop.querySelector(`[data-dismiss="${CSS.escape(focusKey.slice(8))}"]`);
    else if (focusKey.startsWith('focus:')) target = pop.querySelector(`[data-focus-key="${CSS.escape(focusKey.slice(6))}"]`);
    if (target) target.focus();
  }
}

// Live patch: a full Fleet re-render would drop the extra-flags inputs, so the
// poll updates the pills in place. renderFleet() bakes them in from the start.
function paintFleetNoticeBadges() {
  const view = noticeView();
  if (!view) return;
  const badges = view.agentBadges(NOTICES.notices);
  document.querySelectorAll('#fleet [data-agent]').forEach((card) => {
    const nb = badges[card.dataset.agent];
    let pill = card.querySelector(':scope .hd .notice-badge');
    if (!nb) { if (pill) pill.remove(); return; }
    if (!pill) {
      pill = document.createElement('span');
      const lane = card.querySelector(':scope .hd .lane');
      if (lane) lane.after(pill);
      else card.querySelector(':scope .hd')?.append(pill);
    }
    pill.className = `notice-badge ${nb.severity === 'high' ? 'high' : 'medium'}`;
    pill.textContent = view.kindLabel(nb.kind) + (nb.count > 1 ? ` · ${nb.count}` : '');
    pill.title = nb.title || '';
  });
}

function paintNoticeRings() {
  // B2: the same red ring in every Architecture view — Cards/Characters agent
  // panels plus Atomic and Neural per-agent nodes, which carry the agent id
  // in their own select datasets rather than data-arch-agent.
  document.querySelectorAll('#arch-world [data-arch-agent]').forEach((el) => {
    el.classList.toggle('has-notice-alert', NOTICE_ALERTS.has(el.dataset.archAgent));
  });
  document.querySelectorAll('#arch-atomic [data-atomic-select]').forEach((el) => {
    const id = el.dataset.atomicSelect;
    // B2b: the __idle overflow button hides folded agents — ring it when any
    // hidden id is alerted (renderOverflow stores them on the button).
    if (id === '__idle') {
      const hidden = String(el.dataset.overflowIds || '').split(' ').filter(Boolean);
      const alertIds = hidden.filter((x) => NOTICE_ALERTS.has(x));
      el.classList.toggle('has-notice-alert', alertIds.length > 0);
      // B2b-live: the live poll path never re-syncs the Atomic controller,
      // so refresh the title here too — same wording renderOverflow uses.
      const label = hidden.length + ' idle agents grouped — activate to inspect';
      const tip = alertIds.length ? label + ' — notice alert for ' + alertIds.join(', ') : label;
      el.title = tip;
      if (el.setAttribute) el.setAttribute('aria-label', tip);
      return;
    }
    if (id) el.classList.toggle('has-notice-alert', NOTICE_ALERTS.has(id));
  });
  // B2 (Neural): a DOM-only toggle would be cleared by the next paintNode,
  // which re-derives the ring from the cached def — update the cache too so
  // both paths agree. The toggle stays so a missing controller still paints.
  try {
    if (typeof NEURAL_CTRL !== 'undefined' && NEURAL_CTRL && typeof NEURAL_CTRL.syncAlerts === 'function') {
      NEURAL_CTRL.syncAlerts(NOTICE_ALERTS);
    }
  } catch {}
  document.querySelectorAll('#arch-neural [data-neural-select]').forEach((el) => {
    el.classList.toggle('has-notice-alert', NOTICE_ALERTS.has(el.dataset.neuralSelect));
  });
}

function renderNoticesPop() {
  const view = noticeView();
  const pop = $('#notices-pop');
  if (!pop || !view) return;
  pop.innerHTML = view.panelHtml(NOTICES.notices, { esc, now: Date.now() });
}

function setNoticesOpen(open) {
  const btn = $('#notices-btn');
  const pop = $('#notices-pop');
  if (!btn || !pop) return;
  const show = open === undefined ? pop.hidden : open;
  if (show) renderNoticesPop();
  pop.hidden = !show;
  btn.setAttribute('aria-expanded', show ? 'true' : 'false');
  // Opening moves focus into the popover (first control, else the popover
  // itself); Escape (handleShellEscape) closes and returns to the bell.
  if (show) {
    const first = pop.querySelector
      ? pop.querySelector('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')
      : null;
    if (first && first.focus) first.focus();
    else if (pop.focus) pop.focus();
  }
}

async function dismissNoticesRequest(body) {
  try {
    const r = await fetch('/api/notices/dismiss', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const view = noticeView();
    const succeeded = view && typeof view.dismissSucceeded === 'function' ? view.dismissSucceeded(r.ok) : r.ok;
    if (!succeeded) throw new Error('dismiss failed');
    // B1 floor: raise the floor at POST success, before awaiting the body,
    // so a pre-dismiss poll resolving while the body parses cannot apply.
    NOTICES_FLOOR = ++NOTICES_SEQ;
    try {
      await r.json();
    } catch {
      // The dismiss already succeeded (r.ok): an unreadable body still
      // refreshes and toasts "notice dismissed" below.
    }
  } catch (e) {
    toast('dismiss failed: ' + String((e && e.message) || e));
    return;
  }
  await fetchNotices(true);
  toast('notice dismissed');
}

document.addEventListener('click', async (e) => {
  if (e.target.closest('#notices-btn')) { setNoticesOpen(); return; }
  const dismissBtn = e.target.closest('[data-dismiss]');
  if (dismissBtn && dismissBtn.dataset.dismiss) { await dismissNoticesRequest({ ids: [dismissBtn.dataset.dismiss] }); return; }
  if (e.target.closest('[data-dismiss-all]')) { await dismissNoticesRequest({ all: true }); return; }
  const pop = $('#notices-pop');
  if (pop && !pop.hidden && !e.target.closest('.notices-wrap')) setNoticesOpen(false);
});

async function load(refresh, forceCapabilities) {
  // Do not await the registry: render the map from state first.
  fetchCapabilities(!!forceCapabilities).then(refreshArchForCapabilities).catch(() => {});
  // Notices paint in place (bell, Fleet pills, Architecture rings): never awaited.
  fetchNotices().catch(() => {});
  projectsLoadStart(refresh ? 'Rescanning projects' : 'Loading projects');
  try {
    const r = await fetch('/api/state' + (refresh ? '?refresh=1' : ''));
    S = await r.json();
    // Every project list (table, pickers, tabs) shows projects by name. The
    // server keeps its own order (by dispatches) for other readers.
    if (Array.isArray(S?.scan?.projects)) S.scan.projects.sort(byProjectName);
    render();
    // Lane-health audits are expensive (one fleet audit per project), so a
    // state rescan never refreshes them implicitly. Only the Refresh state
    // action (archRefreshState) asks for a lane-audit refresh.
    fetchLaneAudit(false);
  } finally {
    projectsLoadEnd();
  }
}

// Wait line above the Projects table while /api/state is in flight. A rescan
// after an action can take seconds; the old rows stay visible but dimmed.
// Overlapping loads share one indicator, which ends when the last one does.
// The line appears only after 300 ms so quick reloads do not flash it.
const PROJ_LOAD = { pending: 0, started: 0, label: '', delay: null, tick: null };
function projectsLoadPaint() {
  const box = $('#projects-progress');
  if (!box) return;
  const secs = Math.floor((Date.now() - PROJ_LOAD.started) / 1000);
  box.innerHTML = `<div class="bind-progress"><span class="bind-spinner" aria-hidden="true"></span><span>${esc(PROJ_LOAD.label)}…${secs > 0 ? ` · <span aria-hidden="true">${secs}s</span>` : ''}</span></div><div class="agent-progress indeterminate" aria-hidden="true"><i></i></div>`;
  $('#projects')?.setAttribute('aria-busy', 'true');
}
function projectsLoadStart(label) {
  PROJ_LOAD.label = label;
  if (PROJ_LOAD.pending++ > 0) return;
  PROJ_LOAD.started = Date.now();
  PROJ_LOAD.delay = setTimeout(() => { projectsLoadPaint(); PROJ_LOAD.tick = setInterval(projectsLoadPaint, 1000); }, 300);
}
function projectsLoadEnd() {
  if (--PROJ_LOAD.pending > 0) return;
  PROJ_LOAD.pending = 0;
  clearTimeout(PROJ_LOAD.delay);
  clearInterval(PROJ_LOAD.tick);
  const box = $('#projects-progress');
  if (box) box.innerHTML = '';
  $('#projects')?.removeAttribute('aria-busy');
}

// Alphabetical, ignoring case, with numbers in natural order (p2 before p10).
function byProjectName(a, b) {
  return String(a.name).localeCompare(String(b.name), undefined, { sensitivity: 'base', numeric: true });
}

// The project's own app icon when the scanner found one, else a glyph for its
// stack. A failed icon load swaps in the glyph (see the 'error' listener).
const STACK_GLYPHS = {
  node: '<path d="M8 1.6 13.8 5v6.2L8 14.4 2.2 11.2V5z"/>',
  python: '<path d="M5 7V4.6A2 2 0 0 1 7 2.6h2a2 2 0 0 1 2 2V7H6.5A1.5 1.5 0 0 0 5 8.5V11"/><path d="M11 9v2.4a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V9h4.5A1.5 1.5 0 0 0 11 7.5V5"/>',
  flutter: '<path d="M10.5 1.8 3 9.3l2.1 2.1 9.6-9.6zM10.5 8l-3.6 3.6 3.6 3.6h4.2l-3.6-3.6 3.6-3.6z"/>',
  go: '<path d="M1.5 6h5M1 8.5h4.5M2 11h4"/><circle cx="10.8" cy="8.2" r="3.6"/>',
  other: '<path d="M2 4.2h4.2l1.5 1.6H14v6.8H2z"/>'
};
function stackGlyph(stack) {
  const body = STACK_GLYPHS[stack] || STACK_GLYPHS.other;
  return `<svg class="project-glyph" data-stack="${esc(stack || 'other')}" viewBox="0 0 16 16" aria-hidden="true">${body}</svg>`;
}
function projectIconHtml(p) {
  const glyph = stackGlyph(p.stack);
  if (!p.icon) return `<span class="project-icon">${glyph}</span>`;
  return `<span class="project-icon"><img data-project-icon src="/api/projects/icon?name=${encodeURIComponent(p.name)}" alt="" loading="lazy" width="18" height="18" />${glyph.replace('class="project-glyph"', 'class="project-glyph" hidden')}</span>`;
}
document.addEventListener('error', (ev) => {
  const img = ev.target;
  if (!(img instanceof HTMLImageElement) || !img.hasAttribute('data-project-icon')) return;
  const glyph = img.parentElement && img.parentElement.querySelector('.project-glyph');
  if (glyph) glyph.hidden = false;
  img.remove();
}, true);

function render() {
  const workspace = (S.scan.host ? S.scan.host + ' · ' : '') + S.scan.home;
  $('#machine').textContent = S.scan.agentHomeWritable ? workspace : workspace + ' · read-only';
  $('#orca').textContent = 'orca ' + (S.scan.orca || 'n/a');
  $('#stamp').textContent = 'scanned ' + new Date(S.scan.generatedAt).toLocaleTimeString();
  document.title = (ARCH_PROJECT || 'Fleet') + ' · agent2mind command';
  renderKPIs();
  renderFleet();
  renderProviderSummary();
  renderStartOverview();
  loadProviderCatalog();
  renderReasons();
  renderSpend();
  renderProjects();
  renderTooling();
  renderArchitecture();
  renderPlan(S.plan);
  renderTopStatus();
  animate();
}

function renderKPIs() {
  const h = S.health.totals;
  const scored = Object.values(S.health.agents).filter((a) => a.score != null);
  const avg = scored.length ? Math.round(scored.reduce((s, a) => s + a.score, 0) / scored.length) : 0;
  const gate = S.gate;
  const tiles = [
    { v: S.summary.ready + '/' + S.summary.agents, l: 'agents ready', s: 'resolvable on PATH' },
    { v: avg, l: 'fleet health', s: 'weighted, last 20 dispatches' },
    { v: S.summary.dispatches, l: 'dispatches logged', s: S.summary.projects + ' projects' },
    { v: gate ? Math.round((gate.accept / Math.max(1, gate.runs)) * 100) + '%' : '—', l: 'gate accept', s: gate ? gate.runs + ' runs' : 'no gate log' },
    { v: human(S.spend.total.total), l: 'tokens observed', s: human(S.spend.total.input) + ' in / ' + human(S.spend.total.output) + ' out' }
  ];
  $('#kpis').innerHTML = tiles.map((t) => `<div class="kpi"><div class="v" data-count="${typeof t.v === 'number' ? t.v : ''}">${esc(t.v)}</div><div class="l">${esc(t.l)}</div><div class="s">${esc(t.s)}</div></div>`).join('');
}

// Coordinators are visible, never workers: no lane, no model, no dispatch.
// The strip reports only the one machine fact this account can prove — whether
// the CLI resolves on its PATH. A missing binary here is an install/account
// fact, not a roster bug.
function renderCoordinators() {
  const el = $('#coordinators');
  if (!el) return;
  const list = S.scan.coordinators || [];
  if (!list.length) { el.hidden = true; el.innerHTML = ''; return; }
  el.hidden = false;
  const account = S.scan.account || '?';
  el.innerHTML = `<span class="coord-head">coordinators <span>${esc(account)} · observed, never workers</span></span>`
    + list.map((c) => {
      const where = c.bin ? (c.found ? c.path : 'not on PATH') : 'service · no CLI';
      const kind = !c.bin ? 'service' : (c.found ? 'on' : 'off');
      const title = !c.bin
        ? `${c.id} runs as a service, not a CLI`
        : c.found
          ? `${c.id} resolves for account ${account}: ${c.path}`
          : `${c.id} does not resolve for account ${account}; agent installs are per account`;
      return `<span class="coord ${kind}" data-coordinator="${esc(c.id)}" title="${esc(title)}">`
        + `<i class="coord-dot"></i><b>${esc(c.id)}</b><span class="role">${esc(c.role)}</span><span class="where">${esc(where)}</span></span>`;
    }).join('');
}

function renderFleet() {
  renderCoordinators();
  const view = noticeView();
  const noticeBadges = view ? view.agentBadges(NOTICES.notices) : {};
  const strat = Object.fromEntries(S.strategy.agents.map((a) => [a.id, a]));
  $('#fleet').innerHTML = S.scan.agents.map((a) => {
    const s = strat[a.id] || { model: '', extraFlags: '' };
    const h = S.health.agents[a.id] || {};
    const drift = s.model && a.model.value && s.model !== a.model.value;
    const vendorManaged = !a.flag || (a.openrouter === 'vendor' && !(a.models || []).length);
    const dispatchBlocked = a.dispatchable === false;
    const setupError = !a.ready;
    const softSetup = !setupError && (dispatchBlocked || (!vendorManaged && (!a.flagVerified || !a.model.value)));
    const isNew = a.source === 'scan';
    const cls = ['card', !a.ready ? 'off' : '', setupError ? 'error' : '', softSetup ? 'attention' : '', isNew ? 'new' : ''].filter(Boolean).join(' ');
    const dotCls = setupError ? 'error' : softSetup ? 'attention' : drift ? 'drift' : 'ok';
    const reasons = Object.entries(h.reasons || {}).sort((x, y) => y[1] - x[1]).slice(0, 3);
    const capacity = (S.capabilities?.agents || []).find((x) => x.id === a.id)?.capacity || null;
    const score = h.score ?? 0;
    const C = 113;
    const nativeOpts = (a.models || []).filter((m) => !orModel(m)).map((m) => `<option value="${esc(m)}">${esc(m)}</option>`).join('');
    const canOR = a.openrouter === 'native' || a.openrouter === 'supported';
    const orOpts = !canOR ? '' : (S.openrouter?.models?.models || []).slice(0, 400).map((m) => {
      const val = (a.orPrefix || '') + m.id;
      const price = m.free ? 'free' : fmt$(m.promptPerM) + '/' + fmt$(m.completionPerM) + ' per 1M';
      return `<option value="${esc(val)}">${esc(m.name)} · ${esc(price)}</option>`;
    }).join('');
    // options are built by the picker modal (openPicker), not by a datalist
    const chosen = orModel(s.model || a.model.value || '');
    const priceLine = chosen ? (chosen.free ? 'free tier' : fmt$(chosen.promptPerM) + ' in / ' + fmt$(chosen.completionPerM) + ' out per 1M') : '';
    const nb = noticeBadges[a.id];
    return `<div class="card ${cls}" data-agent="${esc(a.id)}">
      <div class="hd"><span class="dot ${dotCls}"></span><span class="name">${esc(a.id)}</span><span class="lane">${esc(a.lane)}</span>${noticeBadgeHtml(nb)}
        <button class="x" data-remove="${esc(a.id)}" title="remove from roster">×</button></div>
      <div>
        <div class="lbl"><span>model</span><span class="src">${esc(a.model.source || '')}</span></div>
        ${vendorManaged
          ? `<div class="vendor-model" title="${esc(a.orNote || 'configured by the vendor CLI')}"><span>vendor-managed</span><span class="src">own auth</span></div>`
          : `<button type="button" class="pickerbtn" data-pick="${esc(a.id)}" title="Choose the model written to ${esc(a.flagsVar)}; auto-save keeps it in strategy, Apply writes the files">
          <span class="pv">${esc(s.model || a.model.value || 'choose a model')}</span><span class="caret">▾</span>
        </button>`}
        <div class="src" style="margin-top:4px">${a.openrouter === 'vendor' ? '⛔ ' + esc(a.orNote) : a.openrouter === 'proxy' ? '⚠ ' + esc(a.orNote) + ' — not offered' : priceLine || (canOR ? 'openrouter models available' : esc(a.orNote || ''))}</div>
      </div>
      <div>
        <div class="lbl"><span>extra flags</span><span class="src">${esc(a.flagsVar)}</span></div>
        <input data-field="extraFlags" value="${esc(s.extraFlags || '')}" placeholder="e.g. --effort high" title="Raw CLI flags appended after the model flag; auto-save, then Apply writes them to env.sh and project files" />
        <div class="src" style="margin-top:5px">→ ${esc(preview(s, a))}</div>
      </div>
      <div class="ft">
        <svg class="ring" viewBox="0 0 44 44"><circle class="bg" cx="22" cy="22" r="18"></circle>
          <circle class="fg" cx="22" cy="22" r="18" data-score="${score}" stroke-dasharray="${C}" stroke-dashoffset="${C}"></circle></svg>
        <div class="chips">
          ${!a.ready ? '<span class="tag bad">not on PATH</span>' : ''}
          ${isNew ? '<span class="tag new">scanned · new</span>' : ''}
          ${setupError ? '<span class="tag bad">setup required</span>' : softSetup ? '<span class="tag warn">needs setup</span>' : ''}
          ${dispatchBlocked ? '<span class="tag warn" title="The shared dispatcher has no branch for this agent. A project can still use runtime.dispatcher with a private copy; Fleet cannot prove that globally.">private dispatcher required</span>' : ''}
          ${drift ? `<span class="tag">observed ${esc(a.model.value)}</span>` : ''}
          ${a.flagVerified ? '' : '<span class="tag warn">flag unverified</span>'}
          ${a.catalogAgeDays != null && a.catalogAgeDays > 7 ? `<span class="tag warn">catalog ${a.catalogAgeDays}d old</span>` : ''}
          ${a.research && a.research.status !== 'fixed' ? '<span class="tag bad">headless unverified</span>' : ''}
          ${capacity ? `<span class="tag ${capacity.status === 'busy' ? 'warn' : 'ok'}">${esc(capacity.status)}${capacity.activeRuns ? ' ' + capacity.activeRuns : ''}</span>` : ''}
          ${capacity?.provider ? `<span class="tag">${esc(capacity.provider)}</span>` : ''}
          ${capacity && capacity.tokenHeadroom !== 'unknown' ? `<span class="tag ${capacity.tokenHeadroom === 'exhausted' ? 'bad' : 'warn'}">tokens ${esc(capacity.tokenHeadroom)}</span>` : ''}
          ${capacity && capResetLabel(capacity) && capacity.tokenHeadroom !== 'unknown' ? `<span class="tag ${capacity.tokenHeadroom === 'exhausted' ? 'bad' : 'warn'}" title="When the provider lets this agent run again">resets ${esc(capResetLabel(capacity))}</span>` : ''}
          ${reasons.map(([k, v]) => `<span class="tag ${k === 'billing' || k === 'auth' || k === 'model' ? 'bad' : k === 'timeout' || k === 'scope' ? 'warn' : ''}">${esc(k)} ${v}</span>`).join('')}
          ${h.lastDate ? `<span class="tag">${esc(h.lastDate)}</span>` : '<span class="tag">no history</span>'}
        </div>
      </div>
      <div class="card-actions"><button type="button" class="btn ghost mini" data-verify="${esc(a.id)}" title="Run static checks and get copyable manual steps for anything outside agent2mind">Verify</button>${canLiveTest(a) ? `<button type="button" class="btn ghost mini" data-verify-live="${esc(a.id)}" title="Run the live headless test (sends one short prompt)">Test</button>` : ''}</div>
      <div class="src dispatch">${h.dispatches || 0} dispatches${h.trend != null ? ` · trend ${h.trend > 0 ? '+' : ''}${h.trend}` : ''}</div>
      ${providerMark(a, s.model || a.model.value)}
    </div>`;
  }).join('');
  renderFleetModels();
  $('#fleet-note').textContent = S.summary.drift.length ? 'drift: ' + S.summary.drift.join(', ') : 'in sync with observed config';
}



const serviceSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function serviceModalHtml(d) {
  const s = d || {};
  const can = !!s.canRestart;
  const setup = s.setup || 'Service status is unavailable. Check systemctl as a sudo-capable host user.';
  const tiles = [
    ['unit', s.unit || 'agent2mind.service'],
    ['state', (s.active ? 'active' : 'inactive') + (s.sub ? ' · ' + s.sub : '')],
    ['pid', s.pid || '—'],
    ['since', s.since || '—'],
    ['restart trigger', s.trigger && s.trigger.active ? 'active' : 'not installed / inactive'],
    ['request file', s.restartFile || '—']
  ].map(([k, v]) => `<div class="service-tile"><b>${esc(k)}</b><span${k === 'request file' ? ' class="mono"' : ''}>${esc(v)}</span></div>`).join('');
  return `<div class="modal-bg"></div>
    <div class="modal-panel verify-panel" role="dialog" aria-modal="true" aria-labelledby="service-title">
      <div class="modal-head"><b id="service-title">agent2mind service</b><span class="src">${s.active ? 'active' : 'inactive or unknown'}${s.pid ? ' · pid ' + esc(s.pid) : ''}</span><button class="x" data-close-service>×</button></div>
      <div class="docs-body">
        <div class="docs-sum">The dashboard runs as <b>orca</b> and cannot sudo. A one-time root path unit watches one file; the restart button only writes that file. No arbitrary command crosses the privilege boundary. This controls the <b>systemd</b> instance; a manual <code>bin/serve.sh</code> process is not restarted by this trigger.</div>
        <div class="service-grid">${tiles}</div>
        ${can
          ? `<div class="docs-sec"><b>Restart</b>
               <div class="docs-row"><span class="why">The page polls until the service returns with a new PID.</span><button class="btn danger" id="service-restart">Restart agent2mind</button></div>
             </div>`
          : `<div class="docs-sec"><b>One-time setup (needs sudo)</b>
               <div class="docs-row"><span class="why">Run this as a <b>sudo-capable host user</b> (for example <b>mlk</b>) on the host, not from this dashboard and not as <b>orca</b>. When the path unit is active, the Restart button appears.</span></div>
               <pre class="service-setup" id="service-setup">${esc(setup)}</pre>
               <div class="docs-row"><button class="btn ghost mini" data-copy-service-setup>Copy setup commands</button></div>
             </div>`}
        ${can ? `<details class="docs-sec"><summary><b>Reinstall restart trigger</b> <span class="src">needs sudo once · fixes a mis-pasted unit</span></summary>
               <div class="docs-row"><span class="why">Re-running these commands overwrites both units with clean copies (for example after stray <code>EOF</code> lines were pasted into the service unit).</span></div>
               <pre class="service-setup" id="service-setup">${esc(setup)}</pre>
               <div class="docs-row"><button class="btn ghost mini" data-copy-service-setup>Copy setup commands</button></div>
             </details>` : ''}
        <div class="docs-sec" id="admin-actions"><b>Hermes admin actions</b>
          <div class="docs-row"><span class="spinner"></span><span class="why">Loading the allowlisted actions…</span></div>
        </div>
      </div>
      <div class="docs-foot"><span class="src">${can ? 'restart is asynchronous; this page reconnects by itself' : 'viewing this panel changes no files'}</span><button class="btn" data-close-service>Close</button></div>
    </div>`;
}

// Allowlisted admin actions run by the dashboard as its own account (no
// sudo). The browser sends only an action id, a confirmation and the preview
// token for an apply; src/admin-actions.mjs owns what each id does.
const ADMIN_UI = { previewToken: null, output: '', running: null };
function adminActionsHtml(d) {
  const acts = (d && d.actions) || [];
  const rows = acts.map((a) => {
    const needsPreview = a.requires === 'hermes-instructions-preview' && !ADMIN_UI.previewToken;
    const disabled = ADMIN_UI.running || needsPreview;
    const last = a.last ? `<span class="src ${a.last.ok ? 'good' : 'bad'}">${esc(a.last.ok ? 'ok' : (a.last.error || 'failed'))} · ${esc(new Date(a.last.at).toLocaleTimeString())} · ${esc(a.last.summary || '')}</span>` : '';
    return `<div class="docs-row"><span class="why"><b>${esc(a.label)}</b>${a.kind === 'write' ? ' <span class="src bad">writes</span>' : ''} — ${esc(a.detail)}${needsPreview ? ' <span class="src">(preview first)</span>' : ''}<br>${last}</span>
      <button class="btn ${a.kind === 'write' ? 'danger' : 'ghost'} mini" data-admin-action="${esc(a.id)}"${disabled ? ' disabled' : ''}>${ADMIN_UI.running === a.id ? 'running…' : esc(a.label)}</button></div>`;
  }).join('');
  return `<b>Hermes admin actions</b> <span class="src">as <b>${esc((d && d.account) || '?')}</b> · ${esc((d && d.hermesHome) || '')}</span>
    <div class="docs-row"><span class="why">Fixed allowlist, no sudo: the dashboard runs these as its own account. Writes need a confirmation; Apply only writes the change you previewed. Every run is logged.</span></div>
    ${rows}
    ${ADMIN_UI.output ? `<pre class="service-setup" id="admin-output">${esc(ADMIN_UI.output)}</pre>` : ''}`;
}
async function loadAdminActions() {
  const el = $('#admin-actions');
  if (!el) return;
  try {
    const d = await fetch('/api/admin/actions').then((r) => r.json());
    el.innerHTML = adminActionsHtml(d);
  } catch (e) {
    el.innerHTML = `<b>Hermes admin actions</b><div class="docs-row"><span class="why">unavailable: ${esc(String(e.message || e))}</span></div>`;
  }
}
async function runAdminAction(id) {
  const write = id === 'hermes-instructions-apply' || id === 'hermes-gateway-restart';
  if (write && !window.confirm(id === 'hermes-instructions-apply'
    ? 'Apply the previewed Hermes instructions to this account\'s profile? A 600 backup is written first.'
    : 'Restart this account\'s Hermes gateway? Running Hermes conversations are interrupted.')) return;
  ADMIN_UI.running = id;
  await loadAdminActions();
  let out;
  try {
    const r = await fetch('/api/admin/run', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: id, confirm: write, previewToken: id === 'hermes-instructions-apply' ? ADMIN_UI.previewToken : null }) });
    out = await r.json();
  } catch (e) { out = { ok: false, summary: String(e.message || e) }; }
  ADMIN_UI.running = null;
  if (id === 'hermes-instructions-preview') ADMIN_UI.previewToken = out.ok ? out.previewToken || null : null;
  if (id === 'hermes-instructions-apply' && out.ok) ADMIN_UI.previewToken = null;
  if (out.error === 'preview_stale' || out.error === 'preview_required') ADMIN_UI.previewToken = null;
  ADMIN_UI.output = [out.summary || out.error || '', out.output || ''].filter(Boolean).join('\n\n');
  toast(`${id}: ${out.ok ? 'ok' : (out.error || 'failed')}`);
  await loadAdminActions();
}

async function openServiceModal() {
  const el = $('#service-modal');
  if (!el) return;
  el.innerHTML = `<div class="modal-bg"></div><div class="modal-panel verify-panel" role="dialog" aria-modal="true" aria-labelledby="service-title">
    <div class="modal-head"><b id="service-title">agent2mind service</b><span class="src">checking systemctl…</span><button class="x" data-close-service>×</button></div>
    <div class="docs-body"><div class="docs-row"><span class="spinner"></span><span class="why">Reading agent2mind.service and the restart trigger.</span></div></div>
  </div>`;
  el.hidden = false;
  try {
    const d = await fetch('/api/service').then((r) => r.json());
    el.innerHTML = serviceModalHtml(d);
    loadAdminActions();
  } catch (e) {
    el.innerHTML = `<div class="modal-bg"></div><div class="modal-panel verify-panel" role="dialog" aria-modal="true" aria-labelledby="service-title">
      <div class="modal-head"><b id="service-title">agent2mind service</b><span class="src">unreachable</span><button class="x" data-close-service>×</button></div>
      <div class="docs-body"><div class="docs-sum">${esc(String(e.message || e))}</div></div>
      <div class="docs-foot"><button class="btn" data-close-service>Close</button></div>
    </div>`;
  }
}

async function pollServiceRestart(oldPid) {
  for (let i = 0; i < 30; i += 1) {
    await serviceSleep(1500);
    try {
      const d = await fetch('/api/service').then((r) => r.json());
      if (d.active && d.pid && d.pid !== oldPid) {
        toast('agent2mind restarted · pid ' + d.pid);
        const el = $('#service-modal');
        if (el) el.hidden = true;
        await load(true);
        return;
      }
    } catch {}
  }
  toast('restart requested; open Service to check when it is back');
}

async function restartService() {
  const btn = $('#service-restart');
  if (btn) { btn.disabled = true; btn.textContent = 'restarting…'; }
  let before = null;
  try { before = await fetch('/api/service').then((r) => r.json()); } catch {}
  let out = null;
  try {
    const r = await fetch('/api/service/restart', { method: 'POST' });
    out = await r.json();
  } catch (e) {
    toast('restart request failed: ' + String(e.message || e));
    return;
  }
  if (out.error) {
    toast(out.error);
    if (out.setup) $('#service-modal').innerHTML = serviceModalHtml({ ...(out.service || {}), setup: out.setup });
    return;
  }
  toast('restart requested; waiting for the service');
  await pollServiceRestart(before && before.pid);
}

async function refreshServiceBadge() {
  const btn = $('#service-btn');
  if (!btn) return;
  try {
    const d = await fetch('/api/service').then((r) => r.json());
    btn.textContent = 'Restart service';
    btn.dataset.state = d.active ? 'on' : 'off';
    btn.title = d.active
      ? `agent2mind.service active · pid ${d.pid || '—'} · restart trigger ${d.trigger && d.trigger.active ? 'active' : 'needs setup'}`
      : 'agent2mind.service inactive or unknown';
  } catch {}
}

function providerStateOrEmpty() {
  return S.providers || { providers: [], bindings: [], kinds: [], checks: {} };
}

function renderProviderSummary() {
  const el = $('#provider-summary');
  if (!el) return;
  const p = providerStateOrEmpty();
  const missing = (p.checks && p.checks.missingCredential) || [];
  const noModels = (p.checks && p.checks.missingModels) || [];
  const bound = (p.bindings || []).filter((b) => b.provider && b.provider !== 'native').length;
  el.textContent = `${(p.providers || []).length} provider(s) · ${bound} binding(s)${missing.length ? ` · ${missing.length} missing credential(s)` : ''}${noModels.length ? ` · ${noModels.length} need models` : ''}`;
}

function providerKind(meta) {
  return (providerStateOrEmpty().kinds || []).find((k) => k.id === meta) || {};
}

function applyProviderKindHints() {
  const form = $('#provider-form');
  if (!form) return;
  const sel = form.querySelector('[data-provider-kind]');
  if (!sel) return;
  const meta = providerKind(sel.value);
  const prev = form.dataset.kind || '';
  const prevMeta = providerKind(prev);
  const id = form.querySelector('[name="id"]');
  const label = form.querySelector('[name="label"]');
  const env = form.querySelector('[name="envKey"]');
  const idUntouched = id && (!id.value.trim() || id.value === prev || id.value === (prevMeta.id || ''));
  const labelUntouched = label && (!label.value.trim() || label.value === (prevMeta.label || '') || label.value === (prevMeta.id || ''));
  if (idUntouched && meta.id) id.value = meta.id;
  if (labelUntouched && meta.label) label.value = meta.label;
  if (env && (!env.value.trim() || env.value === (prevMeta.envKey || ''))) env.value = meta.envKey || '';
  const endpoint = form.querySelector('[name="endpoint"]');
  if (endpoint) {
    const prevDefault = prevMeta.endpointDefault || '';
    const untouched = !endpoint.value.trim() || endpoint.value === prevDefault;
    if (meta.endpointPlaceholder) endpoint.placeholder = meta.endpointPlaceholder;
    // A fixed-endpoint kind is a real value, not a hint: put it in the field so
    // Tab/submit carries it. Azure's <resource> template and the custom-gateway
    // example stay placeholders — typing those would submit a wrong endpoint.
    if (untouched) endpoint.value = meta.endpointDefault || '';
  }
  if (env) {
    env.placeholder = meta.envKey || 'from the kind';
    env.title = 'The environment variable the agent reads. This is a name, not the secret.';
  }
  const api = form.querySelector('[name="apiVersion"]');
  if (api) {
    api.placeholder = meta.apiVersionHint || 'optional';
    api.title = meta.apiVersionHint || 'Optional API version';
  }
  if (prev && prev !== meta.id) {
    const picker = $('#provider-model-picker');
    const list = $('#provider-model-list');
    if (picker) picker.hidden = true;
    if (list) list.innerHTML = '';
  }
  form.dataset.kind = meta.id || '';
  updateProviderRegistrationHints();
}

const PROVIDER_METHOD_LABELS = { 'api-key': 'API Key', cli: 'Command Shell / CLI', browser: 'Browser Portal', endpoint: 'Endpoint' };

// The form's single "location" text is a known cloud region ("southeastasia") or
// "lat, lon, label". The server stores it as `region` or `geo`; always send both
// so clearing the field clears the saved location.
function providerLocationFromText(text) {
  const value = String(text || '').trim();
  if (!value) return { region: '', geo: null };
  if (/^[a-z][a-z0-9-]*$/i.test(value)) return { region: value.toLowerCase(), geo: null };
  const [lat, lon, ...label] = value.split(',');
  return { region: '', geo: { lat: Number(lat), lon: Number(lon), label: label.join(',').trim() } };
}
function providerLocationText(provider) {
  if (provider?.region) return provider.region;
  const g = provider?.geo;
  return g ? [g.lat, g.lon, g.label].filter((v) => v != null && v !== '').join(', ') : '';
}

function providerFormRecord(form) {
  const data = Object.fromEntries(new FormData(form));
  return { id: String(data.id || '').trim(), kind: data.kind, label: data.label, ...providerLocationFromText(data.location),
    endpoint: data.endpoint, apiVersion: data.apiVersion, wireApi: data.wireApi || undefined,
    models: String(data.models || '').split(',').map((id) => id.trim()).filter(Boolean).map((id) => ({ id })),
    registrationMethod: data.registrationMethod || 'api-key', auth: { mode: data.authMode || 'api-key', envKey: data.envKey || undefined } };
}

function updateProviderRegistrationHints() {
  const form = $('#provider-form');
  if (!form) return;
  const meta = providerKind(form.elements.namedItem('kind').value);
  const method = form.elements.namedItem('registrationMethod').value;
  const auth = form.elements.namedItem('authMode');
  const selected = auth.value;
  const modes = (meta.authModes || ['api-key']).filter((mode) => mode !== 'azure-cli' || method === 'cli');
  auth.innerHTML = modes.map((mode) => `<option value="${esc(mode)}">${esc(mode)}</option>`).join('');
  auth.value = modes.includes(selected) ? selected : modes[0];
  const id = form.elements.namedItem('id').value;
  const safeId = /^[a-z][a-z0-9-]{1,31}$/.test(id) ? id : meta.id;
  // The id is validated before insertion into a copyable command. No command runs in the browser/server.
  $('#provider-cli-cmd').textContent = auth.value === 'azure-cli' ? 'az login && az account show'
    : (meta.cliHint?.startsWith('az login') ? providerKind('openai').cliHint : meta.cliHint || '').replaceAll('<id>', safeId);
  const warning = $('#provider-kind-warning');
  if (warning) { warning.textContent = meta.warning ? `Terms: ${meta.warning}` : ''; warning.hidden = !meta.warning; }
  const portal = $('#provider-browser-link');
  const url = meta.portalUrl || meta.docs || '';
  portal.hidden = !url;
  if (url) portal.href = url;
  else portal.removeAttribute('href');
  form.querySelectorAll('[data-registration-panel]').forEach((el) => { el.hidden = el.dataset.registrationPanel !== method; });
  $('#provider-validate-btn').textContent = method === 'cli' ? 'Validate CLI / Shell Setup' : 'Validate registration';
}

// Tab is how a keyboard user accepts a visible default. On leaving an empty
// endpoint field, fill the kind's concrete default; templates stay placeholders.
function fillProviderEndpointDefault(input) {
  if (!input || input.value.trim()) return;
  const form = input.closest('#provider-form');
  const sel = form && form.querySelector('[data-provider-kind]');
  const meta = sel ? providerKind(sel.value) : {};
  if (meta.endpointDefault) input.value = meta.endpointDefault;
}


function bindingModelCell(b, state) {
  const provider = (state.providers || []).find((p) => p.id === b.provider);
  // A model belongs to a provider: do not offer a free model field while the
  // agent is still native/app-managed or the provider has no fetched models.
  if (!provider) {
    return `<select data-bind-model="${esc(b.agent)}" disabled title="Select a provider first"><option value="${esc(b.model || '')}" selected>${esc(b.model || 'select a provider first')}</option></select>`;
  }
  const models = provider.models || [];
  if (!models.length) {
    return `<select data-bind-model="${esc(b.agent)}" disabled title="Fetch models for this provider first"><option value="">no models fetched</option></select>`;
  }
  const current = b.model || '';
  const has = models.some((m) => m.id === current);
  const extra = current && !has ? `<option value="${esc(current)}" selected>${esc(current)}</option>` : '';
  const opts = models.map((m) => `<option value="${esc(m.id)}" ${current === m.id ? 'selected' : ''}>${esc(m.id)}${m.label && m.label !== m.id ? ' · ' + esc(m.label) : ''}</option>`).join('');
  return `<select data-bind-model="${esc(b.agent)}">${extra}${opts}</select>`;
}

function uniqueProviderId(base) {
  const used = new Set(((S.providers || {}).providers || []).map((p) => p.id));
  if (!used.has(base)) return base;
  const stem = base.slice(0, 28);
  for (let i = 1; i < 1000; i += 1) {
    const candidate = `${stem}-${i}`;
    if (candidate.length <= 32 && !used.has(candidate)) return candidate;
  }
  return base;
}

// Same-endpoint match for the no-doubles rule: normalized comparison, and an
// empty endpoint never matches so endpoint-less kinds keep suffix behavior.
function sameProviderEndpoint(a, b) {
  const norm = (v) => String(v || '').trim().toLowerCase().replace(/\/+$/, '');
  return Boolean(norm(a)) && norm(a) === norm(b);
}
function uniqueProviderLabel(base) {
  const used = new Set(((S.providers || {}).providers || []).map((p) => p.label));
  if (!used.has(base)) return base;
  for (let i = 2; i < 1000; i += 1) {
    const candidate = `${base} (${i})`;
    if (!used.has(candidate)) return candidate;
  }
  return base;
}

function syncProviderModels() {
  const input = $('#provider-form [name="models"]');
  if (!input) return;
  const checked = [...document.querySelectorAll('#provider-model-list input:checked')].map((el) => el.dataset.modelId).filter(Boolean);
  input.value = checked.join(', ');
}

// Type-to-filter for the fetched list. Every word must match the deployment id
// or its label, so "gpt 6" narrows to gpt-6* rows. Hidden rows keep their tick,
// so filtering never changes what will be saved.
function filterProviderModels() {
  const input = $('#provider-model-filter');
  const list = $('#provider-model-list');
  const count = $('#provider-model-count');
  if (!list) return;
  const words = String((input && input.value) || '').toLowerCase().split(/\s+/).filter(Boolean);
  const rows = [...list.querySelectorAll('.provider-model-option')];
  let shown = 0;
  for (const row of rows) {
    const hay = (row.dataset.search || '').toLowerCase();
    const match = words.every((w) => hay.includes(w));
    row.hidden = !match;
    if (match) shown += 1;
  }
  let empty = list.querySelector('.provider-model-empty');
  if (rows.length && !shown) {
    if (!empty) {
      empty = document.createElement('div');
      empty.className = 'src provider-model-empty';
      list.appendChild(empty);
    }
    empty.textContent = `No model matches "${(input && input.value) || ''}".`;
  } else if (empty) empty.remove();
  if (count) count.textContent = words.length ? `${shown} of ${rows.length} shown` : `${rows.length} found`;
}

function renderDiscoveredModels(models) {
  const picker = $('#provider-model-picker');
  const list = $('#provider-model-list');
  const count = $('#provider-model-count');
  if (!picker || !list) return;
  const rows = Array.isArray(models) ? models : [];
  picker.hidden = false;
  if (count) count.textContent = `${rows.length} found`;
  if (!rows.length) {
    list.innerHTML = '<div class="src">No models/deployments returned. Check the endpoint and permissions, or type them manually.</div>';
    return;
  }
  const auto = rows.length <= 20;
  const filter = $('#provider-model-filter');
  if (filter) filter.value = '';
  list.innerHTML = rows.map((m) => `<label class="provider-model-option" data-search="${esc([m.id, m.label, m.deployment].filter(Boolean).join(' '))}">
    <input type="checkbox" data-model-id="${esc(m.id)}" data-model-deployment="${esc(m.deployment || '')}" ${auto ? 'checked' : ''} />
    <span>${esc(m.label || m.id)}</span><em>${esc(m.id)}</em>
  </label>`).join('');
  syncProviderModels();
}

function closeProviderRemove() {
  const modal = $('#provider-remove-modal');
  if (!modal) return;
  modal.hidden = true;
  modal.innerHTML = '';
  delete modal.dataset.removeId;
}

function openProviderRemove(id) {
  const provider = ((S.providers || {}).providers || []).find((p) => p.id === id);
  if (!provider) return toast(`provider not registered: ${id}`);
  const modal = $('#provider-remove-modal');
  if (!modal) return;
  const models = (provider.models || []).map((m) => m.id).join(', ') || 'none';
  const agents = (provider.agents || []).join(', ') || 'none';
  modal.dataset.removeId = id;
  modal.innerHTML = `<div class="modal-bg" data-provider-remove-cancel></div>
    <div class="modal-panel">
      <div class="modal-head"><b>Remove provider</b><span class="src">${esc(id)}</span><button class="x" data-provider-remove-cancel title="cancel">×</button></div>
      <div class="docs-body">
        <div class="docs-sum">This removes <b>${esc(id)}</b>, clears its agent bindings and deletes this account's stored key. It does not touch any other Azure resource or provider id.</div>
        <div class="service-grid">
          <div class="service-cell"><span class="k">id</span><b>${esc(id)}</b></div>
          <div class="service-cell"><span class="k">kind</span><b>${esc(provider.kindLabel || provider.kind)}</b></div>
          <div class="service-cell"><span class="k">models</span><b>${esc(models)}</b></div>
          <div class="service-cell"><span class="k">used by</span><b>${esc(agents)}</b></div>
          <div class="service-cell wide"><span class="k">endpoint</span><code>${esc(provider.endpoint || 'default endpoint')}</code></div>
        </div>
        <label class="provider-remove-label">Type <code>${esc(id)}</code> to confirm
          <input id="provider-remove-input" autocomplete="off" spellcheck="false" placeholder="${esc(id)}" />
        </label>
        <div class="provider-error" id="provider-remove-error"></div>
      </div>
      <div class="docs-foot">
        <button class="btn" data-provider-remove-cancel>Cancel</button>
        <button class="btn danger" id="provider-remove-confirm" disabled>Remove provider</button>
      </div>
    </div>`;
  modal.hidden = false;
  const input = $('#provider-remove-input');
  if (input) input.focus();
}

function providerCardsHtml(state) {
  if (!(state.providers || []).length) {
    return '<div class="docs-row"><span class="why">No providers yet. Register Azure AI Foundry, OpenAI, OpenRouter or a custom OpenAI-compatible endpoint below.</span></div>';
  }
  return state.providers.map((p) => `<div class="provider-card">
    <div class="hd">${window.CATALOG.icon(p.kind, p.label || p.id)}<b class="name">${esc(p.id)}</b><span class="tag">${esc(p.kindLabel || p.kind)}</span></div>
    <div class="src">${p.validationStatus === 'accepted' ? 'Accepted · Valid <span class="provider-done-flag" role="img" aria-label="Registered and validated">✓</span>' : p.validationStatus === 'registered' ? 'Registered · Needs validation' : 'Needs setup'}</div>
    <div class="src">${esc(p.endpoint || 'default endpoint')}</div>
    <div class="src">models: ${(p.models || []).length ? (p.models || []).slice(0, 6).map((m) => esc(m.id)).join(', ') + ((p.models || []).length > 6 ? ` +${(p.models || []).length - 6} more` : '') : '<span class="tag warn">none yet</span>'}</div>
    <div class="src">credential: ${p.auth?.mode === 'none' ? 'not required' : p.auth?.mode === 'azure-cli' ? 'app-managed' : p.credential && p.credential.found ? `${esc(p.credential.masked)} · fp ${esc(p.credential.fingerprint)}` : '<span class="tag warn">missing</span>'}</div>
    <div class="src">agents: ${(p.agents || []).join(', ') || '—'}</div>
    <div class="row" style="gap:6px;margin-top:4px">
      <input type="password" data-key-input="${esc(p.id)}" placeholder="paste key to set/replace" autocomplete="off" />
      <button class="btn ghost mini" data-provider-key="${esc(p.id)}">Save key</button>
      <button class="btn ghost mini" data-provider-test="${esc(p.id)}">Validate</button>
      <button class="btn ghost mini" data-provider-models="${esc(p.id)}" ${p.credential && p.credential.found ? '' : 'disabled title="Save a key first"'}>Fetch models</button>
      <button class="btn ghost mini" data-assign-provider="${esc(p.id)}">Assign Agents</button>
    </div>
    <details class="provider-card-manage">
      <summary>Manage ${esc(p.id)}</summary>
      <div class="provider-note"><b>${esc(p.id)}</b> · ${esc(p.kindLabel || p.kind)}</div>
      <div class="provider-note">${esc(p.endpoint || 'default endpoint')}</div>
      <div class="provider-note">${(p.agents || []).length ? 'In use by: ' + esc((p.agents || []).join(', ')) : 'Not assigned to any agent.'}</div>
      <button class="btn ghost mini" data-provider-remove="${esc(p.id)}" title="Remove ${esc(p.id)} (${esc(p.endpoint || '')})">Remove ${esc(p.id)}…</button>
    </details>
  </div>`).join('');
}

function providerBindingRows(state) {
  return (state.bindings || []).map((b) => {
    // Only offer providers this agent's adapter can write; show the rest
    // disabled so a refused Save is never the first hint (pi/opencode are
    // OpenRouter-only today, so an Azure provider is listed but greyed out).
    const supported = (p) => !Array.isArray(p.adapters) || p.adapters.includes(b.agent);
    const opt = (p, selected, text) => supported(p)
      ? `<option value="${esc(p.id)}" ${selected ? 'selected' : ''}>${text}</option>`
      : `<option value="${esc(p.id)}" disabled ${selected ? 'selected' : ''}>${text} — not supported</option>`;
    const options = ['<option value="native">native / app-managed</option>', ...state.providers.map((p) => opt(p, b.provider === p.id, `${esc(p.id)} (${esc(p.kindLabel || p.kind)})`))].join('');
    const chosenFallback = (b.fallback || [])[0] || '';
    const fallbacks = ['<option value="">none</option>', ...state.providers.filter((p) => p.id !== b.provider).map((p) => opt(p, chosenFallback === p.id, esc(p.id)))].join('');
    const kinds = (b.supports || []).filter((k) => k !== 'native');
    const usable = state.providers.filter(supported).length;
    const hint = kinds.length && state.providers.length && !usable
      ? `<div class="src">supports: ${esc(kinds.join(', '))} — register one to assign</div>`
      : '';
    return `<tr>
      <td><b>${esc(b.agent)}</b><div class="src">${esc(b.writes || '')}${b.experimental ? ' · <span class="tag warn">experimental</span>' : ''}${b.ok ? '' : ` · <span class="tag bad">${esc(b.reason || 'unsupported')}</span>`}</div>${hint}</td>
      <td><select data-bind-provider="${esc(b.agent)}">${options}</select></td>
      <td><select data-bind-fallback="${esc(b.agent)}">${fallbacks}</select></td>
      <td>${bindingModelCell(b, state)}</td>
      <td><button class="btn ghost mini" data-provider-bind="${esc(b.agent)}">Save</button></td>
    </tr>`;
  }).join('');
}

function providerModalHtml() {
  const state = providerStateOrEmpty();
  const kinds = (state.kinds || []).map((k) => `<option value="${esc(k.id)}">${esc(k.label)}</option>`).join('');
  // Kinds with at least one validated + registered provider get a Done flag
  // on their picker button, so completed kinds read as done at a glance.
  const doneKinds = new Set((state.providers || []).filter((p) => p.validationStatus === 'accepted').map((p) => p.kind));
  const first = (state.kinds || [])[0] || { id: 'azure-foundry', label: 'Azure AI Foundry', envKey: 'AZURE_FOUNDRY_API_KEY', endpointPlaceholder: 'https://<resource>.services.ai.azure.com/api/projects/<project>' };
  return `<div class="modal-bg"></div>
    <div class="modal-panel verify-panel" role="dialog" aria-modal="true" aria-labelledby="provider-title">
      <div class="modal-head"><b id="provider-title">Providers &amp; credentials</b><span class="src">${(state.providers || []).length} registered · masked fingerprints only</span><button class="x" data-close-providers>×</button></div>
      <div class="docs-body">
        <div class="docs-sum">Choose a provider and registration method, then validate and register. Registration validates your key, CLI, browser credentials or endpoint before saving. Existing providers awaiting validation can be validated or removed below.</div>
        <div class="provider-grid">${providerCardsHtml(state)}</div>
        <div class="docs-sec"><b>1 · Validate &amp; register provider</b>
          <div class="row" role="group" aria-label="Choose provider kind">${(state.kinds || []).map((k) => `<button type="button" class="btn ghost" data-register-kind="${esc(k.id)}">${window.CATALOG.icon(k.id, k.label)}${esc(k.label)}${doneKinds.has(k.id) ? ' <span class="provider-done-flag" role="img" aria-label="Registered and validated">✓</span>' : ''}</button>`).join('')}</div>
          <form id="provider-form" class="provider-form" method="post" autocomplete="off">
            <label class="wide">Registration Method<select name="registrationMethod">
              <option value="api-key">API Key + Endpoint</option><option value="cli">Command Shell / CLI</option>
              <option value="browser">Browser Sign-In / Portal</option><option value="endpoint">Endpoint / Gateway Only</option>
            </select></label>
            <div class="wide provider-method-panel" data-registration-panel="cli" hidden>
              <p>Run in the server account's terminal. Set API_KEY first for key authentication. Shell exports in another terminal are not visible to the running server; the vault file is.</p>
              <pre id="provider-cli-cmd"></pre><button type="button" class="btn ghost" data-copy-provider-cli>Copy command</button>
              <p>Azure CLI / Entra credentials are managed by the consuming app; this check confirms configuration only.</p>
            </div>
            <p id="provider-kind-warning" class="wide" role="note" hidden></p>
            <div class="wide provider-method-panel" data-registration-panel="browser" hidden>
              <a id="provider-browser-link" class="btn ghost" target="_blank" rel="noopener noreferrer">Open Provider Portal in Browser</a>
              <p>Sign in to the official portal, then paste the key and endpoint below to validate.</p>
            </div>
            <div class="wide provider-method-panel" data-registration-panel="endpoint" hidden>Enter the gateway URL, wire API and optional models. Custom gateways support authentication mode none.</div>
            <label>kind<select name="kind" data-provider-kind>${kinds}</select></label>
            <label>authentication mode<select name="authMode"><option value="api-key">api-key</option></select></label>
            <label>id<input name="id" required value="${esc(first.id)}" pattern="[a-z][a-z0-9\\-]{1,31}" title="lowercase letters, digits and dashes" /></label>
            <label>label<input name="label" value="${esc(first.label)}" /></label>
            <label>endpoint<input name="endpoint" placeholder="${esc(first.endpointPlaceholder || 'https://…')}" /></label>
            <label>api version (optional)<input name="apiVersion" placeholder="optional" title="Leave blank for Foundry project endpoints and /v1 endpoints; legacy Azure OpenAI uses 2025-04-01-preview." /></label>
            <label>models (optional)<input name="models" placeholder="fetch deployments, or type comma-separated" title="comma-separated model ids or deployment names; you can fetch them from the card after registering" /></label>
            <label>map location (optional)<input name="location" list="geo-region-list" placeholder="region (southeastasia) or lat, lon, label" title="Where this provider runs, so the dashboard map can place it. A cloud region such as southeastasia or us-east-1, or coordinates like 1.35, 103.82, Singapore." /></label>
            <datalist id="geo-region-list">${Object.keys(window.A2MGeoRegions?.CLOUD_REGIONS || {}).map((r) => `<option value="${esc(r)}"></option>`).join('')}</datalist>
            <label>wire API<select name="wireApi"><option value="">auto</option><option value="responses">responses</option><option value="chat">chat</option></select></label>
            <details class="provider-advanced wide">
              <summary>Advanced — env variable name</summary>
              <label>env variable name<input name="envKey" value="${esc(first.envKey || '')}" placeholder="from the kind" title="The environment variable the agent reads. This is a name, not the secret." /></label>
              <div class="provider-note">The variable the agent reads, not the secret. Leave it at the default for Goose; a custom name is only for a Codex custom provider.</div>
            </details>
            <label class="wide">API key (secret)<input name="key" type="password" autocomplete="off" placeholder="paste once; stored 600, never shown again" title="The secret value. Stored in the 600 vault and never returned by the API." /></label>
            <div class="wide provider-actions">
              <button class="btn" type="button" id="provider-validate-btn">Validate registration</button>
              <button class="btn ghost" type="button" id="provider-discover">Test key &amp; fetch models</button>
              <span class="src" id="provider-discover-note">Validate the key and list the resource's deployments/models without saving.</span>
            </div>
            <div id="provider-validation-banner" class="wide provider-validation" role="status" hidden></div>
            <div class="wide provider-model-picker" id="provider-model-picker" hidden>
              <div class="provider-model-head">
                <b>Fetched models / deployments</b>
                <span class="src" id="provider-model-count"></span>
                <input type="search" class="provider-model-filter" id="provider-model-filter" placeholder="Filter models… (e.g. gpt 6)" autocomplete="off" spellcheck="false" aria-label="Filter fetched models" aria-controls="provider-model-list" />
                <button class="btn ghost mini" type="button" data-models-all>Select all</button>
                <button class="btn ghost mini" type="button" data-models-none>Clear</button>
              </div>
              <div class="provider-model-list" id="provider-model-list"></div>
              <div class="src">Selecting updates the models field; you can still edit it.</div>
            </div>
            <div class="wide src">Apply writes config and env references only; no key enters git, fleet.json or the plan.</div>
            <div class="wide provider-actions">
              <button class="btn" type="submit">Register provider</button>
              <button class="btn ghost" type="button" data-cancel-providers>Cancel</button>
              <button class="btn ghost" type="button" data-close-providers>Close</button>
              <span class="src" id="provider-save-status" role="status"></span>
            </div>
          </form>
        </div>
      </div>
    </div>`;
}

let SELECTED_PROVIDER_ID = '';
let BIND_COMPAT = null;
let BIND_SHOW_EXISTING = false;
let BIND_MODEL_FILTER = '';
let BIND_MODEL_STATUS = '';
let BIND_MODEL_STATUS_TONE = '';
let BIND_FETCHING_MODELS = false;
let BIND_REQUEST = 0;

function bindProviderModels(provider) {
  return (provider?.models || []).map((m) => (typeof m === 'string' ? { id: m, label: m } : { id: m.id, label: m.label || m.name || m.id })).filter((m) => m.id);
}

function bindFilterModels(models, filterText) {
  const q = String(filterText || '').trim().toLowerCase();
  if (!q) return models;
  return models.filter((m) => m.id.toLowerCase().includes(q) || m.label.toLowerCase().includes(q));
}

function bindModelOptionsHtml(models, filterText, selectedId) {
  if (!models.length) return BIND_FETCHING_MODELS ? '<option value="">Fetching models…</option>' : '<option value="">Fetch models first</option>';
  const filtered = bindFilterModels(models, filterText);
  if (!filtered.length) return `<option value="">No models match "${esc(String(filterText || '').trim())}"</option>`;
  return filtered.map((m) => `<option value="${esc(m.id)}" ${selectedId === m.id ? 'selected' : ''}>${esc(m.id)}</option>`).join('');
}

function providerBindModalHtml(providerId) {
  const state = providerStateOrEmpty();
  const validatedProviders = state.providers.filter((p) => p.validationStatus === 'accepted');
  const activeId = providerId || SELECTED_PROVIDER_ID || validatedProviders[0]?.id || '';
  const provider = state.providers.find((p) => p.id === activeId);
  const compat = BIND_COMPAT?.provider?.id === activeId ? BIND_COMPAT : null;
  const agents = compat?.agents || [];
  const visible = agents.filter((a) => a.supported && (BIND_SHOW_EXISTING || !a.alreadyAssignedElsewhere));
  const hiddenAssigned = BIND_SHOW_EXISTING ? [] : agents.filter((a) => a.supported && a.alreadyAssignedElsewhere);
  const allModels = bindProviderModels(provider);
  const filteredModels = bindFilterModels(allModels, BIND_MODEL_FILTER);
  const modelCountLabel = BIND_FETCHING_MODELS
    ? 'Fetching…'
    : allModels.length
      ? (BIND_MODEL_FILTER.trim() ? `${filteredModels.length} / ${allModels.length} models` : `${allModels.length} models`)
      : '0 models';
  const PD = (typeof window !== 'undefined' && window.PROVIDER_DISPLAY) || null;
  const displayName = (p) => (PD ? PD.providerDisplayName(p, state.providers) : (p.label || p.name || p.id));
  const activeDisplay = provider ? displayName(provider) : activeId;
  const providerLogo = provider ? window.CATALOG.icon(provider.kind, activeDisplay) : '';
  const modelOptions = (agent) => bindModelOptionsHtml(allModels, BIND_MODEL_FILTER, agent.alreadyAssignedHere ? agent.currentModel : '');
  const rows = visible.map((a) => {
    const fallback = state.providers.filter((p) => p.id !== activeId && p.adapters?.includes(a.agent));
    return `<tr><td><input type="checkbox" data-batch-agent="${esc(a.agent)}" aria-label="Assign ${esc(a.agent)}" /></td>
      <td><b>${esc(a.label)} · ${esc(a.agent)}</b><div class="chips"><span class="tag">${a.ready ? 'Ready' : 'Not ready'}</span><span class="tag">${a.dispatchable ? 'Dispatchable' : 'Not dispatchable'}</span>${a.experimental ? '<span class="tag warn">Experimental</span>' : ''}</div><div class="src">${esc(a.writes || '')}</div></td>
      <td>${a.alreadyAssignedHere ? 'this provider' : a.alreadyAssignedElsewhere ? `Currently: ${esc(a.currentProvider)}` : 'native'}<div class="src">${esc(a.currentModel || 'app default')}</div></td>
      <td><select data-batch-model="${esc(a.agent)}" aria-label="Model for ${esc(a.agent)}">${modelOptions(a) || '<option value="">Fetch models first</option>'}</select></td>
      <td><select data-batch-fallback="${esc(a.agent)}" aria-label="Fallback for ${esc(a.agent)}"><option value="">none</option>${fallback.map((p) => `<option value="${esc(p.id)}">${esc(p.label || p.id)}</option>`).join('')}</select></td></tr>`;
  }).join('');
  const unsupported = agents.filter((a) => !a.supported).map((a) => {
    const research = a.context7;
    const url = /^https?:\/\//i.test(research?.docs || '') ? research.docs : null;
    return `<li><b>${esc(a.agent)}</b> — ${esc(a.note || 'Missing local adapter')}${research ? `<div class="src">${url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">Context7 documentation</a>` : 'Context7: ' + esc(research.error || research.source)} ${esc(research.excerpt || '')}</div>` : ''}</li>`;
  }).join('');
  return `<div class="modal-bg" data-close-provider-bind></div>
    <div class="modal-panel verify-panel" role="dialog" aria-modal="true" aria-labelledby="provider-bind-title">
      <div class="modal-head"><b id="provider-bind-title">Assign provider to fleet agents</b><button class="x" data-close-provider-bind title="close">×</button></div>
      <div class="docs-body"><div class="docs-sec" id="provider-bindings">
        <div class="bind-provider-row"><label>Provider ${providerLogo}<select id="bind-provider-select" title="${esc(activeId)}">${state.providers.map((p) => `<option value="${esc(p.id)}" title="${esc(p.id)}" ${p.id === activeId ? 'selected' : ''}>${esc(displayName(p))}</option>`).join('')}</select></label></div>
        <label class="bind-option"><input type="checkbox" id="bind-show-assigned" ${BIND_SHOW_EXISTING ? 'checked' : ''} /> Show agents already assigned to another provider</label>
        <div class="actions"><button class="btn ghost mini" id="bind-fetch-models-btn" ${activeId && !BIND_FETCHING_MODELS ? '' : 'disabled'}>${BIND_FETCHING_MODELS ? 'Fetching models…' : 'Fetch models'}</button><button class="btn ghost mini" id="bind-research-btn">Check fleet with Context7</button><button class="btn ghost mini" id="bind-jev-btn">Verify with JEV</button></div>
        ${BIND_FETCHING_MODELS ? `<div class="bind-progress" id="bind-model-progress" role="status"><span class="bind-spinner" aria-hidden="true"></span><span>Fetching models from <b title="${esc(activeId)}">${esc(activeDisplay)}</b>… Please wait.</span></div>` : BIND_MODEL_STATUS ? `<div class="bind-progress ${esc(BIND_MODEL_STATUS_TONE)}" id="bind-model-progress" role="status"><span>${esc(BIND_MODEL_STATUS)}</span></div>` : ''}
        <p id="bind-check-status" role="status">${compat?.jev ? `JEV: ${esc(compat.jev.outcome)} · ${esc(compat.jev.detail)}` : compat ? 'Local adapter compatibility checked.' : 'Loading fleet compatibility…'}</p>
        <div class="bind-filter-bar">
          <b>Compatible Fleet Agents</b>
          <div class="bind-filter-controls">
            <input type="search" id="bind-model-filter" placeholder="Filter models (e.g. claude, qwen, gpt)…" value="${esc(BIND_MODEL_FILTER)}" aria-label="Filter models" ${allModels.length ? '' : 'disabled'} />
            <span class="src" id="bind-model-count">${esc(modelCountLabel)}</span>
          </div>
        </div>
        <div class="catalog-scroll"><table class="bind-table"><thead><tr><th>Select</th><th>Agent / configuration</th><th>Current provider</th><th>Model</th><th>Fallback</th></tr></thead><tbody>${rows}</tbody></table></div>
        ${compat && !visible.length ? '<p>No compatible agents in this view.</p>' : ''}
        ${hiddenAssigned.length ? `<div class="provider-note">${hiddenAssigned.length} compatible agent(s) hidden because they are already assigned to another provider (${hiddenAssigned.map((a) => `${esc(a.agent)} → ${esc(a.currentProvider)}`).join(', ')}). Check "Show agents already assigned to another provider" above to include them.</div>` : ''}
        <details><summary>Unsupported / Other Fleet Agents (${agents.filter((a) => !a.supported).length})</summary><p>Documentation does not enable a missing local adapter.</p><ul>${unsupported}</ul></details>
        <label class="bind-option"><input type="checkbox" id="bind-apply-now" checked /> Apply to agent configs, env.sh (dispatch), and profile/bashrc (Orca &amp; standalone) on save</label>
        <div class="provider-note">Apply also syncs checked projects’ fleet.json and all pending strategy changes.</div>
        <button class="btn" id="bind-batch-save" ${compat ? '' : 'disabled'}>Save &amp; Apply Selected Agents</button>
        <div id="bind-apply-result" role="status"></div>
      </div></div>
      <div class="docs-foot"><button class="btn ghost mini" type="button" id="provider-bind-back">Manage providers</button><button class="btn mini" type="button" data-close-provider-bind>Done</button></div>
    </div>`;
}

function providerFormSnapshot() {
  const form = $('#provider-form');
  if (!form) return null;
  const out = { __editId: form.dataset.editId || '', __providerId: form.dataset.providerId || '', __submitLabel: '', __error: '' };
  const error = form.querySelector('.provider-error');
  if (error) out.__error = error.textContent || '';
  for (const el of form.querySelectorAll('input,select')) {
    if (!el.name) continue;
    out[el.name] = el.type === 'checkbox' ? el.checked : el.value;
  }
  const submit = form.querySelector('button[type="submit"]');
  if (submit) out.__submitLabel = submit.textContent;
  return out;
}

function restoreProviderForm(snap) {
  if (!snap) return;
  const form = $('#provider-form');
  if (!form) return;
  for (const [name, value] of Object.entries(snap)) {
    if (name.startsWith('__')) continue;
    const el = form.querySelector(`[name="${name}"]`);
    if (!el) continue;
    if (el.type === 'checkbox') el.checked = !!value;
    else el.value = value;
  }
  if (snap.__editId) form.dataset.editId = snap.__editId;
  if (snap.__providerId) form.dataset.providerId = snap.__providerId;
  const submit = form.querySelector('button[type="submit"]');
  if (submit && snap.__submitLabel) submit.textContent = snap.__submitLabel;
  const kindSelect = form.querySelector('[name="kind"]');
  if (kindSelect) form.dataset.kind = kindSelect.value;
  applyProviderKindHints();
  if (snap.authMode) { form.elements.namedItem('authMode').value = snap.authMode; updateProviderRegistrationHints(); }
  if (snap.__error) providerFormError(snap.__error);
}

function providerFormError(message) {
  const form = $('#provider-form');
  if (!form) return;
  let el = form.querySelector('.provider-error');
  if (!el) {
    el = document.createElement('div');
    el.className = 'provider-error wide';
    form.appendChild(el);
  }
  el.textContent = message;
}

function clearProviderFormError() {
  const el = $('#provider-form .provider-error');
  if (el) el.remove();
}

function closeProvidersModal() {
  const el = $('#provider-modal');
  if (el) el.hidden = true;
}

async function openProvidersModal({ preserve = false } = {}) {
  const el = $('#provider-modal');
  if (!el) return;
  const snap = preserve ? providerFormSnapshot() : null;
  if (!S.providers) {
    try {
      const r = await fetch('/api/providers');
      if (r.ok) S.providers = await r.json();
    } catch {}
  }
  el.innerHTML = providerModalHtml();
  el.hidden = false;
  applyProviderKindHints();
  if (snap) restoreProviderForm(snap);
  const first = $('#provider-form [name="id"]');
  if (first && !snap) first.focus();
}

function closeProviderBindModal() {
  const el = $('#provider-bind-modal');
  if (el) el.hidden = true;
}

async function openProviderBindModal(providerId, options = {}) {
  const el = $('#provider-bind-modal');
  if (!el) return;
  const request = ++BIND_REQUEST;
  if (!S.providers) {
    try {
      const r = await fetch('/api/providers');
      if (r.ok) S.providers = await r.json();
    } catch {}
  }
  if (request !== BIND_REQUEST) return;
  const validatedProviders = providerStateOrEmpty().providers.filter((p) => p.validationStatus === 'accepted');
  const activeId = providerId || SELECTED_PROVIDER_ID || validatedProviders[0]?.id || '';
  if (activeId !== SELECTED_PROVIDER_ID) BIND_MODEL_FILTER = '';
  SELECTED_PROVIDER_ID = activeId;
  const provider = providerStateOrEmpty().providers.find((p) => p.id === activeId);
  const shouldFetchModels = Boolean(activeId) && (options.fetchModels === true || !bindProviderModels(provider).length);
  BIND_FETCHING_MODELS = shouldFetchModels;
  BIND_MODEL_STATUS = '';
  BIND_MODEL_STATUS_TONE = '';
  if (!options.fetchModels) BIND_COMPAT = null;
  el.innerHTML = providerBindModalHtml(activeId);
  el.hidden = false;
  if (!activeId) { BIND_FETCHING_MODELS = false; $('#bind-check-status').textContent = 'Register a provider first.'; return; }
  const compatPromise = providerPost(`/api/providers/${encodeURIComponent(activeId)}/compatible-agents`, options)
    .then((out) => {
      if (request !== BIND_REQUEST || el.hidden) return;
      if (out.error) throw new Error(out.error);
      BIND_COMPAT = out;
      el.innerHTML = providerBindModalHtml(activeId);
      focusProviderBindings();
    })
    .catch((error) => {
      if (request === BIND_REQUEST && !el.hidden) $('#bind-check-status').textContent = error.message;
    });
  const modelsPromise = shouldFetchModels
    ? providerPost(`/api/providers/${encodeURIComponent(activeId)}/discover`, { provider })
      .then((mOut) => {
        if (request !== BIND_REQUEST || el.hidden) return;
        BIND_FETCHING_MODELS = false;
        if (mOut.error) {
          BIND_MODEL_STATUS = `Could not fetch models: ${mOut.error}`;
          BIND_MODEL_STATUS_TONE = 'warn';
        } else {
          if (mOut.providers) S.providers = mOut.providers;
          const loadedCount = mOut.count ?? bindProviderModels(mOut.provider).length;
          BIND_MODEL_STATUS = `Loaded ${loadedCount} model(s) from ${provider?.label || activeId}.`;
          BIND_MODEL_STATUS_TONE = 'ok';
        }
        el.innerHTML = providerBindModalHtml(activeId);
      })
      .catch((error) => {
        if (request !== BIND_REQUEST || el.hidden) return;
        BIND_FETCHING_MODELS = false;
        BIND_MODEL_STATUS = `Could not fetch models: ${error?.message || 'failed'}`;
        BIND_MODEL_STATUS_TONE = 'warn';
        el.innerHTML = providerBindModalHtml(activeId);
      })
    : Promise.resolve();
  await Promise.all([compatPromise, modelsPromise]);
}

function focusProviderBindings() {
  const section = $('#provider-bindings');
  if (!section) return;
  section.scrollIntoView({ block: 'center', behavior: 'smooth' });
  const select = section.querySelector('#bind-provider-select');
  if (select) select.focus({ preventScroll: true });
}

const FLEET_MODELS = [
  { family: 'Qwen', tone: 'qwen', prefix: 'qwen/', prefer: ['qwen/qwen3-coder-30b-a3b-instruct', 'qwen/qwen3-coder-flash'] },
  { family: 'MiniMax', tone: 'minimax', prefix: 'minimax/', prefer: ['minimax/minimax-m3.1-flash'] },
  { family: 'Kimi', tone: 'kimi', prefix: 'moonshotai/', prefer: ['moonshotai/kimi-k2.7-code'] }
];

function fmtCtx(n) {
  if (!n) return '';
  return n >= 1e6 ? (n / 1e6).toFixed(n % 1e6 ? 1 : 0) + 'M' : Math.round(n / 1e3) + 'k';
}

// Qwen, MiniMax and Kimi are models, not CLIs: the fleet reaches them through
// pi/opencode on OpenRouter. They stay visible even when the catalog has no
// matching id (a catalog miss is amber, not hidden), with a family color.
function renderFleetModels() {
  const el = $('#fleet-models');
  if (!el) return;
  const all = S.openrouter?.models?.models || [];
  const groups = FLEET_MODELS.map(({ family, tone, prefix, prefer }) => {
    let rows = prefer.map((id) => all.find((m) => m.id === id)).filter(Boolean);
    if (!rows.length) {
      const cheap = all.filter((m) => String(m.id).startsWith(prefix))
        .sort((a, b) => (a.promptPerM ?? 1e9) - (b.promptPerM ?? 1e9))[0];
      if (cheap) rows = [cheap];
    }
    return { family, tone, rows };
  });
  el.hidden = false;
  el.innerHTML = '<div class="fm-head">models<span>reachable through pi · opencode · color = family</span></div>'
    + groups.map((g) => `<div class="fm-group fm-${g.tone}"><b>${esc(g.family)}</b>${g.rows.length ? g.rows.map((m) => {
      const name = String(m.name || m.id).replace(/^[^:]+:\s*/, '');
      const price = m.free ? 'free' : fmt$(m.promptPerM) + '/' + fmt$(m.completionPerM);
      return `<span class="fm-chip fm-${g.tone}" title="${esc(m.id)}">${esc(name)}<em>${esc(price)}${m.context ? ' · ' + fmtCtx(m.context) : ''}</em></span>`;
    }).join('') : `<span class="fm-chip fm-${g.tone} missing" title="no ${esc(g.family)} model in the current catalog">not in catalog<em>refresh catalog</em></span>`}</div>`).join('');
}


// ---------- model picker ----------
let PK = { agent: null, search: "", freeOnly: false, provider: "", sort: "name" };

function modelRows(a) {
  const rows = [];
  const canOR = a.openrouter === "native" || a.openrouter === "supported";
  for (const m of a.models || []) if (!(S.openrouter?.models?.models || []).some((x) => x.id === ORID(m)))
    rows.push({ value: m, label: m, provider: "native", price: "inherited", free: false, context: null });
  if (canOR) for (const m of S.openrouter?.models?.models || []) rows.push({
    value: (a.orPrefix || "") + m.id, label: m.name, provider: m.id.split("/")[0],
    price: m.free ? "free" : fmt$(m.promptPerM) + " / " + fmt$(m.completionPerM),
    free: m.free, context: m.context, sortPrice: m.promptPerM
  });
  return rows;
}

function openPicker(agentId) {
  const a = S.scan.agents.find((x) => x.id === agentId);
  if (!a) return;
  const currentProv = (S.strategy.agents.find((x) => x.id === agentId) || {}).provider || "native";
  PK = { agent: agentId, search: "", freeOnly: false, provider: "", sort: "name", bindProvider: "all", currentProvider: currentProv };
  const catalogCount = S.openrouter?.models?.count || 0;
  const searchHint = catalogCount ? `search ${catalogCount} models — name, provider, id…` : 'search models — name, provider, id…';
  const el = $("#picker");
  el.hidden = false;
  el.innerHTML = [
    '<div class="modal-bg" data-close></div>',
    '<div class="modal-panel" role="dialog" aria-modal="true">',
    '  <div class="modal-head"><div><b>' + esc(a.id) + '</b> · ' + esc(a.lane) +
    ' <span class="src">' + esc(a.openrouter === "vendor" ? "vendor-locked" : "native + openrouter") + '</span></div>',
    '    <button class="x" data-close>×</button></div>',
    '  <input id="pk-search" class="pk-search" placeholder="' + esc(searchHint) + '" autocomplete="off" />',
    '  <div class="pk-bind"><label class="src" for="pk-bind-provider">provider</label><select id="pk-bind-provider"></select><span class="src" id="pk-bind-note"></span></div>',
    '  <div class="pk-filters">',
    '    <label class="chk"><input type="checkbox" id="pk-free" /> free only</label>',
    '    <select id="pk-provider"><option value="">all providers</option></select>',
    '    <select id="pk-sort"><option value="name">a → z</option><option value="price">cheapest first</option><option value="context">largest context</option></select>',
    '    <span class="hint" id="pk-count"></span>',
    '  </div>',
    '  <div class="pk-list" id="pk-list"></div>',
    '  <div class="pk-custom"><input id="pk-custom" placeholder="or paste a model id" /><button class="btn ghost" id="pk-custom-ok">use it</button></div>',
    '</div>'
  ].join("");
  renderPicker();
  const s = $("#pk-search"); if (s) s.focus();
}

function renderPicker() {
  const a = S.scan.agents.find((x) => x.id === PK.agent);
  if (!a) return;
  const bindable = ((S.providers && S.providers.providers) || []).filter((p) => (p.adapters || []).includes(a.id));
  const bindSel = $('#pk-bind-provider');
  if (bindSel && !bindSel.dataset.ready) {
    bindSel.innerHTML = '<option value="all">all compatible providers + native</option><option value="native">native (agent config)</option>' + bindable.map((p) =>
      '<option value="' + esc(p.id) + '">' + esc(p.label || p.id) +
      (p.credential && p.credential.found ? '' : ' · no key') + '</option>').join('');
    bindSel.value = PK.bindProvider || 'all';
    bindSel.dataset.ready = '1';
    bindSel.onchange = () => { PK.bindProvider = bindSel.value; PK.provider = ''; renderPicker(); };
  }
  const bound = PK.bindProvider === 'all' ? null : bindable.find((p) => p.id === PK.bindProvider);
  const bindNote = $('#pk-bind-note');
  if (bindNote) {
    if (PK.bindProvider === 'all') {
      bindNote.textContent = `current: ${PK.currentProvider || 'native'} · showing native${bindable.length ? ` + ${bindable.length} provider(s)` : ''}`;
    } else if (!bound) {
      bindNote.textContent = '';
    } else {
      bindNote.textContent = bound.credential && bound.credential.found
        ? 'key ready · ' + (bound.kindLabel || bound.kind)
        : 'no key in the vault — save it under Providers & credentials';
    }
  }
  const providerRows = (p) => {
    const prefix = a.id === 'opencode' ? p.id + '/' : '';
    const models = (p.models && p.models.length)
      ? p.models
      : (p.kind === 'openrouter' ? (S.openrouter?.models?.models || []) : []);
    return models.map((m) => ({
      value: prefix + m.id,
      label: m.label || m.name || m.id,
      provider: p.label || p.id,
      bindProvider: p.id,
      price: m.free ? 'free' : (m.promptPerM != null ? fmt$(m.promptPerM) + ' / ' + fmt$(m.completionPerM) : ''),
      free: !!m.free,
      context: m.context || 0,
      sortPrice: m.promptPerM
    }));
  };
  let all = [];
  if (PK.bindProvider === 'all') {
    const base = modelRows(a).map((r) => {
      const orBound = r.provider !== 'native' ? bindable.find((p) => p.kind === 'openrouter') : null;
      return { ...r, bindProvider: orBound ? orBound.id : 'native' };
    });
    const seen = new Set(base.map((r) => `${r.bindProvider}::${r.value}`));
    all = [...base];
    for (const p of bindable) {
      for (const r of providerRows(p)) {
        const key = `${r.bindProvider}::${r.value}`;
        if (!seen.has(key)) { seen.add(key); all.push(r); }
      }
    }
  } else if (bound) {
    all = providerRows(bound);
  } else {
    all = modelRows(a).map((r) => ({ ...r, bindProvider: 'native' }));
  }
  const provSel = $("#pk-provider");
  if (provSel) {
    const provs = [...new Set(all.map((r) => r.provider))].sort();
    if (PK.provider && !provs.includes(PK.provider)) PK.provider = '';
    provSel.innerHTML = '<option value="">all providers</option>' + provs.map((p) => '<option value="' + esc(p) + '">' + esc(p) + '</option>').join("");
    provSel.value = PK.provider;
  }
  const q = PK.search.toLowerCase();
  let rows = all.filter((r) => (!PK.freeOnly || r.free) && (!PK.provider || r.provider === PK.provider) &&
    (!q || r.value.toLowerCase().includes(q) || String(r.label).toLowerCase().includes(q) || String(r.provider).toLowerCase().includes(q)));
  rows.sort((x, y) => PK.sort === "price" ? (x.sortPrice ?? 1e9) - (y.sortPrice ?? 1e9)
    : PK.sort === "context" ? (y.context || 0) - (x.context || 0)
    : x.value.localeCompare(y.value));
  const current = (S.strategy.agents.find((x) => x.id === a.id) || {}).model || a.model.value;
  const shown = rows.slice(0, 300);
  $("#pk-list").innerHTML = shown.map((r) => {
    const ctx = r.context ? (r.context >= 1000 ? Math.round(r.context / 1000) + "k ctx" : r.context + " ctx") : "";
    const metaParts = [r.provider, r.price, ctx].filter(Boolean);
    return '<button class="pk-row' + (r.value === current ? " on" : "") + '" data-choose="' + esc(r.value) + '" data-choose-provider="' + esc(r.bindProvider || 'native') + '">' +
      '<span class="pk-name">' + esc(r.label || r.value) + '<em>' + esc(r.value) + '</em></span>' +
      '<span class="pk-meta">' + esc(metaParts.slice(0, 2).join(' · ')) + (metaParts[2] ? '<i>' + esc(metaParts[2]) + '</i>' : '') + '</span></button>';
  }).join("") || '<div class="src" style="padding:14px">nothing matches</div>';
  $("#pk-count").textContent = rows.length + " of " + all.length + (rows.length > 300 ? " · showing 300" : "");
}

function closePicker() { const el = $("#picker"); if (el) { el.hidden = true; el.innerHTML = ""; } }

function preview(s, a) {
  const parts = [];
  if (s.baseFlags || a.baseFlags) parts.push(s.baseFlags || a.baseFlags);
  if (s.model) parts.push((s.modelFlag || a.flag) + ' ' + s.model);
  if (s.extraFlags) parts.push(s.extraFlags);
  return parts.join(' ') || '(no flags)';
}

function renderReasons() {
  const t = S.health.totals;
  const keys = Object.keys(WHY).filter((k) => t[k]);
  const max = Math.max(1, ...keys.map((k) => t[k]));
  const EXTERNAL = ['billing', 'auth', 'model'];
  $('#reasons').innerHTML = keys.sort((a, b) => t[b] - t[a]).map((k) => `
    <div class="rrow ${EXTERNAL.includes(k) ? 'is-external' : 'is-brief'}" title="${esc(k)} — ${esc(WHY[k])}">
      <div class="n">${esc(k)}<div class="src">${esc(WHY[k])}</div></div>
      <div class="bar"><i data-w="${Math.round((t[k] / max) * 100)}" class="${EXTERNAL.includes(k) ? 'hot' : ''}"></i></div>
      <div class="c">${t[k]}</div>
    </div>`).join('') || '<div class="src">no failures logged yet</div>';
}

function renderSpend() {
  const or = S.openrouter || {};
  const cr = or.credits || {};
  const md = or.models || {};
  const used = cr.usage != null && cr.limit ? Math.min(100, (cr.usage / cr.limit) * 100) : 0;
  const orPanel = `<div class="orc">
      <div class="lbl"><span>OpenRouter</span><span class="src">${esc(or.key && or.key.found ? or.key.masked + ' · ' + or.key.source : 'no key — paste one below')}</span></div>
      ${cr.ok ? `<div class="big">${cr.remaining != null ? fmt$(cr.remaining) : '—'}<span class="of"> / ${cr.limit ? fmt$(cr.limit) : 'no cap'}</span></div>
        <div class="bar" style="margin:8px 0"><i data-w="${Math.round(used)}%" class="hot"></i></div>
        <div class="sub">used ${fmt$(cr.usage || 0)}${cr.freeTier ? ' · free tier' : ''} · ${esc(cr.source)}</div>`
        : `<div class="sub">${esc(cr.error || 'not fetched')}</div>`}
      <div class="sub" style="margin-top:8px">${md.count || 0} models · ${md.free || 0} free · ${md.at ? new Date(md.at).toLocaleString() : '—'}</div>
      <button class="btn ghost" id="or-refresh" style="margin-top:10px">Refresh catalog + credits</button>
      <details style="margin-top:10px"><summary class="src">use a different key</summary>
        <input id="or-key" class="or-key-input" type="password" placeholder="sk-or-v1-..." autocomplete="off" />
        <div class="row" style="margin-top:8px">
          <button class="btn ghost" id="or-key-save">Save key</button>
          ${or.key && or.key.owned ? '<button class="btn ghost" id="or-key-rm">Remove stored key</button>' : ''}
        </div>
        <div class="src" style="margin-top:6px">stored in ~/.config/agent2mind/openrouter.key, mode 600, never in git</div>
      </details>
    </div>`;
  $('#spend')._or = orPanel;
  const aa = (S.keys && S.keys.aa) || {};
  const aaPanel = `<div class="orc" style="margin-top:12px">
      <div class="lbl"><span>Artificial Analysis</span><span class="src">${aa.found ? esc(aa.masked) + ' · ' + esc(aa.source) : 'no key — paste one below'}</span></div>
      <div class="sub">Benchmark, speed and price evidence for Hermes. ${aa.configHasAA ? 'MCP entry present in ~/.hermes/config.yaml.' : 'MCP entry missing in ~/.hermes/config.yaml — add it before Hermes can use the key.'}</div>
      <details style="margin-top:10px"><summary class="src">use a different key</summary>
        <input id="aa-key" class="or-key-input" type="password" placeholder="Artificial Analysis API key" autocomplete="off" />
        <div class="row" style="margin-top:8px">
          <button class="btn ghost" id="aa-key-save">Test &amp; save</button>
          ${aa.found ? '<button class="btn ghost" id="aa-key-rm">Remove stored key</button>' : ''}
        </div>
        <div class="src" style="margin-top:6px">stored in ~/.config/agent2mind/aa.key, mode 600, and synced to ~/.hermes/.env for this account; never in git</div>
      </details>
    </div>`;
  const g = S.gate;
  const days = g ? Object.entries(g.byDay).sort().slice(-14) : [];
  const max = Math.max(1, ...days.map(([, d]) => d.tokens));
  const axis = (i) => {
    if (!days.length) return '';
    const pick = i === 0 ? days[0][0] : i === 1 ? days[Math.floor(days.length / 2)][0] : days[days.length - 1][0];
    return String(pick).slice(5) || pick;
  };
  $('#spend').innerHTML = `
    <div class="big">${human(S.spend.total.total)}</div>
    <div class="sub">tokens across pi · grok · codex · opencode session logs (${S.spend.scanned} files)</div>
    <div class="spend-chart" role="img" aria-label="Gate tokens per day, last 14 days">
      <div class="spark spark-axis">${days.map(([d, v]) => `<i data-h="${Math.max(4, Math.round((v.tokens / max) * 52))}" title="${esc(d)} · ${v.tokens} tokens · ${v.accept} accept / ${v.escalate} escalate"></i>`).join('')}</div>
      <div class="spark-x"><span>${esc(axis(0))}</span><span>${esc(axis(1))}</span><span>${esc(axis(2))}</span></div>
    </div>
    <div class="sub" style="margin-top:10px">gate spend <b>${human(g ? g.tokens : 0)}</b> tokens · ${g ? g.accept + ' accept / ' + g.escalate + ' escalate' : 'no log'}</div>
    <div class="sub" style="margin-top:10px">${esc(costLine())}</div>${orPanel}${aaPanel}`;
}

function costLine() {
  const parts = [];
  for (const [agent, t] of Object.entries(S.spend.byAgent || {})) {
    const st = (S.strategy.agents || []).find((x) => x.id === agent);
    const p = st && (orModel(st.model) || strategyPrice(st.model));
    if (!p || p.free) continue;
    const usd = ((t.input || 0) / 1e6) * p.promptPerM + ((t.output || 0) / 1e6) * p.completionPerM;
    if (usd > 0) parts.push(agent + ' ≈ ' + fmt$(usd));
  }
  return parts.length ? 'estimated from listed rates × observed tokens: ' + parts.join(' · ') : 'no priced model is selected yet — pick an OpenRouter model to get a money estimate.';
}

// Lane health (fleet audit verdicts) for the Projects table. The table never
// blocks on it: cells render a placeholder first, then paintLaneCells fills
// them in once /api/projects/audit answers.
let laneAuditFlight = null;
// A refresh asked for while a fetch is in flight runs once right after that
// fetch settles — never as a parallel duplicate. At most one refresh waits.
let laneAuditRefreshQueued = false;
function laneHealthRule(summary) {
  const ok = (summary && summary.ok) || 0;
  const stale = (summary && summary.stale) || 0;
  const blocked = (summary && summary.notRoutable) || 0;
  const parts = [];
  if (ok) parts.push(ok + ' ok');
  if (stale) parts.push(stale + ' stale');
  if (blocked) parts.push(blocked + ' blocked');
  return { text: parts.length ? parts.join(' · ') : '—', cls: blocked ? 'bad' : stale ? 'warn' : 'ok' };
}
function laneCellInner(name) {
  const entry = S.laneAudit && S.laneAudit.projects && S.laneAudit.projects[name];
  if (entry && entry.error) return `<span class="lane-health bad" title="${esc(entry.error)}">audit failed</span>`;
  if (S.laneAuditError && !S.laneAudit) return `<span class="lane-health bad" title="${esc(S.laneAuditError)}">audit failed</span>`;
  if (!S.laneAudit) return '<span class="src">…</span>';
  if (!entry) return '—';
  const cell = laneHealthRule(entry.summary);
  const bad = (entry.lanes || []).filter((l) => l.verdict !== 'ok').map((l) => {
    const label = l.lane ? `${l.agent} / ${l.lane}` : l.agent;
    const details = (l.findings || []).map((f) => f.detail).filter(Boolean).join('; ');
    return `${label}: ${l.verdict}${details ? ' — ' + details : ''}`;
  });
  const title = bad.length ? ` title="${esc(bad.join('\n'))}"` : '';
  return `<span class="lane-health ${cell.cls}"${title}>${esc(cell.text)}</span>`;
}
function paintLaneCells() {
  for (const td of document.querySelectorAll('[data-lane-cell]')) td.innerHTML = laneCellInner(td.dataset.laneCell);
}
function fetchLaneAudit(refresh) {
  // A refresh during an in-flight fetch is remembered and sent once right
  // after that fetch settles; every other overlap just joins the flight.
  if (laneAuditFlight) {
    if (refresh) laneAuditRefreshQueued = true;
    return laneAuditFlight;
  }
  laneAuditFlight = (async () => {
    try {
      let wantRefresh = !!refresh;
      for (;;) {
        try {
          const r = await fetch('/api/projects/audit' + (wantRefresh ? '?refresh=1' : ''));
          const d = await r.json();
          if (!r.ok || !d || d.ok !== true) throw new Error((d && d.error) || ('HTTP ' + r.status));
          S.laneAudit = d;
          S.laneAuditError = null;
        } catch (err) {
          S.laneAudit = null;
          S.laneAuditError = String((err && err.message) || err);
        }
        // Requests run strictly one at a time, so the response just stored
        // is always the newest — an older response can never paint over it.
        paintLaneCells();
        if (!laneAuditRefreshQueued) break;
        laneAuditRefreshQueued = false;
        wantRefresh = true;
      }
    } finally {
      laneAuditFlight = null;
    }
  })();
  return laneAuditFlight;
}

// Per-project role profiles (role-profiles R5 step 6b). Pure: safe to evaluate
// standalone in tests. profiles is S.roleProfiles ({ orchestrator, decision,
// reviewer }), each ({ profiles, default }) or a plain name->profile map; a
// null entry renders no select for that role. null/undefined/'' count as
// "default" everywhere.
const PROJECT_ROLES = [
  { key: 'orchestrator', letter: 'O', label: 'Orchestrator profile' },
  { key: 'decision', letter: 'D', label: 'Decision profile' },
  { key: 'reviewer', letter: 'R', label: 'Reviewer profile' },
];
function projectRolesCell(p, strategyCfg, profiles) {
  const q = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const norm = (v) => (v === null || v === undefined || v === '' ? '' : String(v));
  const out = [];
  for (const role of PROJECT_ROLES) {
    const entry = profiles ? profiles[role.key] : null;
    if (!entry) continue;
    const map = (entry.profiles && typeof entry.profiles === 'object') ? entry.profiles : entry;
    const names = Object.keys(map || {});
    const isProfileEntry = entry && typeof entry === 'object' && entry.profiles && typeof entry.profiles === 'object';
    const defName = (isProfileEntry && typeof entry.default === 'string' && entry.default) || 'default';
    const strategyVal = norm(strategyCfg && strategyCfg.policy ? strategyCfg.policy[role.key] : '');
    const fleetVal = norm(p && p.fleet && p.fleet.policy ? p.fleet.policy[role.key] : '');
    const opts = [`<option value=""${strategyVal === '' ? ' selected' : ''}>default (${q(defName)})</option>`]
      .concat(names.map((n) => `<option value="${q(n)}"${n === strategyVal ? ' selected' : ''}>${q(n)}</option>`)).join('');
    const pending = strategyVal !== fleetVal;
    const sel = `<span class="role-pick"><span class="role-key" aria-hidden="true">${role.letter}</span><select data-project-role="${role.key}" data-role-project="${q(p && p.name)}" data-prev-value="${q(strategyVal)}"${pending ? ' class="pending"' : ''} title="${pending ? `${role.label} differs from the saved fleet — pending Apply` : `Project ${role.key} profile`}" aria-label="${role.label} for ${q(p && p.name)}">${opts}</select>${pending ? `<span class="role-saved" title="Saved fleet: ${q(fleetVal || 'default')} — pending Apply">i</span>` : ''}</span>`;
    out.push(sel);
  }
  return out.join('');
}
// True when the strategy value differs from the saved fleet for any role key.
// Pure: covered by test/projects-roles-cell.test.mjs.
function projectRolesPending(p, strategyCfg) {
  const norm = (v) => (v === null || v === undefined || v === '' ? '' : String(v));
  return PROJECT_ROLES.some((role) => norm(strategyCfg && strategyCfg.policy ? strategyCfg.policy[role.key] : '')
    !== norm(p && p.fleet && p.fleet.policy ? p.fleet.policy[role.key] : ''));
}
// Relative last-dispatch time for the merged runs column ("2h ago", "3d ago").
// Day-granularity YYYY-MM-DD routing-log dates only resolve to days. Pure.
function relDispatchTime(v, nowMs) {
  if (v === null || v === undefined || v === '') return '—';
  const t = Date.parse(v);
  if (!Number.isFinite(t)) return '—';
  const now = (typeof nowMs === 'number' && Number.isFinite(nowMs)) ? nowMs : Date.now();
  let mins = Math.floor((now - t) / 60000);
  if (mins < 0) mins = 0;
  if (mins < 1) return 'just now';
  if (mins < 60) return mins + 'm ago';
  const hours = Math.floor(mins / 60);
  if (hours < 24) return hours + 'h ago';
  const days = Math.floor(hours / 24);
  if (days < 30) return days + 'd ago';
  const months = Math.floor(days / 30);
  if (months < 12) return months + 'mo ago';
  return Math.floor(months / 12) + 'y ago';
}

let ownerProfilesFlight = null;
let ownerProfilesAt = 0;
function refreshOrchestratorProfiles(force) {
  if (!S) return null;
  if (ownerProfilesFlight) return ownerProfilesFlight;
  if (!force && Date.now() - ownerProfilesAt < 30000) return null;
  ownerProfilesAt = Date.now();
  let before = null;
  try { before = JSON.stringify(S.roleProfiles ?? null); } catch { before = null; }
  ownerProfilesFlight = (async () => {
    // The three lists load in parallel; a failed list becomes null for that
    // role only, hiding just its select until a later reload succeeds.
    const get = async (url) => {
      try {
        const r = await fetch(url);
        const d = await r.json();
        if (!r.ok || !d || d.ok !== true) throw new Error((d && (d.error || (Array.isArray(d.errors) ? d.errors.join('; ') : ''))) || ('HTTP ' + r.status));
        return { profiles: d.profiles || {}, default: d.default || 'default' };
      } catch (err) {
        return null;
      }
    };
    try {
      const [orchestrator, decision, reviewer] = await Promise.all([
        get('/api/roles/orchestrator-profiles'),
        get('/api/roles/decision-profiles'),
        get('/api/roles/reviewer-profiles'),
      ]);
      S.roleProfiles = { orchestrator, decision, reviewer };
    } finally {
      ownerProfilesFlight = null;
      let after = null;
      try { after = JSON.stringify(S.roleProfiles ?? null); } catch { after = null; }
      if (after !== before) renderProjects();
    }
  })();
  return ownerProfilesFlight;
}

// One change handler for the O/D/R role selects (role-profiles R5 step 6b).
// Named so tests can evaluate it standalone from the app.js source.
async function onProjectRoleChange(e) {
  const sel = e.target && typeof e.target.closest === 'function' ? e.target.closest('[data-project-role]') : null;
  if (!sel) return;
  const key = (sel.dataset && sel.dataset.projectRole) || (sel.getAttribute && sel.getAttribute('data-project-role')) || '';
  if (key !== 'orchestrator' && key !== 'decision' && key !== 'reviewer') return;
  const name = (sel.dataset && sel.dataset.roleProject) || (sel.getAttribute && sel.getAttribute('data-role-project')) || '';
  const prev = (sel.dataset && sel.dataset.prevValue) ?? '';
  const profile = sel.value || null;
  try {
    const r = await fetch('/api/projects/' + encodeURIComponent(name) + '/' + key, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ profile }),
    });
    const d = await r.json();
    if (!r.ok || !d || d.ok !== true) throw new Error((d && (Array.isArray(d.errors) ? d.errors[0] : (d.error || (d.errors || []).join('; ')))) || ('HTTP ' + r.status));
    S.strategy.projects[name] = S.strategy.projects[name] || { apply: false };
    S.strategy.projects[name].policy = S.strategy.projects[name].policy || {};
    S.strategy.projects[name].policy[key] = profile;
    renderProjects();
  } catch (err) {
    toast(String((err && err.message) || err));
    sel.value = prev;
  }
}
document.addEventListener('change', onProjectRoleChange);

function renderProjects() {
  refreshOrchestratorProfiles(false);
  const DOC_KEYS = ['claude', 'agents', 'context', 'log', 'ladder', 'policy'];
  const allChecked = S.scan.projects.length > 0 && S.scan.projects.every((p) => S.strategy.projects[p.name]?.apply);
  const someChecked = S.scan.projects.some((p) => S.strategy.projects[p.name]?.apply);
  const rows = S.scan.projects.map((p) => {
    const cfg = S.strategy.projects[p.name] || { apply: false };
    const gaps = [];
    if (!p.hasSetupHook && p.stack !== 'node') gaps.push(p.stack + ' setup hook');
    if (!p.hasFleet && cfg.apply) gaps.push('fleet.json');
    if (!p.hasRoutingLog) gaps.push('routing log');
    const docs = p.docs || {};
    const have = DOC_KEYS.filter((k) => docs[k]).length;
    // Strategy is the pending intent; fleet.json is the saved result. Show the
    // pending list immediately after Assign/Remove, and label it until Apply.
    const strategyAgents = Array.isArray(cfg.agents) ? cfg.agents : null;
    const fleetAgents = Array.isArray(p.fleetAgents) ? p.fleetAgents : [];
    // Apply keeps every fleet.json lane and drops only explicit removals (PRD T12), so the
    // pending state is: agents to add (in strategy, not in fleet) or removals still in fleet.
    const removedPending = (Array.isArray(cfg.removed) ? cfg.removed : []).filter((id) => fleetAgents.includes(id));
    const toAdd = (strategyAgents || []).filter((id) => !fleetAgents.includes(id));
    const agentsPending = projectAgentPendingChanges(cfg, fleetAgents);
    let shownAgents = [];
    let agentSource = 'none';
    if (strategyAgents && (toAdd.length || removedPending.length)) {
      shownAgents = [...fleetAgents.filter((id) => !removedPending.includes(id)), ...toAdd];
      agentSource = 'strategy · pending Apply';
    } else if (fleetAgents.length) {
      shownAgents = fleetAgents;
      agentSource = 'project fleet';
    } else if (strategyAgents?.length) {
      shownAgents = strategyAgents;
      agentSource = 'strategy';
    } else if ((p.agentsUsed || []).length) {
      shownAgents = p.agentsUsed;
      agentSource = 'dispatch history';
    }
    const fleetNote = fleetAgents.length ? `saved fleet: ${fleetAgents.join(', ')}` : 'saved fleet: none';
    const pending = agentsPending;
    const docsBtn = `<button class="btn ghost mini${have < DOC_KEYS.length ? ' thin' : ''}" data-docs="${esc(p.name)}" title="${have}/${DOC_KEYS.length} project documents present — click to scan">${have}/${DOC_KEYS.length}</button>`;
    const rolesPending = projectRolesPending(p, cfg);
    return `<tr class="${cfg.apply ? 'project-on' : ''}"${rolesPending ? ' title="Roles pending Apply"' : ''}>
      <td><label class="chk project-name"><input type="checkbox" data-project="${esc(p.name)}" ${cfg.apply ? 'checked' : ''}/> ${projectIconHtml(p)}${esc(p.name)}${rolesPending ? '<i class="pending-dot" aria-hidden="true"></i>' : ''}</label></td>
      <td><span class="tag">${esc(p.stack)}</span></td>
      <td style="font-variant-numeric:tabular-nums">${p.dispatches}<span class="runs-last" title="${esc(p.lastDispatch || '')}">${esc(relDispatchTime(p.lastDispatch))}</span></td>
      <td class="src" title="Source: ${esc(agentSource)} · ${esc(fleetNote)}"><span>${esc(shownAgents.join(', ') || '—')}</span><span class="src agent-source${pending ? ' pending' : ''}">${esc(agentSource)}</span></td>
      <td class="project-roles">${projectRolesCell(p, cfg, S.roleProfiles)}</td>
      <td data-lane-cell="${esc(p.name)}">${laneCellInner(p.name)}</td>
      <td>${docsBtn}</td>
      <td class="src">${gaps.length ? '<span class="gap">' + esc(gaps.join(', ')) + '</span>' : '—'}</td>
      <td><button class="btn ghost mini btn-with-icon" data-diagram="${esc(p.name)}" title="Open the saved fleet.json lane map"><svg class="btn-ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 3.5 6 2l4 2 4-1.5v11L10 15l-4-2-4 1.5zM6 2v11m4-9v11" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg><span>map</span></button></td>
    </tr>`;
  }).join('');
  $('#projects').innerHTML = `<thead><tr><th><label class="chk"><input type="checkbox" data-projects-all ${allChecked ? 'checked' : ''} ${someChecked && !allChecked ? 'data-indeterminate="1"' : ''} ${S.scan.projects.length ? '' : 'disabled'} aria-label="select all projects" /> all projects</label></th><th>stack</th><th>runs</th><th>agents</th><th>Roles</th><th>lanes</th><th>docs</th><th>gaps</th><th>map</th></tr></thead><tbody>${rows}</tbody>`;
  const all = document.querySelector('[data-projects-all]');
  if (all && someChecked && !allChecked) all.indeterminate = true;
  updateProjectTools();
  try { paintProjectsTabBadge(); } catch { /* badge is a nicety */ }
}

function projectChecked() {
  return [...document.querySelectorAll('[data-project]')].filter((cb) => cb.checked).map((cb) => cb.dataset.project);
}

let assignValSeq = 0;
let assignValWorst = '';
let assignValTimer = null;
let assignValTick = null;
function queueAssignValidation(debounced) {
  clearTimeout(assignValTimer);
  if (debounced) { assignValTimer = setTimeout(() => refreshAssignValidation(false), 400); return; }
  refreshAssignValidation(false);
}
async function refreshAssignValidation(withJev) {
  const box = $('#assign-validation');
  const jevBtn = document.querySelector('[data-assign-jev-check]');
  const projects = projectChecked();
  const agent = $('#assign-agent') ? $('#assign-agent').value : '';
  const model = $('#assign-model') ? $('#assign-model').value.trim() : '';
  if (jevBtn) jevBtn.disabled = projects.length !== 1 || !agent;
  if (!window.A2M_ASSIGN) return;
  const target = A2M_ASSIGN.url({ projects, agent, model, jev: !!withJev });
  if (!target) { assignValWorst = ''; if (box) box.innerHTML = ''; return; }
  const seq = ++assignValSeq;
  // Progress appears only when the check is slow (a JEV review can take many
  // seconds), so quick debounced re-checks do not flash it.
  const started = Date.now();
  const showProgress = () => {
    if (seq !== assignValSeq || !box || !A2M_ASSIGN.progress) return;
    box.setAttribute('aria-busy', 'true');
    box.innerHTML = A2M_ASSIGN.progress({ projects, agent, jev: !!withJev, elapsedS: (Date.now() - started) / 1000 }, esc);
  };
  clearInterval(assignValTick);
  const delay = setTimeout(() => { showProgress(); assignValTick = setInterval(showProgress, 1000); }, 300);
  try {
    const r = await fetch(target);
    const body = await r.json();
    if (seq !== assignValSeq) return;
    assignValWorst = A2M_ASSIGN.worst(body);
    if (box) box.innerHTML = A2M_ASSIGN.render(body, esc);
  } catch (err) {
    if (seq !== assignValSeq) return;
    if (box) box.innerHTML = `<div class="assign-val assign-val-error">${esc('assignment check failed: ' + String((err && err.message) || err))}</div>`;
  } finally {
    clearTimeout(delay);
    if (seq === assignValSeq) {
      clearInterval(assignValTick);
      if (box) box.removeAttribute('aria-busy');
    }
  }
}

function updateProjectTools() {
  const sel = $('#assign-agent');
  if (!sel) return;
  const current = sel.value;
  const agents = (S.strategy.agents || []).filter((a) => a.enabled !== false);
  const ids = new Set(agents.map((a) => a.id));
  const projectOnly = new Set();
  const names = projectChecked();
  for (const name of names) {
    const cfg = S.strategy.projects[name] || {};
    for (const id of cfg.agents || []) if (!ids.has(id)) projectOnly.add(id);
    const p = S.scan.projects.find((x) => x.name === name);
    for (const id of p?.fleetAgents || []) if (!ids.has(id)) projectOnly.add(id);
  }
  const options = [
    ...agents.map((a) => `<option value="${esc(a.id)}">${esc(a.id)} · ${esc(a.lane || 'worker')}</option>`),
    ...[...projectOnly].sort().map((id) => `<option value="${esc(id)}">${esc(id)} · project-only (remove)</option>`)
  ];
  sel.innerHTML = '<option value="">choose an agent…</option>' + options.join('');
  if (current && (ids.has(current) || projectOnly.has(current))) sel.value = current;
  const note = $('#assign-note');
  if (note) note.textContent = `${names.length} checked`;
  for (const id of ['assign-selected', 'remove-selected']) {
    const b = document.getElementById(id);
    if (b) b.disabled = names.length === 0;
  }
  const input = $('#assign-model');
  if (input) {
    const picked = agents.find((a) => a.id === sel.value) || (S.scan.agents || []).find((a) => a.id === sel.value);
    const fallback = picked && picked.model && (picked.model.value || picked.model);
    input.placeholder = fallback ? `blank keeps ${fallback}` : 'blank keeps the saved model';
    // Offer only what the agent's CLI or account lists (e.g. `qwen --list-models`), the same list
    // the server validates an assignment against.
    const list = $('#assign-model-list');
    const scanned = (S.scan.agents || []).find((a) => a.id === sel.value);
    if (list) list.innerHTML = (scanned && Array.isArray(scanned.advertised) ? scanned.advertised : [])
      .map((m) => `<option value="${esc(m)}"></option>`).join('');
  }
  const jevBtn = document.querySelector('[data-assign-jev-check]');
  if (jevBtn) jevBtn.disabled = names.length !== 1 || !sel.value;
}

const TOOLS_UI = { project: '', agent: '', generation: 0, data: null, busy: false };
function renderToolsGallery(data) {
  TOOLS_UI.data = data;
  const host = $('#tools-gallery');
  const options = (rows, selected, key) => rows.map((row) => `<option value="${esc(row[key])}" ${row[key] === selected ? 'selected' : ''}>${esc(row.name || row.id)}</option>`).join('');
  host.innerHTML = `<div class="tools-selectors"><label>Project <select id="tools-project" ${TOOLS_UI.busy ? 'disabled' : ''}>${options(S.scan.projects, TOOLS_UI.project, 'name')}</select></label>
    <label>Agent <select id="tools-agent" ${TOOLS_UI.busy ? 'disabled' : ''}>${options(S.scan.agents, TOOLS_UI.agent, 'id')}</select></label></div>
    <p class="hint">Effective settings are separate from installation evidence.</p>
    <div role="status" id="tools-status"></div>` + window.CATALOG.grid(data.tools.map((tool) => window.CATALOG.card({
      id: tool.id, label: tool.label, kind: tool.icon,
      body: `<div class="tool-flags"><span class="tag">${esc(tool.kind)}</span><span class="tag">${esc(tool.scopeDefault)}</span>${tool.defaultOn ? '<span class="tag ok">default</span>' : ''}
        <span class="tag ${tool.enabled ? 'ok' : ''}">${tool.enabled ? 'on' : 'off'}</span></div>
        <p>${tool.installEvidence.installed === null ? 'Install state unknown' : tool.installEvidence.installed ? 'Setup evidence found' : 'No setup evidence'}</p>
        <p class="hint">${esc(tool.source)} · ${esc(tool.reason)}</p>
        <label>Agent override <select data-tool-override="${esc(tool.id)}" ${TOOLS_UI.busy ? 'disabled' : ''}>
        ${[['inherit', 'Inherit'], ['on', 'On'], ['off', 'Off']].map(([value, label]) => `<option value="${value}" ${value === (tool.override === null ? 'inherit' : tool.override ? 'on' : 'off') ? 'selected' : ''}>${label}</option>`).join('')}</select></label>`
    })));
}
async function loadToolsGallery() {
  if (TOOLS_UI.busy) return;
  const generation = ++TOOLS_UI.generation;
  TOOLS_UI.project = S.scan.projects.some((p) => p.name === TOOLS_UI.project) ? TOOLS_UI.project : S.scan.projects[0]?.name || '';
  TOOLS_UI.agent = S.scan.agents.some((a) => a.id === TOOLS_UI.agent) ? TOOLS_UI.agent : S.scan.agents[0]?.id || '';
  if (!TOOLS_UI.project || !TOOLS_UI.agent) { $('#tools-gallery').textContent = 'Select an available project and agent to view tools.'; return; }
  $('#tools-gallery').textContent = 'Loading tools…';
  $('#tool-detail').hidden = true;
  try {
    const response = await fetch('/api/tools?' + new URLSearchParams({ project: TOOLS_UI.project, agent: TOOLS_UI.agent }));
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
    if (generation === TOOLS_UI.generation) renderToolsGallery(data);
  } catch (error) { if (generation === TOOLS_UI.generation) $('#tools-gallery').textContent = error.message; }
}
document.addEventListener('change', async (event) => {
  if (event.target.id === 'tools-project' || event.target.id === 'tools-agent') {
    TOOLS_UI[event.target.id === 'tools-project' ? 'project' : 'agent'] = event.target.value;
    $('#tool-detail').hidden = true;
    return loadToolsGallery();
  }
  const tool = event.target.dataset.toolOverride;
  if (!tool || TOOLS_UI.busy) return;
  const enabled = event.target.value === 'inherit' ? null : event.target.value === 'on';
  TOOLS_UI.busy = true;
  ++TOOLS_UI.generation;
  renderToolsGallery(TOOLS_UI.data);
  try {
    const response = await fetch('/api/tools/override', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ project: TOOLS_UI.project, agent: TOOLS_UI.agent, tool, enabled }) });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
    TOOLS_UI.busy = false;
    renderToolsGallery(data);
  } catch (error) {
    TOOLS_UI.busy = false;
    renderToolsGallery(TOOLS_UI.data);
    $('#tools-status').textContent = 'Could not save: ' + error.message;
  }
});
document.addEventListener('click', (event) => {
  if (!event.target.closest('#tools-gallery, #tool-detail')) return;
  if (event.target.closest('[data-catalog-close]')) { $('#tool-detail').hidden = true; return; }
  const button = event.target.closest('[data-catalog-detail]');
  const tool = TOOLS_UI.data?.tools.find((t) => t.id === button?.dataset.catalogDetail);
  if (tool) {
    $('#tool-detail').innerHTML = window.CATALOG.detail(tool.label, `<p>${esc(tool.install)}</p><p>${esc(tool.verify)}</p>`);
    $('#tool-detail').hidden = false;
  }
});
function renderTooling() {
  loadToolsGallery();
  const el = $('#tooling');
  if (!el) return;
  if (!S.scan.projects.length) { el.innerHTML = '<div class="hint">no projects found</div>'; return; }
  el.innerHTML = S.scan.projects.map((p) => {
    const t = p.tooling || {};
    const ready = !!(t.rtk && t.codexHook && t.agentsPolicy && t.claudePolicy && t.te);
    const flag = (on, label) => `<span class="tool-flag ${on ? 'on' : 'off'}"><b class="dot ${on ? 'ok' : 'off'}"></b>${esc(label)}</span>`;
    return `<div class="tool-card">
      <div class="tool-head"><b>${esc(p.name)}</b><span class="tag">${esc(p.stack)}</span></div>
      <div class="tool-flags">
        ${flag(t.rtk, 'RTK')}
        ${flag(t.codexHook, 'codex hook')}
        ${flag(t.agentsPolicy, 'jCM AGENTS')}
        ${flag(t.claudePolicy, 'jCM CLAUDE')}
        ${flag(t.te, 'TokenEconomizer')}
      </div>
      <div class="tool-foot"><span class="src">${ready ? 'ready for worktrees' : 'missing setup'}</span>
        <button class="btn ghost" data-tool="${esc(p.name)}">${ready ? 'Re-apply' : 'Apply'}</button>
      </div>
    </div>`;
  }).join('');
}

const TONE = {
  observe: '#56CCF2', decide: '#BB86FC', apply: '#6FCF97', execute: '#F2C94C', gate: '#FF7A90',
  jev: '#2DD4BF', hermes: '#60A5FA', claude: '#F59E0B', inactive: '#64748B',
  qwen: '#A78BFA', minimax: '#FF6B6B', kimi: '#22D3EE'
};
const LOGOS = (typeof window !== 'undefined' && window.LOGOS) || {};
const AGENT_LOGO = {
  codex: 'openai', agy: 'gemini', dsh: 'deepseek', pi: 'openrouter', grok: 'x', muse: 'meta',
  opencode: 'openrouter', qwen: 'qwen', minimax: 'minimax', 'minimax-code': 'minimax', codebuddy: 'codebuddy'
};
// Fallback only: a disabled codebuddy stays a dashed node. Qwen/MiniMax are models,
// not CLIs, so they live in the models row instead (renderFleetModels). Kimi is
// installed under .agents/bin but agent-dispatch has no kimi branch yet.
const INACTIVE_AGENTS = [{ id: 'codebuddy' }, { id: 'kimi' }];
const agentLogo = (id) => AGENT_LOGO[id] || id;
const PROVIDER_LABEL = {
  openai: 'OpenAI', gemini: 'Google Gemini', deepseek: 'DeepSeek', openrouter: 'OpenRouter',
  x: 'xAI', meta: 'Meta', anthropic: 'Anthropic', qwen: 'Qwen', minimax: 'MiniMax',
  kimi: 'Kimi', codebuddy: 'CodeBuddy', goose: 'Goose'
};
function providerOf(a, model) {
  const raw = String(ORID(model) || '').toLowerCase();
  const prefix = raw.split('/')[0];
  if (prefix === 'qwen' || raw.includes('qwen')) return 'qwen';
  if (prefix === 'minimax' || raw.includes('minimax')) return 'minimax';
  if (prefix === 'moonshotai' || raw.includes('kimi')) return 'kimi';
  if (prefix === 'anthropic' || raw.includes('claude')) return 'anthropic';
  if (prefix === 'openai' || raw.startsWith('gpt')) return 'openai';
  if (prefix === 'google' || raw.includes('gemini')) return 'gemini';
  if (prefix === 'deepseek' || raw.includes('deepseek')) return 'deepseek';
  if (prefix === 'x-ai' || raw.includes('grok')) return 'x';
  if (prefix === 'meta-llama' || raw.includes('muse')) return 'meta';
  if (raw.startsWith('opencode') || a.id === 'opencode' || a.id === 'pi') return 'openrouter';
  if (a.id === 'codex') return 'openai';
  if (a.id === 'agy') return 'gemini';
  if (a.id === 'dsh') return 'deepseek';
  if (a.id === 'grok') return 'x';
  if (a.id === 'muse') return 'meta';
  if (a.id === 'kimi') return 'kimi';
  if (a.id === 'minimax-code') return 'minimax';
  return a.id || 'agent';
}
function providerMark(a, model) {
  const provider = providerOf(a, model);
  const label = PROVIDER_LABEL[provider] || provider;
  const glyph = LOGOS[provider] || `<text x="12" y="18" font-size="16" text-anchor="middle">${esc(String(label).slice(0, 1).toUpperCase())}</text>`;
  return `<svg class="card-provider t-${esc(provider)}" viewBox="0 0 24 24" width="24" height="24" role="img" aria-label="${esc(label)} provider"><title>${esc(label)}</title>${glyph}</svg>`;
}
function archMarkers(prefix) {
  return Object.entries(TONE).map(([k, c]) => `<marker id="${prefix}-${k}" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0 L8 4 L0 8 z" fill="${c}"/></marker>`).join('');
}
function archNode(x, y, w, h, title, sub, d = 0, tone = 'execute', logo = '') {
  const glyph = logo
    ? (LOGOS[logo] || `<text x="12" y="18" font-size="18" text-anchor="middle">${esc(String(logo).slice(0, 1).toUpperCase())}</text>`)
    : '';
  const mark = glyph
    ? `<g class="a-logo t-${logo}" transform="translate(${x + w - 28} ${y + 5}) scale(0.8333)"><rect class="a-logo-bg" x="0" y="0" width="24" height="24" rx="5"/>${glyph}</g>`
    : '';
  return `<g class="a-node t-${tone}" style="--d:${d}s"><title>${esc(title)}${sub ? ' — ' + esc(sub) : ''}</title><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="10"/>${mark}<text x="${x + 13}" y="${y + 22}" class="a-t">${esc(title)}</text><text x="${x + 13}" y="${y + 40}" class="a-s">${esc(short(sub))}</text></g>`;
}
function archFlow(d, tone = 'execute', prefix = 'arr') {
  return `<path class="a-flow t-${tone}" d="${d}" marker-end="url(#${prefix}-${tone})"/><circle class="a-dot t-${tone}" r="3"><animateMotion dur="2.4s" repeatCount="indefinite" path="${d}"/></circle>`;
}
function archStage(x, label, tone = 'observe', y = 24) {
  return `<text class="a-stage t-${tone}" x="${x}" y="${y}">${esc(label)}</text>`;
}

function archVisible() {
  const pane = document.getElementById('tab-architecture');
  return !!(pane && !pane.hidden);
}
// The architecture has two view models: a wide landscape canvas and a stacked
// portrait/compact canvas. Orientation wins over a raw width breakpoint, so a
// landscape phone still gets the horizontal view and a portrait tablet the stack.
function viewMode() {
  const w = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const h = typeof window !== 'undefined' ? window.innerHeight : 800;
  return { w, h, portrait: h > w, narrow: h > w || w < 640 };
}
/* ==========================================================================
   Architecture command center — renderer, selection, map controls, activity
   ========================================================================== */

// Used by the Projects → map modal, which keeps the original compact SVG.
function archHub(x, y, w, h) {
  return `<g class="a-hub"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="18"/></g>`;
}

function archProject() {
  if (!S || !ARCH_PROJECT) return null;
  return S.scan.projects.find((p) => p.name === ARCH_PROJECT) || null;
}

function archPlanState(project) {
  if (!project || !ARCH_PLAN || ARCH_PLAN.project !== project.name) return null;
  return ARCH_PLAN;
}

function archProjectChecked(project) {
  return !!(project && S.strategy.projects[project.name] && S.strategy.projects[project.name].apply);
}

function archLaneRows(project) {
  if (!project) return [];
  try { return projectLaneData(project).lanes || []; } catch { return []; }
}

function archProjectLaneCount(project) {
  if (!project) return 0;
  if (project.fleet && Array.isArray(project.fleet.lanes)) return project.fleet.lanes.length;
  const cfg = S.strategy.projects[project.name];
  return cfg && Array.isArray(cfg.agents) ? cfg.agents.length : 0;
}

function archCards(project, planState) {
  const caps = new Map((S.capabilities?.agents || []).map((a) => [a.id, a]));
  const roster = new Map(S.scan.agents.map((a) => [a.id, a]));
  const strategy = new Map(S.strategy.agents.map((a) => [a.id, a]));
  const health = S.health?.agents || {};
  const activity = project && ARCH_UI.activity.name === project.name ? ARCH_UI.activity.data : null;
  const deploy = project && ARCH_SESSION.project === project.name ? ARCH_SESSION.deploy : null;

  const build = (agent, cfg, lane, planEntry, hasAgent) => {
    const model = (planEntry && planEntry.model) || (lane && lane.model) || (cfg && cfg.model) || (agent && agent.model && agent.model.value) || null;
    const id = (lane && lane.id) || (cfg && cfg.id) || (agent && agent.id) || '';
    return AM.deriveAgent({
      agent: agent || {},
      strategyAgent: cfg || { enabled: true },
      capability: caps.get(id) || null,
      health: health[id],
      lane,
      planEntry,
      project,
      activity,
      planState,
      provider: providerOf(agent || { id }, model || ''),
      deploy,
      missing: !hasAgent
    });
  };

  if (!project) {
    return S.scan.agents.map((agent) => {
      const cfg = strategy.get(agent.id) || { id: agent.id, enabled: false, lane: agent.lane, model: agent.model?.value || null };
      const lane = { id: agent.id, lane: cfg.lane || agent.lane || 'lane', model: cfg.model || agent.model?.value || null, seen: false };
      return build(agent, cfg, lane, null, true);
    });
  }

  const laneRows = archLaneRows(project);
  const rows = [];
  if (planState && planState.plan && Array.isArray(planState.plan.agents) && planState.plan.agents.length) {
    for (const entry of planState.plan.agents) {
      const found = laneRows.find((l) => l && l.id === entry.id);
      const lane = found
        ? { ...found, model: entry.model || found.model, lane: found.lane || entry.reason || 'planned lane' }
        : { id: entry.id, lane: entry.lane || entry.reason || 'planned lane', model: entry.model, seen: false };
      const agent = roster.get(entry.id);
      const cfg = strategy.get(entry.id) || { id: entry.id, enabled: true, lane: lane.lane, model: entry.model };
      rows.push(build(agent, cfg, lane, entry, !!agent));
    }
  } else {
    for (const lane of laneRows) {
      const agent = roster.get(lane.id);
      const cfg = strategy.get(lane.id) || { id: lane.id, enabled: true, lane: lane.lane, model: lane.model };
      rows.push(build(agent, cfg, lane, null, !!agent));
    }
  }
  return rows;
}

function buildArchModel() {
  const project = archProject();
  const planState = archPlanState(project);
  const cards = archCards(project, planState);
  const laneRows = project ? archLaneRows(project) : [];
  const projectChecked = archProjectChecked(project);
  const activity = project && ARCH_UI.activity.name === project.name ? ARCH_UI.activity.data : null;
  const taskIndex = AM.deriveTaskIndex(S.capabilities);
  const blockers = AM.deriveBlockers({
    cards,
    project,
    projectChecked,
    lanes: laneRows,
    planState,
    drift: S.summary?.drift || []
  });
  const handoffs = AM.deriveHandoffs({
    planState,
    activity,
    health: S.health,
    project
  });
  const visibleLanes = cards.map((card) => ({ id: card.id, lane: card.lane }));
  const orchestrator = AM.deriveOrchestrator({
    project,
    planState,
    cards,
    taskIndex,
    execution: execLiveExecutionSummary(),
    coordination: execCoordinationSummary(project ? project.name : null),
    summary: S.summary,
    gate: S.gate,
    blockers,
    handoffs,
    controller: ARCH_CONTROLLER,
    projectChecked,
    lanes: visibleLanes,
    capabilities: S.capabilities,
    assignments: S.assignments || []
  });
  return { project, planState, cards, laneRows, projectChecked, activity, taskIndex, blockers, handoffs, orchestrator };
}

function archTone(statusOrTone) {
  const value = statusOrTone && typeof statusOrTone === 'object' ? statusOrTone.tone : statusOrTone;
  return ['idle', 'cyan', 'violet', 'mint', 'amber', 'coral'].includes(value) ? value : 'idle';
}

function archToneVar(tone) {
  return {
    idle: 'var(--status-idle-fg)',
    cyan: 'var(--status-running-fg)',
    violet: 'var(--status-queued-fg)',
    mint: 'var(--status-completed-fg)',
    amber: 'var(--status-waiting-fg)',
    coral: 'var(--status-failed-fg)'
  }[tone] || 'var(--status-idle-fg)';
}

function archSetStatus(el, status) {
  if (!el) return;
  const tone = archTone(status);
  el.className = 'status-pill ' + tone;
  el.innerHTML = `<i></i><b>${esc(status.label || 'Observing')}</b><span>${esc(status.detail || '')}</span>`;
}

function archOverall(model) {
  if (!model) return { label: 'Observing', tone: 'idle', detail: 'waiting for state' };
  if (model.sim) {
    const run = EXEC.simStore ? EXEC.simStore.run.state : 'idle';
    return run === 'running'
      ? { label: 'Simulating', tone: 'cyan', detail: 'no models are running' }
      : run === 'completed'
        ? { label: 'Simulation complete', tone: 'mint', detail: 'no models were run' }
        : { label: 'Simulator', tone: 'idle', detail: 'press Play' };
  }
  if (model.project && !model.cards.length && !(model.planState && model.planState.plan)) {
    return { label: 'Unmapped', tone: 'amber', detail: `No lane map for ${model.project.name}` };
  }
  return AM.deriveOverall({
    planState: model.planState,
    stage: model.orchestrator.stage,
    availability: model.orchestrator.availability,
    cards: model.cards,
    summary: S.summary,
    execution: model.orchestrator.execution || null,
    coordination: model.orchestrator.coordination && model.orchestrator.coordination.coordination
  });
}

function renderTopStatus() {
  const el = $('#overall-status');
  if (!el) return;
  if (!S) { archSetStatus(el, { label: 'Observing', tone: 'idle', detail: 'loading state' }); return; }
  let status;
  const livePlan = ARCH_PLAN && (ARCH_PLAN.loading || ARCH_PLAN.applying || ARCH_PLAN.deploying || ARCH_PLAN.error);
  if (livePlan && AM) {
    const stage = AM.deriveStage(ARCH_PLAN);
    status = { label: stage.label, tone: stage.tone, detail: stage.error ? 'planning run failed' : 'run in progress' };
  } else if (archVisible() && ARCH_UI.model) {
    status = archOverall(ARCH_UI.model);
  } else {
    const notReady = S.scan.agents.filter((a) => !a.ready).length;
    const unsupported = S.scan.agents.filter((a) => a.dispatchable === false).length;
    const drift = (S.summary.drift || []).length;
    if (notReady) status = { label: 'Attention', tone: 'coral', detail: `${notReady} agent${notReady === 1 ? '' : 's'} not ready` };
    else if (unsupported) status = { label: 'Attention', tone: 'amber', detail: `${unsupported} dispatch-unsupported` };
    else if (drift) status = { label: 'Drift', tone: 'amber', detail: `${drift} model drift` };
    else status = { label: 'Ready', tone: 'mint', detail: `${S.summary.ready}/${S.summary.agents} agents ready` };
  }
  archSetStatus(el, status);
  const plan = ARCH_PLAN;
  const running = !!(plan && (plan.loading || plan.applying || plan.deploying));
  document.body.classList.toggle('run-active', running);
}

function archTime(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return String(iso);
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function archNow() {
  return new Date().toISOString();
}

function archRecordedTime(value) {
  const text = String(value == null ? '' : value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  const date = new Date(text);
  if (!Number.isNaN(date.getTime())) {
    return date.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ' ' + date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  return text;
}

function archLog(kind, title, detail, tone) {
  ARCH_EVENTS.unshift({ at: archNow(), kind, title, detail: detail || '', tone: archTone(tone || 'cyan') });
  ARCH_EVENTS = ARCH_EVENTS.slice(0, 30);
  if (archVisible()) renderArchActivity();
}

function archLogSession() {
  return ARCH_EVENTS.slice(0, 14);
}

/* ---------- project rail, header, conditions ------------------------------------------------ */

function renderArchHeader(model) {
  const heading = $('#arch-heading');
  const subtitle = $('#arch-subtitle');
  const overall = $('#arch-overall');
  const meta = $('#arch-map-meta');
  const project = model.project;
  if (heading) heading.textContent = project ? project.name : 'Fleet orchestration';
  if (subtitle) {
    // The orchestrator subtitle already carries the stack, so it is not
    // repeated here ("node · node").
    subtitle.textContent = project
      ? `Project map · ${model.orchestrator.subtitle}`
      : `Fleet map · ${model.orchestrator.subtitle}`;
  }
  const ctxMeta = $('#arch-ctx-meta');
  if (ctxMeta) {
    ctxMeta.textContent = project
      ? `${archProjectLaneCount(project)} lanes · ${project.dispatches} dispatches${S.strategy.projects[project.name]?.apply ? ' · checked' : ''}`
      : `${S.summary.agents} agents · ${S.summary.projects} projects`;
  }
  for (const id of ['arch-project-details', 'arch-project-browser']) {
    const disclosure = document.getElementById(id);
    if (disclosure) disclosure.hidden = false;
  }
  archSetStatus(overall, archOverall(model));
  if (meta) {
    const connections = model.cards.length ? model.cards.length * 2 : 0;
    meta.textContent = `${model.cards.length} agent panel${model.cards.length === 1 ? '' : 's'} · ${connections} connections${project ? ' · project map' : ' · all projects'}`;
  }
  const live = $('#arch-live');
  if (live) {
    if (!project) {
      live.className = 'live-indicator';
      live.innerHTML = `<i></i><span>snapshot · ${archTime(S.scan.generatedAt)}</span>`;
    } else if (ARCH_UI.activity.loading && !ARCH_UI.activity.data) {
      live.className = 'live-indicator warn';
      live.innerHTML = '<i></i><span>reading project…</span>';
    } else if (ARCH_UI.activity.error) {
      live.className = 'live-indicator warn';
      live.innerHTML = '<i></i><span>activity unavailable</span>';
    } else {
      live.className = 'live-indicator on';
      live.innerHTML = `<i></i><span>polling · ${ARCH_UI.activity.at ? archTime(ARCH_UI.activity.at) : 'waiting'}</span>`;
    }
  }
  const motion = document.querySelector('[data-arch-motion]');
  if (motion) {
    motion.setAttribute('aria-pressed', ARCH_UI.motion ? 'true' : 'false');
    motion.dataset.tip = ARCH_UI.motion ? 'Motion on — click to reduce' : 'Motion off — click to enable';
  }
  document.body.classList.toggle('run-active', !!model.orchestrator.active);
  document.title = (project ? project.name : 'Fleet') + ' · agent2mind command';
}

function renderArchProjects(model) {
  const rail = $('#arch-projects');
  if (!rail) return;
  const project = model.project;
  const fleet = `<button type="button" class="project-tab fleet ${project ? '' : 'on'}" data-arch-project="__fleet" aria-pressed="${project ? 'false' : 'true'}" title="Open the all-projects fleet map">
    <span class="pt-top"><span class="mini-map" aria-hidden="true"></span><span class="pt-copy"><span class="pt-name">Fleet overview</span><span class="pt-map">all agents</span></span></span>
    <span class="pt-foot"><b>${S.summary.agents} agents</b><span>${S.summary.projects} projects</span></span>
  </button>`;
  const tabs = S.scan.projects.map((p) => {
    const planned = model.planState && model.project && model.project.name === p.name && model.planState.plan
      ? model.planState.plan.agents.length
      : null;
    const lanes = planned != null ? planned : archProjectLaneCount(p);
    const checked = !!S.strategy.projects[p.name]?.apply;
    const dot = checked && lanes ? 'ok' : lanes ? 'warn' : '';
    const reason = planned != null && !checked
      ? `${planned} planned lane(s) · apply to save`
      : checked && lanes ? 'checked for apply' : lanes ? 'map available · not checked' : 'no lanes mapped yet';
    return `<button type="button" class="project-tab ${project && project.name === p.name ? 'on' : ''}" data-arch-project="${esc(p.name)}" aria-pressed="${project && project.name === p.name ? 'true' : 'false'}" title="${esc(p.name)} — ${esc(reason)}">
      <span class="pt-top"><span class="mini-map" aria-hidden="true"></span><span class="pt-copy"><span class="pt-name">${esc(p.name)}</span><span class="pt-map">${project && project.name === p.name ? 'open map' : 'project map'}</span></span><span class="pt-dot ${dot}" aria-hidden="true"></span><span class="sr-only">${esc(reason)}</span></span>
      <span class="pt-foot"><b>${lanes} lane${lanes === 1 ? '' : 's'}</b><span>${p.dispatches} dsp</span></span>
    </button>`;
  }).join('');
  rail.innerHTML = fleet + tabs;
  renderArchPicker(model);
  const count = $('#arch-browse-count');
  if (count) count.textContent = `(${S.scan.projects.length})`;
  const label = $('#arch-project-label');
  if (label) label.textContent = project ? project.name : 'Fleet overview';
  const dot = $('#arch-ctx-dot');
  if (dot) {
    const checked = project && S.strategy.projects[project.name]?.apply;
    const lanes = project ? archProjectLaneCount(project) : S.summary.agents;
    dot.dataset.state = !project ? 'fleet' : checked && lanes ? 'ok' : lanes ? 'warn' : 'empty';
  }
  const active = rail.querySelector('.project-tab.on');
  if (active) {
    // Keep the open project clear of the rail's edge fade (18px) with a little air.
    const pad = 26;
    const left = active.offsetLeft;
    const right = left + active.offsetWidth;
    if (left < rail.scrollLeft + pad) rail.scrollLeft = Math.max(0, left - pad);
    else if (right > rail.scrollLeft + rail.clientWidth - pad) rail.scrollLeft = right - rail.clientWidth + pad;
  }
  archRailEdges();
}

// Fade a rail edge only where more projects are hidden past it.
function archRailEdges() {
  const rail = $('#arch-projects');
  const wrap = rail && rail.parentElement;
  if (!wrap) return;
  const max = rail.scrollWidth - rail.clientWidth;
  wrap.dataset.atStart = rail.scrollLeft <= 2 ? 'true' : 'false';
  wrap.dataset.atEnd = rail.scrollLeft >= max - 2 ? 'true' : 'false';
}

function renderArchConditions(model) {
  const el = $('#arch-conditions');
  if (!el) return;
  const project = model.project;
  const chips = [];
  if (!project) {
    chips.push(`<span class="cond-chip ${S.summary.ready === S.summary.agents ? 'ok' : 'warn'}"><span class="cd"></span><b>${S.summary.ready}/${S.summary.agents}</b> agents ready</span>`);
    chips.push(`<span class="cond-chip">${S.summary.dispatches} dispatch records</span>`);
    chips.push(`<span class="cond-chip">${S.summary.projects} project maps</span>`);
    if (S.gate && S.gate.runs) chips.push(`<span class="cond-chip ${S.gate.escalate ? 'warn' : 'ok'}">gate ${S.gate.accept}/${S.gate.runs} accept</span>`);
    if (S.summary.applied) chips.push(`<span class="cond-chip ok">${S.summary.applied} applied</span>`);
    if ((S.summary.drift || []).length) chips.push(`<span class="cond-chip warn">drift <b>${S.summary.drift.length}</b></span>`);
    chips.push(`<span class="cond-chip">scan ${archTime(S.scan.generatedAt)}</span>`);
  } else {
    const activity = model.activity;
    const git = activity?.git || {};
    const dirty = git.dirty != null ? git.dirty : null;
    const failures = Object.entries(activity?.failures || project.failures || {}).sort((a, b) => b[1] - a[1]);
    chips.push(`<span class="cond-chip ${dirty ? 'warn' : activity ? 'ok' : ''}"><span class="cd"></span>${esc(git.branch || project.branch || 'branch')}${dirty != null ? ` · ${dirty} dirty` : ''}</span>`);
    if (git.head) chips.push(`<span class="cond-chip">HEAD ${esc(git.head)}</span>`);
    const total = activity?.totalDispatches != null ? activity.totalDispatches : project.dispatches;
    chips.push(`<span class="cond-chip">${total} dispatch${total === 1 ? '' : 'es'}</span>`);
    if (failures.length) chips.push(`<span class="cond-chip bad" title="${esc(failures.map(([k, v]) => `${k} ×${v}`).join(' · '))}">${esc(failures[0][0])} ×${failures[0][1]}</span>`);
    const laneCount = archProjectLaneCount(project);
    chips.push(`<span class="cond-chip ${project.hasFleet && laneCount ? 'ok' : 'warn'}">${!project.hasFleet ? 'strategy preview' : laneCount ? 'fleet.json saved' : 'fleet.json empty'}</span>`);
    const t = project.tooling || {};
    chips.push(`<span class="cond-chip ${t.rtk ? 'ok' : 'warn'}">RTK ${t.rtk ? 'ready' : 'missing'}</span>`);
    chips.push(`<span class="cond-chip ${t.te ? 'ok' : 'warn'}">TE ${t.te ? 'on' : 'missing'}</span>`);
    if (project.lastDispatch) chips.push(`<span class="cond-chip">last ${esc(project.lastDispatch)}</span>`);
    if (ARCH_UI.activity.error) chips.push(`<span class="cond-chip bad">activity unavailable</span>`);
  }
  el.innerHTML = chips.join('');
}

/* ---------- orchestrator and agent panels ---------------------------------------------------- */

function archStateGlyph(state) {
  if (state === 'completed') return '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.3 6.2l2.3 2.3 5.1-5.2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  if (state === 'failed') return '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 2.2v4.4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><circle cx="6" cy="9.4" r="0.9" fill="currentColor"/></svg>';
  if (state === 'waiting') return '<svg viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="6" r="4" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M6 3.4V6l1.8 1.2" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>';
  if (state === 'queued') return '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 3.2h6M3 6h6M3 8.8h4" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>';
  return '<i></i>';
}

function archProviderGlyph(card) {
  const glyph = LOGOS[card.provider] || `<text x="12" y="18" font-size="16">${esc(String(PROVIDER_LABEL[card.provider] || card.provider || card.id).slice(0, 1).toUpperCase())}</text>`;
  return `<svg class="agent-logo t-${esc(card.provider)}" viewBox="0 0 24 24" width="17" height="17" aria-hidden="true">${glyph}</svg>`;
}

function archCharBadgeInfo(card) {
  if (ACHAR && typeof ACHAR.badgeFor === 'function') {
    return ACHAR.badgeFor({ provider: card.provider, model: card.model }, LOGOS);
  }
  const text = card.model ? String(card.model) : 'Model not configured';
  const glyph = card.model && card.provider && LOGOS[card.provider] ? card.provider : null;
  return { glyph, text, neutral: !glyph };
}

function archCharBadgeInner(badge) {
  if (!badge.neutral && badge.glyph && LOGOS[badge.glyph]) {
    return `<svg class="agent-logo t-${esc(badge.glyph)}" viewBox="0 0 24 24" width="13" height="13" aria-hidden="true">${LOGOS[badge.glyph]}</svg>`;
  }
  return '<svg class="agent-logo char-logo-neutral" viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><use href="#char-badge-neutral"/></svg>';
}

/* Leadership cast: poses derive from the same coordination records the chips
   read, so a portrait can never claim activity the panel does not show. The
   first render and every live repaint go through this one function. */
function archCommandPoses(model) {
  const lib = (typeof window !== 'undefined' && window.COMMAND_CHARACTERS) || null;
  const orch = model && model.orchestrator;
  if (!lib || !orch) return null;
  const fresh = !!model.sim || EXEC.mode === 'sim' || EXEC.conn === 'connected';
  const coord = orch.coordination || {};
  const stage = orch.stage || null;
  return {
    orchestrator: lib.poseFor('orchestrator', { stage, state: stage ? stage.key : 'idle', detail: stage ? stage.label : '', overall: archOverall(model) }, fresh),
    hermes: lib.poseFor('hermes', coord.hermes || {}, fresh),
    jev: lib.poseFor('jev', coord.jev || {}, fresh),
    reviewer: lib.poseFor('reviewer', coord.reviewer || { state: 'idle' }, fresh)
  };
}

function archCommandPoseTitle(pose) {
  return pose.detail && pose.detail !== pose.label ? pose.label + ' — ' + pose.detail : pose.label;
}

function archCommandPortrait(role, pose) {
  const shown = pose || { pose: 'unknown', label: 'State unknown', detail: '' };
  // The 6s seamless loop for this role (public/characters/<role>-loop.html).
  return `<span class="coord-mark ${esc(role)} command-portrait" data-command-role="${esc(role)}" data-command-pose="${esc(shown.pose)}" title="${esc(archCommandPoseTitle(shown))}" aria-hidden="true"><iframe src="/characters/${esc(role)}-loop.html" tabindex="-1" loading="eager" onload="archSyncLoop(this.parentNode)"></iframe></span>`;
}

// A loop only plays while the role's state is known; unknown (stale or
// disconnected) holds the first frame instead of implying live work. The
// pose also travels into the loop document so each role's motion matches its
// task: idle rests slow, working/checking/planning play brisk.
function archSyncLoop(portrait) {
  try {
    const doc = portrait && portrait.querySelector('iframe')?.contentDocument;
    if (!doc) return;
    const pose = portrait.dataset.commandPose || 'unknown';
    doc.documentElement.dataset.pose = pose;
    doc.documentElement.classList.toggle('paused', pose === 'unknown');
  } catch { /* cross-origin or not loaded yet: the loop just keeps playing */ }
}

function archLatestHtml(card) {
  if (!card.latest) return '<div class="agent-latest"><span class="ldot"></span><span class="ltext">No recorded result yet</span></div>';
  const tone = archToneVar(card.latest.tone);
  return `<div class="agent-latest" style="--tone:${tone}" title="${esc(card.latest.text)}">
    <span class="ldot"></span><span class="ltext">${esc(card.latest.text)}</span>${card.latest.date ? `<time>${esc(card.latest.date)}</time>` : ''}
  </div>`;
}

function archMatrixCleanToken(text, max = 22) {
  const raw = String(text == null ? '' : text).replace(/\s+/g, '_').replace(/[^A-Za-z0-9_:\/.\->+]/g, '').slice(0, max);
  return raw ? raw.toUpperCase() : '';
}

function archMatrixActTokens(activity) {
  switch (activity) {
    case 'implementation': return ['AST_PATCH', 'DOM_DIFF', 'TYPE_FN', 'IMPORT_OK'];
    case 'testing': return ['TEST_PASS', 'ASSERT_OK', 'COVER_78', 'MOCK_REQ'];
    case 'research': return ['SCAN_PDF', 'FETCH_URL', 'INDEX_OK', 'QUOTE_12'];
    case 'review': return ['AUDIT_OK', 'LINT_PASS', 'DIFF_04', 'REVIEW_OK'];
    case 'documentation': return ['DOCS_MD', 'GLOSSARY', 'LINK_OK', 'SYNC_IO'];
    case 'integration': return ['SYNC_IO', 'MERGE_OK', 'HOOK_RUN', 'API_200'];
    default: return ['LOG_LINE', 'HEARTBEAT', 'SYNC_IO'];
  }
}

function archMatrixActivityFor(card, status, primary) {
  if (primary && primary.category) return primary.category;
  if (typeof window !== 'undefined' && window.AGENT_CHARACTER && typeof window.AGENT_CHARACTER.inferActivity === 'function') {
    try {
      const pose = window.AGENT_CHARACTER.poseFor(archPoseInput(card, status, primary));
      if (pose && pose.activity) return pose.activity;
    } catch {}
  }
  return 'neutral';
}

function archMatrixTokensForAgent(card, status, primary) {
  const out = [];
  const push = (t) => { const c = archMatrixCleanToken(t); if (c) out.push(c); };
  const pushWords = (t, n) => {
    String(t || '').split(/[\s_\/|•·]+/).filter(Boolean).slice(0, n).forEach((w) => push(w));
  };
  if (primary) {
    const last = execLastLine(primary.output);
    if (last) pushWords(last, 4);
    if (primary.tool && primary.tool.label) push('TOOL://' + String(primary.tool.label).replace(/\s+/g, '_'));
    pushWords(primary.label || card.task, 3);
  } else {
    pushWords(card.task || card.reason, 3);
  }
  if (card.id) push('ID:' + card.id);
  if (card.lane) pushWords('LANE:' + card.lane, 2);
  if (card.model) push('MDL:' + card.model);
  const activity = archMatrixActivityFor(card, status, primary);
  archMatrixActTokens(activity).forEach((t) => out.push(t));
  out.push('LIVE_DISPATCH');
  const seen = new Set();
  return out.filter((t) => t && !seen.has(t) && (seen.add(t), true)).slice(0, 48);
}

function archMatrixTokensForOrchestrator(model) {
  const out = ['ORCH://COMMAND'];
  const orch = model && model.orchestrator;
  const push = (t) => { const c = archMatrixCleanToken(t); if (c && !out.includes(c)) out.push(c); };
  if (orch && orch.objective) String(orch.objective).split(/[\s_\/|•·,;]+/).filter(Boolean).slice(0, 5).forEach((w) => push(w));
  const scope = orch && orch.execution && orch.execution.scope;
  if (scope) {
    if (scope.running) push(scope.running + '_RUNNING');
    if (scope.active) push(scope.active + '_ACTIVE');
    if (scope.queuedOnly) push(scope.queuedOnly + '_QUEUED');
    if (scope.failed) push(scope.failed + '_FAILED');
  }
  const avail = orch && orch.availability;
  if (avail && avail.running) push(avail.running + '_RUNNING');
  out.push('VERIFY_CLAIMS', 'LIVE_DISPATCH');
  if (model && model.project && model.project.name) push('PP_' + String(model.project.name).slice(0, 8));
  return out.slice(0, 40);
}

function archMatrixTokensForHermes(hermes) {
  const out = ['HERMES://COORD'];
  const push = (t) => { const c = archMatrixCleanToken(t); if (c && !out.includes(c)) out.push(c); };
  (hermes.assignments || []).slice(0, 4).forEach((a) => {
    if (a.id) push('ROUTE->' + a.id);
    if (a.lane) push('LANE_' + String(a.lane).split(/[\s\/]+/)[0]);
  });
  push(hermes.stateLabel || hermes.state);
  out.push('LANE_VERIFY', 'DISPATCH_BUS_LIVE');
  return out.slice(0, 40);
}

function archMatrixTokensForJev(jev) {
  const out = ['JEV://PARTNER'];
  const push = (t) => { const c = archMatrixCleanToken(t); if (c && !out.includes(c)) out.push(c); };
  push(jev.stateLabel || jev.state);
  if (jev.detail) String(jev.detail).split(/[\s_\/|•·,;]+/).filter(Boolean).slice(0, 4).forEach((w) => push(w));
  out.push('VERDICT:CHECK', 'PROB_CHECK', 'SCOPE_VALID');
  return out.slice(0, 40);
}
function archMatrixTokensForReviewer(reviewer) {
  const out = ['REVIEW://GATE'];
  const push = (t) => { const c = archMatrixCleanToken(t); if (c && !out.includes(c)) out.push(c); };
  push(reviewer.stateLabel || reviewer.state);
  if (reviewer.detail) String(reviewer.detail).split(/[\s_\/|•·,;]+/).filter(Boolean).slice(0, 4).forEach((w) => push(w));
  out.push('VERIFY_OK', 'AUDIT_PASS', 'STAMP_SEALED');
  return out.slice(0, 40);
}

function archPanelMatrixHtml(tokens) {
  const clean = (Array.isArray(tokens) ? tokens : []).filter(Boolean).slice(0, 48);
  const COLS = 11;
  let colsHtml = '';
  for (let i = 0; i < COLS; i += 1) {
    const colTokens = [];
    for (let k = 0; k < 6; k += 1) {
      const t = clean.length ? clean[(i + k * COLS) % clean.length] : null;
      if (t) colTokens.push(`<i>${esc(t)}</i>`);
    }
    const left = (3 + (i * (92 / (COLS - 1)))).toFixed(2);
    const dur = (1.15 + ((i * 37) % 80) / 100).toFixed(2);
    const delay = (-((i * 0.53) % 1.9)).toFixed(2);
    colsHtml += `<span class="matrix-col" style="left:${left}%;animation-duration:${dur}s;animation-delay:${delay}s" aria-hidden="true">${colTokens.join('')}<b class="matrix-lead">\u25AE</b></span>`;
  }
  const ticker = esc(clean.slice(0, 12).join(' \u00B7 '));
  return `${colsHtml}<span class="matrix-ticker" aria-hidden="true">${ticker}</span>`;
}

function archMatrixSig(tokens) {
  return (Array.isArray(tokens) ? tokens : []).join('|');
}

function execPaintPanelMatrix(panel, tokens) {
  if (!panel) return;
  const mount = panel.querySelector ? panel.querySelector('[data-panel-matrix]') : null;
  if (!mount) return;
  const sig = archMatrixSig(tokens);
  if (mount.dataset.matrixSig !== sig) {
    mount.dataset.matrixSig = sig;
    mount.innerHTML = archPanelMatrixHtml(tokens);
  }
}

function archAgentCard(card, index) {
  const selected = ARCH_UI.selection.kind === 'agent' && ARCH_UI.selection.id === card.id;
  const stateColor = archToneVar(card.tone);
  const reason = card.state === 'failed' || card.state === 'waiting';
  const summary = EM ? execSummaryFor(card.id) : null;
  const status = panelExecStatus(card, summary);
  const superseded = execCapacitySuperseded(card, summary, status);
  const task = superseded ? execIdleLine(card) : (card.task || card.reason || 'Awaiting dispatch');
  const taskTitle = superseded ? '' : (card.reason || card.task || '');
  const metrics = (card.metrics || []).slice(0, 3).map((m) => `<span class="metric-chip ${archTone(m.tone)}"${m.hint ? ` title="${esc(m.hint)}"` : ''}><b>${esc(m.label)}</b> ${esc(m.value)}</span>`).join('');
  const progress = card.progress && !superseded
    ? `<div class="agent-progress ${card.progress.kind}" role="progressbar" aria-label="${esc(card.progress.label)}" ${card.progress.kind === 'complete' ? 'aria-valuemin="0" aria-valuemax="100" aria-valuenow="100"' : ''} aria-valuetext="${esc(card.progress.label)}"><i></i></div>`
    : '';
  // Simulated panels have no real agent behind them, so no Verify action.
  const action = !card.sim && (card.state === 'failed' || card.state === 'waiting')
    ? `<button type="button" class="agent-action" data-verify="${esc(card.id)}" title="Run static checks and see copyable manual steps">Verify</button>`
    : '';
  const phase = ((index % 8) * 0.32).toFixed(2);
  const reasonIcon = reason ? `<span class="${card.state === 'failed' ? 'bad-dot' : 'warn-dot'}" aria-hidden="true"></span>` : '';
  const charBadge = archCharBadgeInfo(card);
  const model = esc(charBadge.text);
  const aria = `${card.id}. ${status.chip.label}. ${task}${card.reason && card.reason !== task ? '. ' + card.reason : ''}`;
  const avail = status.availability ? `<span class="agent-avail" title="Agent availability from the machine scan">${esc(status.availability)}</span>` : '';
  const activeCount = status.activeCount ? `<span class="agent-active-count" title="${status.activeCount} live run${status.activeCount === 1 ? '' : 's'} in this scope"><i aria-hidden="true"></i>${status.activeCount} active</span>` : '';
  const charView = archCharViewFor(card.id);
  const charArch = ACHAR ? ACHAR.archetypeFor(card.id) : 'rounded-explorer';
  const charPose = ACHAR ? ACHAR.poseFor(archPoseInput(card, status, status.primary)) : { base: 'idle', activity: null, variant: 0 };
  const charArtId = CART && typeof CART.has === 'function' && CART.has(charArch) ? charArch : 'rounded-explorer';
  const charBodyInner = CART && typeof CART.render === 'function'
    ? CART.render(charArtId)
    : `<use href="#char-${esc(charArtId)}"/>`;
  const capProject = archProject();
  const capSnap = CAP_PROFILES && CAP_PROFILES.snapshot;
  const capProfile = typeof A2M_CAPABILITY !== 'undefined'
    ? A2M_CAPABILITY.workerFor(capSnap, capProject, card.id)
    : null;
  const capMarker = typeof A2M_CAPABILITY !== 'undefined'
    ? A2M_CAPABILITY.markerFor(capProfile, esc)
    : '';
  const matrixTokens = archMatrixTokensForAgent(card, status, status.primary);
  const matrixSig = archMatrixSig(matrixTokens);
  const matrixHtml = `<div class="panel-matrix-bg" data-panel-matrix data-matrix-sig="${esc(matrixSig)}" aria-hidden="true">${archPanelMatrixHtml(matrixTokens)}</div>`;
  // Operator notices: a red ring on agents with a high/medium notice. Recovery
  // moves (from → to) have no reusable agent-to-agent edge helper in the map
  // (edges only run orchestrator → agent → gate), so moves stay out of the map.
  const noticeRing = NOTICE_ALERTS.has(card.id) ? ' has-notice-alert' : '';
  return `<article class="agent-panel${noticeRing} ${selected ? 'is-selected' : ''}" style="--i:${index};--state-color:${stateColor};--phase:${phase}s" data-arch-agent="${esc(card.id)}" data-agent-state="${esc(card.state)}" data-exec-state="${esc(status.execState)}" data-activity="${esc(status.activity)}" data-view="${esc(charView)}" data-char-archetype="${esc(charArch)}" data-char-provider="${esc(card.provider || '')}" data-char-base="${esc(charPose.base)}" data-char-activity="${esc(charPose.activity || '')}" data-char-variant="${esc(String(charPose.variant))}">
    ${matrixHtml}
    <button type="button" class="agent-hit" data-select-agent="${esc(card.id)}" aria-pressed="${selected ? 'true' : 'false'}" aria-label="Inspect ${esc(aria)}"></button>
    <div class="agent-top">
      <span class="agent-logo-wrap">${archProviderGlyph(card)}<span class="orbit-ring" aria-hidden="true"></span></span>
      <span class="agent-id"><b>${esc(card.id)}</b><span>${esc(card.lane)}</span></span>
      <span class="state-chip ${archTone(status.chip.tone)}">${archStateGlyph(status.chip.state)}${esc(status.chip.label)}</span>${capMarker}${avail}
    </div>
    <div class="char-stage" aria-hidden="true"${charView === 'character' ? '' : ' hidden'}><div class="char-react"><svg class="char-body" viewBox="0 0 96 76" focusable="false">${charBodyInner}</svg></div><span class="char-platform"></span><span class="char-badge" data-char-neutral="${charBadge.neutral ? 'true' : 'false'}" title="${esc(charBadge.text)}">${archCharBadgeInner(charBadge)}</span></div>
    <div class="agent-model" data-select-agent="${esc(card.id)}" data-model-configured="${card.model ? 'true' : 'false'}" title="${model}"><b>model</b>${model}</div>
    <div class="agent-task ${reason ? 'is-reason' : ''}" title="${esc(taskTitle)}">${reasonIcon}${esc(task)}</div>
    ${progress}
    <div class="agent-foot">
      <div class="agent-metrics">${metrics || '<span class="metric-chip">no metrics yet</span>'}</div>
      <label class="char-toggle"><input type="checkbox" data-char-toggle="${esc(card.id)}"${charView === 'character' ? ' checked' : ''}> Character view</label>
      ${activeCount}
      ${action}
      <button type="button" class="agent-details" data-inspect="agent" data-inspect-agent="${esc(card.id)}" aria-label="Open details for ${esc(card.id)}">Details</button>
    </div>
    ${archExecStrip(card.id)}
    ${card.sim ? '' : archLatestHtml(card)}
  </article>`;
}

function archAvailabilityHtml(availability, execution) {
  if (!availability || !availability.total) return '<div class="availability"><span class="avail-chip">no agents in this map</span></div>';
  const chips = [];
  if (availability.ready) chips.push(`<span class="avail-chip mint" title="${availability.ready} dispatchable agents (machine scan)"><span class="ad"></span>ready <b>${availability.ready}</b></span>`);
  const c = execution && execution.scope;
  if (!c) {
    const defs = [
      ['running', 'running', 'cyan'],
      ['queued', 'queued', 'violet'],
      ['waiting', 'waiting', 'amber'],
      ['failed', 'failed', 'coral'],
      ['completed', 'completed', 'mint']
    ];
    for (const [key, label, tone] of defs) {
      if (availability[key] > 0) chips.push(`<span class="avail-chip ${tone}" title="${availability[key]} ${label}"><span class="ad"></span>${label} <b>${availability[key]}</b></span>`);
    }
    return `<div class="availability">${chips.join('')}</div>`;
  }
  const defs = [
    ['running', 'running', 'cyan'],
    ['waiting', 'waiting', 'amber'],
    ['awaitingReview', 'review', 'amber'],
    ['awaitingOrchestrator', 'decision', 'amber'],
    ['awaitingHuman', 'human', 'amber'],
    ['failed', 'failed', 'coral'],
    ['completed', 'completed', 'mint'],
    ['queued', 'queued', 'violet']
  ];
  for (const [key, label, tone] of defs) {
    if (c[key] > 0) chips.push(`<span class="avail-chip ${tone}" title="${c[key]} ${label} task${c[key] === 1 ? '' : 's'} in this scope"><span class="ad"></span>${label} <b>${c[key]}</b></span>`);
  }
  if (execution.fleet && execution.fleet.active !== c.active) chips.push(`<span class="avail-chip" title="active tasks across every project"><span class="ad"></span>fleet active <b>${execution.fleet.active}</b></span>`);
  return `<div class="availability">${chips.join('') || '<span class="avail-chip">no active execution</span>'}</div>`;
}

function archTaskChips(tasks) {
  if (!tasks || !tasks.length) return '<span class="avail-chip">no task vocabulary</span>';
  return `<div class="task-chips">${tasks.map((task) => {
    const selected = ARCH_UI.selection.kind === 'task' && ARCH_UI.selection.id === task.id;
    return `<button type="button" class="task-chip compact ${selected ? 'on' : ''}" data-arch-task="${esc(task.id)}" aria-pressed="${selected ? 'true' : 'false'}" title="${esc(task.id)}: ${task.available} available, ${task.busy} busy, ${task.total} capable">${esc(task.id)}<b>${task.available}</b></button>`;
  }).join('')}</div>`;
}

function archMiniList(items, empty, toneFallback = 'idle') {
  if (!items || !items.length) return `<ul class="mini-list"><li class="mini-empty">${esc(empty)}</li></ul>`;
  return `<ul class="mini-list">${items.map((item) => `<li class="${archTone(item.tone || toneFallback)}" title="${esc(item.detail || item.text || '')}"><span class="mdot"></span><span class="mitem">${esc(item.text || '')}</span></li>`).join('')}</ul>`;
}

function archStageRail(orchestrator) {
  const active = orchestrator.stage.step;
  return `<ol class="stage-rail" aria-label="Execution stage: ${esc(orchestrator.stage.label)}">${orchestrator.steps.map((step, index) => {
    const cls = index < active ? 'done' : index === active ? 'on' : '';
    return `<li class="stage-step ${cls}" ${index === active ? 'aria-current="step"' : ''}><span>${esc(step.label)}</span></li>`;
  }).join('')}</ol>`;
}

function archPlanChips(planState) {
  if (!planState) return '';
  const out = [];
  if (planState.source) {
    const label = planState.source === 'claude'
      ? `plan · ${planState.controllerModel === 'fable' ? 'Fable' : 'Opus 5.5'}`
      : planState.source === 'openrouter' ? 'OpenRouter free' : 'Local fallback';
    out.push(`<span class="route-chip">${esc(label)}</span>`);
  }
  if (planState.controllerFallback) out.push('<span class="route-chip warn">fallback</span>');
  if (planState.routing) out.push(`<span class="route-chip ${planState.routing.ok ? 'ok' : 'warn'}">routing ${planState.routing.ok ? 'passed' : 'blocked'}</span>`);
  if (planState.applied) out.push('<span class="route-chip ok">applied</span>');
  if (planState.deployed && planState.deployed.length) {
    const ok = planState.deployed.filter((d) => d.ok).length;
    out.push(`<span class="route-chip ${ok ? 'ok' : 'warn'}">workers ${ok}/${planState.deployed.length}</span>`);
  }
  return out.join('');
}

function archOrchestratorActions(orchestrator, planState, project) {
  if (!project) {
    return `<button type="button" class="btn ghost mini" data-open-projects>Open projects</button><span class="orch-action-note">Fleet view · select a project map to generate, apply or deploy</span>`;
  }
  const checked = orchestrator.checked;
  const generateLabel = planState && planState.plan ? 'Regenerate layout' : 'Generate layout';
  const generateTitle = orchestrator.can.generate ? 'Ask the plan model for a 1–3 worker layout from live project facts' : 'A planning run is already in progress';
  const generatorTitle = checked ? 'Read a bounded whole-repo digest, then ask the plan model for a deeper layout' : 'Check this project in Projects first';
  const applyTitle = !planState || !planState.plan ? 'Generate a layout first' : orchestrator.blocked ? 'The routing gate rejected this plan' : planState.applied ? 'This layout is already applied' : 'Write lanes and fallbacks to fleet.json with 600 backups';
  const deployResults = (planState && planState.deployed) || [];
  const deployFailed = deployResults.some((d) => d && !d.ok);
  const deployTitle = !checked ? 'Check this project in Projects first' : !planState || !planState.plan ? 'Generate and apply a layout first' : orchestrator.blocked ? 'The routing gate rejected this plan' : deployFailed ? 'Some workers did not start; retry the dispatch for this plan' : 'Create supervised Orca workers from this plan';
  const deployLabel = planState && planState.deploying
    ? 'Dispatching…'
    : deployResults.length
      ? deployFailed ? 'Retry deploy' : 'Dispatched'
      : 'Deploy to Orca';
  return `<button type="button" class="btn ghost mini" data-generator-plan="${esc(project.name)}" ${orchestrator.can.generator ? '' : 'disabled'} title="${esc(generatorTitle)}">Generator</button>
    <button type="button" class="btn primary mini" data-generate-plan="${esc(project.name)}" ${orchestrator.can.generate ? '' : 'disabled'} title="${esc(generateTitle)}">${esc(generateLabel)}</button>
    <button type="button" class="btn ghost mini" data-apply-plan="${esc(project.name)}" ${orchestrator.can.apply ? '' : 'disabled'} title="${esc(applyTitle)}">${planState && planState.applying ? 'Applying…' : planState && planState.applied ? 'Applied' : 'Apply to project'}</button>
    <button type="button" class="btn mini" data-deploy-plan="${esc(project.name)}" ${orchestrator.can.deploy ? '' : 'disabled'} title="${esc(deployTitle)}">${deployLabel}</button>
    <span class="orch-action-note">apply writes fleet.json with 600 backups · deploy is an operator-triggered Orca worker dispatch</span>`;
}

function archDependencies(model) {
  const project = model.project;
  const planState = model.planState;
  if (!project) {
    return [
      { text: `machine scan · ${S.summary.ready}/${S.summary.agents} ready`, tone: 'mint' },
      { text: `routing log · ${S.summary.dispatches} records`, tone: 'cyan' },
      { text: `gate log · ${S.gate && S.gate.runs ? S.gate.runs + ' runs' : 'none'}`, tone: S.gate && S.gate.runs ? 'cyan' : 'idle' }
    ];
  }
  const routing = planState && planState.routing;
  return [
    { text: `project check · ${model.projectChecked ? 'set' : 'missing'}`, tone: model.projectChecked ? 'mint' : 'amber' },
    { text: `fleet.json · ${!project.hasFleet ? 'missing' : archProjectLaneCount(project) ? 'saved' : 'empty'}`, tone: project.hasFleet && archProjectLaneCount(project) ? 'mint' : 'amber' },
    { text: `routing gate · ${routing ? (routing.ok ? 'passed' : 'blocked') : 'not run'}`, tone: routing ? (routing.ok ? 'mint' : 'coral') : 'idle' }
  ];
}

function archOrchestrationSymbol() {
  return `<svg class="orch-symbol" viewBox="0 0 32 32" aria-hidden="true">
    <circle class="os-node os-hermes" cx="9" cy="8" r="2.8"/>
    <circle class="os-node os-jev" cx="23" cy="8" r="2.8"/>
    <path class="os-link" d="M11.8 8h8.4"/>
    <path class="os-link" d="M9 10.8v3.4l7 3.8 7-3.8v-3.4"/>
    <circle class="os-hub" cx="16" cy="18" r="2.3"/>
    <path class="os-link" d="M16 20.3v2.9M16 21.1l-6.7 2.1M16 21.1l6.7 2.1"/>
    <circle class="os-agent" cx="16" cy="25.5" r="1.2"/>
    <circle class="os-agent" cx="9" cy="23.4" r="1.05"/>
    <circle class="os-agent" cx="23" cy="23.4" r="1.05"/>
  </svg>`;
}

function archCoordAssignments(hermes) {
  const items = hermes.assignments || [];
  if (!items.length) return '<span class="coord-empty">No agent assignments in this map.</span>';
  const shown = items.slice(0, 4);
  const more = items.length > shown.length ? `<span class="assign-more">+${items.length - shown.length}</span>` : '';
  return `<div class="assign-chips">${shown.map((item) => `<button type="button" class="assign-chip ${archTone(item.tone)}" data-select-agent="${esc(item.id)}" title="Inspect ${esc(item.id)} — ${esc(item.lane)} · ${esc(item.model || 'no model')} · ${esc(item.stateLabel)}">
    <span class="ad" aria-hidden="true"></span><b>${esc(item.id)}</b><span>${esc(item.lane)}</span><em>${esc(item.model || 'no model')}</em>
  </button>`).join('')}${more}</div>`;
}

function archCoordOrder(hermes) {
  const order = hermes.order || [];
  if (!order.length) return '<span class="coord-empty">No execution order recorded in this map.</span>';
  const shown = order.slice(0, 4);
  return `<ol class="coord-order">${shown.map((row, index) => `<li>
    <span class="co-index">${index + 1}</span><span class="co-dot ${archTone(row.tone)}" aria-hidden="true"></span>
    <b>${esc(row.id)}</b><span class="co-state">${esc(row.stateLabel || '')}</span>
  </li>`).join('')}</ol>${order.length > shown.length ? `<span class="coord-more">+${order.length - shown.length} more</span>` : ''}`;
}

function archCoordPanelHead(kind, name, role, state, selected, extra = '') {
  const label = kind === 'hermes' ? 'Hermes' : 'JEV';
  return `<header class="coord-head">
    <span class="coord-mark ${kind}" aria-hidden="true">${kind === 'hermes' ? 'H' : 'J'}<span class="orbit-ring" aria-hidden="true"></span></span>
    <div class="coord-title"><div class="coord-kicker">inside orchestrator</div><h4>${esc(name)}</h4><span class="coord-role">${esc(role)}</span></div>
    <span class="state-chip ${archTone(state.tone)}">${archStateGlyph(state.state === 'running' ? 'running' : state.state === 'failed' ? 'failed' : state.state === 'waiting' ? 'waiting' : state.state === 'completed' ? 'completed' : 'idle')}${esc(state.stateLabel)}</span>
    ${extra}
    <button type="button" class="coord-inspect" data-inspect="${kind}" aria-pressed="${selected ? 'true' : 'false'}" aria-label="Inspect ${label}">Inspect</button>
  </header>`;
}

function archOrchestratorHtml(model) {
  const orchestrator = model.orchestrator;
  const planState = model.planState;
  const project = model.project;
  const coordination = orchestrator.coordination;
  const hermes = coordination.hermes;
  const jev = coordination.jev;
  const poses = archCommandPoses(model);
  const selected = ARCH_UI.selection.kind === 'orchestrator';
  const hSelected = ARCH_UI.selection.kind === 'hermes';
  const jSelected = ARCH_UI.selection.kind === 'jev';
  const rSelected = ARCH_UI.selection.kind === 'reviewer';
  const agentPath = ARCH_UI.selection.kind === 'agent'
    || ARCH_UI.selection.kind === 'task'
    || (ARCH_UI.selection.kind === 'connection' && ARCH_UI.selection.edgeKind === 'dispatch');
  const tone = archTone(orchestrator.stage);
  const overall = archOverall(model);
  const error = planState && planState.error
    ? `<div class="orch-error"><b>Coordination run failed.</b> ${esc(planState.error)}</div>`
    : '';
  const exception = orchestrator.exception && orchestrator.exception.active
    ? `<div class="orch-exception" role="status" aria-live="polite"><b>${esc(orchestrator.exception.label)}</b><span>${esc(orchestrator.exception.reason || 'bounded direct implementation; review and verification still required')}</span>${orchestrator.exception.taskId ? `<code>${esc(orchestrator.exception.taskId)}</code>` : ''}</div>`
    : '';
  const parentGlyph = orchestrator.active ? 'running' : orchestrator.stage.error ? 'failed' : orchestrator.stage.key === 'gate' ? 'completed' : 'waiting';
  const counts = archCountsLine(orchestrator.availability, project ? project.name : 'fleet', orchestrator.execution, orchestrator.coordination && orchestrator.coordination.coordination);
  const recordedPlan = coordination && coordination.plan && coordination.plan.observed ? coordination.plan : null;
  const planChip = recordedPlan
    ? `<span class="state-chip ${archTone(recordedPlan.tone)}" data-plan-chip title="Current plan revision, blocking findings and execution authorization">Plan · ${esc(recordedPlan.stateLabel)}${recordedPlan.revision != null ? ' · r' + esc(String(recordedPlan.revision)) : ''}${recordedPlan.blocking && recordedPlan.blocking.length ? ' · ' + recordedPlan.blocking.length + ' blocking' : ''}</span>`
    : '';
  const anyExpanded = ARCH_UI.expanded.orch || ARCH_UI.expanded.hermes || ARCH_UI.expanded.jev || ARCH_UI.expanded.reviewer;
  const orchTokens = archMatrixTokensForOrchestrator(model);
  const orchSig = archMatrixSig(orchTokens);
  const orchMatrix = `<div class="panel-matrix-bg" data-panel-matrix data-matrix-sig="${esc(orchSig)}" aria-hidden="true">${archPanelMatrixHtml(orchTokens)}</div>`;
  const hermesTokens = archMatrixTokensForHermes(hermes);
  const hermesSig = archMatrixSig(hermesTokens);
  const hermesMatrix = `<div class="panel-matrix-bg" data-panel-matrix data-matrix-sig="${esc(hermesSig)}" aria-hidden="true">${archPanelMatrixHtml(hermesTokens)}</div>`;
  const jevTokens = archMatrixTokensForJev(jev);
  const jevSig = archMatrixSig(jevTokens);
  const jevMatrix = `<div class="panel-matrix-bg" data-panel-matrix data-matrix-sig="${esc(jevSig)}" aria-hidden="true">${archPanelMatrixHtml(jevTokens)}</div>`;
  const reviewer = coordination.reviewer || { state: 'idle', stateLabel: 'Standing by', tone: 'idle', active: false, detail: 'No results awaiting review', role: 'Independent verification' };
  const reviewerTokens = archMatrixTokensForReviewer(reviewer);
  const reviewerSig = archMatrixSig(reviewerTokens);
  const reviewerMatrix = `<div class="panel-matrix-bg" data-panel-matrix data-matrix-sig="${esc(reviewerSig)}" aria-hidden="true">${archPanelMatrixHtml(reviewerTokens)}</div>`;
  // Paper-throw backdrop: scattered review sheets, always faintly present so
  // the Reviewer reads as its own surface even at rest. Two sheets drift.
  const reviewerPapers = `<div class="reviewer-papers" aria-hidden="true">${[
    [-3, 8, 26, 34, -8, 0], [21, 62, 24, 30, 9, 0], [38, 18, 28, 36, -5, 1],
    [58, 58, 26, 32, 12, 0], [74, 12, 30, 38, -11, 1], [88, 52, 24, 30, 6, 0]
  ].map(([l, t, w, h, r, d]) => `<i style="left:${l}%;top:${t}%;width:${w}px;height:${h}px;--r:${r}deg"${d ? ' class="drift"' : ''}></i>`).join('')}</div>`;
  // Failure burst: one 12-sheet throw when failures are present at load or a
  // new failed review arrives. Sheets start just beyond the upper-right
  // edge, travel diagonally into view as one stack, then peel apart: the two
  // leading sheets glide farthest across, tumblers flip edge over edge, and
  // the trailing sheet rocks gently before drifting out. Settles in ~4s.
  // [left%, top%, w, h, rot0, motion, dx, dy, dur, delay, tick?]
  // dx is negative: into the card. dy carries sheets below the card edge.
  const reviewerBurstSheets = [
    [104, -4, 20, 15, 8, 'glide', -190, 55, 2.0, 0, 0],
    [108, 0, 18, 14, -6, 'glide', -170, 75, 2.2, 0.08, 1],
    [100, 0, 18, 24, 30, 'tumble', -90, 120, 2.6, 0.12, 0],
    [106, 3, 15, 21, -40, 'tumble', -70, 140, 2.9, 0.22, 1],
    [99, -5, 20, 26, 60, 'tumble', -110, 130, 2.5, 0.3, 0],
    [110, 1, 14, 20, -70, 'tumble', -50, 150, 3.1, 0.4, 0],
    [103, 5, 17, 23, 45, 'tumble', -85, 135, 2.7, 0.5, 1],
    [97, -3, 19, 25, -55, 'tumble', -120, 155, 3.0, 0.58, 0],
    [109, 4, 15, 21, 70, 'tumble', -65, 145, 2.8, 0.66, 1],
    [101, 2, 20, 15, 8, 'glide', -150, 95, 2.6, 0.7, 0],
    [107, 3, 21, 15, -6, 'glide', -130, 105, 2.7, 0.8, 1],
    [103, -2, 17, 23, 0, 'rock', -70, 160, 2.6, 1.1, 0]
  ].map(([l, t, w, h, r, k, dx, dy, dur, delay, tick]) =>
    `<i class="${k}${tick ? ' tick' : ''}" style="left:${l}%;top:${t}%;width:${w}px;height:${h}px;--r0:${r}deg;--dx:${dx}px;--dy:${dy}px;--dur:${dur}s;--delay:${delay}s"></i>`).join('');
  // Paper toss cadence: once on arrival, a periodic reminder while failures
  // remain, and — while the reviewer has a task — a continuous loop until
  // the work completes. Never a toss on every repaint.
  const REVIEW_BURST_EVERY = 30000;
  const revReduced = (typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) || (typeof document !== 'undefined' && document.body.classList.contains('motion-off'));
  const revFailed = Number(reviewer.failed) || 0;
  const revSeen = ARCH_UI.reviewerFailedSeen;
  const revDue = typeof ARCH_UI.reviewerBurstAt !== 'number' || (Date.now() - ARCH_UI.reviewerBurstAt) > REVIEW_BURST_EVERY;
  const revBurst = revFailed > 0 && (revFailed !== revSeen || revDue);
  ARCH_UI.reviewerFailedSeen = revFailed;
  if (revBurst) ARCH_UI.reviewerBurstAt = Date.now();
  const revLooping = !!reviewer.active && !revReduced;
  const reviewerBurst = (revBurst || revLooping) ? `<div class="reviewer-burst${revReduced ? ' is-still' : ''}${revLooping ? ' is-looping' : ''}" aria-hidden="true">${reviewerBurstSheets}</div>` : '';
  const hermesWorking = !!(hermes.active || hermes.state === 'running');
  const jevWorking = !!(jev.active || jev.state === 'running');
  const reviewerWorking = !!reviewer.active;
  const jevActivity = jevWorking ? 'working' : esc(jev.state || 'idle');
  const reviewerActivity = reviewerWorking ? 'working' : esc(reviewer.state || 'idle');
  return `<section class="orchestrator-panel ${selected ? 'is-selected' : ''} ${orchestrator.active ? 'is-active' : ''}" data-arch-orchestrator data-expand-root="orch" data-activity="${orchestrator.active ? 'working' : 'idle'}" aria-label="Orchestrator — shared coordination container for Hermes, JEV and Reviewer">
    ${orchMatrix}
    <div class="cco-top">
      ${archCommandPortrait('orchestrator', poses && poses.orchestrator)}<span class="orch-core">${archOrchestrationSymbol()}<span class="core-ring" aria-hidden="true"></span></span><span class="orch-dispatch-anchor" data-dispatch-anchor aria-hidden="true" title="Dispatch anchor — Orchestrator events originate here"><i></i></span>
      <div class="cco-title"><h3>${esc(orchestrator.title)}</h3><span>Orchestrator</span></div>
      <span class="state-chip ${tone}">${archStateGlyph(parentGlyph)}${esc(orchestrator.stage.label)}</span>
      <span class="cco-status" title="${esc(overall.label)} · ${esc(overall.detail)}">${esc(overall.label)} · ${esc(overall.detail)}</span>
      ${planChip}
      <span class="cco-actions">
        <button type="button" class="cco-btn" data-collapse-all ${anyExpanded ? '' : 'hidden'}>Collapse all</button>
        <button type="button" class="cco-btn" data-expand="orch" aria-expanded="${ARCH_UI.expanded.orch ? 'true' : 'false'}" aria-label="${ARCH_UI.expanded.orch ? 'Collapse' : 'Expand'} the Orchestrator summary">${ARCH_UI.expanded.orch ? 'Collapse' : 'Expand'}</button>
        <button type="button" class="cco-btn" data-inspect="orchestrator" aria-label="Open Orchestrator details in the inspector">Details</button>
      </span>
    </div>
    ${error}
    ${exception}
    <div class="cco-mid">
      <p class="cco-objective" title="${esc(orchestrator.objective)}">${esc(orchestrator.objective)}</p>
      <div class="cco-counts">${counts}</div>
      <div class="exec-run-line" id="exec-run-line">${execRunLine()}</div>
      <div class="claude-strip" id="arch-claude" aria-label="Claude Code sessions">${claudeStripHtml()}</div>
      <div class="process-caption" id="arch-process-caption" role="status" aria-live="polite" hidden></div>
    </div>
    <div class="cco-coords" aria-label="Hermes, JEV and Reviewer inside the Orchestrator">
      <article class="coord-panel hermes ${hSelected ? 'is-selected' : ''} ${agentPath ? 'is-path' : ''} ${hermes.active ? 'is-active' : ''}" data-arch-hermes data-expand-root="hermes" data-activity="${hermesWorking ? 'working' : esc(hermes.state || 'idle')}" aria-labelledby="arch-hermes-title">
        ${hermesMatrix}
        <h5 id="arch-hermes-title" class="sr-only">Hermes, Agent Coordinator</h5>
        <div class="cco-sum">
          ${archCommandPortrait('hermes', poses && poses.hermes)}
          <div class="cco-id"><b>Hermes</b><span>${esc(hermes.role)}</span></div>
          <span class="state-chip ${archTone(hermes.tone)}">${esc(hermes.stateLabel)}</span>
          <span class="cco-activity" title="${esc(hermes.detail)}"><span class="coord-live ${hermes.active ? 'on' : ''}" aria-hidden="true"></span>${esc(hermes.detail)}</span>
          <span class="cco-actions">
            <button type="button" class="cco-btn" data-expand="hermes" aria-expanded="${ARCH_UI.expanded.hermes ? 'true' : 'false'}" aria-label="${ARCH_UI.expanded.hermes ? 'Collapse' : 'Expand'} the Hermes summary">${ARCH_UI.expanded.hermes ? 'Collapse' : 'Expand'}</button>
            <button type="button" class="cco-btn" data-inspect="hermes" aria-label="Open Hermes details in the inspector">Details</button>
          </span>
        </div>
        ${ARCH_UI.expanded.hermes ? archExpandHtml('hermes', model) : ''}
      </article>
      <div class="collab-link ${jSelected ? 'is-selected' : ''}" data-collaboration-live="false" role="img" aria-label="Hermes and JEV collaborate on demand. No live Hermes–JEV exchange is recorded in this view.">
        <svg viewBox="0 0 44 22" aria-hidden="true">
          <path class="collab-path upper" data-collab-path="hermes-jev" d="M6 8h32"/>
          <path class="collab-path lower" data-collab-path="jev-hermes" d="M38 14H6"/>
          <path class="collab-arrow right" d="M38 8l-5-3v6z"/>
          <path class="collab-arrow left" d="M6 14l5-3v6z"/>
          <g class="collab-packets" data-collab-packets></g>
        </svg>
        <span>routing check</span>
        <small>on demand</small>
      </div>
      <article class="coord-panel jev ${jSelected ? 'is-selected' : ''} ${jevWorking ? 'is-active' : ''}" data-arch-jev data-expand-root="jev" data-activity="${jevActivity}" aria-labelledby="arch-jev-title">
        ${jevMatrix}
        <h5 id="arch-jev-title" class="sr-only">JEV, Orchestration Partner</h5>
        <div class="cco-sum">
          ${archCommandPortrait('jev', poses && poses.jev)}
          <div class="cco-id"><b>JEV</b><span>${esc(jev.role)}</span></div>
          <span class="state-chip ${archTone(jev.tone)}">${esc(jev.stateLabel)}</span>
          <div class="cco-activity" id="arch-jev-latest">${jevLatestInner()}</div>
          <span class="cco-actions">
            <button type="button" class="cco-btn" data-expand="jev" aria-expanded="${ARCH_UI.expanded.jev ? 'true' : 'false'}" aria-label="${ARCH_UI.expanded.jev ? 'Collapse' : 'Expand'} the JEV summary">${ARCH_UI.expanded.jev ? 'Collapse' : 'Expand'}</button>
            <button type="button" class="cco-btn" data-inspect="jev" aria-label="Open JEV details in the inspector">Details</button>
          </span>
        </div>
        ${ARCH_UI.expanded.jev ? archExpandHtml('jev', model) : ''}
      </article>
      <article class="coord-panel reviewer ${rSelected ? 'is-selected' : ''} ${reviewerWorking ? 'is-active' : ''}" data-arch-reviewer data-expand-root="reviewer" data-activity="${reviewerActivity}" aria-labelledby="arch-reviewer-title">
        ${reviewerMatrix}
        ${reviewerPapers}
        ${reviewerBurst}
        <h5 id="arch-reviewer-title" class="sr-only">Reviewer, Independent verification</h5>
        <div class="cco-sum">
          ${archCommandPortrait('reviewer', poses && poses.reviewer)}
          <div class="cco-id"><b>Reviewer</b><span>${esc(reviewer.role)}</span></div>
          <span class="state-chip ${archTone(reviewer.tone)}">${esc(reviewer.stateLabel)}</span>
          <div class="cco-activity" title="${esc(reviewer.detail)}"><span class="coord-live ${reviewerWorking ? 'on' : ''}" aria-hidden="true"></span>${esc(reviewer.detail)}</div>
          <span class="cco-actions">
            <button type="button" class="cco-btn" data-expand="reviewer" aria-expanded="${ARCH_UI.expanded.reviewer ? 'true' : 'false'}" aria-label="${ARCH_UI.expanded.reviewer ? 'Collapse' : 'Expand'} the Reviewer summary">${ARCH_UI.expanded.reviewer ? 'Collapse' : 'Expand'}</button>
            <button type="button" class="cco-btn" data-inspect="reviewer" aria-label="Open Reviewer details in the inspector">Details</button>
          </span>
        </div>
        ${ARCH_UI.expanded.reviewer ? archExpandHtml('reviewer', model) : ''}
      </article>
    </div>
    ${ARCH_UI.expanded.orch ? archExpandHtml('orch', model) : ''}
  </section>`;
}

function archCountsLine(availability, scope, execution, coordination) {
  const c = execution && execution.scope;
  if (execution && execution.freshness && execution.freshness.state === 'connected' && c && !c.total) {
    const coord = coordination || null;
    if (coord && coord.observed) {
      const bits = [];
      if (coord.plan && coord.plan.observed) bits.push(`<b class="${archTone(coord.plan.tone)}">Plan ${esc(coord.plan.stateLabel)}${coord.plan.revision != null ? ' r' + esc(String(coord.plan.revision)) : ''}</b>${coord.plan.blocking && coord.plan.blocking.length ? ` · <b class="coral">${coord.plan.blocking.length} blocking</b>` : ''}`);
      if (coord.counts && coord.counts.handoffs) bits.push(`<b class="cyan">${coord.counts.handoffs} handoff${coord.counts.handoffs === 1 ? '' : 's'}</b>`);
      if (coord.hermes && coord.hermes.observed) bits.push(`<b class="amber">${esc(coord.hermes.stateLabel)}</b>`);
      if (coord.jev && coord.jev.observed) bits.push(`<b class="violet">${esc(coord.jev.stateLabel)}</b>`);
      if (coord.counts && coord.counts.notifications) bits.push(`<b class="amber">${coord.counts.notifications} supervision</b>`);
      return `${bits.join(' · ')}<span class="cco-scope">${esc(scope)} · no worker tasks yet</span>`;
    }
    return `<span class="cco-scope">${esc(scope)} · no tasks in the current state</span>`;
  }
  if (c && (c.total || (execution.freshness && execution.freshness.stale))) {
    const bits = [];
    const coord = coordination || null;
    if (coord && coord.plan && coord.plan.observed) bits.push(`<b class="${archTone(coord.plan.tone)}">Plan ${esc(coord.plan.stateLabel)}${coord.plan.revision != null ? ' r' + esc(String(coord.plan.revision)) : ''}</b>${coord.plan.blocking && coord.plan.blocking.length ? ` · <b class="coral">${coord.plan.blocking.length} blocking</b>` : ''}`);
    if (c.running) bits.push(`<b class="cyan">${c.running} running</b>`);
    if (c.awaitingReview + c.awaitingOrchestrator + c.awaitingHuman) bits.push(`<b class="amber">${c.awaitingReview + c.awaitingOrchestrator + c.awaitingHuman} awaiting decision</b>`);
    if (c.waiting + c.verifying) bits.push(`<b class="amber">${c.waiting + c.verifying} waiting/verifying</b>`);
    if (c.verifyingAssignment) bits.push(`<b class="violet">${c.verifyingAssignment} verifying assignment</b>`);
    if (c.dispatching || c.queuedOnly) bits.push(`<b class="violet">${c.dispatching + c.queuedOnly} dispatching/queued</b>`);
    if (c.failed) bits.push(`<b class="coral">${c.failed} failed</b>`);
    if (c.completed) bits.push(`<b class="mint">${c.completed} completed</b>`);
    if (!bits.length) bits.push(`<span class="amber">waiting for execution state</span>`);
    const fleet = execution.fleet && execution.fleet.total !== c.total
      ? ` · ${execution.fleet.active} active fleet-wide`
      : '';
    const stale = execution.freshness && execution.freshness.stale
      ? ` · <span class="amber" title="${esc(execution.freshness.reason || '')}">last known${execution.freshness.lastSyncAt ? ' ' + esc(lastSyncText(execStore())) : ''}</span>`
      : '';
    return `${bits.join(' · ')}<span class="cco-scope">${esc(scope)}${fleet}${stale}</span>`;
  }
  const bits = [];
  if (availability.running) bits.push(`<b class="cyan">${availability.running} running</b>`);
  if (availability.waiting) bits.push(`<b class="amber">${availability.waiting} waiting</b>`);
  if (availability.failed) bits.push(`<b class="coral">${availability.failed} failed</b>`);
  if (availability.queued) bits.push(`<b class="violet">${availability.queued} queued</b>`);
  if (!bits.length) bits.push(`<b>${availability.total} idle</b>`);
  return `${bits.join(' · ')}<span class="cco-scope">${esc(scope)}</span>`;
}

// Counts, review totals and the overall status are painted from the same
// store the task views use. Execution updates call this directly; a full map
// re-render is neither needed nor wanted.
function execPaintCoordination() {
  const model = ARCH_UI.model;
  if (!model || model.sim || !AM) return;
  const raw = execCoordinationSummary(model.project ? model.project.name : null);
  const derived = AM.deriveCoordination({
    cards: model.cards,
    planState: model.planState,
    stage: model.orchestrator.stage,
    coordination: raw
  });
  model.orchestrator.coordination = derived;
  const liveExec = execLiveExecutionSummary();
  const liveScope = liveExec && liveExec.scope;
  const hasActiveWork = !!((liveScope && (liveScope.running > 0 || liveScope.active > 0)) || model.orchestrator.availability.running > 0);
  const h = { ...derived.hermes, active: !!(derived.hermes.active || hasActiveWork || derived.hermes.state === 'running') };
  const jActive = !!(derived.jev.active || (hasActiveWork && derived.jev.observed) || derived.jev.state === 'running');
  const j = { ...derived.jev, active: jActive };
  model.orchestrator.coordination.hermes = h;
  model.orchestrator.coordination.jev = j;
  const orchActive = !!(model.orchestrator.active || hasActiveWork || (model.orchestrator.stage && model.orchestrator.stage.active));
  model.orchestrator.active = orchActive;
  const updatePanel = (selector, summary, suffix, tokens) => {
    const panel = document.querySelector(selector);
    if (!panel) return;
    const chip = panel.querySelector('.state-chip');
    if (chip) {
      const glyph = summary.state === 'running' ? 'running' : summary.state === 'failed' ? 'failed' : summary.state === 'completed' ? 'completed' : summary.state === 'waiting' ? 'waiting' : 'idle';
      chip.className = 'state-chip ' + archTone(summary.tone);
      chip.innerHTML = archStateGlyph(glyph) + esc(summary.stateLabel);
      chip.title = summary.detail || '';
    }
    if (!suffix) {
      const activity = panel.querySelector('.cco-activity');
      if (activity) {
        activity.innerHTML = `<span class="coord-live ${summary.active ? 'on' : ''}" aria-hidden="true"></span>${esc(summary.detail || summary.stateLabel || '')}`;
        activity.title = summary.detail || '';
      }
    }
    panel.dataset.activity = summary.active ? 'working' : summary.state === 'waiting' ? 'waiting' : summary.state === 'failed' ? 'failed' : summary.state === 'completed' ? 'completed' : 'idle';
    panel.classList.toggle('is-active', !!summary.active);
    if (tokens) execPaintPanelMatrix(panel, tokens);
    panelFxSync(panel);
    if (suffix) {
      const latest = panel.querySelector(suffix);
      if (latest) latest.innerHTML = jevLatestInner();
    }
  };
  updatePanel('[data-arch-hermes]', h, null, archMatrixTokensForHermes(h));
  updatePanel('[data-arch-jev]', j, '#arch-jev-latest', archMatrixTokensForJev(j));
  const orchPanel = document.querySelector('#arch-world [data-arch-orchestrator]');
  if (orchPanel) {
    orchPanel.classList.toggle('is-active', orchActive);
    orchPanel.dataset.activity = orchActive ? 'working' : 'idle';
    execPaintPanelMatrix(orchPanel, archMatrixTokensForOrchestrator(model));
    panelFxSync(orchPanel);
  }
  const planChipEl = document.querySelector('[data-plan-chip]');
  if (planChipEl) {
    const plan = raw && raw.plan && raw.plan.observed ? raw.plan : null;
    if (!plan) planChipEl.hidden = true;
    else {
      planChipEl.hidden = false;
      planChipEl.className = 'state-chip ' + archTone(plan.tone);
      planChipEl.innerHTML = `Plan · ${esc(plan.stateLabel)}${plan.revision != null ? ' · r' + esc(String(plan.revision)) : ''}${plan.blocking && plan.blocking.length ? ' · ' + plan.blocking.length + ' blocking' : ''}`;
      planChipEl.title = 'Current plan revision, blocking findings and execution authorization';
    }
  }
  const handoffObjective = raw && raw.handoffs && raw.handoffs[0] && raw.handoffs[0].objective;
  if (handoffObjective) {
    const objectiveEl = document.querySelector('#arch-world .cco-objective');
    if (objectiveEl && objectiveEl.textContent !== handoffObjective) {
      objectiveEl.textContent = handoffObjective;
      objectiveEl.title = handoffObjective;
    }
  }
  const link = document.querySelector('#arch-world .collab-link');
  if (link) {
    const collabLive = !!(derived.collaboration.live || hasActiveWork || h.active || j.active);
    link.dataset.collaborationLive = collabLive ? 'true' : 'false';
    link.dataset.activity = collabLive ? 'working' : 'idle';
    link.setAttribute('aria-label', collabLive ? 'Hermes and JEV have a recorded exchange' : 'Hermes and JEV collaborate on demand; no exchange is recorded');
    const small = link.querySelector('small');
    if (small) small.textContent = collabLive ? 'recorded' : 'on demand';
  }
  // The container status line is the overall execution summary, painted by
  // execPaintOrchestratorSummary; the Hermes/JEV chips carry coordination.
}

/* Claude Code sessions reported by the hook script (src/claude-hooks.mjs).
   They arrive inside the coordination record of the live feed. */
function claudeSummary() {
  const store = EXEC.mode === 'live' ? execLive() : null;
  return (store && store.coordination && store.coordination.claude) || null;
}
function claudeStripHtml() {
  if (EXEC.mode !== 'live') return '';
  const c = claudeSummary();
  if (!c || !c.observed) {
    return '<span class="claude-none" title="Run: node src/cli.mjs claude-hooks --yes in a project, then start a Claude Code session there">Claude Code · not observed — no hook event received</span>';
  }
  const tone = { working: 'cyan', waiting: 'amber', idle: 'idle', unknown: 'amber', ended: 'idle' };
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const chips = (c.sessions || []).slice(0, 4).map((s) => {
    const what = s.activity + (s.target ? ' · ' + s.target : '');
    const title = `${s.project || 'session'} · ${what} · ${plural(s.prompts, 'prompt')}, ${plural(s.tools, 'tool call')}, ${plural(s.subagents, 'subagent')} · last event ${archTime(s.lastAt)}`;
    return `<span class="claude-chip ${tone[s.state] || 'idle'}" data-claude-state="${esc(s.state)}" title="${esc(title)}"><i aria-hidden="true"></i><b>${esc(s.project || 'session')}</b><span class="claude-what">${esc(what)}</span><em title="tool calls">${s.tools}</em></span>`;
  }).join('');
  const more = (c.sessions || []).length > 4 ? `<span class="claude-more">+${c.sessions.length - 4}</span>` : '';
  return `<span class="claude-label">Claude Code</span>${chips || '<span class="claude-none">no open session</span>'}${more}`;
}
function execPaintClaude() {
  const el = $('#arch-claude');
  if (!el) return;
  const html = claudeStripHtml();
  if (el.dataset.sig !== html) { el.dataset.sig = html; el.innerHTML = html; }
}

function execPaintOrchestratorSummary() {
  const model = ARCH_UI.model;
  if (!model || model.sim) return;
  execPaintCoordination();
  execPaintClaude();
  const execution = execLiveExecutionSummary();
  // After the execution summary is adopted, so the Orchestrator's portrait
  // reads the same overall status as the chip painted below.
  if (execution) model.orchestrator.execution = execution;
  execPaintCommandCharacters();
  if (!execution) return;
  const scopeName = model.project ? model.project.name : 'fleet';
  const el = document.querySelector('#arch-world .cco-counts');
  if (el) {
    const html = archCountsLine(model.orchestrator.availability, scopeName, execution, model.orchestrator.coordination && model.orchestrator.coordination.coordination);
    if (el.dataset.sig !== html) {
      el.dataset.sig = html;
      el.innerHTML = html;
    }
  }
  const overall = archOverall(model);
  const status = document.querySelector('#arch-world [data-arch-orchestrator] .cco-status');
  if (status) {
    const text = `${overall.label} · ${overall.detail}`;
    if (status.textContent !== text) status.textContent = text;
    status.title = text;
  }
  const chip = document.querySelector('#arch-world [data-arch-orchestrator] .cco-top .state-chip');
  if (chip) {
    const sig = overall.label + '|' + overall.tone;
    if (chip.dataset.overallSig !== sig) {
      chip.dataset.overallSig = sig;
      chip.className = 'state-chip ' + archTone(overall.tone);
      chip.innerHTML = archStateGlyph(execOverallGlyph(overall)) + esc(overall.label);
    }
  }
  // The page-level pill reads the same derivation; without this it kept the
  // pre-snapshot "Connecting…" text until the next full render.
  archSetStatus($('#arch-overall'), overall);
  renderTopStatus();
}

function execPaintCommandCharacters() {
  const poses = archCommandPoses(ARCH_UI.model);
  if (!poses) return;
  for (const role of Object.keys(poses)) {
    const el = document.querySelector('#arch-world [data-command-role="' + role + '"]');
    if (!el) continue;
    const pose = poses[role];
    const title = archCommandPoseTitle(pose);
    if (el.dataset.commandPose !== pose.pose) { el.dataset.commandPose = pose.pose; archSyncLoop(el); }
    if (el.title !== title) el.title = title;
  }
}

let archCaptionTimer = null;
/* One observable event at a time, readable for ~4s; never a replayed backlog. */
function archShowProcessCaption(effects) {
  const el = document.getElementById('arch-process-caption');
  if (!el || !COMMAND_CHARACTERS) return;
  const fx = (effects || []).find((f) => f && f.kind && f.kind !== 'output' && f.kind !== 'snapshot' && f.kind !== 'sync');
  if (!fx) return;
  const text = COMMAND_CHARACTERS.captionFor(fx);
  if (!text) return;
  el.textContent = text;
  el.hidden = false;
  if (archCaptionTimer) clearTimeout(archCaptionTimer);
  archCaptionTimer = setTimeout(() => { el.hidden = true; }, 4200);
}

function execOverallGlyph(overall) {
  if (!overall) return 'idle';
  if (overall.tone === 'coral') return 'failed';
  if (overall.tone === 'mint') return 'completed';
  if (overall.tone === 'amber') return 'waiting';
  if (overall.tone === 'cyan') return 'running';
  if (overall.tone === 'violet') return 'queued';
  return 'idle';
}

// Bounded inline expansions: a few assignments, the latest exchange, or a
// blocker. Long logs and configuration stay in the inspector.
function archExpandHtml(kind, model) {
  const o = model.orchestrator;
  if (kind === 'orch') {
    return `<div class="cco-expand" data-expand-box="orch">
      <div class="cco-expand-grid">
        <div><span class="field-label">Execution stage</span>${archStageRail(o)}</div>
        <div><span class="field-label">Availability &amp; execution</span>${archAvailabilityHtml(o.availability, o.execution)}</div>
      </div>
      <div><span class="field-label">Blockers</span>${archMiniList(o.blockers.slice(0, 3), 'No blocking conditions observed', 'mint')}</div>
    </div>`;
  }
  if (kind === 'hermes') {
    const h = o.coordination.hermes;
    const latest = h.returns[0];
    return `<div class="cco-expand" data-expand-box="hermes">
      <div><span class="field-label">Assignments <span class="coord-count">${h.assignedCount}</span></span>${archCoordAssignments(h)}</div>
      <div><span class="field-label">${esc(h.orderLabel)}</span>${archCoordOrder(h)}</div>
      <div class="cco-expand-note">${latest ? `Latest return · ${esc(latest.text || '')}` : 'No returns recorded in this map.'} Details carry the full lists.</div>
    </div>`;
  }
  const j = o.coordination.jev;
  const planHint = model.planState && model.planState.plan ? 'A generated layout is available for review.' : 'No generated layout is waiting for review.';
  if (kind === 'reviewer') {
    const scope = (o.execution && o.execution.scope) || {};
    const awaiting = Number(scope.awaitingReview) || 0;
    const failed = Number(scope.failed) || 0;
    const completed = Number(scope.completed) || 0;
    return `<div class="cco-expand" data-expand-box="reviewer">
    <div class="cco-expand-grid">
      <div><span class="field-label">Review queue</span><p>${awaiting ? `${awaiting} result${awaiting === 1 ? '' : 's'} awaiting review` : 'Queue clear — nothing awaiting review'}.</p></div>
      <div><span class="field-label">Pipeline</span><p>${completed} completed · ${failed} failed.</p></div>
    </div>
    <div class="cco-expand-note">The Reviewer verifies worker results before they count as done. Failures route through the failures panel, not this queue.</div>
  </div>`;
  }
  return `<div class="cco-expand" data-expand-box="jev">
    <div class="cco-expand-grid">
      <div><span class="field-label">Boundary</span><p>No direct dispatch to agents. Not an approval for every task.</p></div>
      <div><span class="field-label">Scope</span><p>${esc(j.scope || 'probability and scope check only')}.</p></div>
    </div>
    <div class="cco-expand-note">${esc(planHint)}</div>
  </div>`;
}

const ARCH_EXPAND_GEN = { orch: 0, hermes: 0, jev: 0, reviewer: 0 };

// Independent expansion with a height glide (never a panel scale): siblings
// move in flow while connectors redraw each frame, so lines never detach.
// Rapid toggles kill the running glide and start from the current height.
function archToggleExpand(kind) {
  if (!['orch', 'hermes', 'jev', 'reviewer'].includes(kind) || !ARCH_UI.model) return;
  const on = !ARCH_UI.expanded[kind];
  ARCH_UI.expanded[kind] = on;
  archSaveView(ARCH_UI.viewKey);
  archSyncExpandButtons();
  archSyncCollapseAll();
  const root = document.querySelector(`#arch-world [data-expand-root="${kind}"]`);
  if (!root) { renderArchMap(ARCH_UI.model); drawArchEdges(); return; }
  const gen = ++ARCH_EXPAND_GEN[kind];
  try { if (window.gsap) window.gsap.killTweensOf(root.querySelectorAll(`:scope > [data-expand-box="${kind}"]`)); } catch {}
  const g = uiGsap();
  if (on) {
    // Scoped to the direct child: the orch root nests the Hermes/JEV boxes.
    const own = `:scope > [data-expand-box="${kind}"]`;
    let box = root.querySelector(own);
    if (!box) {
      root.insertAdjacentHTML('beforeend', archExpandHtml(kind, ARCH_UI.model));
      box = root.querySelector(own);
    }
    root.classList.add('is-expanded');
    if (g && box) {
      try {
        g.from(box, {
          height: 0, duration: 0.28, ease: 'power2.out', overwrite: 'auto',
          onUpdate: () => drawArchEdges(),
          onComplete: () => { if (gen === ARCH_EXPAND_GEN[kind] && box.isConnected) { box.style.height = ''; drawArchEdges(); } }
        });
      } catch { drawArchEdges(); }
    } else drawArchEdges();
  } else {
    const box = root.querySelector(`:scope > [data-expand-box="${kind}"]`);
    if (g && box) {
      try {
        g.to(box, {
          height: 0, duration: 0.24, ease: 'power2.inOut', overwrite: 'auto',
          onUpdate: () => drawArchEdges(),
          onComplete: () => {
            if (gen !== ARCH_EXPAND_GEN[kind]) return;
            box.remove();
            root.classList.remove('is-expanded');
            drawArchEdges();
          }
        });
      } catch { if (box) box.remove(); root.classList.remove('is-expanded'); drawArchEdges(); }
    } else {
      if (box) box.remove();
      root.classList.remove('is-expanded');
      drawArchEdges();
    }
  }
}

function archCollapseAll() {
  if (!ARCH_UI.model || (!ARCH_UI.expanded.orch && !ARCH_UI.expanded.hermes && !ARCH_UI.expanded.jev)) return;
  ARCH_UI.expanded = { orch: false, hermes: false, jev: false, reviewer: false };
  archSaveView(ARCH_UI.viewKey);
  archSyncExpandButtons();
  archSyncCollapseAll();
  ARCH_EXPAND_GEN.orch += 1;
  ARCH_EXPAND_GEN.hermes += 1;
  ARCH_EXPAND_GEN.jev += 1;
  const gen = { ...ARCH_EXPAND_GEN };
  const boxes = [...document.querySelectorAll('#arch-world .cco-expand')];
  const g = uiGsap();
  const finish = () => {
    if (gen.orch !== ARCH_EXPAND_GEN.orch || gen.hermes !== ARCH_EXPAND_GEN.hermes || gen.jev !== ARCH_EXPAND_GEN.jev) return;
    document.querySelectorAll('#arch-world .cco-expand').forEach((box) => box.remove());
    document.querySelectorAll('#arch-world [data-expand-root]').forEach((root) => root.classList.remove('is-expanded'));
    drawArchEdges();
  };
  if (g && boxes.length) {
    try {
      g.to(boxes, { height: 0, duration: 0.24, ease: 'power2.inOut', overwrite: 'auto', onUpdate: () => drawArchEdges(), onComplete: finish });
    } catch { finish(); }
  } else finish();
}

function archSyncExpandButtons() {
  const names = { orch: 'Orchestrator', hermes: 'Hermes', jev: 'JEV' };
  document.querySelectorAll('#arch-world [data-expand]').forEach((button) => {
    const kind = button.dataset.expand;
    const on = !!ARCH_UI.expanded[kind];
    button.setAttribute('aria-expanded', on ? 'true' : 'false');
    button.setAttribute('aria-label', `${on ? 'Collapse' : 'Expand'} the ${names[kind] || kind} summary`);
    button.textContent = on ? 'Collapse' : 'Expand';
  });
}

function archSyncCollapseAll() {
  const any = ARCH_UI.expanded.orch || ARCH_UI.expanded.hermes || ARCH_UI.expanded.jev;
  document.querySelectorAll('#arch-world [data-collapse-all]').forEach((button) => {
    if (any) button.removeAttribute('hidden');
    else button.setAttribute('hidden', '');
  });
}

function execReturnedCount() {
  const store = execStore();
  if (!EM || !store) return null;
  return execScopedTasks(store).filter((t) => t.state === 'completed').length;
}

function archGateHtml(model) {
  const selected = ARCH_UI.selection.kind === 'gate';
  const gate = S.gate || {};
  const project = model.project;
  const activity = model.activity;
  const total = project
    ? (activity?.totalDispatches != null ? activity.totalDispatches : project.dispatches)
    : S.summary.dispatches;
  const returned = execReturnedCount();
  const store = execStore();
  const review = EXEC.mode === 'live' && LIVE && execIsLiveStore(store) && EXEC.transport !== 'legacy'
    ? LIVE.reviewGate(store, execCurrentScope())
    : null;
  const pending = review ? review.awaitingReview + review.awaitingOrchestrator + review.awaitingHuman : 0;
  const failures = Object.entries(activity?.failures || project?.failures || {}).sort((a, b) => b[1] - a[1]).slice(0, 2);
  const scopeNote = project
    ? 'accept/escalate: all-time log · returned/dispatches: this project'
    : 'all-time gate log · returned: this view';
  return `<button type="button" class="gate-panel ${selected ? 'is-selected' : ''}" data-select-gate aria-pressed="${selected ? 'true' : 'false'}" aria-label="Inspect the review gate, ${gate.accept || 0} accepted of ${gate.runs || 0} recorded runs">
    <span class="gate-mark" aria-hidden="true"><svg viewBox="0 0 16 16"><path d="M8 1.8l5 2v4.1c0 3-2 5.1-5 6.3-3-1.2-5-3.3-5-6.3V3.8l5-2z"/><path d="M5.6 8l1.7 1.7 3.2-3.3"/></svg></span>
    <span class="gate-title"><b>Review gate · gate-push</b><span>${project ? 'dispatch results for this project' : 'recorded gate log'}</span></span>
    <span class="gate-stats">
      <span class="gate-stat mint" title="gate approvals · all-time log"><b>${gate.accept || 0}</b>accept</span>
      <span class="gate-stat amber" title="gate escalations · all-time log"><b>${gate.escalate || 0}</b>escalate</span>
      ${returned != null ? `<span class="gate-stat" id="arch-gate-returned" title="completed runs delivered to the gate · ${project ? 'this project' : 'this view'}"><b>${returned}</b>returned</span>` : ''}
      ${review ? `<span class="gate-stat amber" id="arch-gate-pending" title="tasks in review or awaiting a decision · current snapshot"><b>${pending}</b>pending</span>` : ''}
      <span class="gate-stat" title="${project ? 'dispatches · this project' : 'runs · all-time log'}"><b>${project ? total : gate.runs || 0}</b>${project ? 'dispatches' : 'runs'}</span>
      ${failures.length ? `<span class="gate-stat attention" title="${esc(failures.map(([k, v]) => `${k} ×${v}`).join(' · '))} · needs attention"><b>${failures[0][1]}</b>${esc(failures[0][0])}</span>` : ''}
    </span>
    <span class="gate-note">${esc(scopeNote)} · select for details</span>
  </button>`;
}

function execPaintGate() {
  const returnedEl = $('#arch-gate-returned b');
  const panel = document.querySelector('[data-select-gate]');
  if (!panel) return;
  const store = execStore();
  const canonical = LIVE && execIsLiveStore(store) && EXEC.transport !== 'legacy';
  const count = execReturnedCount();
  if (returnedEl && count != null && returnedEl.textContent !== String(count)) returnedEl.textContent = String(count);
  try { renderNeedsOperator(); } catch (err) { warnNeedsOperator(err); }
  if (!canonical) return;
  const review = LIVE.reviewGate(store, execCurrentScope());
  const pending = review.awaitingReview + review.awaitingOrchestrator + review.awaitingHuman;
  let el = $('#arch-gate-pending b');
  if (!el) {
    const stats = panel.querySelector('.gate-stats');
    if (!stats) return;
    const span = document.createElement('span');
    span.className = 'gate-stat amber';
    span.id = 'arch-gate-pending';
    span.title = 'tasks in review or awaiting a decision · current snapshot';
    span.innerHTML = '<b>0</b>pending';
    const returned = stats.querySelector('#arch-gate-returned');
    if (returned) returned.after(span);
    else stats.prepend(span);
    el = span.querySelector('b');
  }
  if (el && el.textContent !== String(pending)) el.textContent = String(pending);
}

function archEmptyCards(model) {
  const project = model.project;
  const canGenerate = !!(project && model.orchestrator.can.generate);
  return `<div class="agent-empty">
    <b>No lane map on this project yet</b>
    <span>${project ? `Generate an orchestration layout for ${esc(project.name)}, or check it in Projects to enable the deeper Generator.` : 'No configured agents were found in the live scan.'}</span>
    ${canGenerate ? `<button type="button" class="btn primary mini" data-generate-plan="${esc(project.name)}">Generate layout</button>` : ''}
  </div>`;
}

function renderArchMap(model) {
  const world = $('#arch-world');
  if (!world) return;
  panelFxClear();
  const cards = model.cards.map((card, index) => archAgentCard(card, index)).join('');
  // ATOMIC mode condenses the coordination panel to a summary strip (identity,
  // overall state, current task, counts + one expand control); the full panel
  // renders below only on explicit expand. Cards/Characters are untouched.
  const coordHtml = (ARCH_UI.fleetView === 'atomic' || ARCH_UI.fleetView === 'neural')
    ? archAtomicStripHtml(model) + (ARCH_UI.atomicExpanded ? archOrchestratorHtml(model) : '')
    : archOrchestratorHtml(model);
  // The SVG layer sits last in the tab order but behind the panels visually.
  world.innerHTML = `${coordHtml}
    <div class="agent-grid" aria-label="Agent model panels">${cards || archEmptyCards(model)}</div>
    ${archGateHtml(model)}
    ${archEdgesSvg()}`;
  applyArchSelection();
  identityEnsureFor(model);
  archSyncFocus();
  archSyncCharactersAfterRender();
  panelFxSyncAll();
  archApplyActiveFilter();
  execPaintJevLatest();
  atomicAfterRender();
  neuralAfterRender();
  runtreeAfterRender();
}

function archEdgesSvg() {
  return `<svg class="map-edges" id="arch-edges" role="group" aria-label="Orchestration connections">
      <defs>
        <marker id="arch-arrow-dispatch" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="4.5" markerHeight="4.5" orient="auto"><path d="M0 0L8 4L0 8z" fill="rgba(167,139,250,.6)"/></marker>
        <marker id="arch-arrow-result" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="4.5" markerHeight="4.5" orient="auto"><path d="M0 0L8 4L0 8z" fill="rgba(148,166,194,.4)"/></marker>
        <marker id="arch-arrow-cyan" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="4.5" markerHeight="4.5" orient="auto"><path d="M0 0L8 4L0 8z" fill="#45D9FF"/></marker>
        <marker id="arch-arrow-mint" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="4.5" markerHeight="4.5" orient="auto"><path d="M0 0L8 4L0 8z" fill="rgba(66,214,164,.85)"/></marker>
        <marker id="arch-arrow-coral" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="4.5" markerHeight="4.5" orient="auto"><path d="M0 0L8 4L0 8z" fill="rgba(255,113,133,.85)"/></marker>
      </defs>
      <g id="arch-edge-layer"></g>
      <g id="arch-pulse-layer"></g>
      <g id="arch-edge-labels"></g>
    </svg>`;
}

/* ---------- selection + inspector ----------------------------------------------------------- */

function archSelectedCard(model) {
  const selection = ARCH_UI.selection || {};
  if (selection.kind === 'agent') return (model.cards || []).find((card) => card.id === selection.id) || null;
  if (selection.kind === 'connection') return (model.cards || []).find((card) => card.id === selection.agentId) || null;
  return null;
}

// A reset time only answers "when can I use this again", so show the moment and the
// remaining wait. A missing value stays "not exposed" — never a guessed recovery.
function capResetLabel(cap) {
  if (!cap || !cap.resetAt) return null;
  const at = Date.parse(cap.resetAt);
  if (!Number.isFinite(at)) return String(cap.resetAt);
  const clock = new Date(at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const mins = Math.round((at - Date.now()) / 60000);
  if (mins <= 0) return `${clock} (passed)`;
  const wait = mins < 60 ? `${mins}m` : `${Math.floor(mins / 60)}h${mins % 60 ? ' ' + (mins % 60) + 'm' : ''}`;
  return `${clock} (in ${wait})`;
}

function archAgentFields(card) {
  const provider = PROVIDER_LABEL[card.provider] || card.provider || '—';
  const cap = card.capacity || {};
  const credits = cap.credits && cap.credits.remaining != null ? fmt$(cap.credits.remaining) + ' remaining' : '';
  const reset = capResetLabel(cap);
  const fields = [
    ['model', card.model || 'not selected', ''],
    ['lane', card.lane || '—', ''],
    ['provider', provider, ''],
    ['ready', card.ready ? 'yes' : 'no', card.ready ? 'ok' : 'bad'],
    ['dispatch', card.dispatchable ? 'supported' : 'no branch', card.dispatchable ? 'ok' : 'warn'],
    ['capacity', cap.status || 'unknown', cap.status === 'busy' ? 'warn' : ''],
    ['headroom', cap.tokenHeadroom || 'unknown', cap.tokenHeadroom === 'low' || cap.tokenHeadroom === 'exhausted' ? 'warn' : ''],
    ['health', card.health?.score != null ? String(card.health.score) : 'no history', card.health?.score != null && card.health.score < 70 ? 'warn' : '']
  ];
  if (reset) fields.push(['reset', reset, cap.tokenHeadroom === 'low' || cap.tokenHeadroom === 'exhausted' ? 'warn' : '']);
  else if (card.id === 'codex') fields.push(['reset', 'not exposed', '']);
  if (cap.codexPlan && cap.codexPlan.usedPercent != null) fields.push(['used', String(cap.codexPlan.usedPercent) + '%', cap.codexPlan.usedPercent >= 85 ? 'warn' : '']);
  if (card.health?.dispatches != null) fields.push(['dispatches', String(card.health.dispatches), '']);
  if (cap.activeRuns != null) fields.push(['active runs', String(cap.activeRuns), cap.activeRuns ? 'warn' : '']);
  if (credits) fields.push(['credits', credits, '']);
  return fields.map(([label, value, tone]) => `<div class="inspector-field"><span>${esc(label)}</span><b class="${tone}">${esc(value)}</b></div>`).join('');
}

function archInspectorHead(eyebrow, title, subtitle) {
  return `<header class="inspector-head">
    <div><span class="eyebrow">${esc(eyebrow)}</span><h3>${esc(title)}</h3>${subtitle ? `<p>${esc(subtitle)}</p>` : ''}</div>
    <button type="button" class="inspector-close" data-close-drawer aria-label="Close details">×</button>
  </header>`;
}

const PROJECT_FAILED_RESULT = /fail|error|blocked|reject|drop/i;
const PROJECT_RETURNED_RESULT = /escalat|sent back|waiting|hold/i;

// The server aggregates every routing row into activity.agents. Until the
// updated server is running, fall back to the 8-row preview and say so — never
// report "no history" when the preview has rows.
function projectAgentHistory(activity, id) {
  if (!activity) return null;
  if (activity.agents) return activity.agents[id] || null;
  const rows = (activity.dispatches || []).filter((row) => row && row.agent === id);
  if (!rows.length) return null;
  const classes = {};
  let failed = 0;
  let returned = 0;
  for (const row of rows) {
    const result = String(row.result || '');
    if (PROJECT_FAILED_RESULT.test(result)) failed += 1;
    else if (PROJECT_RETURNED_RESULT.test(result)) returned += 1;
    for (const c of row.classes || []) classes[c] = (classes[c] || 0) + 1;
  }
  const last = rows[0];
  return {
    agent: id, dispatches: rows.length, failed, returned, classes,
    lastDate: last.date || null, lastResult: last.result || '', lastNote: last.note || '',
    partial: true
  };
}

function archProjectRecord(card, model) {
  if (!model.project) return '';
  const activity = model.activity;
  if (!activity) return '<details class="inspector-sec" data-sec="agent-record"><summary>Recorded on this project</summary><div class="inspector-sec-body"><p>Project activity has not loaded yet; the recorded counts arrive with the next poll.</p></div></details>';
  const history = projectAgentHistory(activity, card.id);
  if (!history || !history.dispatches) {
    return '<details class="inspector-sec" data-sec="agent-record"><summary>Recorded on this project</summary><div class="inspector-sec-body"><p>No dispatch is recorded for this agent in the project routing log.</p></div></details>';
  }
  const classes = Object.entries(history.classes || {}).sort((a, b) => b[1] - a[1]);
  const untested = history.dispatches < 3;
  const fields = [
    ['dispatches', String(history.dispatches), ''],
    ['failed', String(history.failed || 0), history.failed ? 'bad' : ''],
    ['returned', String(history.returned || 0), history.returned ? 'warn' : ''],
    ['last', history.lastDate || 'not recorded', '']
  ].map(([label, value, tone]) => `<div class="inspector-field"><span>${esc(label)}</span><b class="${tone}">${esc(value)}</b></div>`).join('');
  const classLine = classes.length
    ? `<div class="mono">${classes.map(([key, value]) => `${esc(key)} ×${value}`).join(' · ')}</div>`
    : '<p>No failure class is recorded in this project log.</p>';
  const notes = [];
  if (history.partial) notes.push('Recent rows only; restart agent2mind to serve the full project history.');
  if (untested) notes.push(`Only ${history.dispatches} dispatch record${history.dispatches === 1 ? '' : 's'} here; treat this as untested, not a verdict. The lane rule wants about 3.`);
  const note = notes.length ? `<div class="inspector-note">${notes.join(' ')}</div>` : '';
  return `<details class="inspector-sec" data-sec="agent-record"><summary>Recorded on this project</summary><div class="inspector-sec-body">
    <div class="inspector-fields">${fields}</div>
    ${classLine}${note}
  </div></details>`;
}

function archInspectorAgent(card, model) {
  const planEntry = card.planEntry;
  const project = archProject();
  const capSnap = CAP_PROFILES && CAP_PROFILES.snapshot;
  const capProfile = typeof A2M_CAPABILITY !== 'undefined'
    ? A2M_CAPABILITY.workerFor(capSnap, project, card.id)
    : null;
  const capHtml = typeof A2M_CAPABILITY !== 'undefined'
    ? A2M_CAPABILITY.inspectorHtml(capProfile, esc, {
        version: capSnap ? capSnap.version : undefined,
        needsProject: !project,
        unavailable: !!project && !capSnap
      })
    : '';
  const latest = card.latest
    ? `<div class="inspector-block"><h4>Latest ${card.latest.source === 'project' ? 'project activity' : 'recorded result'}</h4><p>${esc(card.latest.text || 'no note recorded')}</p><div class="mono">${esc(card.latest.date || 'date not recorded')}${card.latest.result ? ' · ' + esc(card.latest.result) : ''}</div></div>`
    : '<div class="inspector-block"><h4>Latest result</h4><p>No result is recorded for this agent yet.</p></div>';
  const planned = planEntry
    ? `<details class="inspector-sec" data-sec="agent-plan"><summary>Controller assignment</summary><div class="inspector-sec-body"><p>${esc(planEntry.model || card.model || 'no model')}${planEntry.effort ? ' · effort ' + esc(planEntry.effort) : ''}</p><div class="mono">${esc(planEntry.reason || 'No planner note recorded.')}</div></div></details>`
    : '';
  const charDisclaimer = archCharViewFor(card.id) === 'character'
    ? '<div class="inspector-note">Original illustration · not an official provider mascot</div>'
    : '';
  return `<div class="inspector-banner ${archTone(card.tone)}"><span class="bd"></span><span><b>${esc(card.stateLabel)}</b>${card.reason ? ' — ' + esc(card.reason) : card.task ? ' — ' + esc(card.task) : ''}</span></div>
    ${card.progress ? `<div class="agent-progress ${card.progress.kind}" role="progressbar" aria-label="${esc(card.progress.label)}" ${card.progress.kind === 'complete' ? 'aria-valuenow="100" aria-valuemin="0" aria-valuemax="100"' : ''}><i></i></div>` : ''}
    <div class="inspector-fields">${archAgentFields(card)}</div>
    <div class="inspector-actions">
      <button type="button" class="btn ghost mini" data-verify="${esc(card.id)}">Verify checks</button>
      <button type="button" class="btn ghost mini" data-open-agent="${esc(card.id)}">Open fleet card</button>
    </div>
    ${latest}
    ${planned}
    ${archProjectRecord(card, model)}
    ${capHtml}
    ${charDisclaimer}
    <div class="inspector-note">Task assignment leaves Hermes (<b>Hermes</b> → <b>${esc(card.id)}</b>); results return through the review gate. The plan model only affects layout generation and never replaces Hermes or JEV.</div>`;
}

function archInspectorDockActions(model) {
  const o = model.orchestrator;
  const project = model.project;
  const modelRow = project
    ? `<div class="coord-plan-row"><label class="coord-plan-model">plan model ${controllerSelect()}</label><span class="coord-control-note">planning only · does not replace Hermes or JEV</span></div>`
    : '';
  return `<div class="inspector-block"><h4>Layout &amp; dispatch</h4>
    ${modelRow}
    <div class="coord-actions">${archOrchestratorActions(o, model.planState, project)}</div>
    <div class="orch-plan-chips">${archPlanChips(model.planState)}</div>
  </div>`;
}

function archInspectorHermes(model) {
  const h = model.orchestrator.coordination.hermes;
  const fields = [
    ['role', h.role, ''],
    ['state', h.stateLabel, archTone(h.tone)],
    ['assignments', String(h.assignedCount), ''],
    ['planned', String(h.plannedCount), h.plannedCount ? 'ok' : ''],
    ['returns', String(h.returns.length), h.returns.length ? 'ok' : ''],
    ['plan model', model.orchestrator.modelLabel, '']
  ].map(([label, value, tone]) => `<div class="inspector-field"><span>${esc(label)}</span><b class="${tone}">${esc(value)}</b></div>`).join('');
  const assignments = h.assignments.length
    ? h.assignments.map((item) => {
        const dot = item.state === 'failed' ? 'bad' : item.state === 'running' ? 'busy' : 'ok';
        return `<button type="button" class="inspector-task-agent" data-select-agent="${esc(item.id)}"><span class="td ${dot}" aria-hidden="true"></span><b>${esc(item.id)}</b><span>${esc(item.lane)} · ${esc(item.model || 'no model')}</span></button>`;
      }).join('')
    : '<div class="inspector-empty">No agent assignments in this map.</div>';
  const order = h.order.length
    ? `<div class="mono">${h.order.map((row, index) => `${index + 1}. ${esc(row.id)} — ${esc(row.stateLabel || '')}`).join(' · ')}</div>`
    : '<p>No plan order is recorded; the saved map order is used.</p>';
  const tasks = h.tasks.length
    ? archTaskChips(h.tasks)
    : '<p>No live task vocabulary in this map.</p>';
  const handoffs = (h.handoffs || []).slice(0, 6).map((handoff) => `<li class="${archTone(handoff.tone)}"><span class="mdot"></span><b>${esc(handoff.objective || handoff.id)}</b><span>${esc(handoff.stateLabel || handoff.status)}</span><em>${esc((handoff.requires || []).join(', ') || 'no open requirement')}</em></li>`).join('');
  const handoffBlock = handoffs
    ? `<div class="inspector-block"><h4>Observed handoffs</h4><ul class="exec-assign">${handoffs}</ul><p class="exec-note">“Sent” is not “received”. An objective stays awaiting acknowledgment until a Hermes acknowledgment record arrives.</p></div>`
    : '<div class="inspector-block"><h4>Observed handoffs</h4><p class="exec-note">No Hermes coordination exchange is recorded in this view. Dashboard plan/apply/deploy activity is not Hermes activity.</p></div>';
  return `<div class="inspector-banner ${archTone(h.tone)}"><span class="bd"></span><span><b>${esc(h.stateLabel)}</b> — ${esc(h.detail)}</span></div>
    <div class="inspector-fields">${fields}</div>
    ${archInspectorDockActions(model)}
    ${handoffBlock}
    <div class="inspector-block"><h4>Assignments</h4><div style="display:flex;flex-direction:column;gap:5px">${assignments}</div></div>
    <details class="inspector-sec" data-sec="hermes-tasks"><summary>Managed task lanes</summary><div class="inspector-sec-body">${tasks}</div></details>
    <details class="inspector-sec" data-sec="hermes-order"><summary>${h.orderSource === 'plan' ? 'Execution order (plan)' : 'Map order (saved lanes)'}</summary><div class="inspector-sec-body">${order}</div></details>
    <details class="inspector-sec" data-sec="hermes-returns"><summary>Returns</summary><div class="inspector-sec-body">${archMiniList(h.returns, 'No returns recorded in this map', 'idle')}</div></details>
    <div class="inspector-note">${esc(h.roleDetail)} ${esc(h.dispatchNote)}</div>`;
}

function archInspectorJev() {
  const store = execStore();
  const ev = EM && store && typeof EM.latestCollabEvent === 'function' ? EM.latestCollabEvent(store.events) : null;
  const coordination = execCoordinationSummary(ARCH_PROJECT || null);
  const j = coordination && coordination.jev;
  const observed = !!(j && j.observed);
  const check = (j && j.check) || null;
  return `<div class="inspector-banner ${observed ? archTone(j.tone) : 'idle'}"><span class="bd"></span><span><b>${esc(observed ? j.stateLabel : 'Not observed')}</b> — ${esc(observed ? (j.detail || 'a real check is recorded') : 'no JEV check is recorded in this view; silence is not approval')}.</span></div>
    <div class="inspector-block"><h4>${observed ? 'Latest check' : 'Latest exchange'}</h4>${jevLatestInner()}</div>
    <div class="inspector-fields">
      <div class="inspector-field"><span>role</span><b>Orchestration Partner</b></div>
      <div class="inspector-field"><span>mode</span><b>on demand</b></div>
      <div class="inspector-field"><span>scope</span><b>probability + scope check</b></div>
      <div class="inspector-field"><span>direct agent dispatch</span><b class="warn">none</b></div>
      <div class="inspector-field"><span>collaboration</span><b>Hermes ↔ JEV</b></div>
      <div class="inspector-field"><span>live activity</span><b>${observed ? 'recorded' : 'not observed'}</b></div>
      ${check ? `<div class="inspector-field"><span>verdict</span><b class="${check.verdict === 'escalate' ? 'warn' : check.verdict === 'accept' ? 'ok' : ''}">${esc(check.verdict || 'unknown')}</b></div>` : ''}
      ${check && check.probability != null ? `<div class="inspector-field"><span>probability</span><b>${esc(String(check.probability))}</b></div>` : ''}
      ${check && check.error ? `<div class="inspector-field"><span>error</span><b class="bad">${esc(check.error)}</b></div>` : ''}
      ${check && check.requestedAt ? `<div class="inspector-field"><span>requested</span><b>${esc(archRecordedTime(check.requestedAt))}</b></div>` : ''}
      ${check && (check.completedAt || check.failedAt) ? `<div class="inspector-field"><span>returned</span><b>${esc(archRecordedTime(check.completedAt || check.failedAt))}</b></div>` : ''}
    </div>
    <details class="inspector-sec" data-sec="jev-role"><summary>What JEV is</summary><div class="inspector-sec-body"><p>JEV is an independent routing check invoked on demand. Its existing decision tool returns a probability and scope verdict; it is not a dispatcher, supervisor or approval for every task.</p></div></details>
    <details class="inspector-sec" data-sec="jev-activity"><summary>Observed activity</summary><div class="inspector-sec-body"><p>${observed ? 'The check above is derived from the recorded coordination events, not from a dashboard guess.' : 'No JEV request is recorded for this scope. The review-gate counts below the map are a separate gate-push record and are not presented as JEV decisions.'}</p></div></details>
    <details class="inspector-sec" data-sec="jev-boundary"><summary>Collaboration boundary</summary><div class="inspector-sec-body"><p>The Hermes–JEV link is bidirectional in the architecture, but it only lights up on a real recorded exchange. No JEV → agent edges exist, because the application does not support direct JEV dispatch.</p></div></details>`;
}

function archInspectorReviewer(model) {
  const o = model && model.orchestrator;
  const review = (o && o.coordination && o.coordination.reviewer) || null;
  const scope = (o && o.execution && o.execution.scope) || {};
  const awaiting = Number(scope.awaitingReview) || 0;
  const failed = Number(scope.failed) || 0;
  const observed = !!(review && review.observed !== false);
  return `<div class="inspector-banner ${observed ? archTone(review.tone) : 'idle'}"><span class="bd"></span><span><b>${esc(review ? review.stateLabel : 'Standing by')}</b> — ${esc(review ? review.detail : 'no results awaiting review')}.</span></div>
    <div class="inspector-block"><h4>Review queue</h4><p>${awaiting ? `${awaiting} result${awaiting === 1 ? '' : 's'} awaiting review` : 'Queue clear — nothing is waiting for verification'}${failed ? ` · ${failed} failed` : ''}.</p></div>
    <div class="inspector-fields">
      <div class="inspector-field"><span>role</span><b>Independent verification</b></div>
      <div class="inspector-field"><span>mode</span><b>on completion</b></div>
      <div class="inspector-field"><span>scope</span><b>result review only</b></div>
      <div class="inspector-field"><span>direct dispatch</span><b class="warn">none</b></div>
      <div class="inspector-field"><span>live activity</span><b>${review && review.hasLiveActivity ? 'recorded' : 'not observed'}</b></div>
    </div>
    <details class="inspector-sec" data-sec="reviewer-activity"><summary>Observed activity</summary><div class="inspector-sec-body"><p>${observed ? 'The queue above is read from the same execution scope as the run line, never guessed.' : 'No review load is recorded in this view; the pose stays at rest rather than implying work.'}</p></div></details>
    <details class="inspector-sec" data-sec="reviewer-boundary"><summary>Review boundary</summary><div class="inspector-sec-body"><p>The Reviewer verifies worker results after they return. It never dispatches, assigns, or approves routing — JEV owns the routing check, Hermes owns coordination.</p></div></details>`;
}

function execTaskListHtml(limit = 10) {
  const store = execStore();
  if (!LIVE || !execIsLiveStore(store) || EXEC.transport === 'legacy' || EXEC.mode !== 'live') return '';
  const tasks = LIVE.scopeTasks(store, execCurrentScope());
  if (!tasks.length) return '<p class="exec-note">No tasks in the current authoritative state.</p>';
  const rank = { running: 0, dispatching: 1, verifying_assignment: 1, queued: 2, waiting: 3, blocking: 3, blocked: 3, verifying: 3, awaiting_review: 4, awaiting_orchestrator: 4, awaiting_human: 4, failed: 5, completed: 6, cancelled: 7, unknown: 8 };
  const sorted = tasks.slice().sort((a, b) => (rank[a.lifecycle] == null ? 9 : rank[a.lifecycle]) - (rank[b.lifecycle] == null ? 9 : rank[b.lifecycle]) || String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  return `<div class="exec-task-list">${sorted.slice(0, limit).map((task) => `<button type="button" class="exec-task-row ${execTaskTone(task)}" data-exec-task="${esc(task.id)}" aria-label="Inspect task ${esc(task.label)} — ${esc(execTaskLabel(task))}">
    <span class="et-dot"></span><b>${esc(task.label || task.id)}</b><span>${esc(task.agent || 'unassigned')}</span><em>${esc(execTaskLabel(task))}${task.attempt > 1 ? ' · attempt ' + task.attempt : ''}</em>
  </button>`).join('')}${tasks.length > limit ? `<span class="exec-note">+${tasks.length - limit} more task(s) in this scope.</span>` : ''}</div>`;
}

// Latest Hermes assessment, derived server-side from recorded events only
// (src/coordination.mjs deriveAssessments). No event, no block.
function archAgeText(ms) {
  if (ms == null || !Number.isFinite(ms)) return 'age unknown';
  if (ms < 60e3) return Math.round(ms / 1000) + 's old';
  if (ms < 3600e3) return Math.round(ms / 60e3) + 'm old';
  return (ms / 3600e3).toFixed(1) + 'h old';
}
function archAssessmentBlock(coordination) {
  const list = coordination && Array.isArray(coordination.assessments) ? coordination.assessments : [];
  if (!list.length) return '';
  const a = list[0];
  const sel = a.selected ? `${a.selected.agent}/${a.selected.model}${a.selected.reasoning ? ' (' + a.selected.reasoning + ')' : ''}` : '—';
  const jev = a.jev ? (a.jev.outcome + (a.jev.probability != null ? ' · p=' + a.jev.probability : '')) : 'not yet';
  const dispatch = a.blocked ? 'blocked' : a.dispatch ? a.dispatch.status : 'not requested';
  const tone = (v) => (v === 'accept' || v === 'policy-reused' || v === 'acknowledged' ? 'good' : v === 'blocked' || v === 'failed' || v === 'unavailable' || v === 'escalate' ? 'bad' : '');
  const fields = [
    ['task', `${a.taskId || '—'} · rev ${a.revision || '—'}`, ''],
    ['selected', sel, ''],
    ['evidence age', a.evidence.length ? archAgeText(a.evidenceAgeMs) : 'none recorded', a.evidence.length ? '' : 'warn'],
    ['JEV', jev, tone(a.jev && a.jev.outcome)],
    ['dispatch', dispatch, tone(dispatch)],
    ['pending', a.pending.length ? a.pending.join(', ') : 'none', a.pending.length ? 'warn' : '']
  ].map(([label, value, t]) => `<div class="inspector-field"><span>${esc(label)}</span><b class="${t}">${esc(value)}</b></div>`).join('');
  const ev = a.evidence.slice(-6).map((e) => `<li class="${e.status === 'matched' ? 'mint' : e.status === 'unavailable' ? 'coral' : 'amber'}"><span class="mdot"></span><b>${esc(e.source)}</b><span>${esc(`${e.model || '—'} → ${e.status}${e.matched ? ' ' + e.matched : ''} · ${e.fetchedAt ? archAgeText(e.ageMs) : 'no fetch'}${e.cached ? ' · cached' : ''}`)}</span></li>`).join('');
  const blocked = a.blocked ? `<p class="bad">${esc(a.blocked.detail || 'blocked')}</p>` : '';
  const report = a.report && a.report.detail ? `<p>${esc(a.report.detail)}</p>` : '';
  return `<div class="inspector-block"><h4>Latest Hermes assessment <span class="cco-scope">${esc(a.project || 'fleet')}</span></h4><div class="inspector-fields">${fields}</div>${ev ? `<ul class="exec-assign">${ev}</ul>` : ''}${blocked}${report}</div>`;
}

function archPlanBlock(coordination) {
  const plan = coordination && coordination.plan;
  if (!plan || !plan.observed) return '';
  const fields = [
    ['plan', `${plan.id || '—'} · revision ${plan.revision == null ? '—' : plan.revision}`, ''],
    ['state', plan.stateLabel || plan.state, archTone(plan.tone)],
    ['tasks', plan.counts ? `${plan.counts.tasks || 0} total · ${plan.counts.running || 0} running · ${plan.counts.accepted || 0} accepted` : '—', ''],
    ['blocking findings', plan.blocking && plan.blocking.length ? String(plan.blocking.length) : 'none', plan.blocking && plan.blocking.length ? 'bad' : 'ok'],
    ['advisory findings', plan.advisory && plan.advisory.length ? String(plan.advisory.length) : 'none', plan.advisory && plan.advisory.length ? 'warn' : ''],
    ['JEV', plan.jev ? `${plan.jev.state || 'unknown'}${plan.jev.required ? ' · required' : ''}${plan.jev.ref ? ' · ' + plan.jev.ref : ''}` : 'not recorded', plan.jev && ['pending', 'escalate', 'unavailable'].includes(plan.jev.state) ? 'warn' : ''],
    ['authorization', plan.authorization ? `${plan.authorization.by || 'orchestrator'} · revision ${plan.authorization.revision}` : 'not authorized', plan.authorization ? 'ok' : 'warn'],
    ['last event', plan.lastAt ? archRecordedTime(plan.lastAt) : 'not recorded', '']
  ].map(([label, value, t]) => `<div class="inspector-field"><span>${esc(label)}</span><b class="${t}">${esc(value)}</b></div>`).join('');
  const blocking = plan.blocking && plan.blocking.length
    ? `<div class="inspector-block"><h4>Blocking findings</h4>${archMiniList(plan.blocking.map((finding) => ({ text: `${finding.code}: ${finding.detail}`, tone: 'coral', detail: finding.taskId || 'plan' })), 'None', 'mint')}</div>`
    : '';
  const tasks = plan.tasks && plan.tasks.length
    ? `<details class="inspector-sec" data-sec="plan-tasks"><summary>Plan tasks (${plan.tasks.length})</summary><div class="inspector-sec-body"><div class="mono">${plan.tasks.slice(0, 12).map((task) => `${esc(task.id)} — ${esc(task.state)}${task.agent ? ' · ' + esc(task.agent) : ''}${task.revision != null ? ' · r' + esc(String(task.revision)) : ''}`).join('<br>')}</div></div></details>`
    : '';
  return `<div class="inspector-block"><h4>Plan revision <span class="cco-scope">${esc(plan.project || 'fleet')}</span></h4>
    <div class="inspector-fields">${fields}</div>
    ${blocking}
    ${tasks}
    <p class="exec-note">A saved plan is not validated, validation is not authorization, and dispatch does not mean execution started. The plan record carries the revision.</p>
  </div>`;
}

function archInspectorOrchestrator(model) {
  const o = model.orchestrator;
  const c = o.coordination;
  const project = model.project;
  const fields = [
    ['plan model', o.modelLabel, ''],
    ['stage', o.stage.label, archTone(o.stage)],
    ['hermes', c.hermes.stateLabel, archTone(c.hermes.tone)],
    ['jev', c.jev.stateLabel, archTone(c.jev.tone)],
    ['assignments', String(c.hermes.assignedCount), ''],
    ['agents', String(o.availability.total), ''],
    ['execution', o.execution ? `${o.execution.scope.active} active · ${o.execution.scope.running} running` : 'not loaded', o.execution && o.execution.scope.failed ? 'bad' : ''],
    ['awaiting decision', o.execution ? String(o.execution.review.pending) : '—', o.execution && o.execution.review.pending ? 'warn' : ''],
    ['last sync', o.execution ? lastSyncText(execLive()) : '—', o.execution && o.execution.freshness && o.execution.freshness.stale ? 'warn' : ''],
    ['project', project ? project.name : 'fleet overview', ''],
    ['checked', project ? (model.projectChecked ? 'yes' : 'no') : '—', project && !model.projectChecked ? 'warn' : '']
  ].map(([label, value, tone]) => `<div class="inspector-field"><span>${esc(label)}</span><b class="${tone}">${esc(value)}</b></div>`).join('');
  const blockers = archMiniList(o.blockers, 'No blocking conditions observed', 'mint');
  const tasks = o.tasks.length
    ? `<details class="inspector-sec" data-sec="orch-tasks"><summary>Task availability</summary><div class="inspector-sec-body"><p>${o.tasks.map((t) => `${esc(t.id)} (${t.available}/${t.total})`).join(' · ')}</p></div></details>`
    : '';
  const staleBanner = o.execution && o.execution.freshness && o.execution.freshness.stale
    ? `<div class="exec-stale" role="status"><span class="exec-stale-dot" aria-hidden="true"></span><span>Showing the last known execution state from ${esc(lastSyncText(execLive()))} — ${esc(o.execution.freshness.reason || 'updates are paused')}.</span></div>`
    : '';
  const reviewList = o.execution && o.execution.review && o.execution.review.items && o.execution.review.items.length
    ? `<div class="inspector-block"><h4>Results awaiting a decision</h4><ul class="exec-assign">${o.execution.review.items.slice(-8).reverse().map((item) => `<li class="amber"><span class="mdot"></span><b>${esc(item.agent || 'unassigned')}</b><span>${esc(item.label || item.taskId)}</span><em>${esc(item.state.replace(/_/g, ' '))}</em></li>`).join('')}</ul></div>`
    : '';
  return `<div class="inspector-banner ${archTone(o.stage)}"><span class="bd"></span><span><b>${esc(o.stage.label)}</b>${o.active ? ' — a real orchestration request is in flight' : ''}</span></div>
    ${staleBanner}
    <div class="inspector-fields">${fields}</div>
    <div class="inspector-block"><h4>Current tasks <span class="cco-scope">${esc(execCurrentScope().project || (EXEC.source === 'orca' ? 'run' : 'fleet'))}</span></h4>${execTaskListHtml()}</div>
    ${c.coordination && c.coordination.observed ? `<div class="inspector-block"><h4>Coordination <span class="cco-scope">${esc(c.coordination.counts ? c.coordination.counts.handoffs + ' handoffs' : 'observed')}</span></h4>${archMiniList((c.coordination.handoffs || []).slice(0, 5).map((handoff) => ({ text: `${handoff.objective || handoff.id} — ${handoff.stateLabel || handoff.status}`, tone: handoff.tone, detail: (handoff.requires || []).join(', ') })), 'No handoffs observed', 'idle')}</div>` : `<div class="inspector-block"><h4>Coordination</h4><p class="exec-note">No coordination exchange is recorded in this view. Hermes and JEV are shown as not observed.</p></div>`}
    ${c.coordination && c.coordination.notifications && c.coordination.notifications.length ? `<div class="inspector-block"><h4>Supervision notifications <span class="cco-scope">${c.coordination.notifications.length}</span></h4>${archMiniList(c.coordination.notifications.slice(0, 6).map((note) => ({ text: note.detail || note.id, tone: note.severity === 'high' ? 'coral' : 'amber', detail: (note.requires || []).join(', ') })), 'No notifications', 'amber')}<p class="exec-note">Recorded by the backend supervisor, not by the browser. Open notifications are durable reports; they do not change the task by themselves.</p></div>` : ''}
    ${archPlanBlock(c.coordination)}
    ${archAssessmentBlock(c.coordination)}
    ${reviewList}
    <div class="inspector-block"><h4>Shared objective</h4><p>${esc(o.objective)}</p></div>
    <div class="inspector-block"><h4>Blockers</h4>${blockers}</div>
    <details class="inspector-sec" data-sec="orch-activity"><summary>Combined activity</summary><div class="inspector-sec-body"><div class="mono">${esc(o.summaryText)}</div><p>${esc(c.summary)}</p></div></details>
    ${tasks}
    <details class="inspector-sec" data-sec="orch-contract"><summary>Coordination contract</summary><div class="inspector-sec-body"><p><b>Hermes</b> arranges task lanes and agent assignments and is the visible dispatch point. <b>JEV</b> is an independent, on-demand Orchestration Partner. Neither replaces the other, and dispatch remains operator-triggered.</p></div></details>`;
}

function archInspectorTask(model) {
  const selection = ARCH_UI.selection;
  const row = (model.taskIndex || []).find((task) => task.id === selection.id);
  if (!row) return '<div class="inspector-empty">That task is not in the current capability matrix.</div>';
  const agents = row.agents.map((agent) => {
    const cap = (S.capabilities?.agents || []).find((a) => a.id === agent.id) || {};
    const dot = !agent.ready ? 'bad' : agent.status === 'busy' ? 'busy' : 'ok';
    const state = !agent.ready ? 'not ready' : !agent.dispatchable ? 'no branch' : agent.status;
    return `<button type="button" class="inspector-task-agent" data-select-agent="${esc(agent.id)}"><span class="td ${dot}" aria-hidden="true"></span><b>${esc(agent.id)}</b><span>${esc(cap.lane || '')} · ${esc(state)}</span></button>`;
  }).join('');
  return `<div class="inspector-banner mint"><span class="bd"></span><span><b>${row.available} available</b> of ${row.total || row.agents.length} agents that list this task. Busy: ${row.busy}.</span></div>
    <div class="inspector-fields">
      <div class="inspector-field"><span>task lane</span><b>${esc(row.id)}</b></div>
      <div class="inspector-field"><span>capable agents</span><b>${row.agents.length}</b></div>
    </div>
    <div class="inspector-block"><h4>Agents for this task</h4><div style="display:flex;flex-direction:column;gap:5px">${agents}</div></div>
    <div class="inspector-note">Task vocabulary comes from the live capabilities matrix; Hermes manages these lanes. A task chip inspects who can take that kind of work and does not dispatch anything.</div>`;
}

function archInspectorConnection(model) {
  const selection = ARCH_UI.selection;
  const card = archSelectedCard(model);
  if (!card) return '<div class="inspector-empty">This connection no longer exists in the selected map.</div>';
  const dispatch = selection.edgeKind === 'dispatch';
  const from = dispatch ? 'Hermes' : card.id;
  const to = dispatch ? card.id : 'Review gate';
  const fields = [
    ['type', dispatch ? 'task assignment' : 'result return', ''],
    ['source', from, ''],
    ['target', to, ''],
    ['target state', card.stateLabel, archTone(card.tone)],
    ['model', card.model || 'not selected', '']
  ].map(([label, value, tone]) => `<div class="inspector-field"><span>${esc(label)}</span><b class="${tone}">${esc(value)}</b></div>`).join('');
  const latest = card.latest
    ? `<div class="inspector-block"><h4>Latest on this branch</h4><p>${esc(card.latest.text)}</p><div class="mono">${esc(card.latest.date || '')}${card.latest.result ? ' · ' + esc(card.latest.result) : ''}</div></div>`
    : '';
  const targetLabel = dispatch ? 'Inspect receiving agent' : 'Inspect agent';
  return `<div class="inspector-conn"><b>${esc(from)}</b><span class="arrow">→</span><b>${esc(to)}</b><span>${dispatch ? 'task assignment' : 'result return'}</span></div>
    <div class="inspector-banner ${archTone(card.tone)}"><span class="bd"></span><span>The receiving panel is <b>${esc(card.stateLabel)}</b>${card.reason ? ' — ' + esc(card.reason) : ''}.</span></div>
    <div class="inspector-fields">${fields}</div>
    ${latest}
    <div class="inspector-actions">
      <button type="button" class="btn ghost mini" data-select-agent="${esc(card.id)}">${esc(targetLabel)}</button>
      <button type="button" class="btn ghost mini" data-inspect="orchestrator">Inspect orchestrator</button>
    </div>
    <div class="inspector-note">Hermes owns the assignment edge; return pulses use the result edge into the review gate. JEV has no direct agent edge. Pulses only run after a real deploy request.</div>`;
}

function archInspectorGate(model) {
  const gate = S.gate || {};
  const project = model.project;
  const activity = model.activity;
  const store = execStore();
  const review = EXEC.mode === 'live' && LIVE && execIsLiveStore(store) && EXEC.transport !== 'legacy'
    ? LIVE.reviewGate(store, execCurrentScope())
    : null;
  const failures = Object.entries(activity?.failures || project?.failures || {}).sort((a, b) => b[1] - a[1]);
  const fields = [
    ['runs', String(gate.runs || 0), ''],
    ['accepted', String(gate.accept || 0), 'ok'],
    ['escalated', String(gate.escalate || 0), gate.escalate ? 'warn' : ''],
    ['tokens', human(gate.tokens || 0), ''],
    ['dispatches', String(project ? (activity?.totalDispatches != null ? activity.totalDispatches : project.dispatches) : S.summary.dispatches), ''],
    ['awaiting review', review ? String(review.awaitingReview) : '—', review && review.awaitingReview ? 'warn' : ''],
    ['awaiting decision', review ? String(review.awaitingOrchestrator + review.awaitingHuman) : '—', review && review.awaitingOrchestrator + review.awaitingHuman ? 'warn' : ''],
    ['accepted results', review ? String(review.accepted) : '—', '']
  ].map(([label, value, tone]) => `<div class="inspector-field"><span>${esc(label)}</span><b class="${tone}">${esc(value)}</b></div>`).join('');
  const reviewRows = review && review.items.length
    ? `<div class="inspector-block"><h4>Current results</h4><ul class="exec-assign">${review.items.slice(-10).reverse().map((item) => `<li class="${item.state === 'awaiting_review' ? 'amber' : 'coral'}"><span class="mdot"></span><b>${esc(item.agent || 'unassigned')}</b><span>${esc(item.label || item.taskId)}</span><em>${esc(item.state.replace(/_/g, ' '))}</em></li>`).join('')}</ul><p class="exec-note">Awaiting review means the result returned; it does not mean it passed verification or was accepted.</p></div>`
    : '';
  const failureList = failures.length
    ? `<div class="inspector-block"><h4>Failure classes</h4><div class="inspector-list">${failures.slice(0, 5).map(([key, value]) => `<li class="amber"><span class="mdot"></span><span class="it">${esc(key)} <b>${value}</b></span></li>`).join('')}</div></div>`
    : '<div class="inspector-block"><h4>Failure classes</h4><p>No failure class is recorded for this scope.</p></div>';
  return `<div class="inspector-banner mint"><span class="bd"></span><span><b>gate-push</b> is the recorded review gate. It is not a live worker.</span></div>
    <div class="inspector-fields">${fields}</div>
    ${reviewRows}
    ${failureList}
    <div class="inspector-note">Historical gate counts and failure classes are read from local routing evidence. Current review rows come from the same task records as the map and task views; neither is simulated progress.</div>`;
}

function archDrawerOpen() {
  return ARCH_UI.drawerOpen;
}

const ARCH_DRAWER_W = 368;
let ARCH_DRAWER_GEN = 0;

// Docked drawer visibility. Opening slides the reserved column in; closing
// slides it out and only then releases the space. Stacked mode keeps its CSS
// sheet animation instead. Either way the map keeps its scale, arrangement and
// anchor: afterwards only a minimal pan keeps the selection accessible.
function archSyncDrawerVisibility() {
  const el = $('#arch-inspector');
  if (!el) return;
  const should = ARCH_UI.drawerOpen;
  const is = el.dataset.open === 'true';
  archSyncDetailsButton();
  const scrim = $('#arch-sheet-scrim');
  if (scrim) scrim.hidden = !(ARCH_UI.mode === 'stacked' && should);
  if (should === is) { el.dataset.open = should ? 'true' : 'false'; return; }
  const gen = ++ARCH_DRAWER_GEN;
  const g = ARCH_UI.mode === 'canvas' ? uiGsap() : null;
  if (should) {
    el.dataset.open = 'true';
    if (g) {
      try {
        g.fromTo(el, { width: el.offsetWidth || 0 }, {
          width: ARCH_DRAWER_W, duration: 0.22, ease: 'power2.out', overwrite: 'auto',
          onComplete: () => {
            if (gen !== ARCH_DRAWER_GEN) return;
            el.style.width = '';
            archEnsureSelectedVisible(true);
          }
        });
      } catch { archEnsureSelectedVisible(false); }
    }
  } else if (g) {
    try {
      g.to(el, {
        width: 0, duration: 0.2, ease: 'power2.inOut', overwrite: 'auto',
        onComplete: () => {
          if (gen !== ARCH_DRAWER_GEN) return;
          el.dataset.open = 'false';
          el.style.width = '';
          archEnsureSelectedVisible(true);
        }
      });
    } catch {
      el.dataset.open = 'false';
      archEnsureSelectedVisible(false);
    }
  } else {
    el.dataset.open = 'false';
    archEnsureSelectedVisible(false);
  }
}

function archOpenDrawer(opener) {
  if (ARCH_UI.drawerOpen) return;
  ARCH_UI.drawerOpen = true;
  ARCH_UI.drawerOpener = opener && opener.isConnected ? opener : null;
  archSyncInspector();
  renderArchInspector();
  if (opener && opener.matches && opener.matches(':focus-visible')) {
    requestAnimationFrame(() => {
      const close = document.querySelector('#arch-inspector [data-close-drawer]');
      if (close) close.focus({ preventScroll: true });
    });
  }
}

function archCloseDrawer(focusOpener = true) {
  if (!ARCH_UI.drawerOpen) return;
  ARCH_UI.drawerOpen = false;
  archSyncInspector();
  renderArchInspector();
  if (focusOpener) {
    const opener = ARCH_UI.drawerOpener;
    const fallback = document.querySelector('[data-arch-inspector-toggle]');
    const target = opener && opener.isConnected ? opener : fallback;
    if (target) target.focus({ preventScroll: true });
  }
  ARCH_UI.drawerOpener = null;
}

// Details: select the component AND reveal the drawer. Plain selection never
// opens the drawer on its own.
function archInspect(kind, id, opener) {
  if (kind === 'agent' && id) selectArchNode({ kind: 'agent', id });
  else if (kind === 'hermes') selectArchNode({ kind: 'hermes', id: 'hermes' });
  else if (kind === 'jev') selectArchNode({ kind: 'jev', id: 'jev' });
  else if (kind === 'reviewer') selectArchNode({ kind: 'reviewer', id: 'reviewer' });
  else selectArchNode({ kind: 'orchestrator', id: 'orchestrator' });
  archOpenDrawer(opener || null);
}

function archSyncDetailsButton() {
  const button = document.querySelector('[data-arch-inspector-toggle]');
  if (!button) return;
  const open = archDrawerOpen();
  button.setAttribute('aria-expanded', open ? 'true' : 'false');
  button.title = open ? 'Hide details drawer (I)' : 'Show details drawer (I)';
}

// Collapsible inspector sections keep their open state across content
// refreshes, so live updates never slam a section the user opened.
function archSetInspectorHtml(el, html) {
  const open = new Set();
  el.querySelectorAll('.inspector-sec[data-sec][open]').forEach((d) => open.add(d.dataset.sec));
  el.innerHTML = html;
  if (open.size) el.querySelectorAll('.inspector-sec[data-sec]').forEach((d) => { if (open.has(d.dataset.sec)) d.open = true; });
}

function renderArchInspector() {
  const el = $('#arch-inspector');
  if (!el) return;
  // Visibility follows the drawer state only; selection merely swaps content.
  archSyncDrawerVisibility();
  const selection = ARCH_UI.selection || {};
  const model = ARCH_UI.model;
  if (!model) {
    archSetInspectorHtml(el, '<div class="inspector-empty">The architecture view is waiting for live state.</div>');
    return;
  }
  if (model.sim) {
    if ((selection.kind === 'agent' && !model.cards.some((c) => c.id === selection.id)) || selection.kind === 'task') {
      ARCH_UI.selection = { kind: 'orchestrator', id: 'orchestrator' };
    }
    archSetInspectorHtml(el, simInspector(ARCH_UI.selection.kind ? ARCH_UI.selection : { kind: 'orchestrator' }));
    return;
  }
  let head = '';
  let body = '';
  if (selection.kind === 'agent') {
    const card = archSelectedCard(model);
    if (!card) { ARCH_UI.selection = { kind: 'orchestrator', id: 'orchestrator' }; return renderArchInspector(); }
    head = archInspectorHead('Agent model', card.id, `${card.lane} · ${PROVIDER_LABEL[card.provider] || card.provider}`);
    body = execInspectorLive(card.id) + archInspectorAgent(card, model);
  } else if (selection.kind === 'task') {
    const row = (model.taskIndex || []).find((task) => task.id === selection.id);
    head = archInspectorHead('Task lane', selection.id || 'task', row ? `${row.available} available · ${row.agents.length} capable agent${row.agents.length === 1 ? '' : 's'}` : 'not in the capability matrix');
    body = archInspectorTask(model);
  } else if (selection.kind === 'hermes') {
    head = archInspectorHead('Agent Coordinator', 'Hermes', 'inside Orchestrator · assignments and returns');
    body = archInspectorHermes(model);
  } else if (selection.kind === 'jev') {
    head = archInspectorHead('Orchestration Partner', 'JEV', 'independent routing check · on demand');
    body = archInspectorJev(model);
  } else if (selection.kind === 'reviewer') {
    head = archInspectorHead('Independent verification', 'Reviewer', 'result review · never dispatches');
    body = archInspectorReviewer(model);
  } else if (selection.kind === 'connection') {
    const card = archSelectedCard(model);
    const dispatch = selection.edgeKind === 'dispatch';
    head = archInspectorHead('Connection', dispatch ? 'Task assignment' : 'Result return', card ? `${dispatch ? 'Hermes → ' + card.id : card.id + ' → review gate'}` : 'not in the selected map');
    body = archInspectorConnection(model);
  } else if (selection.kind === 'gate') {
    head = archInspectorHead('Review gate', 'gate-push', 'recorded review evidence');
    body = archInspectorGate(model);
  } else if (selection.kind === 'exec-task') {
    const store = execStore();
    const task = store ? (store.tasks[selection.id] || store.archived[selection.id]) : null;
    if (!task) {
      ARCH_UI.selection = { kind: 'orchestrator', id: 'orchestrator' };
      return renderArchInspector();
    }
    head = archInspectorHead('Execution task', task.label || task.id, `${execTaskLabel(task)} · attempt ${task.attempt || 1}`);
    body = execInspectorTask(task);
  } else if (selection.kind === 'run-attempt') {
    const rtBody = runtreeInspectorHtml();
    if (!rtBody) {
      ARCH_UI.selection = { kind: 'orchestrator', id: 'orchestrator' };
      return renderArchInspector();
    }
    const rtNode = runtreeSelectedNode();
    head = archInspectorHead('Run attempt', rtNode.title || rtNode.id, `${rtNode.agent || 'unassigned'} · ${rtNode.model || 'no model recorded'} · attempt ${rtNode.attempt}`);
    body = rtBody;
  } else if (selection.kind === 'failures') {
    head = archInspectorHead('Execution', 'Failed tasks', `${EXEC_SOURCES[EXEC.source]} · current snapshot`);
    body = execFailuresInspector();
  } else if (selection.kind === 'orchestrator') {
    head = archInspectorHead('Orchestrator', model.project ? model.orchestrator.title : 'Fleet coordination', 'shared coordination container · Hermes + JEV');
    body = execInspectorContext() + archInspectorOrchestrator(model);
  } else {
    head = archInspectorHead('Inspector', 'Map overview', 'select a panel, task or connection');
    body = `<div class="inspector-empty"><b>Nothing selected</b>Select an agent panel, a task chip or a connection line. Keyboard users can tab to a panel and press Enter.</div>
      <div class="inspector-block"><h4>Reading the map</h4><div class="inspector-list">
        <li class="mint"><span class="mdot"></span><span class="it">Mint / ✓ means a real deploy or verification completed.</span></li>
        <li class="amber"><span class="mdot"></span><span class="it">Amber means waiting; the reason is written on the panel.</span></li>
        <li class="coral"><span class="mdot"></span><span class="it">Coral means failed or unavailable, with a readable reason and Verify action.</span></li>
        <li class="cyan"><span class="mdot"></span><span class="it">Cyan is selection and active connection, never an execution state.</span></li>
        <li class="violet"><span class="mdot"></span><span class="it">Violet marks the shared Orchestrator; Hermes and JEV keep separate identity accents.</span></li>
      </div></div>
      <div class="inspector-block"><h4>Map controls</h4><p>Drag the background to pan, scroll to move, Ctrl+scroll to zoom. Press <b>R</b> for the readable view, <b>0</b> to fit all, <b>C</b> to focus the selection and <b>1</b> to reset. On narrow screens the map becomes a vertical flow.</p></div>`;
  }
  archSetInspectorHtml(el, head + `<div class="inspector-body">${body}</div>`);
}

function applyArchSelection() {
  const root = $('#arch-root');
  const model = ARCH_UI.model;
  if (!root || !model) return;
  const selection = ARCH_UI.selection || { kind: 'orchestrator' };
  const selectedId = selection.kind === 'agent' ? selection.id : selection.kind === 'connection' ? selection.agentId : '';
  const taskIds = selection.kind === 'task'
    ? new Set((S.capabilities?.agents || []).filter((agent) => (agent.tasks || []).includes(selection.id)).map((agent) => agent.id))
    : null;
  const cards = [...root.querySelectorAll('[data-arch-agent]')];
  cards.forEach((el) => {
    const id = el.dataset.archAgent;
    const active = selection.kind === 'agent' && selection.id === id;
    const related = (selection.kind === 'connection' && selection.agentId === id)
      || (taskIds && taskIds.has(id))
      || selection.kind === 'hermes';
    const dim = ((selection.kind === 'agent' || selection.kind === 'connection' || selection.kind === 'task') && !active && !related)
      || selection.kind === 'jev';
    el.classList.toggle('is-selected', active);
    el.classList.toggle('is-related', !!related && !active);
    el.classList.toggle('is-dimmed', !!dim);
    const hit = el.querySelector('.agent-hit');
    if (hit) hit.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
  const orch = root.querySelector('[data-arch-orchestrator]');
  if (orch) orch.classList.toggle('is-selected', selection.kind === 'orchestrator');
  const hermes = root.querySelector('[data-arch-hermes]');
  if (hermes) {
    hermes.classList.toggle('is-selected', selection.kind === 'hermes');
    hermes.classList.toggle('is-path', selection.kind === 'agent'
      || selection.kind === 'task'
      || (selection.kind === 'connection' && selection.edgeKind === 'dispatch'));
  }
  const jev = root.querySelector('[data-arch-jev]');
  if (jev) jev.classList.toggle('is-selected', selection.kind === 'jev');
  const reviewer = root.querySelector('[data-arch-reviewer]');
  if (reviewer) reviewer.classList.toggle('is-selected', selection.kind === 'reviewer');
  const collab = root.querySelector('.collab-link');
  if (collab) collab.classList.toggle('is-selected', selection.kind === 'jev');
  root.querySelectorAll('.coord-inspect').forEach((button) => {
    const kind = button.dataset.inspect || '';
    button.setAttribute('aria-pressed', kind && selection.kind === kind ? 'true' : 'false');
  });
  const gate = root.querySelector('[data-select-gate]');
  if (gate) gate.classList.toggle('is-selected', selection.kind === 'gate');
  root.querySelectorAll('.task-chip').forEach((chip) => {
    const active = selection.kind === 'task' && selection.id === chip.dataset.archTask;
    chip.classList.toggle('on', active);
    chip.setAttribute('aria-pressed', active ? 'true' : 'false');
  });

  root.querySelectorAll('.edge-group').forEach((group) => {
    const kind = group.dataset.edgeKind;
    const id = group.dataset.edgeAgent;
    let active = false;
    let related = false;
    let dim = false;
    if (selection.kind === 'connection') {
      active = selection.edgeKind === kind && selection.agentId === id;
      related = !active && selection.agentId === id;
      dim = !active && !related;
    } else if (selection.kind === 'agent') {
      active = selection.id === id;
      dim = !active;
    } else if (selection.kind === 'task') {
      related = !!taskIds && taskIds.has(id);
      dim = !related;
    } else if (selection.kind === 'hermes') {
      related = kind === 'dispatch';
      dim = kind !== 'dispatch';
    } else if (selection.kind === 'jev') {
      dim = true;
    } else if (selection.kind === 'gate') {
      active = kind === 'result';
      dim = kind !== 'result';
    } else if (selection.kind === 'orchestrator') {
      related = kind === 'dispatch';
    }
    const target = (ARCH_UI.model.cards || []).find((card) => card.id === id);
    group.classList.toggle('is-active', active);
    group.classList.toggle('is-related', related);
    group.classList.toggle('is-dim', dim);
    group.setAttribute('aria-pressed', active ? 'true' : 'false');
    // Edge liveness follows authoritative run evidence in scope, never the
    // fleet-wide capacity guess: otherwise an idle card keeps an animated,
    // emphasized route permanently. Without the run model, keep the card
    // guess rather than dropping the treatment entirely.
    const edgeSummary = EM ? execSummaryFor(id) : null;
    const edgePrimary = edgeSummary ? edgeSummary.primary : null;
    const edgeStale = EXEC.mode === 'live' && (execStoreStale() || EXEC.conn === 'reconnecting' || EXEC.conn === 'disconnected' || EXEC.conn === 'unavailable');
    const live = edgePrimary
      ? (!EXEC_TERMINAL.has(edgePrimary.state) && !edgeStale)
      : (edgeSummary ? false : (!!(target && target.state === 'running' && target.pending) && !edgeStale));
    const completed = !!(target && target.state === 'completed');
    const failed = !!(target && target.state === 'failed');
    group.classList.toggle('is-live', live);
    group.classList.toggle('is-completed', completed);
    group.classList.toggle('is-failed', failed);
    const line = group.querySelector('.edge');
    if (line) {
      let marker = kind === 'dispatch' ? 'arch-arrow-dispatch' : 'arch-arrow-result';
      if (active || related || live) marker = 'arch-arrow-cyan';
      else if (completed) marker = 'arch-arrow-mint';
      else if (failed) marker = 'arch-arrow-coral';
      line.setAttribute('marker-end', `url(#${marker})`);
    }
  });
  if (EM) execEdgeClasses();
}

function selectArchNode(selection) {
  const previous = ARCH_UI.selection || {};
  ARCH_UI.selection = selection || { kind: null, id: null };
  ARCH_UI.selectionExplicit = !!(ARCH_UI.selection.kind);
  applyArchSelection();
  renderArchInspector();
  atomicSyncSelection();
  try { neuralSyncSelection(); } catch {}
  try { runtreeSyncSelection(); } catch {}
  archSyncFocus();
  archSaveView(ARCH_UI.viewKey);
  // Selecting never moves the viewport; closing the drawer returns keyboard
  // focus to the inspected panel instead of stranding it.
  requestAnimationFrame(() => {
    const inspector = $('#arch-inspector');
    if (ARCH_UI.selection.kind) {
      // The bottom sheet takes focus when it opens; the desktop drawer leaves
      // focus where the user put it so selecting never yanks the keyboard.
      if (ARCH_UI.mode === 'stacked' && archDrawerOpen()) {
        const close = inspector && inspector.querySelector('[data-close-drawer]');
        if (close) close.focus({ preventScroll: true });
      }
      return;
    }
    const previousAgent = previous.kind === 'agent' ? previous.id : previous.kind === 'connection' ? previous.agentId : null;
    const hit = previousAgent ? document.querySelector(`[data-arch-agent="${String(previousAgent).replace(/"/g, '')}"] .agent-hit`) : null;
    if (hit) hit.focus({ preventScroll: true });
    else {
      const selector = previous.kind === 'hermes' ? '[data-inspect="hermes"]' : previous.kind === 'jev' ? '[data-inspect="jev"]' : previous.kind === 'reviewer' ? '[data-inspect="reviewer"]' : previous.kind === 'orchestrator' ? '[data-inspect="orchestrator"]' : null;
      const node = selector ? document.querySelector(selector) : null;
      if (node) node.focus({ preventScroll: true });
      else {
        const canvas = $('#arch-canvas');
        if (canvas) canvas.focus({ preventScroll: true });
      }
    }
  });
}

function selectArchConnection(group) {
  if (!group) return;
  const edgeKind = group.dataset.edgeKind === 'result' ? 'result' : 'dispatch';
  const agentId = group.dataset.edgeAgent;
  if (!agentId) return;
  selectArchNode({ kind: 'connection', id: `${edgeKind}:${agentId}`, edge: `${edgeKind}:${agentId}`, edgeKind, agentId });
}

/* ---------- activity timeline -------------------------------------------------------------- */

function archRecordedEvents(model) {
  const rows = [];
  if (model.project) {
    const activity = model.activity;
    if (ARCH_UI.activity.loading && !activity) return { rows, loading: true, error: null };
    if (ARCH_UI.activity.error) return { rows, loading: false, error: ARCH_UI.activity.error };
    if (activity) {
      const git = activity.git || {};
      rows.push({
        title: 'Project snapshot',
        detail: `${git.branch || 'branch'} · ${git.dirty != null ? git.dirty + ' dirty' : 'working tree unknown'} · HEAD ${git.head || '—'} · ${activity.totalDispatches || 0} dispatches`,
        at: activity.generatedAt,
        tone: git.dirty ? 'amber' : 'cyan'
      });
      for (const row of (activity.dispatches || []).slice(0, 14)) {
        rows.push({
          title: `${row.agent} → ${row.result || 'recorded'}`,
          detail: `${row.lane || 'lane'}${row.note ? ' · ' + row.note : ''}`,
          at: row.date,
          tone: AM.resultTone(row.result),
          agent: row.agent
        });
      }
    }
    return { rows, loading: false, error: null };
  }
  const days = S.gate && S.gate.byDay ? Object.entries(S.gate.byDay).sort((a, b) => b[0].localeCompare(a[0])).slice(0, 6) : [];
  for (const [date, day] of days) {
    rows.push({
      title: `Gate · ${day.accept} accepted / ${day.runs} runs`,
      detail: `${day.escalate} escalated${day.tokens ? ' · ' + human(day.tokens) + ' tokens' : ''}`,
      at: date,
      tone: day.escalate ? 'amber' : 'mint'
    });
  }
  rows.push({
    title: 'Fleet snapshot',
    detail: `${S.summary.ready}/${S.summary.agents} agents ready · ${S.summary.dispatches} dispatch records · ${S.summary.projects} projects`,
    at: S.scan.generatedAt,
    tone: 'cyan'
  });
  return { rows: rows.slice(0, 10), loading: false, error: null };
}

function archEventHtml(event, session) {
  const tone = archTone(event.tone || 'idle');
  const when = session ? archTime(event.at) : archRecordedTime(event.at);
  const agentButton = event.agent
    ? `<button type="button" class="event-agent" data-select-agent="${esc(event.agent)}">${esc(event.agent)}</button>`
    : '';
  const title = event.agent && !session
    ? `${agentButton} <span>→ ${esc(String(event.title).split('→').slice(1).join('→').trim() || 'recorded')}</span>`
    : `<b>${esc(event.title)}</b>`;
  return `<li class="event" style="--tone:${archToneVar(tone)}"><span class="event-title">${title}</span><time>${esc(when)}</time><span class="event-detail">${esc(event.detail || '')}</span></li>`;
}

function renderArchActivity() {
  const body = $('#arch-activity-body');
  const meta = $('#arch-activity-meta');
  const live = $('#arch-activity-live');
  if (!body || !S) return;
  const model = ARCH_UI.model;
  if (!model) { body.innerHTML = '<div class="event-empty">Waiting for live state…</div>'; return; }
  if (model.sim) {
    // Simulated history stays in the simulation: no live or recorded rows here.
    const count = EXEC.simStore ? EXEC.simStore.events.filter((e) => e.type !== 'output').length : 0;
    if (meta) meta.textContent = `${count} simulated event${count === 1 ? '' : 's'} · nothing recorded`;
    if (live) { live.className = 'activity-live sim'; live.textContent = 'simulated'; }
    const scrollTop = body.scrollTop;
    body.innerHTML = execTimelineHtml();
    body.scrollTop = scrollTop;
    return;
  }
  const session = archLogSession();
  const recorded = archRecordedEvents(model);
  const recordedCount = recorded.rows.length;
  if (meta) meta.textContent = `${session.length} session event${session.length === 1 ? '' : 's'} · ${recordedCount} recorded`;
  if (live) {
    const fresh = execLiveFreshness();
    if (model.project) {
      live.className = 'activity-live' + (ARCH_UI.activity.error ? '' : ' on');
      live.textContent = ARCH_UI.activity.loading ? 'reading history…' : ARCH_UI.activity.error ? 'history unavailable' : 'history · 12s poll';
      live.title = 'Project history (git, routing log, tooling) polls every 12s. Execution state is separate: ' + (fresh ? fresh.label.toLowerCase() : 'connecting');
    } else {
      live.className = 'activity-live' + (fresh && fresh.stale ? ' warn' : ' on');
      live.textContent = fresh ? fresh.label : 'snapshot';
      live.title = fresh ? fresh.reason : '';
    }
  }
  const sessionHtml = session.length
    ? `<ol class="timeline">${session.map((event) => archEventHtml(event, true)).join('')}</ol>`
    : '<div class="event-empty">No control actions this session. Plan, apply and deploy events appear here as they happen.</div>';
  let recordedHtml = '';
  if (recorded.error) {
    recordedHtml = `<div class="activity-error"><span>Activity unavailable: ${esc(recorded.error)}</span><button type="button" class="link-btn" data-arch-activity-retry>Retry</button></div>`;
  } else if (recorded.loading) {
    recordedHtml = '<div class="event-empty">Reading git, tooling and routing evidence for this project…</div>';
  } else if (recorded.rows.length) {
    recordedHtml = `<ol class="timeline">${recorded.rows.map((event) => archEventHtml(event, false)).join('')}</ol>`;
  } else {
    recordedHtml = '<div class="event-empty">No routing evidence is recorded for this scope yet.</div>';
  }
  const scrollTop = body.scrollTop;
  body.innerHTML = `${execTimelineHtml()}<section class="timeline-group"><h4>This session</h4>${sessionHtml}</section>
    <section class="timeline-group"><h4>${model.project ? 'Recorded project history' : 'Recorded fleet evidence'}</h4>${recordedHtml}</section>`;
  body.scrollTop = scrollTop;
}

function refreshArchActivityView() {
  const model = ARCH_UI.model;
  if (!model || !model.project) return;
  const data = ARCH_UI.activity.data;
  if (ARCH_UI.activity.name !== model.project.name || !data) return;
  model.activity = data;
  const planState = archPlanState(model.project);
  const cards = archCards(model.project, planState);
  model.cards = cards;
  for (const card of cards) {
    const el = document.querySelector(`[data-arch-agent="${esc(card.id)}"]`);
    if (!el) continue;
    const old = el.querySelector('.agent-latest');
    if (old) old.outerHTML = archLatestHtml(card);
  }
  const handoffs = AM.deriveHandoffs({ planState, activity: data, health: S.health, project: model.project });
  model.orchestrator.handoffs = handoffs;
  const handoffsEl = $('#arch-orch-handoffs');
  if (handoffsEl) handoffsEl.innerHTML = archMiniList(handoffs, 'No recorded handoff', 'cyan');
  if (ARCH_UI.selection.kind === 'agent' || ARCH_UI.selection.kind === 'connection') renderArchInspector();
  renderArchConditions(model);
  renderArchHeader(model);
  renderArchActivity();
}

/* ---------- activity polling ---------------------------------------------------------------- */

function archActivityStamp(data) {
  if (!data) return '';
  return JSON.stringify({
    total: data.totalDispatches,
    dispatches: data.dispatches,
    failures: data.failures,
    agents: data.agents,
    git: data.git ? { branch: data.git.branch, head: data.git.head, dirty: data.git.dirty, untracked: data.git.untracked, subject: data.git.subject } : null,
    tooling: data.tooling
  });
}

function stopArchActivity() {
  if (ARCH_TIMER) clearInterval(ARCH_TIMER);
  ARCH_TIMER = null;
}

async function pollArchActivity(name, silent) {
  if (!archVisible() || ARCH_PROJECT !== name || ARCH_UI.paused) return;
  refreshRunTreePlans();
  if (!name || ARCH_UI.activity.name !== name) return;
  const gen = ++ARCH_UI.activity.gen;
  if (!silent) {
    ARCH_UI.activity = { ...ARCH_UI.activity, loading: true, error: null };
    renderArchActivity();
    renderArchHeader(ARCH_UI.model);
  }
  try {
    const r = await fetch('/api/projects/' + encodeURIComponent(name) + '/activity');
    const data = await r.json();
    if (!r.ok) throw new Error(data.error || 'HTTP ' + r.status);
    if (gen !== ARCH_UI.activity.gen || ARCH_PROJECT !== name) return;
    const previous = ARCH_UI.activity;
    const stamp = archActivityStamp(data);
    const changed = stamp !== previous.stamp || previous.loading || !!previous.error;
    ARCH_UI.activity = { ...previous, name, data, at: Date.now(), loading: false, error: null, stamp };
    if (changed) {
      refreshArchActivityView();
    } else if (ARCH_UI.model) {
      renderArchHeader(ARCH_UI.model);
    }
  } catch (e) {
    if (gen !== ARCH_UI.activity.gen) return;
    ARCH_UI.activity = { ...ARCH_UI.activity, loading: false, error: String(e.message || e) };
    if (ARCH_UI.model) renderArchHeader(ARCH_UI.model);
    renderArchActivity();
  }
}

function startArchActivity(force) {
  const name = ARCH_PROJECT;
  if (!archVisible() || (!name && !runtreeActive()) || ARCH_UI.paused || EXEC.mode === 'sim') { stopArchActivity(); return; }
  if (!force && ARCH_TIMER && ARCH_UI.activity.name === name) return;
  stopArchActivity();
  if (ARCH_UI.activity.name !== name) {
    ARCH_UI.activity = { name, data: null, at: 0, loading: true, error: null, gen: ARCH_UI.activity.gen + 1 };
  }
  pollArchActivity(name, false);
  ARCH_TIMER = setInterval(() => pollArchActivity(name, true), 12000);
}

/* ---------- execution layer: live runs + simulation ----------------------------------------- */

// Observer only. Live state has two selectable sources, each with its own store:
//   dispatch — agent-dispatch worktree status files (/api/runs)
//   orca     — Orca orchestration, read-only (/api/runs?source=orca)
// Simulation is a scripted, client-only store. public/exec-model.js rejects
// cross-source events, so simulated data never reaches a live store. Nothing
// here starts, routes or cancels a real run, and no animation gates state:
// events are applied first and motion is a side effect.
const EM = (typeof window !== 'undefined' && window.EXEC_MODEL) || null;
const LIVE = (typeof window !== 'undefined' && window.LIVE_STATE) || null;
const MOTION = (typeof window !== 'undefined' && window.ARCH_MOTION) || null;
const AID = (typeof window !== 'undefined' && window.AGENT_IDENTITY) || null;
const ACHAR = (typeof window !== 'undefined' && window.AGENT_CHARACTER) || null;
const CART = (typeof window !== 'undefined' && window.CHARACTER_ART) || null;
const COMMAND_CHARACTERS = (typeof window !== 'undefined' && window.COMMAND_CHARACTERS) || null;
let CHAR_PREFS = null;
let CHAR_CTRL = null;
let CHAR_UNAVAILABLE = false;
let CHAR_WARNED = false;

function archCharArt() {
  return (typeof window !== 'undefined' && window.CHARACTER_ART) || CART || null;
}

function archCharLib() {
  return (typeof window !== 'undefined' && window.AGENT_CHARACTER) || ACHAR || null;
}

function archFallbackCharToCards(err) {
  CHAR_UNAVAILABLE = true;
  if (!CHAR_WARNED && typeof console !== 'undefined' && typeof console.warn === 'function') {
    CHAR_WARNED = true;
    console.warn('Character view unavailable; falling back to card view.', err || '');
  }
  if (typeof document === 'undefined') return;
  document.querySelectorAll('#arch-world [data-arch-agent]').forEach((el) => {
    el.dataset.view = 'card';
    const stage = el.querySelector('.char-stage');
    if (stage) stage.hidden = true;
  });
  document.querySelectorAll('[data-char-toggle], [data-char-all]').forEach((input) => {
    input.checked = false;
    input.indeterminate = false;
    input.disabled = true;
    input.title = 'Character view unavailable';
    const label = input.closest('label');
    if (label) label.title = 'Character view unavailable';
  });
  document.querySelectorAll('[data-arch-char-toggle]').forEach((btn) => {
    btn.setAttribute('aria-pressed', 'false');
    btn.disabled = true;
    btn.dataset.tip = 'Character view unavailable';
  });
}

function archCharPrefs() {
  if (CHAR_UNAVAILABLE) return null;
  const lib = archCharLib();
  if (!CHAR_PREFS && lib && typeof lib.createPrefs === 'function') {
    try {
      CHAR_PREFS = lib.createPrefs();
    } catch (err) {
      archFallbackCharToCards(err);
      return null;
    }
  }
  return CHAR_PREFS;
}

function archCharController() {
  if (CHAR_UNAVAILABLE) return null;
  const lib = archCharLib();
  if (!CHAR_CTRL && lib && typeof lib.createController === 'function') {
    try {
      CHAR_CTRL = lib.createController({
        root: $('#arch-root'),
        prefs: archCharPrefs(),
        onResume: (el) => archApplyCharacter(el, null, null, { replay: true })
      });
    } catch (err) {
      archFallbackCharToCards(err);
      return null;
    }
  }
  return CHAR_CTRL;
}

function archCharViewFor(agentId) {
  if (CHAR_UNAVAILABLE) return 'card';
  const prefs = archCharPrefs();
  return prefs ? prefs.viewFor(agentId) : 'card';
}

function archEnsureCharSheet() {
  if (typeof document === 'undefined' || CHAR_UNAVAILABLE) return false;
  const art = archCharArt();
  const lib = archCharLib();
  if (!art || typeof art.sheet !== 'function' || !lib) {
    archFallbackCharToCards(new Error('character-art.js or agent-character.js unavailable'));
    return false;
  }
  if (document.getElementById('char-sprite-sheet')) return true;
  try {
    const raw = art.sheet();
    if (!raw || typeof raw !== 'string') throw new Error('empty character sprite sheet');
    const wrap = document.createElement('div');
    wrap.innerHTML = raw;
    const svg = wrap.firstElementChild;
    if (!svg || !document.body) throw new Error('invalid character sprite sheet element');
    document.body.appendChild(svg);
    return true;
  } catch (err) {
    archFallbackCharToCards(err);
    return false;
  }
}

function archPoseInput(card, status, primaryTask) {
  const primary = primaryTask || (status && status.primary) || null;
  const known = !(status && status.unknown);
  const freshnessLabel = (status && status.fresh && status.fresh.label) || (status && status.unknown ? 'State unknown' : '');
  const activeCount = status ? (status.activeCount || 0) : 0;
  let state = '';
  if (primary && !EXEC_TERMINAL.has(primary.state)) {
    state = primary.lifecycle || primary.state || '';
  } else if (card && card.state === 'running' && status && status.activity === 'working') {
    state = 'running';
  }
  const lastTask = (status && status.historyTask) || (primary && EXEC_TERMINAL.has(primary.state) ? primary : null);
  const lastResult = lastTask ? (lastTask.lifecycle || lastTask.state || null) : (card && card.state === 'failed' ? 'failed' : null);
  const taskText = (primary && (primary.label || primary.reason)) || (card && card.task) || '';
  const outputLine = primary ? execLastLine(primary.output) : '';
  return {
    state,
    known,
    freshnessLabel,
    lastResult,
    activeCount,
    category: primary ? (primary.category || null) : null,
    lane: (card && card.lane) || '',
    agentId: (card && card.id) || '',
    taskText,
    outputLine,
    attemptId: primary ? (primary.attemptId || `${primary.id}#${primary.attempt || 1}`) : null,
    verification: primary ? (primary.verification || null) : null,
    tool: primary ? (primary.tool || null) : null,
    reason: (primary && primary.reason) || (card && card.reason) || '',
    stateLabel: status && status.chip ? status.chip.label : (card && card.stateLabel) || ''
  };
}

function archApplyCharacter(el, status, primaryTask, opts) {
  if (!el || !ACHAR) return;
  const id = el.dataset && el.dataset.archAgent;
  if (!id) return;
  const card = (ARCH_UI.model && ARCH_UI.model.cards || []).find((c) => c.id === id)
    || { id, state: el.dataset.agentState || 'idle', stateLabel: 'Idle', tone: 'idle' };
  const resolvedStatus = status || panelExecStatus(card, EM ? execSummaryFor(id) : null);
  const pose = ACHAR.poseFor(archPoseInput(card, resolvedStatus, primaryTask));
  const badge = archCharBadgeInfo(card);
  el.dataset.charProvider = card.provider || '';
  const badgeEl = el.querySelector ? el.querySelector('.char-badge') : null;
  const badgeSig = `${badge.glyph || ''}|${badge.text}|${badge.neutral ? '1' : '0'}`;
  if (badgeEl && badgeEl.dataset.sig !== badgeSig) {
    badgeEl.dataset.sig = badgeSig;
    badgeEl.dataset.charNeutral = badge.neutral ? 'true' : 'false';
    badgeEl.title = badge.text;
    badgeEl.innerHTML = archCharBadgeInner(badge);
  }
  const modelEl = el.querySelector ? el.querySelector('.agent-model') : null;
  if (modelEl && modelEl.dataset.modelText !== badge.text) {
    modelEl.dataset.modelText = badge.text;
    modelEl.dataset.modelConfigured = card.model ? 'true' : 'false';
    modelEl.title = badge.text;
    modelEl.innerHTML = `<b>model</b>${esc(badge.text)}`;
  }
  const ctrl = archCharController();
  if (ctrl) ctrl.applyPose(el, pose, { replay: !!(opts && opts.replay) });
}

function archDisplayedWorkerIds() {
  if (typeof document !== 'undefined') {
    const domIds = [...document.querySelectorAll('#arch-world [data-arch-agent]')].map((el) => el.dataset.archAgent).filter(Boolean);
    if (domIds.length) return domIds;
  }
  return ((ARCH_UI.model && ARCH_UI.model.cards) || []).map((c) => c.id).filter(Boolean);
}

function archSyncGlobalCharControl() {
  if (typeof document === 'undefined') return;
  const prefs = archCharPrefs();
  const gState = prefs ? prefs.globalState(archDisplayedWorkerIds()) : 'none';
  const pressed = gState === 'all' ? 'true' : gState === 'mixed' ? 'mixed' : 'false';
  const input = document.querySelector('[data-char-all]');
  if (input) {
    input.checked = gState === 'all';
    input.indeterminate = gState === 'mixed';
    input.setAttribute('aria-checked', pressed);
  }
  // Toolbar Characters toggle: same global state, honest pressed value.
  const btn = document.querySelector('[data-arch-char-toggle]');
  if (btn) btn.setAttribute('aria-pressed', pressed);
}

function archSyncCharactersAfterRender() {
  if (typeof document === 'undefined') return;
  try {
    if (!archEnsureCharSheet()) return;
    const ctrl = archCharController();
    const prefs = archCharPrefs();
    if (!ctrl || !prefs) {
      archFallbackCharToCards(new Error('character controller unavailable'));
      return;
    }
    document.querySelectorAll('#arch-world [data-arch-agent]').forEach((el) => {
      const id = el.dataset.archAgent;
      const view = prefs.viewFor(id);
      if (view === 'character') ctrl.setView(el, 'character', { animate: false });
      archApplyCharacter(el, null, null, { replay: true });
    });
    archSyncGlobalCharControl();
  } catch (err) {
    archFallbackCharToCards(err);
  }
}
/* ---------- ATOMIC view: orbital fleet ------------------------------------------- */
/* Third fleet-panel view alongside Cards and Characters. The controller owns
 * only the orbital canvas; selection opens the existing inspector in an
 * overlay so the map never shifts. Cards/Characters rendering is untouched. */
let ATOMIC_CTRL = null;

function atomicMod() {
  return (typeof window !== 'undefined' && window.ATOMIC_VIEW) || null;
}

function atomicActive() {
  return ARCH_UI.fleetView === 'atomic' && !!atomicMod();
}

function atomicAgents() {
  const cards = (ARCH_UI.model && ARCH_UI.model.cards) || [];
  return cards.map((card) => {
    let summary = null;
    try { summary = execSummaryFor(card.id); } catch {}
    const primary = summary ? summary.primary : null;
    const active = !!(summary && summary.active && summary.active.length);
    const state = primary ? primary.state : (card.state || 'idle');
    const tone = primary ? execTaskTone(primary) : (card.tone || 'idle');
    return {
      id: card.id,
      label: card.id,
      provider: card.provider || '',
      tone,
      state,
      active,
      working: state === 'running' || state === 'assigned',
      pending: state === 'assigned' && !active,
      // B2: the alert set rides the existing agent-data hook, so Atomic and
      // Neural bake the ring in on sync as well as via paintNoticeRings.
      alert: NOTICE_ALERTS.has(card.id)
    };
  });
}

function atomicOrch() {
  const orch = ARCH_UI.model && ARCH_UI.model.orchestrator;
  const stage = (orch && orch.stage) || {};
  return {
    title: (orch && orch.title) || 'Orchestrator',
    stage: stage.label || 'idle',
    tone: 'idle',
    active: !!(orch && orch.active)
  };
}

function atomicStale() {
  if (EXEC.mode === 'sim') return false;
  if (EXEC.conn === 'disconnected' || EXEC.conn === 'unavailable') return true;
  try { return execStoreStale(); } catch { return false; }
}

/* Fleet status → active agent → task details: the most relevant active task
 * across the fleet cards. Terminal tasks are never "current". */
function atomicCurrentTask(model) {
  const cards = (model && model.cards) || [];
  for (const card of cards) {
    let task = null;
    try { task = execTaskFor(card.id); } catch {}
    if (task && !EXEC_TERMINAL.has(task.state)) return { agent: card.id, task };
  }
  return null;
}

function archAtomicStripInner(model) {
  const orch = model.orchestrator;
  const overall = archOverall(model);
  const cur = atomicCurrentTask(model);
  const expanded = !!ARCH_UI.atomicExpanded;
  const taskHtml = cur
    ? `<button type="button" class="strip-task-link" data-arch-task-link="${esc(cur.task.id)}" data-task-agent="${esc(cur.agent)}" title="Open task ${esc(cur.task.id)} details"><b>${esc(cur.agent)}</b> · ${esc(String(cur.task.label || cur.task.id))} <span class="state-chip ${archTone(execTaskTone(cur.task))}">${esc(String(cur.task.state))}</span></button>`
    : `<span class="strip-task-idle">No active tasks</span>`;
  return `<button type="button" class="strip-nucleus" data-inspect="orchestrator" aria-label="Orchestrator ${esc(orch.title || 'Orchestrator')} — open details">
      <span class="strip-nucleus-id">${esc(orch.title || 'Orchestrator')}</span>
      <span class="state-chip ${archTone(overall.tone)}">${esc(overall.label)}</span>
    </button>
    <span class="strip-task" aria-live="polite">${taskHtml}</span>
    <span class="strip-counts">${execRunLine()}</span>
    <button type="button" class="strip-expand" data-atomic-expand aria-expanded="${expanded ? 'true' : 'false'}" title="${expanded ? 'Back to the summary strip' : 'Reveal the full coordination panel'}">${expanded ? 'Summary' : 'Expand'}</button>`;
}

function archAtomicStripHtml(model) {
  const orch = model.orchestrator;
  return `<section class="orchestrator-strip" data-arch-orchestrator data-activity="${orch.active ? 'working' : 'idle'}" aria-label="Fleet coordination summary — ${esc(orch.title || 'Orchestrator')}">${archAtomicStripInner(model)}</section>`;
}

// Repaint the strip in place on live ticks: identity, state, current task
// and counts follow the same stores as the task views. The map never moves.
function atomicSyncStrip() {
  const strip = document.querySelector('#arch-world .orchestrator-strip');
  if (!strip || !ARCH_UI.model) return;
  const inner = archAtomicStripInner(ARCH_UI.model);
  if (strip.dataset.sig !== inner) {
    strip.dataset.sig = inner;
    strip.innerHTML = inner;
  }
}

function atomicSelect(kind, id, extra) {
  if (kind === 'idle-group') {
    const ids = (extra && extra.ids) || [];
    if (ids.length) selectArchNode({ kind: 'agent', id: ids[0] });
    archOpenDrawer();
    return;
  }
  if (kind === 'role') {
    selectArchNode({ kind: id, id });
  } else if (kind === 'agent') {
    selectArchNode({ kind: 'agent', id });
  } else {
    selectArchNode({ kind: 'orchestrator', id: 'orchestrator' });
  }
  archOpenDrawer();
}

function atomicSyncSelection() {
  if (!ATOMIC_CTRL) return;
  const sel = ARCH_UI.selection || {};
  const id = sel.kind === 'agent' ? sel.id
    : (sel.kind === 'hermes' || sel.kind === 'jev' || sel.kind === 'reviewer') ? sel.kind
    : null;
  try { ATOMIC_CTRL.setSelected(id); } catch {}
}

function setFleetView(view) {
  const next = view === 'runtree' ? 'runtree' : view === 'neural' ? 'neural' : view === 'atomic' ? 'atomic' : view === 'characters' ? 'characters' : 'cards';
  ARCH_UI.fleetView = next;
  if (next === 'atomic') ARCH_UI.atomicExpanded = false; // condensed strip on entry
  try { localStorage.setItem('a2m-fleet-view', next); } catch {}
  // Cards / Characters switch every worker panel through the existing prefs;
  // Atomic / Neural keep the panel state underneath and show their canvas.
  if (next !== 'atomic' && next !== 'neural') {
    const prefs = archCharPrefs();
    const ctrl = archCharController();
    const target = next === 'characters' ? 'character' : 'card';
    if (prefs) prefs.setAll(target);
    if (ctrl) {
      document.querySelectorAll('#arch-world [data-arch-agent]').forEach((panel) => {
        try { ctrl.setView(panel, target, { animate: false }); } catch {}
      });
    }
    archSyncGlobalCharControl();
  }
  if (ARCH_UI.model) renderArchMap(ARCH_UI.model);
  else { atomicAfterRender(); neuralAfterRender(); }
  refreshRunTreePlans();
  if (!ARCH_PROJECT) startArchActivity();
  // Entering ATOMIC frames the entire fleet once; later refreshes preserve pan/zoom.
  if (next === 'atomic') {
    requestAnimationFrame(() => { if (ARCH_UI.fleetView === 'atomic') fitAtomicView(false); });
  }
}

function atomicAfterRender() {
  const world = document.querySelector('#arch-world');
  const root = document.querySelector('#arch-root');
  const mod = atomicMod();
  document.querySelectorAll('[data-arch-view]').forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.dataset.archView === ARCH_UI.fleetView));
  });
  // Camera Fit follows the view: it frames the fleet in ATOMIC/NEURAL mode.
  document.querySelectorAll('[data-arch-fit]').forEach((btn) => {
    const label = btn.querySelector('span');
    const atomic = ARCH_UI.fleetView === 'atomic' || ARCH_UI.fleetView === 'neural';
    if (label) label.textContent = atomic ? 'Fit fleet' : 'Fit all';
    btn.dataset.tip = atomic
      ? 'Fit fleet — frame every orbit, node and label (0)'
      : 'Fit all — shrink the whole graph into view (0)';
  });
  const speed = document.querySelector('#arch-atomic-speed');
  if (speed) speed.value = String(ARCH_UI.atomicSpeed);
  if (root) root.classList.toggle('atomic-view', ARCH_UI.fleetView === 'atomic');
  if (!world) return;
  world.dataset.fleetView = ARCH_UI.fleetView;
  if (ARCH_UI.fleetView !== 'atomic' || !mod) {
    if (ATOMIC_CTRL) { try { ATOMIC_CTRL.destroy(); } catch {} ATOMIC_CTRL = null; }
    const old = world.querySelector('#arch-atomic');
    if (old) old.remove();
    return;
  }
  let mount = world.querySelector('#arch-atomic');
  if (!mount) {
    mount = document.createElement('div');
    mount.id = 'arch-atomic';
    mount.setAttribute('aria-label', 'Atomic fleet view');
    world.appendChild(mount);
  }
  if (ATOMIC_CTRL && !(ATOMIC_CTRL.state && ATOMIC_CTRL.state.root && ATOMIC_CTRL.state.root.isConnected)) {
    try { ATOMIC_CTRL.destroy(); } catch {}
    ATOMIC_CTRL = null;
  }
  if (!ATOMIC_CTRL) {
    try {
      ATOMIC_CTRL = mod.createController({
        getAgents: atomicAgents,
        getOrch: atomicOrch,
        onSelect: atomicSelect,
        getSpeed: () => ARCH_UI.atomicSpeed || 1,
        isStale: atomicStale,
        motionAllowed: () => ARCH_UI.motion && !(document.body && document.body.classList.contains('motion-off'))
      });
      ATOMIC_CTRL.mount(mount);
    } catch (err) {
      if (typeof console !== 'undefined') console.warn('Atomic view unavailable.', err);
      ARCH_UI.fleetView = 'cards';
      world.dataset.fleetView = 'cards';
      return;
    }
  }
  try {
    ATOMIC_CTRL.sync();
    atomicSyncSelection();
  } catch (err) {
    if (typeof console !== 'undefined') console.warn('Atomic sync failed.', err);
  }
}

function atomicAfterPaint(effects) {
  if (!atomicActive() || !ATOMIC_CTRL) { atomicSyncStrip(); return; }
  try {
    atomicSyncStrip();
    ATOMIC_CTRL.sync();
    if (effects && effects.length) ATOMIC_CTRL.ingest(effects);
  } catch {}
}

/* Neural Task Network: living force-directed graph fed by the same effects.
 * Agents are discovered from the existing fleet cards (never hardcoded);
 * unknown token/duration values are left to the telemetry panel as
 * "unavailable" rather than invented. */
let NEURAL_CTRL = null;

function neuralMod() {
  return (typeof window !== 'undefined' && window.NEURAL_VIEW) || null;
}

function neuralActive() {
  return ARCH_UI.fleetView === 'neural' && !!neuralMod();
}

function neuralAgents() {
  const base = atomicAgents();
  const cards = (ARCH_UI.model && ARCH_UI.model.cards) || [];
  return base.map((a) => {
    const card = cards.find((c) => c.id === a.id) || {};
    return { ...a, model: card.model || card.pinnedModel || '', provider: card.provider || a.provider || '' };
  });
}

function neuralTasks() {
  const store = execStore();
  if (!store || !store.tasks) return [];
  return (store.order || []).slice(-40).map((id) => {
    const t = store.tasks[id];
    return { id: t.id, label: t.label || t.id, agent: t.agent || '', state: t.state || 'queued', from: t.handoffFrom || '', to: '' };
  });
}

function neuralDemoGen() {
  // Labeled demonstration traffic only; never used for live state.
  const agents = (neuralAgents() || []).map((a) => a.id).filter(Boolean);
  if (!agents.length) return null;
  const pick = agents[Math.floor(Math.random() * agents.length)];
  const tid = 'demo-' + (1 + Math.floor(Math.random() * 3));
  const kinds = [
    { kind: 'task.assigned', agent: pick, taskId: tid, label: 'Demo task ' + tid },
    { kind: 'handoff', fromAgent: pick, agent: agents[(agents.indexOf(pick) + 1) % agents.length], taskId: tid, label: 'Demo handoff ' + tid },
    { kind: 'task.completed', agent: pick, to: 'reviewer', taskId: tid, label: 'Demo result ' + tid }
  ];
  return kinds[Math.floor(Math.random() * kinds.length)];
}

function neuralAfterRender() {
  const world = document.querySelector('#arch-world');
  const root = document.querySelector('#arch-root');
  const mod = neuralMod();
  if (root) root.classList.toggle('neural-view', ARCH_UI.fleetView === 'neural');
  if (!world) return;
  world.dataset.fleetView = ARCH_UI.fleetView;
  if (ARCH_UI.fleetView !== 'neural' || !mod) {
    if (NEURAL_CTRL) { try { NEURAL_CTRL.destroy(); } catch {} NEURAL_CTRL = null; }
    const old = world.querySelector('#arch-neural');
    if (old) old.remove();
    // Atomic mount is owned by atomicAfterRender; keep both idempotent.
    try { atomicAfterRender(); } catch {}
    return;
  }
  // Atomic mount is a no-op unless its view is active, so calling it keeps
  // teardown of the other canvas idempotent.
  try { atomicAfterRender(); } catch {}
  let mount = world.querySelector('#arch-neural');
  if (!mount) {
    mount = document.createElement('div');
    mount.id = 'arch-neural';
    mount.setAttribute('aria-label', 'Neural task network view');
    world.appendChild(mount);
  }
  if (NEURAL_CTRL && !(NEURAL_CTRL.state && NEURAL_CTRL.state.root && NEURAL_CTRL.state.root.isConnected)) {
    try { NEURAL_CTRL.destroy(); } catch {}
    NEURAL_CTRL = null;
  }
  if (!NEURAL_CTRL) {
    try {
      try {
        const saved = localStorage.getItem('a2m-neural-speed');
        if (saved) ARCH_UI.neuralSpeed = Number(saved) || 0.75;
      } catch {}
      NEURAL_CTRL = mod.createController({
        getAgents: neuralAgents,
        getTasks: neuralTasks,
        getOrch: atomicOrch,
        onSelect: atomicSelect,
        getSpeed: () => ARCH_UI.neuralSpeed || 0.75,
        isStale: atomicStale,
        motionAllowed: () => ARCH_UI.motion && !(document.body && document.body.classList.contains('motion-off')),
        demoGen: neuralDemoGen
      });
      NEURAL_CTRL.mount(mount);
    } catch (err) {
      if (typeof console !== 'undefined') console.warn('Neural view unavailable.', err);
      ARCH_UI.fleetView = 'cards';
      world.dataset.fleetView = 'cards';
      return;
    }
  }
  try {
    NEURAL_CTRL.sync();
    atomicSyncSelection();
    if (NEURAL_CTRL.state) NEURAL_CTRL.state.speed = ARCH_UI.neuralSpeed || 0.75;
  } catch (err) {
    if (typeof console !== 'undefined') console.warn('Neural sync failed.', err);
  }
}

function neuralAfterPaint(effects) {
  if (!neuralActive() || !NEURAL_CTRL) return;
  try {
    NEURAL_CTRL.sync();
    if (effects && effects.length) NEURAL_CTRL.ingest(effects);
  } catch {}
}

function neuralSyncSelection() {
  if (!NEURAL_CTRL) return;
  const sel = ARCH_UI.selection || {};
  const id = sel.kind === 'agent' ? sel.id
    : (sel.kind === 'hermes' || sel.kind === 'jev' || sel.kind === 'reviewer') ? sel.kind
    : sel.kind === 'orchestrator' ? 'orchestrator' : null;
  try { NEURAL_CTRL.setSelected(id); } catch {}
}

/* Run Tree: read-only attempt tree over the recorded run model.
 * Live tasks, coordination and gates come from the execution store. Recorded
 * plans refresh on the Architecture activity timer. Selection
 * rides ARCH_UI.selection ({kind:'run-attempt'}); collapsed branches ride
 * ARCH_UI.runtree.collapsed. Both are re-applied on every refresh. Cards
 * open the existing inspector; Hermes owns dispatch, so there are no
 * actions here. */
let RUNTREE_CTRL = null;
const RUNTREE = { tree: null, error: '', plans: [], plansLoading: false };

function runtreeMod() {
  return (typeof window !== 'undefined' && window.RUN_TREE_VIEW) || null;
}

function runtreeModelMod() {
  return (typeof window !== 'undefined' && window.RUN_TREE_MODEL) || null;
}

function runtreeActive() {
  return ARCH_UI.fleetView === 'runtree' && !!runtreeMod();
}

async function refreshRunTreePlans() {
  const mod = runtreeModelMod();
  if (!mod || !runtreeActive() || !archVisible() || ARCH_UI.paused || EXEC.mode !== 'live' || RUNTREE.plansLoading) return;
  RUNTREE.plansLoading = true;
  let plans = [];
  try {
    const r = await fetch('/api/plans', { signal: AbortSignal.timeout(8000) });
    if (r.ok) plans = mod.runtreePlansFor(await r.json());
  } catch {
    // Other recorded evidence remains usable when the plans endpoint is unavailable.
  } finally {
    RUNTREE.plansLoading = false;
  }
  if (JSON.stringify(plans) === JSON.stringify(RUNTREE.plans)) return;
  RUNTREE.plans = plans;
  if (archVisible() && !ARCH_UI.paused && EXEC.mode === 'live') runtreeAfterPaint();
}

// Pure: covered by test/run-tree-view.test.mjs via standalone eval.
// Resolves the selected project's applied orchestrator profile from the
// saved fleet.json policy plus the loaded role profiles. Null keeps the
// honest "not recorded" fallback.
function runtreeResolveOrchestrator(project, roleProfiles) {
  try {
    const policy = (project && project.fleet && project.fleet.policy) || null;
    const named = (policy && typeof policy.orchestrator === 'string' && policy.orchestrator) || '';
    const entry = (roleProfiles && roleProfiles.orchestrator) || null;
    const profiles = (entry && entry.profiles) || null;
    if (!profiles) return null;
    const name = named || entry.default || 'default';
    const prof = profiles[name] || null;
    if (!prof || typeof prof !== 'object' || typeof prof.agent !== 'string' || !prof.agent) return null;
    return { agent: prof.agent, model: (typeof prof.model === 'string' && prof.model) || null };
  } catch { return null; }
}

// Single-owner Run Tree clicks. The mount in public/run-tree-view.js owns
// every click inside #arch-runtree (like Atomic and Neural own theirs) and
// stops the event; this document pass only covers stray Run Tree markup
// outside the mount, so one native activation can never toggle twice.
function runtreeDocumentClick(target) {
  if (!target || !target.closest) return false;
  try {
    if (target.closest('#arch-runtree')) return false;
  } catch { return false; }
  const rtToggle = target.closest('[data-rt-toggle]');
  if (rtToggle && rtToggle.dataset) { runtreeToggle(rtToggle.dataset.rtToggle); return true; }
  const rtToggleAll = target.closest('[data-rt-toggle-all]');
  if (rtToggleAll) {
    if (RUNTREE_CTRL) { try { RUNTREE_CTRL.toggleAll(); } catch {} }
    return true;
  }
  const rtGoto = target.closest('[data-rt-goto]');
  if (rtGoto && rtGoto.dataset) {
    if (RUNTREE_CTRL) { try { RUNTREE_CTRL.goto(rtGoto.dataset.rtGoto); } catch {} }
    return true;
  }
  const rtNode = target.closest('[data-rt-node]');
  if (rtNode && rtNode.dataset) {
    const tree = RUNTREE.tree;
    const node = tree && (tree.nodes || []).find((n) => n && n.id === rtNode.dataset.rtNode);
    if (node) { runtreeSelectNode(node, rtNode); return true; }
  }
  return false;
}

function runtreeBuild() {
  const mod = runtreeModelMod();
  if (!mod) {
    RUNTREE.tree = null;
    RUNTREE.error = 'public/run-tree-model.js did not load.';
    return null;
  }
  const store = execStore();
  const scope = execCurrentScope();
  let tasks = [];
  try { tasks = (typeof LIVE !== 'undefined' && LIVE && store) ? LIVE.scopeTasks(store, scope) : []; } catch { tasks = []; }
  let coordination = null;
  try { coordination = execCoordinationSummary(ARCH_PROJECT || null); } catch { coordination = null; }
  if (scope.project && coordination?.plan?.project && coordination.plan.project !== scope.project) {
    coordination = { ...coordination, plan: null };
  }
  let gates = [];
  try {
    const review = (typeof LIVE !== 'undefined' && LIVE && store) ? LIVE.reviewGate(store, scope) : null;
    gates = (review && review.gates) || [];
  } catch { gates = []; }
  let orchestrator = null;
  try { orchestrator = runtreeResolveOrchestrator(archProject(), S && S.roleProfiles); } catch { orchestrator = null; }
  try {
    const plans = scope.scopeKind === 'simulation' ? [] : mod.runtreePlansFor(RUNTREE.plans, scope.project);
    const tree = mod.buildRunTree({ tasks, coordination, gates, plans, orchestrator }, { now: Date.now() });
    RUNTREE.tree = tree;
    RUNTREE.error = '';
    return tree;
  } catch (err) {
    RUNTREE.tree = null;
    RUNTREE.error = String((err && err.message) || err);
    return null;
  }
}

function runtreeSelectedNode() {
  const sel = ARCH_UI.selection || {};
  if (sel.kind !== 'run-attempt' || !RUNTREE.tree) return null;
  return ((RUNTREE.tree.nodes || []).find((n) => n && n.id === sel.id)) || null;
}

function runtreeSelectNode(node, opener) {
  if (!node) return;
  selectArchNode({ kind: 'run-attempt', id: node.id });
  archOpenDrawer(opener || null);
}

function runtreeToggle(taskId) {
  if (!taskId) return;
  if (!ARCH_UI.runtree) ARCH_UI.runtree = { collapsed: {} };
  const collapsed = ARCH_UI.runtree.collapsed || (ARCH_UI.runtree.collapsed = {});
  if (collapsed[taskId]) delete collapsed[taskId];
  else collapsed[taskId] = true;
  archSaveView(ARCH_UI.viewKey);
  if (RUNTREE_CTRL) { try { RUNTREE_CTRL.update(); } catch {} }
}

function runtreeGetCollapsed() {
  return (ARCH_UI.runtree && ARCH_UI.runtree.collapsed) || {};
}

function runtreeGetSelected() {
  const sel = ARCH_UI.selection || {};
  return sel.kind === 'run-attempt' ? sel.id : null;
}

function runtreeAfterRender() {
  const world = document.querySelector('#arch-world');
  const root = document.querySelector('#arch-root');
  const mod = runtreeMod();
  if (root) root.classList.toggle('runtree-view', ARCH_UI.fleetView === 'runtree');
  if (!world) return;
  if (ARCH_UI.fleetView === 'runtree') world.dataset.fleetView = 'runtree';
  if (ARCH_UI.fleetView !== 'runtree' || !mod) {
    if (RUNTREE_CTRL) { try { RUNTREE_CTRL.destroy(); } catch {} RUNTREE_CTRL = null; }
    const old = world.querySelector('#arch-runtree');
    if (old) old.remove();
    return;
  }
  const tree = runtreeBuild();
  // A selected attempt that left the recorded tree falls back to the
  // orchestrator instead of pointing at a stale card.
  if (ARCH_UI.selection && ARCH_UI.selection.kind === 'run-attempt' && !runtreeSelectedNode()) {
    ARCH_UI.selection = { kind: 'orchestrator', id: 'orchestrator' };
  }
  let mount = world.querySelector('#arch-runtree');
  if (!mount) {
    mount = document.createElement('div');
    mount.id = 'arch-runtree';
    mount.setAttribute('aria-label', 'Run Tree view');
    world.appendChild(mount);
  }
  // The Architecture repaint above replaced #arch-world, so a mount from a
  // previous render is detached. Re-point the live controller at the fresh
  // mount instead of destroying it: the previous painted tree survives, so
  // the update below still diffs snapshot N-1 against snapshot N and the
  // settle fold can fire. Destroying here lost the diff on every render —
  // the controller always compared the new tree against itself.
  if (RUNTREE_CTRL && !(RUNTREE_CTRL.state && RUNTREE_CTRL.state.root && RUNTREE_CTRL.state.root.isConnected)) {
    try {
      if (typeof RUNTREE_CTRL.remount === 'function') RUNTREE_CTRL.remount(mount);
      else throw new Error('no remount');
    } catch {
      try { RUNTREE_CTRL.destroy(); } catch {}
      RUNTREE_CTRL = null;
    }
  }
  if (!RUNTREE_CTRL) {
    try {
      RUNTREE_CTRL = mod.createController({
        getTree: () => RUNTREE.tree,
        onSelect: (node, opener) => runtreeSelectNode(node, opener),
        getSelected: runtreeGetSelected,
        getCollapsed: runtreeGetCollapsed,
        onToggle: (taskId) => runtreeToggle(taskId)
      });
      // mount() already paints the current tree: first paint never settles,
      // and a second update(tree) here would diff the tree against itself.
      RUNTREE_CTRL.mount(mount);
    } catch (err) {
      if (typeof console !== 'undefined') console.warn('Run Tree view unavailable.', err);
      ARCH_UI.fleetView = 'cards';
      world.dataset.fleetView = 'cards';
      return;
    }
    try {
      runtreeSyncSelection();
    } catch (err) {
      if (typeof console !== 'undefined') console.warn('Run Tree sync failed.', err);
    }
  } else {
    try {
      RUNTREE_CTRL.update(tree);
      runtreeSyncSelection();
    } catch (err) {
      if (typeof console !== 'undefined') console.warn('Run Tree sync failed.', err);
    }
  }
  if (!tree && RUNTREE.error) {
    try {
      mount.innerHTML = `<section class="rt" data-rt-root aria-label="Run Tree"><div class="rt-empty"><b>Run Tree unavailable</b><span>${esc(RUNTREE.error)}</span></div></section>`;
    } catch {}
  }
}

function runtreeAfterPaint() {
  if (!runtreeActive() || !RUNTREE_CTRL) return;
  try {
    const tree = runtreeBuild();
    RUNTREE_CTRL.update(tree);
    runtreeSyncSelection();
    if (ARCH_UI.selection && ARCH_UI.selection.kind === 'run-attempt') execRerenderInspector();
  } catch {}
}

function runtreeSyncSelection() {
  if (!RUNTREE_CTRL) return;
  try { RUNTREE_CTRL.setSelected(); } catch {}
  // Repaints replace the buttons, so a saved drawer opener detaches. While
  // the selection is still a live run attempt, re-point the opener at its
  // current card so drawer close returns focus to that card.
  try {
    const sel = ARCH_UI.selection || {};
    if (sel.kind === 'run-attempt' && sel.id && ARCH_UI.drawerOpener && !ARCH_UI.drawerOpener.isConnected) {
      const fresh = [...document.querySelectorAll('[data-rt-node]')]
        .find((el) => el.getAttribute('data-rt-node') === sel.id);
      if (fresh) ARCH_UI.drawerOpener = fresh;
    }
  } catch {}
}

function runtreeInspectorHtml() {
  const mod = runtreeMod();
  const node = runtreeSelectedNode();
  if (!mod || !node) return null;
  return mod.attemptInspector(node, RUNTREE.tree);
}

const EXEC_SOURCES = { dispatch: 'agent-dispatch', orca: 'Orca runs' };
const EXEC = {
  mode: 'live', // 'live' | 'sim' — only the operator switches it, never a failure
  source: 'dispatch',
  lives: LIVE ? { dispatch: LIVE.createStore('live'), orca: LIVE.createStore('live') } : EM ? { dispatch: EM.createStore('live'), orca: EM.createStore('live') } : {},
  conn: 'connecting', // connecting | connected | unavailable | disconnected
  context: null,
  dispatcher: null,
  orca: null,
  orcaRun: '',
  orcaMemo: {},
  orcaDispatch: {},
  orcaCursor: {},
  liveAt: 0,
  error: '',
  primed: false,
  timer: null,
  timerAt: 0,
  transport: '', // stream | polling | legacy
  stream: null,
  streamKey: '',
  streamRetries: 0,
  resyncFails: 0,
  reconcileFails: 0,
  pollFails: 0,
  resyncing: false,
  staleAfter: 30000,
  lastHeartbeatAt: 0,
  coordinationDirty: false,
  newOutput: 0,
  contentBusy: false,
  streamRetryTimer: null,
  freshTimer: null,
  paintedStale: false,
  resyncing: false,
  inflight: false,
  offsets: {},
  logEpoch: {},
  sawRunning: new Set(),
  sim: null,
  simStore: null,
  clock: null,
  speed: 1,
  scenario: 'standard',
  raf: null,
  last: 0,
  manual: 0,
  filter: '',
  queue: [],
  queueRaf: null,
  lastFx: {},
  timelineAt: 0
};
try {
  const saved = localStorage.getItem('a2m-exec-source');
  if (EXEC_SOURCES[saved]) EXEC.source = saved;
} catch {}
const EXEC_CARD_STATE = { queued: 'queued', assigned: 'queued', running: 'running', waiting: 'waiting', cancelling: 'waiting', completed: 'completed', failed: 'failed', cancelled: 'idle' };
const EXEC_TERMINAL = new Set(['completed', 'failed', 'cancelled']);
const EXEC_PULSE_CAP = 12;

function execLive() {
  return EXEC.lives[EXEC.source] || null;
}

function execStore() {
  return EXEC.mode === 'sim' ? EXEC.simStore : execLive();
}

function execScopeProject() {
  if (EXEC.mode !== 'live') return null;
  // Orca tasks belong to the selected run, not to the project map that was
  // open when the source was switched.
  if (EXEC.source === 'orca') return null;
  return ARCH_PROJECT || null;
}

// Canonical task vocabulary for live records, with the existing EXEC_MODEL
// labels as the fallback for the legacy endpoint and the simulator.
function execTaskLabel(task) {
  if (!task) return 'Unknown';
  if (LIVE && task.lifecycle && task.source === 'live') return LIVE.stageLabel(task);
  return (EM && EM.LABELS[task.state]) || task.state || 'Unknown';
}

function execTaskTone(task) {
  if (!task) return 'idle';
  if (LIVE && task.lifecycle && task.source === 'live') return LIVE.stageTone(task);
  return (EM && EM.TONES[task.state]) || 'idle';
}

function execTaskGlyphState(task) {
  const lifecycle = task && task.lifecycle;
  if (lifecycle === 'completed') return 'completed';
  if (lifecycle === 'failed' || lifecycle === 'cancelled') return 'failed';
  if (lifecycle === 'running') return 'running';
  if (lifecycle === 'queued' || lifecycle === 'verifying_assignment') return 'queued';
  if (lifecycle && lifecycle !== 'unknown') return 'waiting';
  const state = task && task.state;
  if (state === 'completed') return 'completed';
  if (state === 'failed') return 'failed';
  if (state === 'running') return 'running';
  if (state === 'queued' || state === 'assigned') return 'queued';
  if (state === 'waiting' || state === 'cancelling') return 'waiting';
  return 'idle';
}

function execStoreStale() {
  const fresh = execLiveFreshness();
  return !!(fresh && fresh.stale);
}

function execCurrentScope() {
  if (EXEC.mode === 'sim') return { project: null, scopeKind: 'simulation' };
  return { project: EXEC.source === 'orca' ? null : (ARCH_PROJECT || null), scopeKind: EXEC.source === 'orca' ? 'run' : 'project' };
}

function execLiveExecutionSummary() {
  if (EXEC.mode !== 'live' || EXEC.transport === 'legacy' || !LIVE) return null;
  const store = execLive();
  if (!execIsLiveStore(store)) return null;
  const scope = execCurrentScope();
  const summary = LIVE.orchestratorSummary(store, scope);
  return { ...summary, freshness: execLiveFreshness() };
}

function execCoordinationSummary(project) {
  if (EXEC.mode !== 'live' || !LIVE) return null;
  const store = execLive();
  if (!execIsLiveStore(store)) return null;
  return LIVE.coordinationFor(store, { project: EXEC.source === 'orca' ? null : (project || null) });
}


// The panel follows the summary's primary task: the most relevant ACTIVE run
// (running first), never a stale completed preview while work continues.
function execSummaryFor(agentId) {
  const store = execStore();
  if (!EM || !store || !agentId) return null;
  if (LIVE && execIsLiveStore(store) && EXEC.transport !== 'legacy' && typeof LIVE.agentSummary === 'function') return LIVE.agentSummary(store, agentId, execScopeProject());
  if (typeof EM.agentRunSummary === 'function') return EM.agentRunSummary(store, agentId, execScopeProject());
  const task = EM.taskForAgent(store, agentId, execScopeProject());
  if (!task) return null;
  return { tasks: [task], active: EXEC_TERMINAL.has(task.state) ? [] : [task], latest: task, primary: task, counts: { active: 0, waiting: 0 } };
}

function execTaskFor(agentId) {
  const summary = execSummaryFor(agentId);
  return summary ? summary.primary : null;
}

// Identity accents for communication effects. The live computed token is the
// source of truth (it follows the theme); the mirror only covers panels that
// are not in the DOM.
const IDENTITY_FALLBACK = {
  dark: { hermes: '#B69AFF', jev: '#48DDC5', orchestrator: '#79AFFF', worker: '#7FA8E8' },
  light: { hermes: '#7040BE', jev: '#087F72', orchestrator: '#345FC5', worker: '#4A6FA5' }
};
function cssVarOf(el, name) {
  try {
    const value = el && getComputedStyle(el).getPropertyValue(name);
    return value ? value.trim() : '';
  } catch {
    return '';
  }
}
function identityFallback(kind) {
  const theme = (document.documentElement.dataset.theme === 'light') ? 'light' : 'dark';
  return (IDENTITY_FALLBACK[theme] && IDENTITY_FALLBACK[theme][kind]) || IDENTITY_FALLBACK[theme].worker;
}
function workerAccent(agentId) {
  const safe = String(agentId || '').replace(/"/g, '');
  const panel = safe ? document.querySelector(`#arch-world [data-arch-agent="${safe}"]`) : null;
  return cssVarOf(panel, '--identity-accent') || identityFallback('worker');
}
function coordAccent(kind) {
  const panel = document.querySelector(kind === 'jev' ? '#arch-world [data-arch-jev]' : '#arch-world [data-arch-hermes]');
  return cssVarOf(panel, '--identity-accent') || identityFallback(kind === 'jev' ? 'jev' : 'hermes');
}
function orchAccent() {
  return cssVarOf(document.documentElement, '--orchestrator') || identityFallback('orchestrator');
}

// Panel status derivation. The header follows authoritative current-run data:
// active work in the displayed scope always wins over the availability guess
// from the scan, which previously produced "Idle" headers above "Working"
// strips. Availability only appears as a secondary note when the agent cannot
// take work; history is always labeled "Last result"; unreachable backends
// read "State unknown" instead of asserting idleness.
const AVAILABILITY_WORTH_SHOWING = new Set(['missing', 'unready']);
function panelExecStatus(card, summary) {
  const live = EXEC.mode === 'live';
  const conn = live ? EXEC.conn : 'connected';
  const fresh = live ? execLiveFreshness() : null;
  const stale = !!(live && (execStoreStale() || EXEC.conn === 'reconnecting' || EXEC.conn === 'disconnected' || EXEC.conn === 'unavailable'));
  const primary = summary ? summary.primary : null;
  const activeCount = summary ? summary.active.length : 0;
  const terminal = !primary || EXEC_TERMINAL.has(primary.state);
  const lifecycle = primary && primary.lifecycle;
  const unknownLifecycle = !!primary && lifecycle === 'unknown';
  const unknown = live && (stale ? !!(primary ? !terminal : true) : unknownLifecycle);
  const capacityRunning = card.state === 'running';
  let chip;
  let activity;
  let execState;
  if (unknown) {
    chip = { state: 'unknown', label: 'State unknown', tone: 'idle' };
    activity = 'unknown';
    execState = 'unknown';
  } else if (primary && !terminal) {
    const fallback = { label: (EM && EM.LABELS[primary.state]) };
    chip = { state: execTaskGlyphState(primary), label: execTaskLabel(primary) || fallback.label, tone: execTaskTone(primary) };
    activity = MOTION ? MOTION.activityForTask(primary.state, conn) : (primary.state === 'running' ? 'working' : primary.state);
    if (primary.lifecycle === 'dispatching' || primary.lifecycle === 'verifying_assignment' || primary.lifecycle === 'queued') activity = 'queued';
    if (primary.lifecycle && ['waiting', 'blocked', 'verifying', 'awaiting_review', 'awaiting_orchestrator', 'awaiting_human', 'cancelling'].includes(primary.lifecycle)) activity = 'waiting';
    execState = primary.state;
  } else if (live && summary) {
    // No active task: a scan/capacity guess of "running" is not execution
    // evidence and must not keep the panel in a working state. The strip
    // below carries the labelled last result.
    const idle = card.state === 'running'
      ? { state: 'idle', label: 'Idle', tone: 'idle' }
      : { state: card.state, label: card.stateLabel, tone: card.tone };
    chip = idle;
    activity = card.state === 'failed' ? 'failed' : card.state === 'unready' ? 'idle' : 'idle';
    execState = primary ? primary.state : '';
  } else {
    chip = { state: card.state, label: card.stateLabel, tone: card.tone };
    activity = capacityRunning ? 'working' : (card.state || 'idle');
    execState = primary ? primary.state : '';
  }
  const availability = (unknown || (primary && !terminal)) && AVAILABILITY_WORTH_SHOWING.has(card.state)
    ? card.stateLabel
    : null;
  let historyTask = null;
  if (summary && activeCount === 0) {
    historyTask = summary.latest && EXEC_TERMINAL.has(summary.latest.state)
      ? summary.latest
      : summary.tasks.filter((t) => EXEC_TERMINAL.has(t.state)).pop() || null;
  } else if (summary && summary.latest && summary.latest !== primary && EXEC_TERMINAL.has(summary.latest.state)) {
    historyTask = summary.latest;
  }
  return { chip, availability, activity, execState, activeCount, historyTask, unknown, primary, stale, fresh };
}

// Live authority over the capacity guess: the model task line and the
// indeterminate bar describe fleet-wide process evidence, while the header
// follows the project-scoped run summary. Fresh live data with no active
// work in scope supersedes the guess so the whole card reads idle in scope.
function execCapacitySuperseded(card, summary, status) {
  const liveActive = !!(summary && summary.primary && !EXEC_TERMINAL.has(summary.primary.state));
  const liveFresh = EXEC.mode === 'live' && !!summary && !status.stale && !status.unknown;
  return liveFresh && !liveActive && !!card.capacityGuess;
}

function execIdleLine(card) {
  return ARCH_PROJECT
    ? (card.laneSeen ? 'Ready · observed in this project' : 'Ready · project lane')
    : 'Ready · awaiting dispatch';
}

// Shared identity pass: every displayed panel gets its stable, theme-aware
// accent from the registry — no per-agent CSS or rendering branches. The
// roster seeds allocation so assignments never depend on which map is open.
function identityEnsureFor(model) {
  if (!AID) return;
  try {
    const ids = new Set();
    for (const agent of (S && S.scan && S.scan.agents) || []) {
      if (agent && agent.id) ids.add(agent.id);
    }
    const cards = (model && model.cards) || [];
    for (const card of cards) {
      if (card && card.id) ids.add(card.id);
    }
    const displayed = cards.map((card) => card.id).filter(Boolean);
    AID.registry().ensure([...ids], displayed);
    AID.applyToDocument();
  } catch {}
}

// Dispatch runs belong to a project; Orca tasks belong to the selected Run.
function execScopedTasks(store) {
  if (!store) return [];
  return store.order.map((id) => store.tasks[id])
    .filter((task) => EXEC.mode === 'sim' || !ARCH_PROJECT || !task.project || task.project === ARCH_PROJECT);
}

function execLastLine(text) {
  const lines = String(text || '').split('\n').map((l) => l.trim()).filter(Boolean);
  return lines.length ? short(lines[lines.length - 1], 120) : '';
}

function execToolGlyph() {
  return '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M7.6 1.6a2.6 2.6 0 0 0-3 3.4L1.7 7.9a1 1 0 0 0 1.4 1.4L6 6.4a2.6 2.6 0 0 0 3.4-3L8 4.8 6.9 4.6 6.7 3.5z" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round"/></svg>';
}

function execPauseGlyph() {
  return '<svg class="exec-glyph" viewBox="0 0 12 12" aria-hidden="true"><path d="M4 2.5v7M8 2.5v7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
}

function execWhen(task) {
  if (!EM || typeof EM.timeAgo !== 'function' || !task) return '';
  return EM.timeAgo(task.endedAt || task.startedAt || null);
}

function execStripInner(summary) {
  const task = summary && summary.primary;
  if (!task) return '';
  const live = EXEC.mode === 'live';
  const where = live && task.project && !ARCH_PROJECT ? `${task.project} · ${task.label}` : task.label;
  const unknown = live && (execStoreStale() || EXEC.conn === 'disconnected' || EXEC.conn === 'unavailable' || EXEC.conn === 'reconnecting') && !EXEC_TERMINAL.has(task.state);
  const history = !unknown && summary.active.length === 0;
  const tool = task.tool
    ? `<span class="exec-tool" title="${live ? 'phase reported by the dispatcher log' : 'simulated tool operation'}">${execToolGlyph()}${esc(task.tool.label)}</span>`
    : '';
  const waitingLifecycle = task.lifecycle && ['waiting', 'blocked', 'verifying', 'awaiting_review', 'awaiting_orchestrator', 'awaiting_human', 'cancelling', 'failed', 'cancelled'].includes(task.lifecycle);
  const reason = unknown
    ? `<span class="exec-reason wait">State unknown — ${EXEC.conn === 'unavailable' ? 'source unavailable' : execStoreStale() ? 'state is stale' : 'disconnected'} · last known: ${esc(execTaskLabel(task))}</span>`
    : task.reason && (waitingLifecycle || ['waiting', 'cancelling', 'failed', 'cancelled'].includes(task.state))
      ? `<span class="exec-reason ${task.state === 'failed' ? 'bad' : task.state === 'cancelled' ? '' : 'wait'}">${esc(task.reason)}</span>`
      : !EXEC_TERMINAL.has(task.state) && task.lifecycle && ['awaiting_review', 'awaiting_orchestrator', 'awaiting_human'].includes(task.lifecycle)
        ? `<span class="exec-reason wait">${esc(execTaskLabel(task))} — no decision recorded yet</span>`
        : '';
  const last = task.state === 'cancelled' ? '' : execLastLine(task.output);
  const out = last ? `<span class="exec-out" title="latest output line">${esc(last)}</span>` : '';
  const pulse = !unknown && !history && (task.lifecycle ? task.lifecycle === 'running' : task.state === 'running') ? '<span class="exec-pulse" aria-hidden="true"></span>' : '';
  const pause = !unknown && (task.state === 'waiting' || task.state === 'cancelling') ? execPauseGlyph() : '';
  const when = history ? execWhen(task) : '';
  const tag = history ? '<span class="exec-history-tag">Last result</span>' : '';
  const badge = unknown
    ? '<span class="exec-badge idle">State unknown</span>'
    : `<span class="exec-badge ${execTaskTone(task) || 'idle'}">${pulse}${pause}${esc(execTaskLabel(task))}${task.attempt > 1 ? ' · attempt ' + task.attempt : ''}${when ? ' · ' + esc(when) : ''}</span>`;
  const multi = EM.agentSummaryText ? EM.agentSummaryText(summary) : '';
  const outline = multi ? `<span class="exec-summary" title="live runs held by this agent">${esc(multi)}</span>` : '';
  const latest = summary.latest;
  const latestWhen = latest && latest !== task ? execWhen(latest) : '';
  const recent = latest && latest !== task && EXEC_TERMINAL.has(latest.state)
    ? `<span class="exec-recent" title="most recently assigned task; the panel above follows the live run">Last result · ${esc(latest.label || latest.id)} — ${esc(execTaskLabel(latest))}${latestWhen ? ' · ' + esc(latestWhen) : ''}</span>`
    : '';
  return `<div class="exec-head">${tag}${badge}<span class="exec-task" title="${esc(where)}">${esc(where)}</span></div>${tool}${reason}${out}${outline}${recent}`;
}

function archExecStrip(agentId) {
  const summary = EM ? execSummaryFor(agentId) : null;
  const task = summary ? summary.primary : null;
  return `<div class="exec-strip" data-exec-strip ${task ? '' : 'hidden'}>${task ? execStripInner(summary) : ''}</div>`;
}

function execRunLine() {
  const store = execStore();
  if (!EM || !store) return '';
  if (EXEC.mode === 'live' && LIVE && execIsLiveStore(store) && EXEC.transport !== 'legacy') {
    const scope = execCurrentScope();
    const counts = LIVE.countsFor(store, scope);
    const c = counts.scope;
    const fresh = execLiveFreshness();
    const bits = [];
    if (c.running) bits.push(`<span class="cyan">${c.running} running</span>`);
    if (c.verifyingAssignment) bits.push(`<span class="violet">${c.verifyingAssignment} verifying assignment</span>`);
    if (c.dispatching || c.queuedOnly) bits.push(`<span class="violet">${c.dispatching + c.queuedOnly} dispatching/queued</span>`);
    if (c.waiting + c.verifying) bits.push(`<span class="amber">${c.waiting + c.verifying} waiting/verifying</span>`);
    if (c.awaitingReview + c.awaitingOrchestrator + c.awaitingHuman) bits.push(`<span class="amber">${c.awaitingReview + c.awaitingOrchestrator + c.awaitingHuman} awaiting decision</span>`);
    if (c.failed) bits.push(`<button type="button" class="exec-fail-link coral" data-exec-failures title="Inspect the failed tasks in this scope" aria-label="${c.failed} failed task${c.failed === 1 ? '' : 's'} — inspect">${c.failed} failed</button>`);
    if (c.completed) bits.push(`<span class="mint">${c.completed} completed</span>`);
    if (c.cancelled) bits.push(`<span>${c.cancelled} cancelled</span>`);
    if (c.unknown) bits.push(`<span class="amber">${c.unknown} unknown</span>`);
    const stale = fresh && fresh.stale
      ? ` · <span class="${fresh.state === 'disconnected' ? 'coral' : 'amber'}" title="${esc(fresh.reason)}">last known state${fresh.lastSyncAt ? ' from ' + esc(lastSyncText(store)) : ''}</span>`
      : '';
    const fleet = ARCH_PROJECT && EXEC.source === 'dispatch' && counts.fleet.active !== c.active
      ? ` · <span class="fleet-count" title="active tasks across every project">${counts.fleet.active} active fleet-wide</span>`
      : '';
    if (!c.total) {
      return `<b>${EXEC.source === 'orca' ? 'Orca run' : 'Live dispatch'}</b> ${fresh && fresh.stale ? 'state unknown' : `no ${EXEC.source === 'orca' ? 'Orca tasks' : 'agent-dispatch runs'} in this scope`}${fleet}${stale}`;
    }
    return `<b>${EXEC.source === 'orca' ? 'Orca run' : 'Live dispatch'}</b> ${bits.join(' · ')}${fleet}${stale}`;
  }
  const tasks = execScopedTasks(store);
  const count = (...states) => tasks.filter((t) => states.includes(t.state)).length;
  const parts = [];
  if (count('running')) parts.push(`<span class="cyan">${count('running')} working</span>`);
  if (count('assigned', 'queued')) parts.push(`<span class="violet">${count('assigned', 'queued')} assigned</span>`);
  if (count('waiting', 'cancelling')) parts.push(`<span class="amber">${count('waiting', 'cancelling')} waiting</span>`);
  if (count('completed')) parts.push(`<span class="mint">${count('completed')} completed</span>`);
  if (count('failed')) parts.push(`<button type="button" class="exec-fail-link coral" data-exec-failures title="Inspect the failed tasks in this run" aria-label="${count('failed')} failed task${count('failed') === 1 ? '' : 's'} — inspect">${count('failed')} failed</button>`);
  if (count('cancelled')) parts.push(`<span>${count('cancelled')} cancelled</span>`);
  if (EXEC.mode === 'sim') return `<b>Simulated run</b> ${parts.join(' · ') || 'no tasks yet'}`;
  const label = EXEC.source === 'orca' ? 'Orca run' : 'Live dispatch';
  if (EXEC.source === 'orca' && EXEC.conn === 'unavailable') return `<b>${label}</b> <span class="amber">Orca is not readable from this server</span>`;
  const cards = ARCH_UI.model && ARCH_UI.model.cards ? ARCH_UI.model.cards : [];
  const offMap = tasks.filter((t) => !EXEC_TERMINAL.has(t.state) && !cards.some((c) => c.id === t.agent)).length;
  const stale = EXEC.conn === 'disconnected' ? ` · <span class="coral">stale since ${archTime(new Date(EXEC.liveAt || Date.now()).toISOString())}</span>` : '';
  const objective = EXEC.source === 'orca' && store.run.objective ? ` · “${esc(short(store.run.objective, 90))}”` : '';
  // A refused sub-command must not read as "no tasks": say which read failed.
  const partial = EXEC.source === 'orca' && EXEC.orca && (EXEC.orca.errors || []).length
    ? ` · <span class="amber" title="${esc(EXEC.orca.errors.join(' · '))}">partial read: ${esc(short(EXEC.orca.errors[0], 70))}</span>`
    : '';
  if (partial && !tasks.length) return `<b>${label}</b>${objective}${partial}${stale}`;
  if (!tasks.length) return `<b>${label}</b> no ${EXEC.source === 'orca' ? 'Orca tasks' : 'agent-dispatch runs'} ${ARCH_PROJECT && EXEC.source === 'dispatch' ? 'for this project' : 'found'}${objective}${stale}`;
  return `<b>${label}</b> ${parts.join(' · ')}${offMap ? ` · ${offMap} active without an agent panel here` : ''}${objective}${partial}${stale}`;
}

/* header, banners and controls */

function execTransportText() {
  if (EXEC.transport === 'stream') return 'stream · reconciles every 20s';
  if (EXEC.transport === 'legacy') return 'legacy polling · every 3–4s';
  if (EXEC.transport === 'polling') return 'incremental polling · ~1.5s active / 4s idle / 10s hidden';
  return 'connecting';
}

function execConnLabel() {
  if (!EM) return { cls: 'warn', text: 'Live view unavailable', title: 'public/exec-model.js did not load' };
  if (EXEC.mode === 'sim') return { cls: 'sim', text: 'Simulator', title: 'Scripted demonstration; no models, CLIs or credentials are used' };
  const c = EXEC.context;
  const where = c && c.kind === 'orca' ? 'Orca' : 'Standalone';
  const user = c ? `${c.evidence}${c.user ? ' · server user ' + c.user : ''}${c.limited ? ' · ' + c.limited : ''}` : 'no runtime context yet';
  if (EXEC.source === 'orca' && EXEC.conn === 'unavailable') {
    return { cls: 'warn', text: 'Live · Orca unavailable', title: (EXEC.orca && EXEC.orca.reason ? EXEC.orca.reason + ' · ' : '') + user };
  }
  const fresh = execLiveFreshness();
  if (!fresh) {
    if (EXEC.conn === 'disconnected') return { cls: 'bad', text: 'Disconnected', title: EXEC.error || 'the agent2mind server did not answer' };
    if (EXEC.conn === 'connecting' || !EXEC.context) return { cls: '', text: 'Connecting…', title: 'reading ' + EXEC_SOURCES[EXEC.source] + ' · ' + execTransportText() };
    return { cls: c && c.limited ? 'warn' : 'on', text: `Live · ${where}${c && c.limited ? ' · limited' : ''}`, title: `source: ${EXEC_SOURCES[EXEC.source]} · ${user} · ${execTransportText()}` };
  }
  const store = execLive();
  const last = lastSyncText(store);
  const baseTitle = `source: ${EXEC_SOURCES[EXEC.source]} · ${execTransportText()} · ${user}`;
  if (fresh.state === 'disconnected') {
    return { cls: 'bad', text: `Disconnected · stale`, title: `No authoritative update since ${last}. ${fresh.reason} · ${baseTitle}` };
  }
  if (fresh.state === 'reconnecting') {
    return { cls: 'warn', text: `Reconnecting… · ${last}`, title: `Retrying the source; the last successful synchronization was ${last}. ${fresh.reason} · ${baseTitle}` };
  }
  if (fresh.state === 'stale') {
    return { cls: 'warn', text: `Stale · ${last}`, title: `Showing the last known state from ${last}. ${fresh.reason} · ${baseTitle}` };
  }
  return { cls: c && c.limited ? 'warn' : 'on', text: `Live · synced ${last}`, title: `Connected. Last successful synchronization ${last}. ${baseTitle}` };
}

function lastSyncText(store) {
  if (!store || !store.lastSyncAt) return 'never';
  if (LIVE && typeof LIVE.lastSyncLabel === 'function') return LIVE.lastSyncLabel(store, Date.now());
  return archTime(store.lastSyncAt);
}

function execPaintFreshness() {
  const el = $('#exec-stale');
  if (!el) return;
  const fresh = EXEC.mode === 'live' ? execLiveFreshness() : null;
  const store = execLive();
  // The stale banner describes a last-known state; before the first sync there
  // is nothing stale to describe, only a connection attempt.
  const show = !!(fresh && store && store.lastSyncAt && (fresh.state === 'stale' || fresh.state === 'reconnecting'));
  el.hidden = !show;
  if (!show) return;
  const why = el.querySelector('[data-exec-stale-why]');
  if (why) {
    const store = execLive();
    why.textContent = `Showing last known state from ${lastSyncText(store)} — ${fresh.reason}. Live updates are paused; no task is assumed idle or completed.`;
  }
  const retry = el.querySelector('[data-exec-retry]');
  if (retry) retry.textContent = 'Reconnect now';
}

function execPaintHeader() {
  const root = $('#arch-root');
  if (root) { root.dataset.exec = EXEC.mode; root.dataset.execSource = EXEC.source; }
  document.body.classList.toggle('exec-sim', EXEC.mode === 'sim');
  const conn = $('#exec-conn');
  if (conn) {
    const l = execConnLabel();
    conn.className = 'exec-conn ' + l.cls;
    conn.title = l.title;
    conn.innerHTML = `<i aria-hidden="true"></i><span>${esc(l.text)}</span>`;
  }
  document.querySelectorAll('.exec-mode [data-exec-mode]').forEach((b) => b.setAttribute('aria-checked', b.dataset.execMode === EXEC.mode ? 'true' : 'false'));
  const source = $('#exec-source');
  if (source) { source.value = EXEC.source; source.disabled = EXEC.mode === 'sim'; }
  const runSel = $('#exec-orca-run');
  if (runSel) {
    const runs = (EXEC.orca && EXEC.orca.runs) || [];
    runSel.hidden = !(EXEC.mode === 'live' && EXEC.source === 'orca' && runs.length > 1);
    const want = runs.map((r) => r.id).join('|');
    if (runSel.dataset.runs !== want) {
      runSel.dataset.runs = want;
      runSel.innerHTML = runs.map((r) => `<option value="${esc(r.id)}">${esc(short(r.objective || r.id, 48))}</option>`).join('');
    }
    if (EXEC.orca && EXEC.orca.run) runSel.value = EXEC.orca.run.id;
  }
  const bar = $('#exec-sim-bar');
  if (bar) bar.hidden = EXEC.mode !== 'sim';
  const disc = $('#exec-disconnected');
  if (disc) {
    const show = EXEC.mode === 'live' && (EXEC.conn === 'disconnected' || EXEC.conn === 'unavailable');
    disc.hidden = !show;
    const msg = disc.querySelector('[data-exec-why]');
    if (msg) {
      msg.textContent = EXEC.conn === 'unavailable'
        ? `Orca orchestration is not readable from this server${EXEC.orca && EXEC.orca.reason ? ': ' + short(EXEC.orca.reason, 120) : ''}. The server must run as the orca user.`
        : `Disconnected from the agent2mind server${EXEC.error ? ' (' + short(EXEC.error, 90) + ')' : ''}. Showing the last known state from ${lastSyncText(execLive())}; it is stale.`;
    }
    const other = disc.querySelector('[data-exec-source-alt]');
    if (other) other.hidden = EXEC.conn !== 'unavailable';
  }
  execPaintSimBar();
  execPaintFreshness();
  const store = execStore();
  document.body.classList.toggle('exec-active', !!(EM && store && execScopedTasks(store).some((t) => !EXEC_TERMINAL.has(t.state))));
}

function execPaintSimBar() {
  const play = document.querySelector('[data-sim="play"]');
  if (play && EXEC.clock) {
    const playing = !!EXEC.clock.playing;
    const ended = EXEC.sim && EXEC.clock.cursor >= EXEC.sim.events.length;
    play.textContent = playing ? 'Pause' : ended ? 'Replay' : EXEC.clock.t ? 'Resume' : 'Play';
    play.setAttribute('aria-pressed', playing ? 'true' : 'false');
  }
  const scenario = $('#exec-sim-scenario');
  if (scenario) scenario.value = EXEC.scenario;
  const speed = $('#exec-sim-speed');
  if (speed) speed.value = String(EXEC.speed);
  execPaintSimTime();
}

function execPaintSimTime() {
  const out = $('#exec-sim-time');
  if (!out || !EXEC.clock || !EXEC.sim) return;
  out.textContent = `${(EXEC.clock.t / 1000).toFixed(1)} s / ${(EXEC.sim.duration / 1000).toFixed(1)} s`;
  const bar = $('#exec-sim-progress');
  if (bar) bar.style.setProperty('--p', String(EXEC.sim.duration ? EXEC.clock.t / EXEC.sim.duration : 0));
}

function execHash() {
  return EXEC.mode === 'sim' ? '#architecture/simulator' : '#architecture';
}

// Mode changes are addressable so a demo can be linked or shared. This never
// pushes history: the mode is part of the current tab address.
function syncExecHash() {
  if (!archVisible()) return;
  const want = execHash();
  if (location.hash !== want) history.replaceState(null, '', want);
}

function setExecMode(mode, opts = {}) {
  if (!EM) return;
  const next = mode === 'sim' ? 'sim' : 'live';
  if (EXEC.mode === next) {
    if (opts.hash !== false) syncExecHash();
    return;
  }
  const motion = execMotion();
  if (motion) motion.clear();
  const charCtrl = archCharController();
  if (charCtrl) charCtrl.reset();
  EXEC.mode = next;
  EXEC.filter = '';
  ARCH_UI.selection = { kind: 'orchestrator', id: 'orchestrator' };
  ARCH_UI.selectionExplicit = false;
  ARCH_UI.view.manual = false;
  if (next === 'sim') {
    if (!EXEC.sim) simReset(EXEC.scenario);
    stopArchActivity();
  } else {
    if (EXEC.raf) cancelAnimationFrame(EXEC.raf);
    EXEC.raf = null;
    if (EXEC.clock) EXEC.clock = { ...EXEC.clock, playing: false };
    EXEC.primed = false;
  }
  if (opts.hash !== false) syncExecHash();
  renderArchitecture();
  if (next === 'sim' && EXEC.clock && EXEC.clock.t === 0) simPlay(true);
}

function setExecSource(source) {
  if (!EXEC_SOURCES[source] || EXEC.source === source) return;
  const charCtrl = archCharController();
  if (charCtrl) charCtrl.reset();
  EXEC.source = source;
  try { localStorage.setItem('a2m-exec-source', source); } catch {}
  EXEC.conn = 'connecting';
  EXEC.primed = false;
  EXEC.filter = '';
  execStopLive();
  renderArchitecture();
}

/* live state transport: SSE first, incremental polling fallback */

// One reader for both transports. Every update lands in the same LIVE store;
// the poll fallback and the stream therefore cannot disagree about a task.
const LIVE_POLL_ACTIVE = 1500;
const LIVE_POLL_IDLE = 4000;
const LIVE_POLL_HIDDEN = 10000;
const LIVE_POLL_MAX = 20000;
const LIVE_RECONCILE = 10000;

function execLiveKey() {
  // Dispatch state is fleet-wide and filtered client-side, so switching the
  // selected project must not tear down or refetch the subscription.
  return EXEC.source + '|' + (EXEC.source === 'orca' ? (EXEC.orcaRun || '') : '');
}

function execIsLiveStore(store) {
  return !!(LIVE && store && store.schemaVersion && store.source === 'live');
}

function execLiveStateUrl() {
  let url = '/api/live/state?source=' + encodeURIComponent(EXEC.source);
  if (EXEC.source === 'orca' && EXEC.orcaRun) url += '&run=' + encodeURIComponent(EXEC.orcaRun);
  return url;
}

function execLiveStreamUrl() {
  let url = '/api/live/stream?source=' + encodeURIComponent(EXEC.source);
  if (EXEC.source === 'orca' && EXEC.orcaRun) url += '&run=' + encodeURIComponent(EXEC.orcaRun);
  return url;
}

function execLiveFreshness() {
  if (EXEC.mode !== 'live' || EXEC.transport === 'legacy' || !LIVE) return null;
  const store = execLive();
  if (!execIsLiveStore(store)) return null;
  return LIVE.freshness(store, Date.now(), { staleAfter: EXEC.staleAfter });
}

function execSetConn(state, detail) {
  const store = execLive();
  if (execIsLiveStore(store)) {
    const current = store.connection && store.connection.state;
    if (current !== state || (detail && detail !== store.connection.detail)) {
      LIVE.applyConnection(store, { connection: { state, detail: detail || '' } });
    }
  }
  EXEC.conn = state;
  if (ARCH_UI.model && EXEC.mode === 'live') {
    execPaintOrchestratorSummary();
    // Connection changes alter every active panel's activity label. Repaint
    // them together so no working animation survives a stale connection.
    execQueue([]);
  }
}

function execClearTimer() {
  if (!EXEC.timer) return;
  clearTimeout(EXEC.timer);
  clearInterval(EXEC.timer);
  EXEC.timer = null;
  EXEC.timerAt = 0;
}

function execSchedule(fn, ms) {
  execClearTimer();
  EXEC.timer = setTimeout(() => { EXEC.timer = null; EXEC.timerAt = 0; fn(); }, Math.max(0, ms));
  EXEC.timerAt = Date.now();
}

function execCloseStream() {
  if (EXEC.streamRetryTimer) { clearTimeout(EXEC.streamRetryTimer); EXEC.streamRetryTimer = null; }
  if (EXEC.stream) {
    try { EXEC.stream.close(); } catch {}
    EXEC.stream = null;
  }
}

function execStopLive() {
  execCloseStream();
  execClearTimer();
  if (EXEC.freshTimer) { clearInterval(EXEC.freshTimer); EXEC.freshTimer = null; }
  EXEC.transport = '';
  EXEC.streamKey = '';
  EXEC.conn = EXEC.mode === 'live' ? 'connecting' : EXEC.conn;
}

// The Dashboard globe animates the same live feed, so it keeps the stream open
// too; without this the map only moved while the Architecture tab was open.
function geoMapVisible() {
  const pane = document.getElementById('tab-dashboard');
  return !!(pane && !pane.hidden && document.getElementById('geo-map-host'));
}
function execLiveWanted() {
  return !!(EM && EXEC.mode === 'live' && ((archVisible() && !ARCH_UI.paused) || geoMapVisible()));
}

function execSync() {
  const want = execLiveWanted();
  if (want) execStartLive();
  else execStopLive();
  if (EXEC.mode === 'sim') simLoop();
}

function execRetryLive() {
  execCloseStream();
  execClearTimer();
  EXEC.transport = '';
  EXEC.streamKey = '';
  EXEC.conn = 'connecting';
  EXEC.primed = false;
  execStartLive();
}

function execConnEvent(store, type, detail) {
  if (EM) EM.applyEvent(store, { source: 'live', id: `conn:${type}:${Date.now()}`, type, at: new Date().toISOString(), detail });
}

function execAdoptSnapshotMeta(snapshot) {
  if (!snapshot) return;
  if (snapshot.context) EXEC.context = snapshot.context;
  if (snapshot.dispatcher) EXEC.dispatcher = snapshot.dispatcher;
  if (snapshot.orca) EXEC.orca = snapshot.orca;
  if (snapshot.run && snapshot.run.id) EXEC.orcaRun = snapshot.run.id;
  for (const task of snapshot.tasks || []) {
    if (task && task.dispatch && task.agent) EXEC.orcaDispatch[task.id] = task.dispatch;
  }
}

// Applies one authoritative message (snapshot, patch, connection, heartbeat).
// State lands before any paint or animation; a gap asks for a snapshot instead
// of applying updates out of order.
function execApplyServerMessage(message) {
  const store = execLive();
  if (!LIVE || !execIsLiveStore(store) || !message) return { applied: false, effects: [] };
  const result = LIVE.applyServerMessage(store, message, { reconnected: !!store.bootId });
  if (result && result.needsResync) { execResync('the live state sequence has a gap'); return result; }
  if (!result || !result.applied) return result || { applied: false, effects: [] };
  EXEC.liveAt = Date.now();
  EXEC.error = '';
  EXEC.lastHeartbeatAt = Date.now();
  const announced = message.connection && message.connection.state;
  const snapshotConnection = message.snapshot && message.snapshot.connection && message.snapshot.connection.state;
  const connState = announced || snapshotConnection || 'connected';
  EXEC.conn = connState === 'connected' ? 'connected' : connState === 'unavailable' ? 'unavailable' : connState === 'disconnected' ? 'disconnected' : 'reconnecting';
  const snapshot = message.snapshot || (message.type === 'snapshot' ? message : null);
  if (snapshot) execAdoptSnapshotMeta(snapshot);
  if (result.coordination) EXEC.coordinationDirty = true;
  for (const task of message.tasks || []) {
    if (task && task.dispatch && task.agent) EXEC.orcaDispatch[task.id] = task.dispatch;
    if (task && task.lifecycle === 'running') EXEC.sawRunning.add(task.id);
  }
  if (!EXEC.primed) {
    // The first snapshot of a scope is history, not news: draw it settled and
    // start no decorative backlog.
    EXEC.primed = true;
    execQueue([]);
  } else {
    const effects = (result.effects || []).filter((fx) => !fx.project || !ARCH_PROJECT || fx.project === ARCH_PROJECT);
    execQueue(effects);
    geoLiveEffects(result.effects, result, store);
  }
  // Re-evaluate which agents are busy on the map (no-op when the key is unchanged).
  try { if (S && $('#geo-map-host')) renderGeoPanel(); } catch { /* map is optional */ }
  execReadLiveContent(store);
  execPaintHeader();
  return result;
}

async function execReadLiveContent(store) {
  if (!store || EXEC.mode !== 'live' || !EM) return;
  if (EXEC.contentBusy) return;
  EXEC.contentBusy = true;
  const effects = [];
  try {
    if (EXEC.source === 'dispatch') {
      const runs = store.order.map((id) => store.tasks[id]).filter(Boolean).map((task) => ({
        id: task.id,
        project: task.project,
        worktree: task.worktree,
        agent: task.agent,
        state: task.statusRaw,
        running: task.lifecycle === 'running',
        terminal: EXEC_TERMINAL.has(task.state),
        log: task.log,
        started: task.assignedAt
      }));
      await execReadLogs(store, runs, effects);
    } else {
      await execReadOrcaOutput(store, effects);
    }
  } finally {
    EXEC.contentBusy = false;
  }
  if (effects.length) {
    execQueue(effects);
    geoLiveEffects(effects, null, store);
  }
}

function execStartStream(key) {
  if (!LIVE || typeof EventSource === 'undefined') return false;
  let es;
  try { es = new EventSource(execLiveStreamUrl()); } catch { return false; }
  EXEC.stream = es;
  EXEC.transport = 'stream';
  EXEC.streamKey = key;
  const isCurrent = () => EXEC.stream === es && EXEC.mode === 'live';
  const clearRetry = () => { if (EXEC.streamRetryTimer) { clearTimeout(EXEC.streamRetryTimer); EXEC.streamRetryTimer = null; } };
  es.addEventListener('open', () => {
    if (!isCurrent()) return;
    EXEC.streamRetries = 0;
    EXEC.conn = 'connected';
    execPaintHeader();
  });
  es.addEventListener('snapshot', (event) => {
    if (!isCurrent()) return;
    EXEC.streamRetries = 0;
    EXEC.resyncFails = 0;
    clearRetry();
    try { execApplyServerMessage(JSON.parse(event.data)); } catch (e) { EXEC.error = String(e.message || e); }
  });
  es.addEventListener('patch', (event) => {
    if (!isCurrent()) return;
    clearRetry();
    try { execApplyServerMessage(JSON.parse(event.data)); } catch (e) { EXEC.error = String(e.message || e); }
  });
  es.addEventListener('connection', (event) => {
    if (!isCurrent()) return;
    try {
      const message = JSON.parse(event.data);
      execApplyServerMessage(message);
      if (message.connection && message.connection.state !== 'connected') {
        EXEC.conn = message.connection.state === 'unavailable' ? 'unavailable' : message.connection.state === 'disconnected' ? 'disconnected' : 'reconnecting';
        execPaintHeader();
      }
    } catch (e) { EXEC.error = String(e.message || e); }
  });
  es.addEventListener('heartbeat', (event) => {
    if (!isCurrent() || !LIVE) return;
    const store = execLive();
    try {
      const beat = JSON.parse(event.data);
      EXEC.lastHeartbeatAt = Date.now();
      LIVE.touchHeartbeat(store, beat);
      if (beat.connection && beat.connection.state !== 'connected') {
        EXEC.conn = beat.connection.state === 'unavailable' ? 'unavailable' : beat.connection.state === 'disconnected' ? 'disconnected' : 'reconnecting';
      } else {
        EXEC.conn = 'connected';
      }
      execPaintHeader();
    } catch {}
  });
  es.addEventListener('error', () => {
    if (!isCurrent()) return;
    if (es.readyState === EventSource.CLOSED) {
      execStartPolling('the event stream closed; using incremental polling');
      return;
    }
    EXEC.streamRetries = (EXEC.streamRetries || 0) + 1;
    EXEC.conn = EXEC.streamRetries >= 3 ? 'disconnected' : 'reconnecting';
    execSetConn(EXEC.conn, EXEC.conn === 'disconnected' ? 'the event stream has been unavailable for several retries' : 'the event stream was interrupted; EventSource is retrying');
    execPaintHeader();
    clearRetry();
    EXEC.streamRetryTimer = setTimeout(() => {
      if (EXEC.stream !== es) return;
      execResync('the event stream did not recover in time');
    }, 8000);
  });
  // A slow reconciliation poll detects a missed patch even while the stream is
  // healthy. It reads the same endpoint and applies the same messages.
  execSchedule(execReconcile, LIVE_RECONCILE);
  return true;
}

function execStartPolling(reason) {
  if (!LIVE) return;
  execCloseStream();
  execClearTimer();
  EXEC.transport = 'polling';
  EXEC.streamKey = execLiveKey();
  EXEC.conn = 'connecting';
  EXEC.pollFails = 0;
  EXEC.error = reason || '';
  execPollingLoop(true);
}

async function execPollingLoop(initial) {
  if (EXEC.mode !== 'live' || !archVisible() || ARCH_UI.paused || EXEC.transport !== 'polling') return;
  if (EXEC.inflight) { execSchedule(() => execPollingLoop(initial), 250); return; }
  EXEC.inflight = true;
  const store = execLive();
  let delay = LIVE_POLL_ACTIVE;
  try {
    const incremental = !initial && store && store.bootId && store.seq;
    const url = execLiveStateUrl() + (incremental
      ? '&since=' + encodeURIComponent(store.seq) + '&boot=' + encodeURIComponent(store.bootId)
      : '');
    const r = await fetch(url);
    if (r.status === 404) {
      EXEC.inflight = false;
      execStartLegacy('this server does not expose the live state endpoint');
      return;
    }
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || 'HTTP ' + r.status);
    if (EXEC.transport !== 'polling' || EXEC.mode !== 'live') return;
    EXEC.pollFails = 0;
    EXEC.reconcileFails = 0;
    if (data.kind === 'patches') {
      if (!(data.messages || []).length && execIsLiveStore(store)) {
        // An empty incremental read is a successful synchronization: the
        // revision still agrees. It proves connectivity, not task progress.
        LIVE.touchHeartbeat(store, { at: data.lastSyncAt || new Date().toISOString(), revision: data.revision, seq: data.seq, lastSyncAt: data.lastSyncAt, connection: { state: 'connected' } });
        EXEC.conn = 'connected';
        execPaintHeader();
      }
      for (const message of data.messages || []) {
        const result = execApplyServerMessage(message);
        if (result && result.needsResync) break;
      }
    } else if (data.kind === 'snapshot') {
      execApplyServerMessage({ type: 'snapshot', snapshot: data.snapshot || data });
    }
    const active = execIsLiveStore(store)
      ? LIVE.countsFor(store, { project: execScopeProject(), scopeKind: EXEC.source === 'orca' ? 'run' : 'project' }).scope.active
      : 0;
    delay = document.hidden ? LIVE_POLL_HIDDEN : active ? LIVE_POLL_ACTIVE : LIVE_POLL_IDLE;
  } catch (e) {
    EXEC.pollFails += 1;
    const detail = String((e && e.message) || e);
    EXEC.error = detail;
    execSetConn(EXEC.pollFails >= 2 ? 'disconnected' : 'reconnecting', detail);
    execPaintHeader();
    delay = Math.min(LIVE_POLL_MAX, 2000 * 2 ** Math.min(EXEC.pollFails, 4));
  } finally {
    EXEC.inflight = false;
    if (EXEC.transport === 'polling' && EXEC.mode === 'live' && archVisible()) {
      execSchedule(() => execPollingLoop(false), delay);
    }
  }
}

async function execReconcile() {
  if (EXEC.transport !== 'stream' || EXEC.mode !== 'live' || !archVisible()) return;
  const store = execLive();
  if (!LIVE || !execIsLiveStore(store)) return;
  try {
    const r = await fetch(execLiveStateUrl() + '&since=' + encodeURIComponent(store.seq) + '&boot=' + encodeURIComponent(store.bootId));
    if (r.status === 404) { execStartLegacy('this server does not expose the live state endpoint'); return; }
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || 'HTTP ' + r.status);
    EXEC.reconcileFails = 0;
    if (data.kind === 'patches') {
      if (!(data.messages || []).length && execIsLiveStore(store)) {
        LIVE.touchHeartbeat(store, { at: data.lastSyncAt || new Date().toISOString(), revision: data.revision, seq: data.seq, lastSyncAt: data.lastSyncAt, connection: { state: 'connected' } });
        EXEC.conn = 'connected';
        execPaintHeader();
      }
      for (const message of data.messages || []) execApplyServerMessage(message);
    } else if (data.kind === 'snapshot') {
      execApplyServerMessage({ type: 'snapshot', snapshot: data.snapshot || data });
    }
  } catch (e) {
    EXEC.error = String((e && e.message) || e);
    EXEC.reconcileFails = (EXEC.reconcileFails || 0) + 1;
    const stale = Date.now() - (EXEC.lastHeartbeatAt || EXEC.liveAt || 0) > 20000;
    execSetConn(EXEC.reconcileFails >= 2 || stale ? 'disconnected' : 'reconnecting', EXEC.error);
    execPaintHeader();
  }
  if (EXEC.transport === 'stream' && EXEC.mode === 'live' && archVisible()) execSchedule(execReconcile, LIVE_RECONCILE);
}

async function execResync(reason) {
  if (EXEC.resyncing || EXEC.mode !== 'live') return;
  EXEC.resyncing = true;
  const store = execLive();
  try {
    const r = await fetch(execLiveStateUrl());
    if (r.status === 404) { execStartLegacy('this server does not expose the live state endpoint'); return; }
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || 'HTTP ' + r.status);
    if (data.kind === 'snapshot') {
      execApplyServerMessage({ type: 'snapshot', snapshot: data.snapshot || data });
    }
    if (store && store.bootId) EXEC.primed = true;
    EXEC.resyncFails = 0;
  } catch (e) {
    EXEC.error = String((e && e.message) || e);
    EXEC.resyncFails = (EXEC.resyncFails || 0) + 1;
    execSetConn(EXEC.resyncFails >= 2 ? 'disconnected' : 'reconnecting', EXEC.error + (reason ? ' · ' + reason : ''));
    execPaintHeader();
  } finally {
    EXEC.resyncing = false;
  }
}

function execStartLegacy(reason) {
  execCloseStream();
  execClearTimer();
  EXEC.transport = 'legacy';
  EXEC.legacyReason = reason || '';
  EXEC.streamKey = execLiveKey();
  const loop = async () => {
    await execPollLegacy();
    if (EXEC.transport === 'legacy' && EXEC.mode === 'live' && archVisible() && !ARCH_UI.paused) {
      execSchedule(loop, EXEC.source === 'orca' ? 4000 : 3000);
    }
  };
  loop();
}

function execStartLive() {
  if (!EM) return;
  if (!execLiveWanted()) { execStopLive(); return; }
  const key = execLiveKey();
  if (EXEC.stream && EXEC.streamKey === key) return;
  if (EXEC.transport === 'polling' && (EXEC.timer || EXEC.inflight) && EXEC.streamKey === key) return;
  if (EXEC.transport === 'legacy' && (EXEC.timer || EXEC.inflight) && EXEC.streamKey === key) return;
  execCloseStream();
  execClearTimer();
  EXEC.streamKey = key;
  EXEC.conn = 'connecting';
  if (!EXEC.freshTimer) {
    EXEC.freshTimer = setInterval(() => {
      if (EXEC.mode !== 'live' || !archVisible()) return;
      const fresh = execLiveFreshness();
      if (!fresh) return;
      if (fresh.stale && !EXEC.paintedStale) {
        EXEC.paintedStale = true;
        execPaintHeader();
        execQueue([]);
      } else if (!fresh.stale && EXEC.paintedStale) {
        EXEC.paintedStale = false;
        execPaintHeader();
      }
    }, 5000);
    EXEC.freshTimer.unref?.();
  }
  if (LIVE && typeof EventSource !== 'undefined' && execStartStream(key)) return;
  execStartPolling('streaming is unavailable in this browser; using incremental polling');
}

async function execPollLegacy() {
  if (EXEC.inflight || EXEC.mode !== 'live' || !EM) return;
  EXEC.inflight = true;
  const scope = ARCH_PROJECT;
  const source = EXEC.source;
  const store = execLive();
  try {
    const q = source === 'orca'
      ? '?source=orca' + (EXEC.orcaRun ? '&run=' + encodeURIComponent(EXEC.orcaRun) : '')
      : (scope ? '?project=' + encodeURIComponent(scope) : '');
    const r = await fetch('/api/runs' + q);
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || 'HTTP ' + r.status);
    if (scope !== ARCH_PROJECT || EXEC.mode !== 'live' || source !== EXEC.source) return;
    EXEC.context = data.context || null;
    EXEC.liveAt = Date.now();
    EXEC.error = '';
    const effects = [];
    if (source === 'orca') {
      EXEC.orca = data;
      if (!data.available) {
        // The server answered; Orca did not. Say so — never fall back silently.
        if (EXEC.conn !== 'unavailable') execConnEvent(store, 'connection.lost', data.reason || 'Orca unavailable');
        EXEC.conn = 'unavailable';
        execQueue([]);
        return;
      }
      if (EXEC.conn !== 'connected') execConnEvent(store, 'connection.restored', 'Orca orchestration reachable');
      EXEC.conn = 'connected';
      for (const w of data.workers || []) if (data.run && w.task) EXEC.orcaDispatch[`orca:${data.run.id}:${w.task}`] = EXEC.orcaDispatch[`orca:${data.run.id}:${w.task}`] || w.dispatch;
      effects.push(...EM.applyAll(store, EM.orcaEvents(data, EXEC.orcaMemo)).effects);
      await execReadOrcaOutput(store, effects);
    } else {
      if (EXEC.conn !== 'connected') execConnEvent(store, 'connection.restored', EXEC.conn === 'disconnected' ? 'reconnected' : 'connected');
      EXEC.conn = 'connected';
      EXEC.dispatcher = data.dispatcher || null;
      effects.push(...EM.applyAll(store, EM.snapshotEvents(data)).effects);
      for (const run of data.runs || []) if (run.state === 'running') EXEC.sawRunning.add(run.id);
      await execReadLogs(store, data.runs || [], effects);
    }
    if (!EXEC.primed) {
      // The first snapshot of a scope is history, not news: draw it settled.
      EXEC.primed = true;
      execQueue([]);
    } else {
      execQueue(effects);
    }
  } catch (e) {
    if (source !== EXEC.source) return;
    if (EXEC.conn !== 'disconnected') execConnEvent(store, 'connection.lost', String(e.message || e));
    EXEC.conn = 'disconnected';
    EXEC.error = String(e.message || e);
    execQueue([]);
  } finally {
    EXEC.inflight = false;
  }
}

// Content events stay in the same task record as state but never claim to be
// authoritative state. Live stores use LIVE.applyLocalEvent; the legacy
// fallback keeps the EXEC_MODEL event path.
function execApplyOutput(store, task, offset, text, partial) {
  if (execIsLiveStore(store) && EXEC.transport !== 'legacy') {
    return LIVE.applyLocalEvent(store, {
      source: 'live', id: `${task.id}:out:${offset}`, type: 'output', taskId: task.id, text, partial, at: null
    }).effects || [];
  }
  return EM ? EM.applyAll(store, [EM.outputEvent(task, offset, text, partial)]).effects : [];
}

// Output comes incrementally by byte offset from the existing log file; the
// full log stays on disk. Only running runs, runs seen running in this
// session and the inspected agent's run are read, at most four per poll.
async function execReadLogs(store, runs, effects) {
  const selectedAgent = ARCH_UI.selection.kind === 'agent' ? ARCH_UI.selection.id : null;
  const selectedTask = selectedAgent ? execTaskFor(selectedAgent) : null;
  const wanted = runs.filter((run) => run.log && run.log.bytes > 0
    && (EXEC.offsets[run.id] == null || EXEC.offsets[run.id] < run.log.bytes)
    && (!run.terminal || EXEC.sawRunning.has(run.id) || (selectedTask && selectedTask.id === run.id)));
  wanted.sort((a, b) => Number(a.terminal) - Number(b.terminal));
  for (const run of wanted.slice(0, 4)) {
    const task = store.tasks[run.id];
    if (!task) continue;
    const known = EXEC.offsets[run.id];
    const from = known != null ? known : Math.max(0, run.log.bytes - 16384);
    try {
      const r = await fetch(`/api/runs/log?project=${encodeURIComponent(run.project)}&worktree=${encodeURIComponent(run.worktree)}&offset=${from}`);
      const out = await r.json().catch(() => ({}));
      if (!r.ok || !out.ok) continue;
      if (out.reset) {
        EXEC.offsets[run.id] = 0;
        EXEC.logEpoch[run.id] = (EXEC.logEpoch[run.id] || 0) + 1;
        continue;
      }
      EXEC.offsets[run.id] = out.offset;
      if (out.text) effects.push(...execApplyOutput(store, task, `${EXEC.logEpoch[run.id] || 0}:${from}`, out.text, known == null && from > 0));
    } catch {}
  }
}

// Orca output uses worker-read's own opaque cursor. Active tasks and the
// inspected agent's task only, at most three per poll.
async function execReadOrcaOutput(store, effects) {
  const selectedAgent = ARCH_UI.selection.kind === 'agent' ? ARCH_UI.selection.id : null;
  const tasks = store.order.map((id) => store.tasks[id])
    .filter((t) => EXEC.orcaDispatch[t.id] && (!EXEC_TERMINAL.has(t.state) || t.agent === selectedAgent))
    .slice(-3);
  for (const task of tasks) {
    const dispatch = EXEC.orcaDispatch[task.id];
    const cursor = EXEC.orcaCursor[dispatch] || '';
    try {
      const r = await fetch(`/api/runs/orca-output?dispatch=${encodeURIComponent(dispatch)}${cursor ? '&cursor=' + encodeURIComponent(cursor) : ''}`);
      const out = await r.json().catch(() => ({}));
      if (!r.ok || !out.ok) continue;
      if (out.sourceChanged) { EXEC.orcaCursor[dispatch] = ''; continue; }
      if (out.cursor) EXEC.orcaCursor[dispatch] = out.cursor;
      if (out.text) effects.push(...execApplyOutput(store, task, cursor, out.text, false));
    } catch {}
  }
}

/* simulation controller */

function simReset(scenario) {
  if (!EM) return;
  const motion = execMotion();
  if (motion) motion.clear();
  const charCtrl = archCharController();
  if (charCtrl) charCtrl.reset();
  if (EXEC.raf) cancelAnimationFrame(EXEC.raf);
  EXEC.raf = null;
  EXEC.scenario = EM.SCENARIOS[scenario] ? scenario : 'standard';
  EXEC.sim = EM.createSimulation(EXEC.scenario);
  EXEC.simStore = EM.createStore('simulation');
  EXEC.clock = { ...EM.createClock(), speed: EXEC.speed };
  EXEC.manual = 0;
}

function simPlay(on) {
  if (!EM) return;
  if (!EXEC.clock) simReset(EXEC.scenario);
  if (on && EXEC.clock.cursor >= EXEC.sim.events.length) {
    simReset(EXEC.scenario);
    renderArchitecture();
  }
  EXEC.clock = { ...EXEC.clock, playing: !!on };
  simLoop();
  execPaintSimBar();
}

function simRestart() {
  simReset(EXEC.scenario);
  renderArchitecture();
  simPlay(true);
}

function simLoop() {
  if (EXEC.raf || EXEC.mode !== 'sim' || !EXEC.clock || !EXEC.clock.playing) return;
  EXEC.last = performance.now();
  const frame = (now) => {
    EXEC.raf = null;
    if (EXEC.mode !== 'sim' || !EXEC.clock.playing) { execPaintSimBar(); return; }
    // A hidden or off-screen view does not jump ahead when it returns.
    const delta = ARCH_UI.paused ? 0 : Math.min(250, now - EXEC.last);
    EXEC.last = now;
    const step = EM.stepClock(EXEC.clock, EXEC.sim, delta);
    EXEC.clock = step.clock;
    if (step.events.length) execQueue(EM.applyAll(EXEC.simStore, step.events).effects);
    execPaintSimTime();
    if (EXEC.clock.playing) EXEC.raf = requestAnimationFrame(frame);
    else execPaintSimBar();
  };
  EXEC.raf = requestAnimationFrame(frame);
}

// Operator actions inside the simulation only: they write to the sim store.
function simInject(type, taskId, extra = {}) {
  const store = EXEC.simStore;
  const task = store && store.tasks[taskId];
  if (!task) return;
  const ev = { source: 'simulation', id: `sim:manual:${++EXEC.manual}`, type, taskId, agent: task.agent, at: EXEC.clock ? EXEC.clock.t : 0, ...extra };
  execQueue(EM.applyAll(store, [ev]).effects);
}

function simLater(ms, fn) {
  const store = EXEC.simStore;
  setTimeout(() => { if (EXEC.mode === 'sim' && EXEC.simStore === store) fn(); }, ms / (EXEC.speed || 1));
}

function simCancel(taskId) {
  simInject('cancel.requested', taskId, { reason: 'cancellation requested from the inspector' });
  simLater(900, () => simInject('cancel.confirmed', taskId, { reason: 'cancelled from the inspector' }));
}

function simRetry(taskId) {
  simInject('task.retry', taskId);
  simLater(500, () => simInject('agent.started', taskId));
  simLater(2100, () => simInject('task.completed', taskId, { reason: 'completed after a manual retry' }));
}

/* paint: one coalesced frame per burst of events */

function execQueue(effects) {
  EXEC.queue.push(...(effects || []));
  if (EXEC.queueRaf) return;
  const run = () => {
    EXEC.queueRaf = null;
    const fx = EXEC.queue;
    EXEC.queue = [];
    execPaint(fx);
  };
  // requestAnimationFrame does not run in a hidden tab; state must still land.
  EXEC.queueRaf = document.hidden ? setTimeout(run, 0) : requestAnimationFrame(run);
}

function execPaint(effects) {
  if (!archVisible() || !ARCH_UI.model) { execPaintHeader(); return; }
  if (EXEC.mode === 'sim') {
    if (!ARCH_UI.model.sim) return;
    ARCH_UI.model.cards = simCards();
    execPaintSimPanels();
  } else if (ARCH_UI.model.sim) return;
  const isReplay = !effects || !effects.length || effects.some((fx) => fx.kind === 'snapshot' || fx.kind === 'sync');
  document.querySelectorAll('#arch-world [data-arch-agent]').forEach((el) => execPatchCard(el, execTaskFor(el.dataset.archAgent), { replay: isReplay }));
  const line = $('#exec-run-line');
  if (line) line.innerHTML = execRunLine();
  execEdgeClasses();
  execPaintJevLatest();
  execPaintGate();
  panelFxSyncAll();
  if (ARCH_UI.activeOnly) archApplyActiveFilter();
  execPaintHeader();
  execPaintOrchestratorSummary();
  if (EXEC.mode === 'sim') {
    archSetStatus($('#arch-overall'), archOverall(ARCH_UI.model));
    renderTopStatus();
  }
  execPaintOutput(effects);
  const structural = effects.some((fx) => fx.kind !== 'output');
  // The orchestrator inspector shows the connection context; refresh it when that changes.
  const connKey = [EXEC.mode, EXEC.source, EXEC.conn, EXEC.context && EXEC.context.kind].join('|');
  const connChanged = connKey !== EXEC.paintedConn;
  EXEC.paintedConn = connKey;
  if ((structural && execInspectorTracks(effects)) || (connChanged && ARCH_UI.selection.kind === 'orchestrator')) execRerenderInspector();
  // A selected execution task follows every structural change in place; its
  // scroll position is preserved by execRerenderInspector. Output-only bursts
  // do not rebuild the panel.
  if ((ARCH_UI.selection.kind === 'exec-task' || ARCH_UI.selection.kind === 'run-attempt') && effects.some((fx) => fx.kind !== 'output')) execRerenderInspector();
  if (EXEC.coordinationDirty) {
    EXEC.coordinationDirty = false;
    if (['orchestrator', 'hermes', 'jev'].includes(ARCH_UI.selection.kind)) execRerenderInspector();
  }
  const now = Date.now();
  if (structural || now - EXEC.timelineAt > 1500) { EXEC.timelineAt = now; renderArchActivity(); }
  execAnimate(effects);
  atomicAfterPaint(effects);
  try { neuralAfterPaint(effects); } catch {}
  try { runtreeAfterPaint(); } catch {}
  archShowProcessCaption(effects);
}

function execStripSignature(summary, conn) {
  const task = summary ? summary.primary : null;
  if (!task) return 'empty';
  const latest = summary.latest;
  return [task.id, task.state, task.attempt, task.reason || '', task.tool ? task.tool.label : '',
    summary.tasks.length, summary.counts.active, summary.counts.waiting,
    latest && latest !== task ? latest.id + latest.state : '', conn].join('|');
}

function execPatchCard(el, task, opts) {
  const summary = EM ? execSummaryFor(el.dataset.archAgent) : null;
  const card = (ARCH_UI.model.cards || []).find((c) => c.id === el.dataset.archAgent)
    || { id: el.dataset.archAgent, state: el.dataset.agentState || 'idle', stateLabel: 'Idle', tone: 'idle', task: '' };
  const status = panelExecStatus(card, summary);
  const primary = status.primary || task || null;
  el.dataset.execState = status.execState;
  el.dataset.activity = status.activity;
  const strip = el.querySelector('[data-exec-strip]');
  if (strip) {
    if (!primary) {
      strip.hidden = true;
      if (strip.dataset.sig !== 'empty') { strip.innerHTML = ''; strip.dataset.sig = 'empty'; strip.dataset.out = ''; }
    } else {
      strip.hidden = false;
      const lastLine = primary.state === 'cancelled' ? '' : execLastLine(primary.output);
      const sig = summary ? execStripSignature(summary, EXEC.mode === 'live' ? EXEC.conn : 'connected') : primary.id + primary.state;
      if (strip.dataset.sig !== sig) {
        strip.innerHTML = summary ? execStripInner(summary) : '';
        strip.dataset.sig = sig;
        strip.dataset.out = lastLine;
      } else if (strip.dataset.out !== lastLine) {
        // Output-only update: refresh the last line in place so the badge
        // pulse and the panel timeline keep their phase.
        const out = strip.querySelector('.exec-out');
        if (out && lastLine) { out.textContent = lastLine; }
        else { strip.innerHTML = summary ? execStripInner(summary) : ''; }
        strip.dataset.out = lastLine;
      }
    }
  }
  // Header chip, availability note and footer count follow the same derivation
  // in every mode, so the header can never disagree with the strip.
  const chipSig = status.chip.state + '|' + status.chip.label + '|' + status.chip.tone;
  if (el.dataset.chipSig !== chipSig) {
    el.dataset.chipSig = chipSig;
    const chip = el.querySelector('.agent-top .state-chip');
    if (chip) { chip.className = 'state-chip ' + archTone(status.chip.tone); chip.innerHTML = archStateGlyph(status.chip.state) + esc(status.chip.label); }
  }
  if ((el.dataset.availSig || '') !== (status.availability || '')) {
    el.dataset.availSig = status.availability || '';
    const top = el.querySelector('.agent-top');
    const old = top ? top.querySelector('.agent-avail') : null;
    if (status.availability && top) {
      const span = document.createElement('span');
      span.className = 'agent-avail';
      span.title = 'Agent availability from the machine scan';
      span.textContent = status.availability;
      if (old) old.replaceWith(span);
      else top.append(span);
    } else if (old) {
      old.remove();
    }
  }
  const foot = el.querySelector('.agent-foot');
  const count = foot ? foot.querySelector('.agent-active-count') : null;
  if (status.activeCount) {
    const label = `${status.activeCount} active`;
    if (!count && foot) {
      const span = document.createElement('span');
      span.className = 'agent-active-count';
      span.innerHTML = `<i aria-hidden="true"></i>${esc(label)}`;
      span.title = `${status.activeCount} live run${status.activeCount === 1 ? '' : 's'} in this scope`;
      const action = foot.querySelector('.agent-action');
      foot.insertBefore(span, action || null);
    } else if (count && count.dataset.n !== label) {
      count.dataset.n = label;
      count.innerHTML = `<i aria-hidden="true"></i>${esc(label)}`;
      count.title = `${status.activeCount} live run${status.activeCount === 1 ? '' : 's'} in this scope`;
    }
  } else if (count) {
    count.remove();
  }
  // Live authority over the capacity guess (see execCapacitySuperseded).
  // Anything not superseded is left alone: a stale backend, an active run
  // or a missing summary is already carried by the chip and the strip, and
  // the task line matches its siblings as a static scope note.
  if (execCapacitySuperseded(card, summary, status)) {
    const line = el.querySelector('.agent-task');
    const bar = el.querySelector('.agent-progress');
    const idleLine = execIdleLine(card);
    if (line && el.dataset.idleSig !== idleLine) {
      el.dataset.idleSig = idleLine;
      line.className = 'agent-task';
      line.title = '';
      line.textContent = idleLine;
    }
    if (bar) bar.hidden = true;
  }
  if (EXEC.mode === 'sim') {
    el.dataset.agentState = card.state;
    el.style.setProperty('--state-color', archToneVar(card.tone));
    if (el.dataset.taskSig !== card.task) {
      el.dataset.taskSig = card.task;
      const text = el.querySelector('.agent-task');
      if (text) text.textContent = card.task;
    }
  }
  execPaintPanelMatrix(el, archMatrixTokensForAgent(card, status, primary));
  archApplyCharacter(el, status, primary, opts);
  panelFxSync(el);
}

function execEdgeClasses() {
  document.querySelectorAll('#arch-world .edge-group').forEach((group) => {
    const task = execTaskFor(group.dataset.edgeAgent);
    const active = !!(task && !EXEC_TERMINAL.has(task.state));
    group.classList.toggle('exec-live', active && group.dataset.edgeKind === 'dispatch' && task.state !== 'waiting');
    group.classList.toggle('exec-wait', !!(task && (task.state === 'waiting' || task.state === 'cancelling')));
  });
}

function execPaintOutput(effects) {
  const pre = $('#exec-output');
  if (!pre) return;
  const id = pre.dataset.task;
  const text = effects.filter((fx) => fx.kind === 'output' && fx.taskId === id).map((fx) => fx.text).join('');
  if (!text) return;
  const nearBottom = pre.scrollHeight - pre.scrollTop - pre.clientHeight < 28;
  const empty = pre.querySelector('.exec-output-empty');
  if (empty) empty.remove();
  const chunk = document.createElement('span');
  chunk.className = 'exec-chunk';
  chunk.textContent = text;
  pre.appendChild(chunk);
  while (pre.childNodes.length > 400) pre.removeChild(pre.firstChild);
  const follow = $('#exec-new-output');
  if (nearBottom) {
    pre.scrollTop = pre.scrollHeight;
    EXEC.newOutput = 0;
    if (follow) follow.hidden = true;
  } else {
    EXEC.newOutput += text.length;
    if (follow) {
      follow.hidden = false;
      follow.textContent = `New output (${Math.max(1, Math.round(EXEC.newOutput / 1024))} KB) — follow`;
    }
  }
}

function execInspectorTracks(effects) {
  const sel = ARCH_UI.selection || {};
  // The failures list, current task list and review gate follow structural
  // events; output-only bursts skip them.
  if (sel.kind === 'failures' || sel.kind === 'exec-task') return true;
  if (EXEC.mode === 'live' && (sel.kind === 'orchestrator' || sel.kind === 'gate' || sel.kind === 'hermes' || sel.kind === 'jev')) return true;
  if (EXEC.mode === 'sim' && ['orchestrator', 'hermes', 'jev', 'gate'].includes(sel.kind)) return true;
  const agent = sel.kind === 'agent' ? sel.id : sel.kind === 'connection' ? sel.agentId : null;
  return !!agent && effects.some((fx) => fx.agent === agent || fx.from === agent);
}

function execRerenderInspector() {
  const el = $('#arch-inspector');
  const top = el ? el.scrollTop : 0;
  const pre = $('#exec-output');
  const preTop = pre ? pre.scrollTop : null;
  const focused = el && el.contains(document.activeElement) ? document.activeElement : null;
  const focusSel = focused ? (focused.id ? '#' + focused.id : focused.hasAttribute('data-close-drawer') ? '[data-close-drawer]' : null) : null;
  renderArchInspector();
  if (el) el.scrollTop = top;
  const next = $('#exec-output');
  if (next && preTop != null) next.scrollTop = preTop;
  if (focusSel && el) {
    const restored = el.querySelector(focusSel);
    if (restored) restored.focus({ preventScroll: true });
  }
}

/* motion: purely decorative, bounded, never awaited */

function execMotion() {
  return MOTION ? MOTION.motion() : null;
}

/* panel activity lifecycle: one GSAP timeline per working panel.
   Orbit + perimeter sweep + badge pulse stay coordinated, start only on entry
   into a working state, and never restart on output updates. CSS owns every
   color; GSAP owns only rotation, position and opacity. Anime.js never
   touches these properties (it only fades the Fleet spark bars). */
const PANEL_FX = new Map();
let panelFxObserver = null;

function panelFxGsap() {
  if (MOTION && typeof MOTION.hasGsap === 'function' && !MOTION.hasGsap()) return null;
  const g = typeof window !== 'undefined' ? window.gsap : null;
  return g && typeof g.timeline === 'function' && typeof g.to === 'function' ? g : null;
}
function panelFxAllowed() {
  if (typeof document !== 'undefined' && document.hidden) return false;
  if (!ARCH_UI.motion || ARCH_UI.paused || !archVisible()) return false;
  return !!panelFxGsap();
}
function panelFxIndex(el) {
  const parent = el && el.parentElement;
  const panels = parent ? [...parent.querySelectorAll('.agent-panel, .coord-panel')] : [el];
  const at = panels.indexOf(el);
  return at < 0 ? 0 : at;
}
function panelFxPhase(el, slot) {
  const raw = cssVarOf(el, '--phase');
  const parsed = raw ? parseFloat(raw) : NaN;
  if (Number.isFinite(parsed)) return Math.abs(parsed);
  return (Math.max(0, slot || 0) % 8) * 0.37;
}
function panelFxBuildSweep(el) {
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  if (!w || !h || w < 40 || h < 40) return null;
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'panel-sweep');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  const inset = 2;
  const path = document.createElementNS(NS, 'rect');
  path.setAttribute('x', String(inset));
  path.setAttribute('y', String(inset));
  path.setAttribute('width', String(Math.max(8, w - inset * 2)));
  path.setAttribute('height', String(Math.max(8, h - inset * 2)));
  path.setAttribute('rx', '13');
  path.setAttribute('fill', 'none');
  path.setAttribute('class', 'sweep-path');
  const trail = document.createElementNS(NS, 'circle');
  trail.setAttribute('r', '4');
  trail.setAttribute('class', 'sweep-trail');
  const head = document.createElementNS(NS, 'circle');
  head.setAttribute('r', '2.2');
  head.setAttribute('class', 'sweep-head');
  svg.append(path, trail, head);
  el.prepend(svg);
  let len = 0;
  try { len = path.getTotalLength(); } catch { len = 0; }
  if (!len) { svg.remove(); return null; }
  const sweep = { svg, path, head, trail, len };
  panelFxPlace(sweep, 0);
  return sweep;
}
function panelFxPlace(sweep, p) {
  if (!sweep || !sweep.len) return;
  try {
    const q = (((p % 1) + 1) % 1);
    const pt = sweep.path.getPointAtLength(q * sweep.len);
    sweep.head.setAttribute('cx', pt.x.toFixed(1));
    sweep.head.setAttribute('cy', pt.y.toFixed(1));
    const bt = sweep.path.getPointAtLength(((q + 1 - 0.055) % 1) * sweep.len);
    sweep.trail.setAttribute('cx', bt.x.toFixed(1));
    sweep.trail.setAttribute('cy', bt.y.toFixed(1));
  } catch {}
}
function panelFxAttachPulse(g, record) {
  const dot = record.el.querySelector('.exec-badge .exec-pulse');
  if (!dot || record.pulseEl === dot) return;
  if (record.pulseTween) { try { record.pulseTween.kill(); } catch {} record.pulseTween = null; }
  record.pulseEl = dot;
  const dur = 2.0 + (record.slot % 3) * 0.15;
  g.set(dot, { opacity: 0.45, scale: 0.82, transformOrigin: '50% 50%' });
  const tween = g.to(dot, { opacity: 1, scale: 1.12, duration: dur / 2, yoyo: true, repeat: -1, ease: 'sine.inOut' });
  tween.progress((record.phase % dur) / dur);
  record.pulseTween = tween;
  if (record.timeline) record.timeline.add(tween, 0);
}
function panelFxStart(el) {
  const g = panelFxGsap();
  if (!g || PANEL_FX.has(el) || !el.isConnected) return;
  const slot = panelFxIndex(el);
  const record = { el, slot, phase: panelFxPhase(el, slot), timeline: g.timeline(), sweep: null, pulseTween: null, pulseEl: null };
  const ring = el.querySelector('.orbit-ring');
  if (ring) {
    const dur = 3.1 + (slot % 4) * 0.2;
    const tween = g.to(ring, { rotation: '+=360', duration: dur, repeat: -1, ease: 'none' });
    tween.progress((record.phase % dur) / dur);
    record.timeline.add(tween, 0);
  }
  const sweep = panelFxBuildSweep(el);
  if (sweep) {
    record.sweep = sweep;
    const proxy = { p: 0 };
    const dur = 4.1 + (slot % 5) * 0.18;
    const tween = g.to(proxy, { p: 1, duration: dur, repeat: -1, ease: 'none', onUpdate: () => panelFxPlace(sweep, proxy.p) });
    tween.progress((record.phase % dur) / dur);
    record.timeline.add(tween, 0);
    panelFxPlace(sweep, proxy.p);
  }
  panelFxAttachPulse(g, record);
  el.classList.add('is-gsap');
  PANEL_FX.set(el, record);
  panelFxObserve(el);
}
function panelFxStop(el) {
  const record = PANEL_FX.get(el);
  el.classList.remove('is-gsap');
  panelFxUnobserve(el);
  if (!record) return;
  PANEL_FX.delete(el);
  try { if (record.timeline) record.timeline.kill(); } catch {}
  if (record.sweep && record.sweep.svg) record.sweep.svg.remove();
  const g = panelFxGsap();
  if (g) {
    try {
      if (record.pulseEl && record.pulseEl.isConnected) g.set(record.pulseEl, { clearProps: 'opacity,scale' });
      const ring = el.querySelector('.orbit-ring');
      if (ring) g.set(ring, { clearProps: 'rotation' });
    } catch {}
  }
}
function panelFxSync(el) {
  if (!el || !el.isConnected) return;
  if (el.dataset.activity === 'working' && panelFxAllowed()) {
    if (!PANEL_FX.has(el)) panelFxStart(el);
    else {
      const record = PANEL_FX.get(el);
      const dot = el.querySelector('.exec-badge .exec-pulse');
      if (dot !== record.pulseEl) {
        const g = panelFxGsap();
        if (g) panelFxAttachPulse(g, record);
      }
    }
  } else if (PANEL_FX.has(el)) {
    panelFxStop(el);
  }
}
function panelFxSyncAll() {
  const panels = [...document.querySelectorAll('#arch-world .agent-panel, #arch-world .coord-panel')];
  for (const el of panels) panelFxSync(el);
  const working = panels.filter((el) => el.dataset.activity === 'working').length;
  const root = document.querySelector('#arch-root');
  if (root) {
    if (working > 4) root.dataset.fxDensity = 'calm';
    else delete root.dataset.fxDensity;
  }
  for (const record of PANEL_FX.values()) {
    if (record.sweep && record.sweep.trail) record.sweep.trail.style.display = working > 4 ? 'none' : '';
  }
}
function panelFxSetPaused(paused) {
  for (const record of PANEL_FX.values()) {
    try {
      if (!record.timeline) continue;
      if (paused) record.timeline.pause();
      else record.timeline.play();
    } catch {}
  }
}
function panelFxClear() {
  for (const el of [...PANEL_FX.keys()]) panelFxStop(el);
  const root = document.querySelector('#arch-root');
  if (root) delete root.dataset.fxDensity;
}
function panelFxObserve(el) {
  if (typeof ResizeObserver === 'undefined') return;
  if (!panelFxObserver) {
    panelFxObserver = new ResizeObserver((entries) => {
      for (const entry of entries) panelFxResize(entry.target);
    });
  }
  try { panelFxObserver.observe(el); } catch {}
}
function panelFxUnobserve(el) {
  try { if (panelFxObserver) panelFxObserver.unobserve(el); } catch {}
}
function panelFxResize(el) {
  const record = PANEL_FX.get(el);
  if (!record || !record.sweep || !record.sweep.svg.isConnected) return;
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  if (!w || !h) return;
  const inset = 2;
  record.sweep.svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  record.sweep.path.setAttribute('width', String(Math.max(8, w - inset * 2)));
  record.sweep.path.setAttribute('height', String(Math.max(8, h - inset * 2)));
  try { record.sweep.len = record.sweep.path.getTotalLength(); } catch {}
}
// After visibility, pause or motion changes: re-read execution state, drop
// stale timelines, start missing ones. State always leads; motion follows.
function execReconcileFx() {
  if (!archVisible() || !ARCH_UI.model) { panelFxClear(); return; }
  document.querySelectorAll('#arch-world [data-arch-agent]').forEach((el) => execPatchCard(el, execTaskFor(el.dataset.archAgent), { replay: true }));
  if (EXEC.mode === 'sim') execPaintSimPanels();
  panelFxSyncAll();
}

function execAnimate(effects) {
  if (!effects.length) return;
  // State already landed via execPaint; hidden tabs skip animation entirely
  // so no backlog replays on return.
  if (typeof document !== 'undefined' && document.hidden) return;
  const motion = execMotion();
  for (const fx of effects) {
    if (fx.kind === 'output') continue;
    if (fx.kind === 'assign') execPulse(fx, 'dispatch');
    else if (fx.kind === 'return') execPulse(fx, 'result');
    else if (fx.kind === 'complete') execSettle(fx.agent, true);
    else if (fx.kind === 'fail') execSettle(fx.agent, false);
    else if (fx.kind === 'tool') execFlash(fx.agent, 'exec-tool-flash', 650);
    else if (fx.kind === 'handoff') execHandoff(fx);
    else if (fx.kind === 'collab') execCollab(fx);
    else if (fx.kind === 'orchestrator-dispatch') execOrchestratorDispatch(fx);
    else if (fx.kind === 'objective') execObjective();
  }
  // Keep the singleton bounded: drop references to finished timelines.
  if (motion && motion.motionAllowed && !motion.motionAllowed()) motion.clear();
}

function execOneShot(el, cls, ms) {
  if (!el) return;
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
  setTimeout(() => el.classList.remove(cls), ms);
}

function execFlash(agent, cls, ms) {
  if (!agent) return;
  execOneShot(document.querySelector(`#arch-world [data-arch-agent="${String(agent).replace(/"/g, '')}"]`), cls, ms);
}

function execCollab(fx) {
  const fromJev = (fx.from || (fx.direction === 'left' ? 'jev' : 'hermes')) === 'jev';
  const link = document.querySelector('#arch-world .collab-link');
  const text = $('#exec-collab-label');
  if (text) { text.textContent = fromJev ? 'decision' : 'routing check'; text.title = fx.label || ''; }
  const fromEl = document.querySelector(fromJev ? '#arch-world [data-arch-jev]' : '#arch-world [data-arch-hermes]');
  const toEl = document.querySelector(fromJev ? '#arch-world [data-arch-hermes]' : '#arch-world [data-arch-jev]');
  const pathEl = link ? link.querySelector(fromJev ? '[data-collab-path="jev-hermes"]' : '[data-collab-path="hermes-jev"]') : null;
  const motion = execMotion();
  if (!motion || !MOTION) {
    execOneShot(link, fromJev ? 'pulse-left' : 'pulse-right', 1000);
    execOneShot(fromEl, 'is-talking', 900);
    return;
  }
  // Parallel paths keep simultaneous two-way traffic unambiguous.
  const packets = link ? link.querySelector('[data-collab-packets]') : null;
  if (!pathEl || !packets || !ARCH_UI.motion || ARCH_UI.paused) {
    execOneShot(link, fromJev ? 'pulse-left' : 'pulse-right', 1000);
    motion.senderPulse(fromEl);
    setTimeout(() => motion.recipientAck(toEl), 180);
    return;
  }
  motion.send({
    fromEl,
    toEl,
    pathEl: null,
    edgeGroup: null,
    edgeId: MOTION.coalesceKey(fx),
    tone: 'coord',
    color: fromJev ? coordAccent('jev') : coordAccent('hermes'),
    ackColor: fromJev ? coordAccent('hermes') : coordAccent('jev'),
    label: '',
    motion: false
  });
  collabPacket(pathEl, packets, fromJev, MOTION.labelForFx(fx));
  execOneShot(link, fromJev ? 'pulse-left' : 'pulse-right', 900);
}

function collabPacket(pathEl, layer, fromJev, label) {
  if (!pathEl || !layer) return;
  let len = 0;
  try { len = pathEl.getTotalLength(); } catch { return; }
  if (!len || !MOTION || !window.gsap || typeof window.gsap.to !== 'function') return;
  const NS = 'http://www.w3.org/2000/svg';
  const head = document.createElementNS(NS, 'circle');
  head.setAttribute('r', '2.4');
  head.setAttribute('class', 'collab-packet' + (fromJev ? ' from-jev' : ' from-hermes'));
  layer.appendChild(head);
  while (layer.childElementCount > 4) layer.firstChild.remove();
  const duration = Math.max(0.35, Math.min(0.7, MOTION.packetDuration(len) / 1000));
  const prog = { p: 0 };
  const place = (p) => {
    try {
      const pt = pathEl.getPointAtLength(p * len);
      head.setAttribute('cx', String(pt.x));
      head.setAttribute('cy', String(pt.y));
    } catch {}
  };
  place(0);
  if (label) head.innerHTML = `<title>${esc(label)}</title>`;
  window.gsap.to(prog, {
    p: 1,
    duration,
    ease: 'power1.inOut',
    onUpdate: () => place(prog.p),
    onComplete: () => head.remove()
  });
}

function execPulse(fx, kind) {
  const agent = typeof fx === 'string' ? fx : fx.agent;
  if (!agent) return;
  const safe = String(agent).replace(/"/g, '');
  const group = document.querySelector(`#arch-world .edge-group[data-edge-kind="${kind}"][data-edge-agent="${safe}"]`);
  const path = group && group.querySelector('.edge');
  const hermes = document.querySelector('#arch-world [data-arch-hermes]');
  const worker = document.querySelector(`#arch-world [data-arch-agent="${safe}"]`);
  const gate = document.querySelector('#arch-world [data-select-gate]');
  const fromEl = kind === 'dispatch' ? hermes : worker;
  const toEl = kind === 'dispatch' ? worker : gate;
  const motion = execMotion();
  const label = MOTION ? MOTION.labelForFx(typeof fx === 'string' ? { kind: kind === 'dispatch' ? 'assign' : 'return', agent } : fx) : '';
  const hermesColor = coordAccent('hermes');
  const agentColor = workerAccent(agent);
  const pulsePort = () => {
    if (kind !== 'dispatch' || !hermes) return;
    const port = hermes.querySelector('.coord-port');
    if (port) execOneShot(port, 'is-sending', 340);
  };
  if (!motion || !MOTION || !ARCH_UI.motion || ARCH_UI.paused || ARCH_UI.mode !== 'canvas') {
    if (group) execOneShot(group, 'is-static-flash', 850);
    if (motion) {
      motion.senderPulse(fromEl, kind === 'dispatch' ? hermesColor : agentColor);
      setTimeout(() => motion.recipientAck(toEl, agentColor), 150);
    } else {
      if (fromEl) execOneShot(fromEl, 'is-talking', 700);
      if (toEl) setTimeout(() => execOneShot(toEl, 'is-receiving', 600), 150);
    }
    pulsePort();
    return;
  }
  pulsePort();
  motion.send({
    fromEl,
    toEl,
    pathEl: path,
    edgeGroup: group,
    edgeId: (kind === 'dispatch' ? 'dispatch:' : 'result:') + safe,
    tone: kind === 'dispatch' ? 'flow' : 'result',
    color: kind === 'dispatch' ? hermesColor : agentColor,
    ackColor: agentColor,
    label,
    motion: true
  });
}

function execHandoff(fx) {
  const motion = execMotion();
  const toEl = fx.agent ? document.querySelector(`#arch-world [data-arch-agent="${String(fx.agent).replace(/"/g, '')}"]`) : null;
  const fromEl = fx.from ? document.querySelector(`#arch-world [data-arch-agent="${String(fx.from).replace(/"/g, '')}"]`) : null;
  // No direct agent→agent edge exists, so show sender + recipient pulses
  // without inventing a connection.
  if (motion) {
    motion.senderPulse(fromEl || toEl, workerAccent(fx.from || fx.agent));
    setTimeout(() => motion.recipientAck(toEl, workerAccent(fx.agent)), 180);
  }
  execFlash(fx.agent, 'exec-handoff', 1100);
  if (fx.from) execFlash(fx.from, 'exec-handoff', 1100);
}

function execObjective() {
  const anchor = document.querySelector('#arch-world [data-dispatch-anchor]');
  const orch = document.querySelector('#arch-world [data-arch-orchestrator]');
  const hermes = document.querySelector('#arch-world [data-arch-hermes]');
  const motion = execMotion();
  if (!motion || !MOTION) {
    execOneShot(orch, 'objective-arrive', 900);
    return;
  }
  motion.senderPulse(anchor || orch);
  setTimeout(() => motion.recipientAck(hermes), 200);
  execOneShot(orch, 'objective-arrive', 850);
}

function execOrchestratorDispatch(fx) {
  const anchor = document.querySelector('#arch-world [data-dispatch-anchor]');
  const orch = document.querySelector('#arch-world [data-arch-orchestrator]');
  const target = document.querySelector(fx.to === 'jev' ? '#arch-world [data-arch-jev]' : '#arch-world [data-arch-hermes]');
  const motion = execMotion();
  if (!motion || !MOTION) {
    execOneShot(anchor || orch, 'is-talking', 700);
    if (target) setTimeout(() => execOneShot(target, 'is-receiving', 600), 160);
    return;
  }
  // The Orchestrator is a container, not a process: the header anchor is the
  // sender, and the packet travels inside the container to the child panel.
  const pathEl = orchestratorDispatchPath(fx.to);
  motion.send({
    fromEl: anchor || orch,
    toEl: target,
    pathEl,
    edgeGroup: null,
    edgeId: MOTION.coalesceKey(fx),
    tone: 'coord',
    color: orchAccent(),
    ackColor: coordAccent(fx.to === 'jev' ? 'jev' : 'hermes'),
    label: MOTION.labelForFx(fx),
    motion: ARCH_UI.motion && !ARCH_UI.paused
  });
  if (pathEl) setTimeout(() => pathEl.remove(), 1400);
}

function orchestratorDispatchPath(to) {
  try {
    const world = $('#arch-world');
    const svg = $('#arch-edges');
    const layer = $('#arch-pulse-layer');
    const anchor = document.querySelector('#arch-world [data-dispatch-anchor]');
    const target = document.querySelector(to === 'jev' ? '#arch-world [data-arch-jev]' : '#arch-world [data-arch-hermes]');
    if (!world || !svg || !layer || !anchor || !target || ARCH_UI.mode !== 'canvas') return null;
    const a = archOffsetIn(anchor, world);
    const t = archOffsetIn(target, world);
    const x1 = a.left + a.width / 2;
    const y1 = a.top + a.height / 2;
    const x2 = t.left + t.width / 2;
    const y2 = t.top + 6;
    const midY = (y1 + y2) / 2;
    const d = AM ? AM.routePath([{ x: x1, y: y1 }, { x: x1, y: midY }, { x: x2, y: midY }, { x: x2, y: y2 }], 6) : `M ${x1} ${y1} L ${x2} ${y2}`;
    const NS = 'http://www.w3.org/2000/svg';
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', d);
    path.setAttribute('class', 'orch-dispatch-path');
    path.setAttribute('aria-hidden', 'true');
    layer.appendChild(path);
    return path;
  } catch {
    return null;
  }
}

function execSettle(agent, ok) {
  if (!agent) return;
  const el = document.querySelector(`#arch-world [data-arch-agent="${String(agent).replace(/"/g, '')}"]`);
  const motion = execMotion();
  if (motion && MOTION) motion.settle(el, ok);
  execOneShot(el, ok ? 'exec-done' : 'exec-fail', ok ? 1000 : 850);
}

/* simulation world: same classes and data attributes as the live map */

function simCards() {
  const store = EXEC.simStore;
  return (EXEC.sim ? EXEC.sim.agents : []).map((a) => {
    const summary = store && EM.agentRunSummary ? EM.agentRunSummary(store, a.id, null) : null;
    const task = summary ? summary.primary : (store ? EM.taskForAgent(store, a.id) : null);
    const state = task ? EXEC_CARD_STATE[task.state] || 'idle' : 'idle';
    return {
      sim: true,
      id: a.id,
      lane: `${a.label} · ${a.lane}`,
      model: a.model,
      provider: 'sim',
      state,
      stateLabel: task ? EM.LABELS[task.state] : 'Idle',
      tone: task ? EM.TONES[task.state] : 'idle',
      task: task ? task.label : 'Awaiting assignment from Hermes',
      reason: task && task.reason ? task.reason : '',
      metrics: [{ label: 'simulated', value: 'no model', tone: 'amber' }],
      progress: null,
      latest: null
    };
  });
}

function buildSimModel() {
  if (!EXEC.sim) simReset(EXEC.scenario);
  return { sim: true, project: null, planState: null, cards: simCards(), laneRows: [], taskIndex: [], blockers: [], handoffs: [], orchestrator: { active: false, stage: { key: 'execute' } } };
}

function simCoordState(kind) {
  const store = EXEC.simStore;
  if (kind === 'hermes') {
    if (execScopedTasks(store).some((t) => !EXEC_TERMINAL.has(t.state))) return { state: 'running', tone: 'cyan', stateLabel: 'Coordinating' };
    if (store.run.state === 'completed') return { state: 'completed', tone: 'mint', stateLabel: 'Run complete' };
    if (store.run.state === 'running') return { state: 'running', tone: 'cyan', stateLabel: 'Planning' };
    return { state: 'idle', tone: 'idle', stateLabel: 'Idle' };
  }
  const last = [...store.events].reverse().find((e) => e.type === 'collab');
  if (last && last.from === 'hermes' && EXEC.clock && EXEC.clock.t - last.at < 1200) return { state: 'running', tone: 'cyan', stateLabel: 'Checking' };
  return { state: 'idle', tone: 'idle', stateLabel: 'On demand' };
}

/*
 * Who is working in the simulation, by the same rules as the live panel: the Orchestrator while a
 * run is going or tasks are open, Hermes while it is coordinating, and JEV while a routing check is
 * in flight, or while tasks are open once a check has happened.
 */
function simWorking() {
  const store = EXEC.simStore;
  const open = execScopedTasks(store).some((t) => !EXEC_TERMINAL.has(t.state));
  const checked = store.events.some((e) => e.type === 'collab');
  return {
    orchestrator: store.run.state === 'running' || open,
    hermes: simCoordState('hermes').state === 'running',
    jev: simCoordState('jev').state === 'running' || (checked && open)
  };
}

/* The Matrix layer of the three coordinator panels, painted by the same painter the live panel uses. */
function simPaintMatrix() {
  const store = EXEC.simStore;
  const tasks = execScopedTasks(store);
  const running = tasks.filter((t) => t.state === 'running').length;
  const failed = tasks.filter((t) => t.state === 'failed').length;
  const lastCheck = [...store.events].reverse().find((e) => e.type === 'collab');
  const paint = (selector, tokens) => execPaintPanelMatrix(document.querySelector('#arch-world ' + selector), tokens);
  paint('[data-arch-orchestrator]', archMatrixTokensForOrchestrator({
    orchestrator: { objective: store.run.objective, execution: { scope: { running, failed } } },
    project: { name: EXEC.sim.title }
  }));
  paint('[data-arch-hermes]', archMatrixTokensForHermes({
    assignments: tasks.map((t) => ({ id: t.id, lane: t.lane })),
    stateLabel: simCoordState('hermes').stateLabel
  }));
  paint('[data-arch-jev]', archMatrixTokensForJev({
    stateLabel: simCoordState('jev').stateLabel,
    detail: lastCheck ? lastCheck.label : ''
  }));
}

function simHermesActivity() {
  const last = [...EXEC.simStore.events].reverse().find((e) => ['task.assigned', 'task.retry', 'handoff', 'collab', 'run.started', 'run.ended'].includes(e.type));
  if (!last) return '<span class="coord-live-dot" aria-hidden="true"></span><b>Idle</b><span>waiting for an objective</span>';
  const text = last.type === 'task.assigned' ? `assigned ${last.taskId} → ${last.agent}`
    : last.type === 'task.retry' ? `re-assigned ${last.taskId} → ${last.agent}`
      : last.type === 'handoff' ? `handed ${last.from} output to ${last.taskId}`
        : last.type === 'collab' ? (last.from === 'jev' ? 'received the JEV decision' : 'asked JEV for a routing check')
          : last.type === 'run.started' ? 'arranging the objective into tasks' : 'collected every result';
  return `<span class="coord-live-dot" aria-hidden="true"></span><b>${esc(simCoordState('hermes').stateLabel)}</b><span>${esc(text)}</span>`;
}

function jevLatestInner() {
  const store = execStore();
  const ev = EM && store && typeof EM.latestCollabEvent === 'function' ? EM.latestCollabEvent(store.events) : null;
  if (!ev) {
    const coordination = execCoordinationSummary(ARCH_PROJECT || null);
    const jev = coordination && coordination.jev;
    if (jev && jev.observed) {
      return `<p><b>${esc(jev.stateLabel)}</b> · ${esc(jev.detail || 'JEV check recorded')}</p>`;
    }
    return '<p class="coord-quiet">Not observed — no JEV check is recorded in this view</p>';
  }
  const dir = ev.from === 'jev' ? 'JEV → Hermes' : 'Hermes → JEV';
  const when = ev.at && typeof ev.at === 'string' && EM.timeAgo ? EM.timeAgo(ev.at) : '';
  return `<p><b>${esc(dir)}</b> · ${esc(ev.label || 'routing check')}${when ? ` · <span class="coord-quiet">${esc(when)}</span>` : ''}</p>`;
}

function execPaintJevLatest() {
  const el = $('#arch-jev-latest');
  if (!el) return;
  const html = jevLatestInner();
  if (el.dataset.sig !== html) {
    el.dataset.sig = html;
    el.innerHTML = html;
    el.title = el.textContent.trim();
  }
}

function simJevActivity() {
  const last = [...EXEC.simStore.events].reverse().find((e) => e.type === 'collab');
  if (!last) return '<span class="coord-live-dot" aria-hidden="true"></span><b>On demand</b><span>no routing check requested yet</span>';
  return `<span class="coord-live-dot" aria-hidden="true"></span><b>${last.from === 'jev' ? 'Answered' : 'Checking'}</b><span>${esc(last.label || '')}</span>`;
}

function simAssignments() {
  const tasks = execScopedTasks(EXEC.simStore);
  if (!tasks.length) return '<span class="coord-quiet">No assignments yet</span>';
  return `<ul class="exec-assign">${tasks.map((t) => `<li class="${EM.TONES[t.state]}"><span class="mdot"></span><b>${esc(t.id)}</b><span>${esc(t.agent || '—')}</span><em>${esc(EM.LABELS[t.state])}</em></li>`).join('')}</ul>`;
}

function simRunChip() {
  const run = EXEC.simStore.run;
  const tone = run.state === 'running' ? 'cyan' : run.state === 'completed' ? 'mint' : 'idle';
  const label = run.state === 'running' ? 'Running' : run.state === 'completed' ? 'Completed' : 'Ready';
  return `<span class="state-chip ${tone}" id="exec-run-chip">${archStateGlyph(run.state === 'completed' ? 'completed' : run.state === 'running' ? 'running' : 'idle')}${label}</span>`;
}

function simOrchestratorHtml() {
  const store = EXEC.simStore;
  const sel = ARCH_UI.selection.kind;
  const working = simWorking();
  const matrix = '<div class="panel-matrix-bg" data-panel-matrix aria-hidden="true"></div>';
  return `<section class="orchestrator-panel is-sim ${sel === 'orchestrator' ? 'is-selected' : ''} ${working.orchestrator ? 'is-active' : ''}" data-arch-orchestrator data-activity="${working.orchestrator ? 'working' : 'idle'}" aria-label="Orchestrator — simulation, no models running">
    ${matrix}
    <div class="orch-top">
      <span class="orch-role"><span class="orch-core">${archOrchestrationSymbol()}<span class="core-ring" aria-hidden="true"></span></span>Orchestrator<span class="orch-dispatch-anchor" data-dispatch-anchor aria-hidden="true" title="Dispatch anchor — Orchestrator events originate here"><i></i></span></span>
      <div class="orch-headline"><h3>${esc(EXEC.sim.title)}</h3><span>simulation · Hermes + JEV · no models running</span></div>
      ${simRunChip()}
      <button type="button" class="orch-inspect" data-inspect="orchestrator" aria-label="Inspect the simulated run">Inspect</button>
    </div>
    <div class="orch-overview"><div class="orch-overview-main">
      <span class="field-label">Shared objective</span>
      <p class="orch-objective" id="exec-objective">${esc(store.run.objective || 'Press Play to send the objective to the Orchestrator.')}</p>
      <div class="exec-run-line" id="exec-run-line">${execRunLine()}</div>
    </div></div>
    <div class="orch-coordination" aria-label="Hermes and JEV inside the Orchestrator">
      <article class="coord-panel hermes ${sel === 'hermes' ? 'is-selected' : ''}" data-arch-hermes data-activity="${working.hermes ? 'working' : simCoordState('hermes').state}" aria-labelledby="sim-hermes-title">
        ${matrix}
        <div id="exec-hermes-head">${archCoordPanelHead('hermes', 'Hermes', 'Agent Coordinator', simCoordState('hermes'), sel === 'hermes')}</div>
        <h5 id="sim-hermes-title" class="sr-only">Hermes, Agent Coordinator (simulated)</h5>
        <p class="coord-desc">Arranges the objective into tasks and assigns them to agent models through the dispatch port.</p>
        <div class="coord-activity is-live" id="exec-hermes-activity">${simHermesActivity()}</div>
        <div class="coord-block"><span class="field-label">Assignments</span><div id="exec-hermes-assign">${simAssignments()}</div></div>
        <span class="coord-port" aria-hidden="true"><i></i><span>Dispatch port</span></span>
      </article>
      <div class="collab-link" data-collaboration-live="true" role="img" aria-label="Hermes and JEV collaboration link, simulated">
        <svg viewBox="0 0 44 22" aria-hidden="true"><path class="collab-path upper" data-collab-path="hermes-jev" d="M6 8h32"/><path class="collab-path lower" data-collab-path="jev-hermes" d="M38 14H6"/><path class="collab-arrow right" d="M38 8l-5-3v6z"/><path class="collab-arrow left" d="M6 14l5-3v6z"/><g class="collab-packets" data-collab-packets></g></svg>
        <span id="exec-collab-label">routing check</span>
        <small>simulated</small>
      </div>
      <article class="coord-panel jev ${sel === 'jev' ? 'is-selected' : ''}" data-arch-jev data-activity="${working.jev ? 'working' : simCoordState('jev').state}" aria-labelledby="sim-jev-title">
        ${matrix}
        <div id="exec-jev-head">${archCoordPanelHead('jev', 'JEV', 'Orchestration Partner', simCoordState('jev'), sel === 'jev')}</div>
        <h5 id="sim-jev-title" class="sr-only">JEV, Orchestration Partner (simulated)</h5>
        <p class="coord-desc">Checks Hermes's routing decisions on request. It never dispatches to agents.</p>
        <div class="coord-activity" id="exec-jev-activity">${simJevActivity()}</div>
      </article>
    </div>
    <div class="orch-foot"><span><b>Simulator</b> — scripted events only · no models, CLIs, Orca session or credentials are used</span></div>
  </section>`;
}

function simGateHtml() {
  const tasks = execScopedTasks(EXEC.simStore);
  const done = tasks.filter((t) => t.state === 'completed').length;
  const failed = tasks.filter((t) => t.state === 'failed').length;
  const selected = ARCH_UI.selection.kind === 'gate';
  return `<button type="button" class="gate-panel ${selected ? 'is-selected' : ''}" data-select-gate id="exec-sim-gate" aria-pressed="${selected ? 'true' : 'false'}" aria-label="Inspect simulated results, ${done} returned">
    <span class="gate-mark" aria-hidden="true"><svg viewBox="0 0 16 16"><path d="M8 1.8l5 2v4.1c0 3-2 5.1-5 6.3-3-1.2-5-3.3-5-6.3V3.8l5-2z"/><path d="M5.6 8l1.7 1.7 3.2-3.3"/></svg></span>
    <span class="gate-title"><b>Result collection</b><span>simulated results return here</span></span>
    <span class="gate-stats"><span class="gate-stat mint"><b>${done}</b>returned</span><span class="gate-stat coral"><b>${failed}</b>failed</span><span class="gate-stat"><b>${tasks.length}</b>tasks</span></span>
    <span class="gate-note">simulation · select for details</span>
  </button>`;
}

function execPaintSimPanels() {
  const set = (id, html) => { const el = $(id); if (el) el.innerHTML = html; };
  const sel = ARCH_UI.selection.kind;
  const hState = simCoordState('hermes');
  const jState = simCoordState('jev');
  set('#exec-hermes-head', archCoordPanelHead('hermes', 'Hermes', 'Agent Coordinator', hState, sel === 'hermes'));
  set('#exec-jev-head', archCoordPanelHead('jev', 'JEV', 'Orchestration Partner', jState, sel === 'jev'));
  set('#exec-hermes-activity', simHermesActivity());
  set('#exec-jev-activity', simJevActivity());
  set('#exec-hermes-assign', simAssignments());
  const working = simWorking();
  const oPanel = document.querySelector('#arch-world [data-arch-orchestrator]');
  if (oPanel) {
    oPanel.classList.toggle('is-active', working.orchestrator);
    oPanel.dataset.activity = working.orchestrator ? 'working' : 'idle';
  }
  const hPanel = document.querySelector('#arch-world [data-arch-hermes]');
  if (hPanel) {
    hPanel.dataset.activity = working.hermes ? 'working' : hState.state;
    panelFxSync(hPanel);
  }
  const jPanel = document.querySelector('#arch-world [data-arch-jev]');
  if (jPanel) {
    jPanel.dataset.activity = working.jev ? 'working' : jState.state;
    panelFxSync(jPanel);
  }
  simPaintMatrix();
  const objective = $('#exec-objective');
  if (objective && EXEC.simStore.run.objective) objective.textContent = EXEC.simStore.run.objective;
  const chip = $('#exec-run-chip');
  if (chip) chip.outerHTML = simRunChip();
  const gate = $('#exec-sim-gate');
  if (gate) gate.outerHTML = simGateHtml();
}

function renderSimHeader(model) {
  const heading = $('#arch-heading');
  const subtitle = $('#arch-subtitle');
  const meta = $('#arch-map-meta');
  if (heading) heading.textContent = 'Simulator';
  if (subtitle) subtitle.textContent = `${EXEC.sim.title}. A scripted demonstration of the orchestration flow: nothing is dispatched, and no model, CLI login, Orca session or API key is used.`;
  archSetStatus($('#arch-overall'), archOverall(model));
  if (meta) meta.textContent = `${model.cards.length} simulated agent panels · scenario “${EXEC.sim.title}”`;
  const live = $('#arch-live');
  if (live) { live.className = 'live-indicator sim'; live.innerHTML = '<i></i><span>simulated</span>'; }
  const conditions = $('#arch-conditions');
  if (conditions) conditions.innerHTML = '';
  const ctxMeta = $('#arch-ctx-meta');
  if (ctxMeta) ctxMeta.textContent = `scenario · ${EXEC.sim.title}`;
  for (const id of ['arch-project-details', 'arch-project-browser']) {
    const disclosure = document.getElementById(id);
    if (disclosure) { disclosure.hidden = true; disclosure.open = false; }
  }
  document.title = 'Simulator · agent2mind command';
}

function renderSimMap(model) {
  const world = $('#arch-world');
  if (!world) return;
  panelFxClear();
  world.innerHTML = `${simOrchestratorHtml()}
    <div class="agent-grid" aria-label="Simulated agent panels">${model.cards.map((card, index) => archAgentCard(card, index)).join('')}</div>
    ${simGateHtml()}
    ${archEdgesSvg()}`;
  applyArchSelection();
  identityEnsureFor(model);
  archSyncCharactersAfterRender();
  panelFxSyncAll();
  simPaintMatrix();
  archApplyActiveFilter();
}

/* inspector + timeline */

function execOutputPre(task) {
  const text = task.output || '';
  return `<div class="exec-output-wrap"><pre class="exec-output" id="exec-output" data-task="${esc(task.id)}" tabindex="0" aria-label="Output for ${esc(task.label)}">${text ? `<span class="exec-chunk">${esc(text)}</span>` : '<span class="exec-output-empty">No output received yet.</span>'}</pre>
    <button type="button" class="exec-new-output" id="exec-new-output" hidden>New output — follow</button></div>`;
}

function execInspectorTask(task) {
  const live = EXEC.mode === 'live';
  const orca = live && EXEC.source === 'orca';
  const row = (k, v) => (v == null || v === '' ? '' : `<div class="exec-kv"><span>${esc(k)}</span><b>${esc(String(v))}</b></div>`);
  const when = (v) => (v == null ? '' : live ? archRecordedTime(v) : `+${(Number(v) / 1000).toFixed(1)} s`);
  let actions = '';
  if (orca) actions = '<p class="exec-note">agent2mind reads Orca orchestration without changing it. Stop, retry or release a worker from its coordinator (<code>worker-stop</code>, <code>worker-start --retry-of</code>), not from here.</p>';
  else if (live) actions = '<p class="exec-note">agent2mind observes dispatcher runs; it cannot cancel or retry them. The dispatcher timeout stops a run, and <code>agent-dispatch list</code> shows its state.</p>';
  else actions = `${['assigned', 'running', 'waiting'].includes(task.state) ? `<button type="button" class="btn mini" data-sim-cancel="${esc(task.id)}">Cancel (simulation)</button>` : ''}${task.state === 'failed' ? `<button type="button" class="btn mini" data-sim-retry="${esc(task.id)}">Retry (simulation)</button>` : ''}`;
  const running = task.lifecycle ? task.lifecycle === 'running' : task.state === 'running';
  const stale = live && execStoreStale();
  const unknownLabel = stale && !EXEC_TERMINAL.has(task.state);
  const pendingReview = task.lifecycle && ['awaiting_review', 'awaiting_orchestrator', 'awaiting_human'].includes(task.lifecycle);
  const honest = stale && unknownLabel
    ? `<p class="exec-note">Disconnected or stale: this is the last known state. No new progress is asserted until an authoritative snapshot arrives.</p>`
    : live && running
    ? `<p class="exec-note">“${esc(execTaskLabel(task))}” means ${orca ? 'Orca reports the worker agent as live' : 'agent-dispatch reports the agent process as running'}. Inference activity, reasoning and token use are not observable from this backend; a heartbeat does not prove progress.</p>`
    : live && promptBranch(task)
      ? `<p class="exec-note">${esc(execTaskLabel(task))} is a task lifecycle state, not progress invented by the dashboard. ${task.verification === 'pending' ? 'The result has not passed verification. ' : ''}${task.accepted ? '' : 'No acceptance is recorded.'}</p>`
      : '';
  const dispatch = orca ? EXEC.orcaDispatch[task.id] : '';
  const attempts = Array.isArray(task.attempts) && task.attempts.length
    ? `<h4 class="exec-out-head">Attempt history</h4><div class="exec-attempts">${task.attempts.slice().reverse().map((attempt) => `<div class="exec-attempt"><b>attempt ${esc(String(attempt.n))}</b><span>${esc(attempt.agent || 'unassigned')}</span><span>${esc(LIVE && LIFECYCLE_LABEL(attempt.lifecycle, attempt.state))}</span><em>${esc(attempt.id || '')}</em></div>`).join('')}</div>`
    : '';
  return `<div class="inspector-block exec-block">
    <h4>${live ? 'Live execution' : 'Simulated execution'} <span class="exec-badge ${unknownLabel ? 'idle' : execTaskTone(task)}">${esc(unknownLabel ? 'State unknown' : execTaskLabel(task))}</span></h4>
    <div class="exec-kvs">
      ${row(orca ? 'Task' : live ? 'Worktree' : 'Task', task.label)}
      ${live && !orca ? row('Project', task.project) : row('Task id', orca ? task.id.split(':').pop() : task.id)}
      ${row('Stage', live && task.lifecycle ? execTaskLabel(task) : '')}
      <div class="exec-kv"><span>Category</span><b>${task.category ? `Category: ${esc(task.category)}${task.categorySource ? ' (' + esc(task.categorySource) + ')' : ''}` : 'Category: not declared'}</b></div>
      ${row('Dispatch', dispatch)}
      ${row('Attempt', task.attempt > 1 ? task.attempt : '')}
      ${row('Verification', task.verification && task.verification !== 'none' ? task.verification : '')}
      ${row('Review', task.review && task.review.state !== 'none' ? String(task.review.state).replace(/_/g, ' ') : '')}
      ${row('Accepted', live ? (task.accepted ? 'yes' : 'no — execution result only') : '')}
      ${row('Depends on', (task.dependsOn || []).join(', '))}
      ${row('Assigned', when(task.assignedAt))}
      ${row('Started', when(task.startedAt))}
      ${row('Finished', when(task.endedAt))}
      ${row('Last synchronized', live ? lastSyncText(execLive()) : '')}
      ${row('Exit code', task.exit)}
      ${row('Commits ahead', task.commits)}
      ${row('Tool', task.tool ? task.tool.label : '')}
      ${row('Reason', task.reason)}
    </div>
    ${honest}
    ${attempts}
    <h4 class="exec-out-head">Output ${task.truncated ? '<small>(latest part only; the full log stays at its source)</small>' : ''}</h4>
    ${execOutputPre(task)}
    <div class="exec-actions">${actions}</div>
  </div>`;
}

function promptBranch(task) {
  return !!task && task.lifecycle && ['verifying', 'awaiting_review', 'awaiting_orchestrator', 'awaiting_human', 'blocked', 'waiting'].includes(task.lifecycle);
}

function LIFECYCLE_LABEL(lifecycle, fallbackState) {
  if (LIVE && lifecycle && LIVE.LIFECYCLE[lifecycle]) return LIVE.LIFECYCLE[lifecycle].label;
  return (EM && EM.LABELS[fallbackState]) || fallbackState || 'unknown';
}

function execOtherRuns(summary) {
  if (!EM || !summary || !summary.tasks || summary.tasks.length < 2) return '';
  const rest = summary.tasks.filter((t) => t !== summary.primary);
  if (!rest.length) return '';
  return `<div class="inspector-block"><h4>Other runs in this scope</h4><ul class="exec-assign">${rest.map((t) => `<li class="${execTaskTone(t) || 'idle'}"><span class="mdot"></span><b>${esc(t.label || t.id)}</b><span>${esc(t.reason || '')}</span><em>${esc(execTaskLabel(t))}</em></li>`).join('')}</ul></div>`;
}

function execInspectorLive(agentId) {
  if (!EM) return '';
  const summary = execSummaryFor(agentId);
  const task = summary ? summary.primary : execTaskFor(agentId);
  const store = execLive();
  let agentBlock = '';
  if (LIVE && execIsLiveStore(store) && EXEC.transport !== 'legacy') {
    const record = LIVE.agentStates(store)[agentId] || null;
    if (record) {
      const kv = (k, v) => (v == null || v === '' ? '' : `<div class="exec-kv"><span>${esc(k)}</span><b>${esc(String(v))}</b></div>`);
      agentBlock = `<div class="inspector-block exec-block"><h4>Agent status</h4><div class="exec-kvs">
        ${kv('availability', record.availability === 'ready' ? 'ready (machine scan)' : record.availability + ' (machine scan)')}
        ${kv('execution', record.executionKnown ? record.execution : record.execution + ' · unknown while stale')}
        ${kv('connection', record.connection)}
        ${kv('active tasks', record.activeTaskIds.length ? record.activeTaskIds.join(', ') : 'none')}
        ${kv('last result', record.lastResult ? `${record.lastResult.lifecycle} · ${record.lastResult.at || ''}` : 'none in this snapshot')}
        ${kv('historical failure', record.historicalFailure ? `${record.historicalFailure.lifecycle} · ${record.historicalFailure.at || ''}` : 'none')}
      </div><p class="exec-note">Availability, execution and connectivity are separate facts. A historical failure is kept as history and does not make this agent unavailable.</p></div>`;
    }
  }
  if (!task) return agentBlock + `<div class="inspector-block exec-block"><h4>Live execution</h4><p class="exec-note">No ${EXEC.source === 'orca' ? 'Orca task' : 'agent-dispatch run'} for this agent in the current scope.</p></div>`;
  return execInspectorTask(task) + execOtherRuns(summary) + agentBlock;
}

/* failed-task drill-down: the run-line count is a door, not a dead end */

function execFailureAt(task) {
  const at = task && task.endedAt;
  if (at == null) return 0;
  return typeof at === 'number' ? at : (Date.parse(at) || 0);
}

function execFailedTasks() {
  const store = execStore();
  if (!EM || !store) return [];
  return execScopedTasks(store)
    .filter((task) => task.state === 'failed')
    .sort((a, b) => execFailureAt(b) - execFailureAt(a));
}

function execFailureRow(task) {
  const agent = task.agent || 'unassigned';
  const when = EXEC.mode === 'sim'
    ? (task.endedAt == null ? '' : `+${(Number(task.endedAt) / 1000).toFixed(1)} s`)
    : (task.endedAt ? archRecordedTime(task.endedAt) : '');
  const project = !ARCH_PROJECT && task.project ? task.project : '';
  const meta = [project, task.exit != null ? `exit ${task.exit}` : '', when].filter(Boolean).join(' · ');
  const reason = task.reason || (task.exit != null ? `agent exited with code ${task.exit}` : 'failed');
  const inspect = task.agent ? `data-select-agent="${esc(task.agent)}"` : 'disabled';
  return `<button type="button" class="exec-failure" ${inspect} title="${task.agent ? 'Inspect ' + esc(task.agent) : 'No worker is attached to this task'}">
    <span class="ef-top"><b class="ef-agent">${esc(agent)}</b><span class="ef-task">${esc(task.label || task.id)}</span><span class="ef-meta">${esc(meta)}</span></span>
    <span class="ef-reason">${esc(reason)}</span>
  </button>`;
}

function execFailuresInspector() {
  const tasks = execFailedTasks();
  const store = execStore();
  const total = store ? execScopedTasks(store).length : 0;
  const live = EXEC.mode === 'live';
  const source = live ? EXEC_SOURCES[EXEC.source] : 'Simulator';
  const scope = live
    ? (EXEC.source === 'orca'
      ? (EXEC.orca && EXEC.orca.run ? `Orca run ${EXEC.orca.run.id}` : 'selected Orca run')
      : (ARCH_PROJECT || 'fleet'))
    : 'simulator';
  const stale = live && (EXEC.conn === 'disconnected' || EXEC.conn === 'unavailable');
  const banner = live
    ? `<div class="inspector-banner coral"><span class="bd"></span><span><b>${tasks.length} failed</b> of ${total} task${total === 1 ? '' : 's'} in ${esc(scope)}${stale ? ' — last known state' : ''}.</span></div>`
    : `<div class="inspector-banner coral"><span class="bd"></span><span><b>${tasks.length} simulated failure${tasks.length === 1 ? '' : 's'}</b> — no models were run.</span></div>`;
  const fields = [
    ['source', source, ''],
    ['scope', scope, ''],
    ['tasks', String(total), ''],
    ['failed', String(tasks.length), tasks.length ? 'bad' : 'ok']
  ].map(([label, value, tone]) => `<div class="inspector-field"><span>${esc(label)}</span><b class="${tone}">${esc(value)}</b></div>`).join('');
  const list = tasks.length
    ? `<div class="exec-failures">${tasks.map(execFailureRow).join('')}</div>`
    : '<div class="inspector-empty"><b>No failed tasks</b>This scope has no failed task in the current snapshot.</div>';
  const note = live
    ? 'This is the current execution snapshot, not a performance record. Open an agent and read <b>Recorded on this project</b> before changing its lane or model.'
    : 'The simulator is deterministic: Restart replays the same failures. Nothing here is a real dispatch.';
  return `${banner}
    <div class="inspector-fields">${fields}</div>
    <div class="inspector-block"><h4>Failed tasks</h4>${list}</div>
    <div class="inspector-note">${note}</div>`;
}

function execInspectorContext() {
  if (!EM) return '';
  const c = EXEC.context;
  const conn = execConnLabel();
  const orca = EXEC.source === 'orca';
  const kv = (k, v) => `<div class="exec-kv"><span>${esc(k)}</span><b>${esc(v)}</b></div>`;
  return `<div class="inspector-block exec-block">
    <h4>Execution context <span class="exec-conn ${conn.cls}"><i></i><span>${esc(conn.text)}</span></span></h4>
    <div class="exec-kvs">
      ${kv('Launched', c ? (c.kind === 'orca' ? 'inside Orca' : 'standalone') : '—')}
      ${kv('Evidence', c ? c.evidence : 'not connected')}
      ${kv('Server user', c && c.user ? c.user + (c.limited ? ' · limited' : '') : '—')}
      ${kv('Monitoring source', EXEC_SOURCES[EXEC.source])}
      ${orca ? kv('Orca', EXEC.orca ? (EXEC.orca.available ? `reachable · ${EXEC.orca.bin || 'orca'}${EXEC.orca.run ? ' · run ' + EXEC.orca.run.id : ''}` : EXEC.orca.reason || 'unavailable') : '—') : kv('Dispatcher', EXEC.dispatcher ? (EXEC.dispatcher.present ? EXEC.dispatcher.path : 'not found at ' + EXEC.dispatcher.path) : '—')}
      ${kv('Orchestration', 'Claude Code CLI lead · Hermes coordinates · JEV checks on demand')}
    </div>
    ${c && c.limited ? `<p class="exec-note warn">${esc(c.limited)}. Run the server as orca (bin/serve.sh does this) to see every run.</p>` : ''}
    ${orca && EXEC.orca && (EXEC.orca.errors || []).length ? `<p class="exec-note warn">Orca refused part of the read: ${esc(EXEC.orca.errors.join(' · '))}</p>` : ''}
    <p class="exec-note">${orca
      ? 'Orca states come from read-only task-list, worker-list and gate-list. agent2mind never calls orchestration check, so it cannot consume coordinator messages. “Unverifiable” liveness is shown as unknown, never as failed.'
      : 'Live states come from each worktree\'s <code>.agent-status</code> and <code>.agent.log</code>. The dispatcher reports no tool calls, dependencies or JEV exchanges, so those are not drawn.'}</p>
  </div>`;
}

function simInspector(selection) {
  const store = EXEC.simStore;
  const head = (eyebrow, title, sub) => archInspectorHead(eyebrow, title, sub);
  const banner = '<div class="exec-sim-note"><b>Simulator</b> — no models are running</div>';
  if (selection.kind === 'failures') {
    return head('Execution', 'Failed tasks', 'Simulator · current scripted run')
      + `<div class="inspector-body">${execFailuresInspector()}</div>`;
  }
  if (selection.kind === 'agent' || selection.kind === 'connection') {
    const id = selection.kind === 'agent' ? selection.id : selection.agentId;
    const agent = (EXEC.sim.agents || []).find((a) => a.id === id);
    const summary = EM.agentRunSummary ? EM.agentRunSummary(store, id, null) : null;
    const task = summary ? summary.primary : EM.taskForAgent(store, id);
    const extra = selection.kind === 'connection'
      ? `<div class="inspector-block"><h4>${selection.edgeKind === 'dispatch' ? 'Assignment path' : 'Result path'}</h4><p>${selection.edgeKind === 'dispatch' ? 'Hermes assigns work to this agent through the dispatch port.' : 'This agent returns its result to result collection.'}</p></div>`
      : '';
    const charNote = selection.kind === 'agent' && archCharViewFor(id) === 'character'
      ? '<div class="inspector-note">Original illustration · not an official provider mascot</div>'
      : '';
    return head(selection.kind === 'agent' ? 'Simulated agent' : 'Simulated connection', agent ? agent.label : id, agent ? `${agent.lane} · ${agent.model}` : '')
      + `<div class="inspector-body">${banner}${extra}${task ? execInspectorTask(task) + execOtherRuns(summary) : '<div class="inspector-block"><p>No task assigned yet.</p></div>'}${charNote}</div>`;
  }
  if (selection.kind === 'hermes') {
    return head('Agent Coordinator', 'Hermes', 'simulation · arranges and assigns work')
      + `<div class="inspector-body">${banner}<div class="inspector-block"><h4>Activity</h4><div class="coord-activity">${simHermesActivity()}</div></div><div class="inspector-block"><h4>Assignments</h4>${simAssignments()}</div></div>`;
  }
  if (selection.kind === 'jev') {
    const checks = store.events.filter((e) => e.type === 'collab');
    return head('Orchestration Partner', 'JEV', 'simulation · routing check on demand')
      + `<div class="inspector-body">${banner}<div class="inspector-block"><h4>Collaboration with Hermes</h4>${checks.length ? `<ul class="exec-assign">${checks.map((e) => `<li class="violet"><span class="mdot"></span><b>${e.from === 'jev' ? 'JEV → Hermes' : 'Hermes → JEV'}</b><span>${esc(e.label)}</span></li>`).join('')}</ul>` : '<p>No checks yet.</p>'}<p class="exec-note">JEV never dispatches to agents.</p></div></div>`;
  }
  if (selection.kind === 'gate') {
    const tasks = execScopedTasks(store).filter((t) => EXEC_TERMINAL.has(t.state));
    return head('Result collection', 'Results', 'simulation')
      + `<div class="inspector-body">${banner}<div class="inspector-block"><h4>Returned</h4>${tasks.length ? `<ul class="exec-assign">${tasks.map((t) => `<li class="${EM.TONES[t.state]}"><span class="mdot"></span><b>${esc(t.id)}</b><span>${esc(t.reason || t.label)}</span><em>${esc(EM.LABELS[t.state])}</em></li>`).join('')}</ul>` : '<p>Nothing returned yet.</p>'}</div></div>`;
  }
  const sum = EM.summarize(store);
  return head('Orchestrator', EXEC.sim.title, 'simulation · Hermes + JEV')
    + `<div class="inspector-body">${banner}<div class="inspector-block"><h4>Shared objective</h4><p>${esc(store.run.objective || 'Not sent yet — press Play.')}</p></div>
      <div class="inspector-block"><h4>Run</h4><div class="exec-run-line">${execRunLine()}</div><p class="exec-note">${sum.total} tasks · scenario “${esc(EXEC.sim.title)}” is deterministic: Restart replays the same sequence.</p></div>
      <div class="inspector-block"><h4>What this demonstrates</h4><p>Orchestrator dispatch to Hermes and JEV, bidirectional Hermes–JEV exchanges, concurrent agents beside one idle panel, incremental output, dependency waiting and handoff, result delivery and completion${EXEC.scenario === 'recovery' ? ', plus failure with retry and cancellation' : ''}.</p></div></div>`;
}

function execEventText(ev, store) {
  const task = ev.taskId ? store.tasks[ev.taskId] : null;
  const who = (task && task.agent) || ev.agent || '';
  const label = task ? task.label : '';
  switch (ev.type) {
    case 'run.started': return { title: 'Objective received', detail: ev.objective || '', tone: 'violet' };
    case 'run.ended': return { title: 'Run completed', detail: 'all results collected', tone: 'mint' };
    case 'orchestrator.dispatch': return { title: ev.to === 'jev' ? 'Orchestrator → JEV' : 'Orchestrator → Hermes', detail: ev.label || '', tone: 'violet' };
    case 'collab': return { title: ev.from === 'jev' ? 'JEV → Hermes' : 'Hermes → JEV', detail: ev.label || '', tone: 'violet' };
    case 'task.assigned': return { title: 'assigned', detail: label, tone: 'violet', agent: who };
    case 'agent.started': return { title: 'working', detail: label, tone: 'cyan', agent: who };
    case 'tool.started': return { title: 'tool', detail: ev.label || '', tone: 'cyan', agent: who };
    case 'task.waiting': return { title: 'waiting', detail: ev.reason || '', tone: 'amber', agent: who };
    case 'handoff': return { title: 'handoff received', detail: `from ${ev.from || 'upstream task'}`, tone: 'cyan', agent: who };
    case 'task.completed': return { title: 'completed', detail: ev.reason || label, tone: 'mint', agent: who };
    case 'task.failed': return { title: 'failed', detail: ev.reason || label, tone: 'coral', agent: who };
    case 'task.retry': return { title: 'retry assigned', detail: label, tone: 'amber', agent: who };
    case 'task.verifying-assignment': return { title: 'verifying assignment', detail: label, tone: 'violet', agent: who };
    case 'task.verifying': return { title: 'verifying results', detail: ev.reason || label, tone: 'cyan', agent: who };
    case 'task.awaiting-review': return { title: 'awaiting review', detail: ev.reason || label, tone: 'amber', agent: who };
    case 'task.awaiting-orchestrator': return { title: 'awaiting Orchestrator decision', detail: ev.reason || label, tone: 'amber', agent: who };
    case 'task.awaiting-human': return { title: 'awaiting human decision', detail: ev.reason || label, tone: 'amber', agent: who };
    case 'verification.updated': return { title: `verification ${ev.tone === 'mint' ? 'passed' : ev.tone === 'coral' ? 'failed' : 'pending'}`, detail: ev.detail || label, tone: ev.tone || 'amber', agent: who };
    case 'cancel.requested': return { title: 'cancelling', detail: ev.reason || '', tone: 'amber', agent: who };
    case 'cancel.confirmed': return { title: 'cancelled', detail: ev.reason || '', tone: 'idle', agent: who };
    case 'state.sync': return { title: ev.title || 'State restored', detail: ev.detail || '', tone: ev.tone || 'mint' };
    case 'coordination.objective': return { title: 'objective sent', detail: ev.detail || ev.label || '', tone: 'violet', agent: who };
    case 'coordination.assignment': return { title: ev.label || 'assignment recorded', detail: ev.detail || '', tone: 'violet', agent: who };
    case 'coordination.dispatch': return { title: ev.label || 'dispatch recorded', detail: ev.detail || '', tone: ev.tone || 'cyan', agent: who };
    case 'coordination.handoff': return { title: 'handoff received', detail: ev.detail || '', tone: 'cyan', agent: who };
    case 'coordination.result': return { title: 'result reported', detail: ev.detail || ev.label || '', tone: 'mint', agent: who };
    case 'coordination.decision': return { title: 'Orchestrator decision', detail: ev.detail || '', tone: 'amber', agent: who };
    case 'notification': return { title: 'Supervision', detail: ev.detail || ev.label || '', tone: ev.tone || 'amber', agent: who };
    case 'task.removed': return { title: 'no longer reported', detail: ev.detail || label, tone: 'idle', agent: who };
    case 'connection': return { title: ev.title || (ev.state === 'connected' ? 'Connected' : ev.state === 'reconnecting' ? 'Reconnecting' : 'Connection lost'), detail: ev.detail || '', tone: ev.tone || 'coral' };
    case 'task.state': return { title: 'state changed', detail: ev.to || '', tone: ev.tone || 'idle', agent: who };
    case 'connection.lost': return { title: EXEC.source === 'orca' && EXEC.mode === 'live' ? 'Source unavailable' : 'Connection lost', detail: ev.detail || '', tone: 'coral' };
    case 'connection.restored': return { title: 'Connected', detail: ev.detail || '', tone: 'mint' };
    default: return null;
  }
}

function execTimelineHtml() {
  const store = execStore();
  if (!EM || !store) return '';
  const sim = EXEC.mode === 'sim';
  const tasks = execScopedTasks(store);
  const scoped = new Set(tasks.map((t) => t.id));
  const agents = [...new Set(tasks.map((t) => t.agent).filter(Boolean))];
  const filter = EXEC.filter;
  const rows = [];
  for (let i = store.events.length - 1; i >= 0 && rows.length < 40; i--) {
    const ev = store.events[i];
    if (ev.type === 'output' || ev.type === 'tool.ended' || ev.type === 'task.queued') continue;
    if (ev.project && ARCH_PROJECT && ev.project !== ARCH_PROJECT) continue;
    if (ev.taskId && !scoped.has(ev.taskId) && !ev.correlationId) continue;
    const task = ev.taskId ? store.tasks[ev.taskId] : null;
    if (filter.startsWith('agent:') && (!task || task.agent !== filter.slice(6))) continue;
    if (filter.startsWith('task:') && ev.taskId !== filter.slice(5)) continue;
    const t = execEventText(ev, store);
    if (!t) continue;
    const when = sim ? `+${(Number(ev.at) / 1000).toFixed(1)} s` : ev.at ? archRecordedTime(ev.at) : '';
    const title = t.agent
      ? `<button type="button" class="event-agent" data-select-agent="${esc(t.agent)}">${esc(t.agent)}</button> <span>${esc(t.title)}</span>`
      : `<b>${esc(t.title)}</b>`;
    rows.push(`<li class="event" style="--tone:${archToneVar(t.tone)}"><span class="event-title">${title}</span><time>${esc(when)}</time><span class="event-detail">${esc(t.detail)}</span></li>`);
  }
  const options = ['<option value="">All agents and tasks</option>']
    .concat(agents.map((a) => `<option value="agent:${esc(a)}" ${filter === 'agent:' + a ? 'selected' : ''}>Agent · ${esc(a)}</option>`))
    .concat(tasks.slice(-20).map((t) => `<option value="task:${esc(t.id)}" ${filter === 'task:' + t.id ? 'selected' : ''}>Task · ${esc(short(t.label, 40))}</option>`));
  const fresh = sim ? null : execLiveFreshness();
  const empty = sim
    ? 'Press Play: simulated events appear here as they happen.'
    : fresh && fresh.state === 'disconnected' ? 'Disconnected — no new live events; the rows above are the last known state.'
      : fresh && fresh.stale ? `Live updates are paused (${fresh.reason}); no new events are being invented.`
        : `No ${EXEC.source === 'orca' ? 'Orca task' : 'agent-dispatch run'} events in this scope yet.`;
  const scopeLabel = sim ? 'simulator' : EXEC.source === 'orca' ? (EXEC.orcaRun ? `run ${short(EXEC.orcaRun, 24)}` : 'selected Orca run') : (ARCH_PROJECT || 'fleet');
  const missed = !sim && store.missed && store.missed.updates
    ? `<div class="event-empty">Reconnected: ${store.missed.updates} update(s) were not replayed as animation; the current snapshot is authoritative.</div>`
    : '';
  return `<section class="timeline-group exec-timeline"><h4>${sim ? 'Simulated execution events' : `Live execution & coordination · ${esc(EXEC_SOURCES[EXEC.source])} · ${esc(scopeLabel)}`}
      <label class="exec-filter"><span class="sr-only">Filter execution events</span><select data-exec-filter class="a2m-select sm">${options.join('')}</select></label></h4>
    ${missed}${rows.length ? `<ol class="timeline">${rows.join('')}</ol>` : `<div class="event-empty">${empty}</div>`}</section>`;
}

/* ---------- pan, zoom, fit and map geometry ------------------------------------------------- */

let ARCH_LAYOUT_RAF = null;

function archMode() {
  return typeof window !== 'undefined' && window.innerWidth <= 900 ? 'stacked' : 'canvas';
}

function archClamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

function archMarkInteracted() {
  const root = $('#arch-root');
  if (!root) return;
  root.classList.add('has-interacted');
  clearTimeout(ARCH_UI.interactTimer);
  ARCH_UI.interactTimer = setTimeout(() => root.classList.remove('has-interacted'), 6000);
}

const ARCH_HINT_KEY = 'a2m-map-hint';

function archHintHidden() {
  try { return localStorage.getItem(ARCH_HINT_KEY) === 'hidden'; } catch { return false; }
}

function archSyncHint() {
  const root = $('#arch-root');
  const hidden = archHintHidden();
  if (root) root.dataset.hint = hidden ? 'hidden' : 'shown';
  const btn = document.querySelector('[data-arch-hint]');
  if (btn) btn.setAttribute('aria-pressed', hidden ? 'false' : 'true');
}

function archSetHint(hidden) {
  try {
    if (hidden) localStorage.setItem(ARCH_HINT_KEY, 'hidden');
    else localStorage.removeItem(ARCH_HINT_KEY);
  } catch {}
  archSyncHint();
}

/* ---------- map arrangement: layout options, fit and re-arrangement motion ------------------- */

// Per-viewer presentation preferences. They change geometry only: never
// selection, execution state or what is dispatched.
const ARCH_LAYOUT = { arrangement: 'auto', density: 'compact', edges: 'subtle', applied: null };
try {
  const a = localStorage.getItem('a2m-map-arrangement');
  if (['auto', 'grid', 'wide', 'column'].includes(a)) ARCH_LAYOUT.arrangement = a;
  // Compact is the default: the map shows operational essentials and the
  // details drawer carries the lists. An explicit saved Full is respected.
  const d = localStorage.getItem('a2m-map-density');
  ARCH_LAYOUT.density = d === 'full' ? 'full' : 'compact';
  if (localStorage.getItem('a2m-map-edges') === 'clear') ARCH_LAYOUT.edges = 'clear';
} catch {}

function archSyncLayoutAttrs() {
  const root = $('#arch-root');
  if (root) {
    root.dataset.density = ARCH_LAYOUT.density;
    root.dataset.edges = ARCH_LAYOUT.edges;
    root.dataset.arrangement = ARCH_LAYOUT.arrangement;
  }
  document.querySelectorAll('[data-map-option]').forEach((input) => {
    input.checked = ARCH_LAYOUT[input.name.replace('map-', '')] === input.value;
  });
  const summary = document.querySelector('.map-layout-menu summary .map-layout-current');
  if (summary) {
    const names = { auto: 'Auto', grid: 'Grid', wide: 'Wide', column: 'Column' };
    const cols = ARCH_LAYOUT.applied ? ARCH_LAYOUT.applied.cols : null;
    summary.textContent = `${names[ARCH_LAYOUT.arrangement]}${ARCH_LAYOUT.arrangement === 'auto' && cols ? ' · ' + cols + ' col' : ''}${ARCH_LAYOUT.density === 'compact' ? ' · compact' : ''}`;
  }
}

// Pick and apply the arrangement by measuring the real world at each
// candidate width (a handful of synchronous layouts, only on render/resize).
function archApplyArrangement() {
  const world = $('#arch-world');
  const viewport = $('#arch-canvas');
  if (!world || !viewport || !AM || !AM.layoutCandidates) return null;
  if (ARCH_UI.mode !== 'canvas') {
    world.style.removeProperty('--map-w');
    world.style.removeProperty('--map-cols');
    ARCH_LAYOUT.applied = null;
    archSyncLayoutAttrs();
    return null;
  }
  const count = world.querySelectorAll('[data-arch-agent]').length;
  const set = (c) => {
    world.style.setProperty('--map-w', c.width + 'px');
    world.style.setProperty('--map-cols', String(c.cols));
  };
  // Auto arranges for the readable default view: the widest columns that
  // fit at full size. Explicit arrangements keep their single candidate.
  // "Fit all" fits whatever arrangement is applied; it never re-chooses.
  const chooser = ARCH_LAYOUT.arrangement === 'auto' && AM.chooseReadableLayout
    ? AM.chooseReadableLayout
    : AM.chooseLayout;
  const best = chooser(
    AM.layoutCandidates(ARCH_LAYOUT.arrangement, count),
    (c) => { set(c); return { width: world.offsetWidth, height: world.offsetHeight }; },
    { width: viewport.clientWidth, height: viewport.clientHeight }
  );
  if (best) set(best);
  ARCH_LAYOUT.applied = best;
  archSyncLayoutAttrs();
  return best;
}

// Re-arrange with a FLIP glide: panels move from their old world position to
// the new one while edges fade out, then edges redraw. Purely visual.
function archRelayout(animate) {
  const world = $('#arch-world');
  if (!world) return;
  const moving = ARCH_UI.mode === 'canvas' && animate && ARCH_UI.motion && !ARCH_UI.paused;
  const panels = [...world.querySelectorAll('[data-arch-agent],[data-arch-orchestrator],[data-select-gate]')];
  const before = moving ? new Map(panels.map((el) => [el, archOffsetIn(el, world)])) : null;
  const previous = ARCH_LAYOUT.applied ? ARCH_LAYOUT.applied.cols + ':' + ARCH_LAYOUT.applied.width : '';
  archApplyArrangement();
  const now = ARCH_LAYOUT.applied ? ARCH_LAYOUT.applied.cols + ':' + ARCH_LAYOUT.applied.width : '';
  if (ARCH_UI.mode === 'canvas') {
    // A rearranged map returns to the pinned view: fit-all stays fitted,
    // everything else returns to the readable view.
    if (ARCH_UI.viewMode === 'fit') {
      ARCH_UI.view.manual = false;
      fitArchView(animate);
    } else {
      readableArchView(animate);
    }
  }
  if (!moving || previous === now) { drawArchEdges(); return; }
  const svg = $('#arch-edges');
  if (svg) svg.classList.add('is-arranging');
  for (const el of panels) {
    const a = before.get(el);
    const b = archOffsetIn(el, world);
    const dx = a.left - b.left;
    const dy = a.top - b.top;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
    try {
      el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0, 0)' }], { duration: 380, easing: 'cubic-bezier(.2,.8,.2,1)' });
    } catch {}
  }
  setTimeout(() => {
    drawArchEdges();
    const next = $('#arch-edges');
    if (next) next.classList.remove('is-arranging');
  }, 400);
}

function archSetLayoutOption(name, value) {
  if (!(name in ARCH_LAYOUT) || ARCH_LAYOUT[name] === value) return;
  ARCH_LAYOUT[name] = value;
  try { localStorage.setItem('a2m-map-' + name, value); } catch {}
  archSyncLayoutAttrs();
  if (name === 'edges') { drawArchEdges(); return; }
  if (name === 'density') {
    // Full shows expanded inline summaries; Compact collapses them. This is
    // the only path that rewrites expansion besides the user's own toggles.
    ARCH_UI.expanded = archExpansionDefaults();
    archSaveView(ARCH_UI.viewKey);
    if (ARCH_UI.model && !ARCH_UI.model.sim) renderArchMap(ARCH_UI.model);
  }
  // Density changes panel heights, so the arrangement is re-chosen too.
  requestAnimationFrame(() => archRelayout(true));
}

let archHoverKey = null;
function archEdgeHover(agentId, on, kind) {
  const key = on ? (kind ? `kind:${kind}` : `agent:${agentId}`) : null;
  if (archHoverKey === key) return;
  archHoverKey = key;
  document.querySelectorAll('#arch-world .edge-group').forEach((group) => {
    const match = on && (kind ? group.dataset.edgeKind === kind : group.dataset.edgeAgent === agentId);
    group.classList.toggle('is-hover', !!match);
  });
  const root = $('#arch-root');
  if (root) {
    if (key) root.dataset.focusAgent = key;
    else delete root.dataset.focusAgent;
  }
}

function archHoverTarget(el) {
  const node = el && el.closest ? el : null;
  if (!node) return null;
  const agent = node.closest('[data-arch-agent]');
  if (agent) return { id: agent.dataset.archAgent, kind: null };
  if (node.closest('[data-arch-hermes]')) return { id: null, kind: 'dispatch' };
  if (node.closest('[data-select-gate]')) return { id: null, kind: 'result' };
  return null;
}

// Active-only filter: a pure view concern. It never cancels work, changes
// assignments or discards state — hidden panels keep their state and reappear
// with it intact. The viewport is untouched: no zoom or pan.
function archApplyActiveFilter() {
  const root = $('#arch-root');
  if (!root) return;
  const on = !!ARCH_UI.activeOnly;
  if (on) root.dataset.activeOnly = 'true';
  else delete root.dataset.activeOnly;
  const panels = [...document.querySelectorAll('#arch-world .agent-panel')];
  const hiddenIds = new Set();
  let shown = 0;
  for (const el of panels) {
    if (on && el.dataset.activity !== 'working') hiddenIds.add(el.dataset.archAgent);
    else shown++;
  }
  document.querySelectorAll('#arch-world .edge-group').forEach((g) => {
    g.hidden = on && hiddenIds.has(g.dataset.edgeAgent);
  });
  const note = $('#arch-filter-note');
  if (note) {
    const sig = on ? `${shown}/${panels.length}` : '';
    if (note.dataset.sig !== sig) {
      note.dataset.sig = sig;
      if (on && hiddenIds.size) {
        note.hidden = false;
        note.innerHTML = `Showing ${shown} of ${panels.length} · <button type="button" class="link-btn" data-arch-filter-clear>Show all</button>`;
      } else {
        note.hidden = true;
        note.innerHTML = '';
      }
    }
  }
}

function initArchHover() {
  const root = $('#arch-root');
  if (!root || root.dataset.hoverBound) return;
  root.dataset.hoverBound = 'true';
  root.addEventListener('mouseover', (e) => {
    const found = archHoverTarget(e.target);
    archEdgeHover(found ? found.id : null, !!found, found ? found.kind : null);
  });
  root.addEventListener('mouseout', (e) => {
    const from = archHoverTarget(e.target);
    const to = archHoverTarget(e.relatedTarget);
    const same = from && to && from.id === to.id && from.kind === to.kind;
    if (!same) archEdgeHover(to ? to.id : null, !!to, to ? to.kind : null);
  });
  root.addEventListener('focusin', (e) => {
    const found = archHoverTarget(e.target);
    archEdgeHover(found ? found.id : null, !!found, found ? found.kind : null);
  });
  root.addEventListener('focusout', () => archEdgeHover(null, false));
}

function applyArchView(animate) {
  const world = $('#arch-world');
  const zoom = $('#arch-zoom-label');
  if (!world) return;
  if (AM && AM.edgeScale) world.style.setProperty('--edge-k', String(ARCH_UI.mode === 'canvas' ? AM.edgeScale(ARCH_UI.view.scale) : 1));
  if (ARCH_UI.mode !== 'canvas') {
    world.classList.add('no-transition');
    world.style.transform = 'none';
    if (zoom) zoom.textContent = '100%';
    return;
  }
  world.classList.toggle('no-transition', !animate);
  world.style.transform = `translate3d(${ARCH_UI.view.x}px, ${ARCH_UI.view.y}px, 0) scale(${ARCH_UI.view.scale})`;
  if (zoom) zoom.textContent = Math.round(ARCH_UI.view.scale * 100) + '%';
  // Below reading scale the panels drop their quietest rows (metrics, latest
  // result) so the overview stays scannable. State, task, active counts and
  // blocker reasons always stay visible.
  world.dataset.zoomTier = ARCH_UI.mode === 'canvas' && ARCH_UI.view.scale < 0.75 ? 'overview' : 'read';
  const charCtrl = archCharController();
  if (charCtrl && typeof charCtrl.syncZoomTier === 'function') charCtrl.syncZoomTier(world);
  archSaveView(ARCH_UI.viewKey);
  if (animate) {
    setTimeout(() => { if (world) world.classList.add('no-transition'); }, 420);
  }
}

// Fit all: the optional whole-graph overview. It may shrink a large fleet
// below reading scale — that is the honest meaning of "fit everything" — and
// stays pinned through resizes until another view is chosen.
function fitArchView(animate) {
  if (ARCH_UI.mode !== 'canvas') return;
  const viewport = $('#arch-canvas');
  const world = $('#arch-world');
  if (!viewport || !world) return;
  const w = world.offsetWidth;
  const h = world.offsetHeight;
  const vw = viewport.clientWidth;
  const vh = viewport.clientHeight;
  if (!w || !h || !vw || !vh) return;
  const scale = archClamp(Math.min((vw - 36) / w, (vh - 36) / h), 0.35, 1);
  ARCH_UI.view = {
    scale,
    x: (vw - w * scale) / 2,
    y: Math.max(18, (vh - h * scale) / 2),
    manual: false
  };
  ARCH_UI.viewMode = 'fit';
  viewport.scrollLeft = 0;
  viewport.scrollTop = 0;
  applyArchView(animate);
}

// Readable view: the default. The orchestration area (Orchestrator, Hermes,
// JEV and the first worker rows) renders at ~100% anchored at the top; the
// user pans or scrolls to further workers instead of shrinking everything.
function readableArchView(animate) {
  if (ARCH_UI.mode !== 'canvas') return;
  const viewport = $('#arch-canvas');
  const world = $('#arch-world');
  if (!viewport || !world) return;
  const w = world.offsetWidth;
  const h = world.offsetHeight;
  const vw = viewport.clientWidth;
  const vh = viewport.clientHeight;
  if (!w || !h || !vw || !vh) return;
  const scale = archClamp(Math.min(1, (vw - 32) / w), 0.55, 1);
  ARCH_UI.view = {
    scale,
    x: (vw - w * scale) / 2,
    y: 16,
    manual: true
  };
  ARCH_UI.viewMode = 'read';
  viewport.scrollLeft = 0;
  viewport.scrollTop = 0;
  applyArchView(animate);
}

// In ATOMIC mode the card panels are hidden, so Focus and ensure-visible
// center the orbital node (or nucleus/role) instead of a hidden panel.
function archAtomicSelectedElement(selection) {
  if (!atomicActive() || !ATOMIC_CTRL) return null;
  const kind = selection.kind === 'connection' ? 'agent' : selection.kind;
  const id = selection.kind === 'connection' ? selection.agentId : selection.id;
  try {
    if (kind === 'task') {
      const hit = (S.capabilities?.agents || []).find((agent) => (agent.tasks || []).includes(id));
      if (hit) return ATOMIC_CTRL.elementFor('agent', hit.id);
      return null;
    }
    if (kind === 'gate') return ATOMIC_CTRL.elementFor('reviewer', 'reviewer');
    return ATOMIC_CTRL.elementFor(kind, id);
  } catch { return null; }
}

function archSelectedElement() {
  const selection = ARCH_UI.selection || {};
  const atomicEl = archAtomicSelectedElement(selection);
  if (atomicEl) return atomicEl;
  const world = $('#arch-world');
  if (!world) return null;
  const byAgent = (id) => (id ? world.querySelector(`[data-arch-agent="${String(id).replace(/"/g, '')}"]`) : null);
  if (selection.kind === 'agent') return byAgent(selection.id);
  if (selection.kind === 'connection') return byAgent(selection.agentId);
  if (selection.kind === 'hermes') return world.querySelector('[data-arch-hermes]');
  if (selection.kind === 'jev') return world.querySelector('[data-arch-jev]');
  if (selection.kind === 'gate') return world.querySelector('[data-select-gate]');
  if (selection.kind === 'task' && selection.id) {
    const hit = (S.capabilities?.agents || []).find((agent) => (agent.tasks || []).includes(selection.id));
    if (hit) return byAgent(hit.id);
  }
  return world.querySelector('[data-arch-orchestrator]');
}

// Focus selected: center the selected component at the current zoom. This is
// the only selection-driven camera move, and it only runs on explicit request
// (Focus button or C) — selecting a panel never moves the viewport by itself.
function focusArchSelection(animate) {
  if (ARCH_UI.mode !== 'canvas') return;
  const viewport = $('#arch-canvas');
  const world = $('#arch-world');
  if (!viewport || !world) return;
  const el = archSelectedElement();
  if (!el || !el.offsetWidth) return;
  const r = archOffsetIn(el, world);
  let scale = ARCH_UI.view.scale || 1;
  if (scale < 0.7) scale = 0.85; // a readability floor, applied only when needed
  ARCH_UI.view = {
    scale,
    x: viewport.clientWidth / 2 - scale * (r.left + r.width / 2),
    y: viewport.clientHeight / 2 - scale * (r.top + r.height / 2),
    manual: true
  };
  viewport.scrollLeft = 0;
  viewport.scrollTop = 0;
  applyArchView(animate);
  archMarkInteracted();
}

// Minimal pan so the selection stays inside the visible canvas rectangle
// (which excludes the docked drawer). Scale is never touched here.
function archEnsureSelectedVisible(animate) {
  if (ARCH_UI.mode !== 'canvas') return;
  const viewport = $('#arch-canvas');
  const world = $('#arch-world');
  if (!viewport || !world) return;
  const el = archSelectedElement();
  if (!el || !el.offsetWidth) return;
  const r = archOffsetIn(el, world);
  const scale = ARCH_UI.view.scale || 1;
  const sx = r.left * scale + ARCH_UI.view.x - (viewport.scrollLeft || 0);
  const sy = r.top * scale + ARCH_UI.view.y - (viewport.scrollTop || 0);
  const w = r.width * scale;
  const h = r.height * scale;
  const vw = viewport.clientWidth;
  const vh = viewport.clientHeight;
  const m = 24;
  let dx = 0;
  let dy = 0;
  if (sx < m) dx = m - sx;
  else if (sx + w > vw - m) dx = (vw - m) - (sx + w);
  if (sy < m) dy = m - sy;
  else if (sy + h > vh - m) dy = (vh - m) - (sy + h);
  if (!dx && !dy) return;
  ARCH_UI.view = { scale, x: ARCH_UI.view.x + dx, y: ARCH_UI.view.y + dy, manual: true };
  applyArchView(animate);
}

// Fit fleet (ATOMIC): fit orbit radii to the stage, then frame the whole
// mount in the viewport so the lowest agents stay visible. Runs on entry and
// explicit Fit only — never on data refresh, preserving pan/zoom.
function fitAtomicView(animate) {
  if (ARCH_UI.mode !== 'canvas') return;
  const viewport = $('#arch-canvas');
  const world = $('#arch-world');
  const mount = world ? world.querySelector('#arch-atomic') : null;
  if (!viewport || !world || !mount) return;
  if (ATOMIC_CTRL) { try { ATOMIC_CTRL.fit(); ATOMIC_CTRL.sync(); } catch {} }
  const w = mount.offsetWidth;
  const h = mount.offsetHeight;
  const vw = viewport.clientWidth;
  const vh = viewport.clientHeight;
  if (!w || !h || !vw || !vh) return;
  const scale = archClamp(Math.min((vw - 36) / w, (vh - 36) / h), 0.35, 1);
  ARCH_UI.view = {
    scale,
    x: (vw - w * scale) / 2,
    y: Math.max(18, (vh - h * scale) / 2),
    manual: false
  };
  ARCH_UI.viewMode = 'fit';
  viewport.scrollLeft = 0;
  viewport.scrollTop = 0;
  applyArchView(animate);
}

// Narrow-panel overflow: at ≤900px the bar keeps View, Fit fleet, More and
// Fullscreen; everything marked data-overflow="move" docks into the More
// menu. Nodes move (never clone), so delegation and state sync keep working.
const ARCH_OVERFLOW_HOME = new Map();
function archToolbarOverflow() {
  const more = document.querySelector('#map-more-pop');
  const moreGroup = document.querySelector('[data-more-group]');
  if (!more || !moreGroup) return;
  let narrow = false;
  try { narrow = window.matchMedia('(max-width: 900px)').matches; } catch {}
  moreGroup.style.display = narrow ? '' : 'none';
  if (narrow) {
    const details = moreGroup.querySelector('details');
    if (details) details.open = false;
  }
  document.querySelectorAll('[data-overflow="move"]').forEach((el) => {
    if (narrow && el.parentNode !== more) {
      if (!ARCH_OVERFLOW_HOME.has(el)) {
        // Anchor restores order: the next sibling that never moves.
        let anchor = el.nextSibling;
        while (anchor && anchor.matches && anchor.matches('[data-overflow="move"]')) anchor = anchor.nextSibling;
        ARCH_OVERFLOW_HOME.set(el, { parent: el.parentNode, anchor });
      }
      more.appendChild(el);
    } else if (!narrow && ARCH_OVERFLOW_HOME.has(el)) {
      const home = ARCH_OVERFLOW_HOME.get(el);
      ARCH_OVERFLOW_HOME.delete(el);
      if (home.parent && home.parent.isConnected) {
        const anchor = home.anchor && home.anchor.parentNode === home.parent ? home.anchor : null;
        try { home.parent.insertBefore(el, anchor); } catch { home.parent.appendChild(el); }
      }
    }
  });
}
function archWatchToolbarOverflow() {
  try {
    const mq = window.matchMedia('(max-width: 900px)');
    if (mq.addEventListener) mq.addEventListener('change', archToolbarOverflow);
    else if (mq.addListener) mq.addListener(archToolbarOverflow);
  } catch {}
  archToolbarOverflow();
}

// Focus stays enabled whenever there is a selection to center.
function archSyncFocus() {
  const has = !!(ARCH_UI.selection && ARCH_UI.selection.kind);
  document.querySelectorAll('[data-arch-focus]').forEach((btn) => {
    if (has) btn.removeAttribute('disabled');
    else btn.setAttribute('disabled', '');
    btn.setAttribute('aria-disabled', has ? 'false' : 'true');
  });
}

// Reset view restores the documented default: the readable view. It touches
// pan/zoom only — never selection, arrangement, filters or execution state.
function resetArchView() {
  if (ARCH_UI.mode !== 'canvas') return;
  readableArchView(true);
  archMarkInteracted();
}

function archMapCard() {
  return document.querySelector('#tab-architecture .map-card');
}

function archFullscreenActive() {
  return !!(document.fullscreenElement || document.querySelector('.map-card.is-fallback-full'));
}

function archSyncFullscreen() {
  const on = archFullscreenActive();
  const button = document.querySelector('[data-arch-fullscreen]');
  if (button) {
    button.setAttribute('aria-pressed', on ? 'true' : 'false');
    const label = button.querySelector('[data-arch-fullscreen-label]');
    if (label) label.textContent = on ? 'Exit full view' : 'Full view';
    else button.textContent = on ? 'Exit' : 'Expand';
    if (button.dataset) button.dataset.tip = on ? 'Exit full screen (Esc)' : 'Full screen (F)';
    else button.title = on ? 'Exit full screen (Esc)' : 'Full screen (F)';
  }
}

async function archToggleFullscreen() {
  const card = archMapCard();
  if (!card) return;
  if (document.fullscreenElement) {
    try { await document.exitFullscreen(); } catch {}
    return;
  }
  if (card.classList.contains('is-fallback-full')) {
    card.classList.remove('is-fallback-full');
    archSyncFullscreen();
    scheduleArchLayout();
    return;
  }
  if (typeof card.requestFullscreen === 'function' && document.fullscreenEnabled !== false) {
    try {
      await card.requestFullscreen();
      return; // fullscreenchange syncs the button and relayouts
    } catch {}
  }
  // No Fullscreen API (or it refused): fixed overlay fallback, Esc exits.
  card.classList.add('is-fallback-full');
  archSyncFullscreen();
  scheduleArchLayout();
}

function archExitFallbackFullscreen() {
  const card = document.querySelector('.map-card.is-fallback-full');
  if (!card) return false;
  card.classList.remove('is-fallback-full');
  archSyncFullscreen();
  scheduleArchLayout();
  return true;
}

function zoomArch(factor, clientX, clientY) {
  if (ARCH_UI.mode !== 'canvas') return;
  const viewport = $('#arch-canvas');
  const world = $('#arch-world');
  if (!viewport || !world) return;
  const rect = viewport.getBoundingClientRect();
  const ax = clientX == null ? rect.left + rect.width / 2 : clientX;
  const ay = clientY == null ? rect.top + rect.height / 2 : clientY;
  const oldScale = ARCH_UI.view.scale || 1;
  const newScale = archClamp(oldScale * factor, 0.35, 2.2);
  const sx = viewport.scrollLeft || 0;
  const sy = viewport.scrollTop || 0;
  const wx = (ax - rect.left + sx - ARCH_UI.view.x) / oldScale;
  const wy = (ay - rect.top + sy - ARCH_UI.view.y) / oldScale;
  ARCH_UI.view = {
    scale: newScale,
    x: ax - rect.left + sx - wx * newScale,
    y: ay - rect.top + sy - wy * newScale,
    manual: true
  };
  applyArchView(true);
  archMarkInteracted();
}

function archOffsetIn(el, root) {
  // Atomic nodes ride CSS transforms (translate), which offsetLeft ignores:
  // measure through bounding rects, corrected for world zoom.
  if (el && el.closest && el.closest('#arch-atomic') && root) {
    try {
      const r = el.getBoundingClientRect();
      const wr = root.getBoundingClientRect();
      const k = (root.offsetWidth && wr.width) ? wr.width / root.offsetWidth : 1;
      return {
        left: (r.left - wr.left) / k,
        top: (r.top - wr.top) / k,
        width: (r.width || 0) / k,
        height: (r.height || 0) / k
      };
    } catch {}
  }
  let x = 0;
  let y = 0;
  let node = el;
  while (node && node !== root) {
    x += node.offsetLeft || 0;
    y += node.offsetTop || 0;
    node = node.offsetParent;
  }
  return { left: x, top: y, width: el.offsetWidth || 0, height: el.offsetHeight || 0 };
}

function archEdgeGroup(kind, id, d, label, relatedTo) {
  return `<g class="edge-group" data-edge="${kind}:${esc(id)}" data-edge-kind="${kind}" data-edge-agent="${esc(id)}" tabindex="0" role="button" aria-label="${esc(label)}">
    <path class="edge edge-${kind}" d="${d}" marker-end="url(#arch-arrow-${kind === 'dispatch' ? 'dispatch' : 'result'})"/>
    <path class="edge-hit" d="${d}"/>
  </g>`;
}

function drawArchEdges() {
  const world = $('#arch-world');
  const svg = $('#arch-edges');
  const layer = $('#arch-edge-layer');
  const labels = $('#arch-edge-labels');
  if (!world || !svg || !layer || ARCH_UI.mode !== 'canvas') return;
  const orchestrator = world.querySelector('[data-arch-orchestrator]');
  const hermes = world.querySelector('[data-arch-hermes]');
  const gate = world.querySelector('[data-select-gate]');
  const cards = [...world.querySelectorAll('[data-arch-agent]')];
  if (!orchestrator || !hermes || !gate || !cards.length) { layer.innerHTML = ''; if (labels) labels.innerHTML = ''; return; }
  const W = world.offsetWidth;
  const H = world.offsetHeight;
  if (!W || !H) return;
  svg.setAttribute('width', String(W));
  svg.setAttribute('height', String(H));
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.style.width = W + 'px';
  svg.style.height = H + 'px';
  const o = archOffsetIn(orchestrator, world);
  const h = archOffsetIn(hermes, world);
  const g = archOffsetIn(gate, world);
  const orX = h.left + h.width / 2;
  const shellBottom = o.top + o.height;
  const busY = shellBottom + 27;
  const gateX = g.left + g.width / 2;
  const gateBusY = g.top - 28;
  const groups = [];
  const cols = (ARCH_LAYOUT.applied && ARCH_LAYOUT.applied.cols) || 3;
  cards.forEach((card, index) => {
    if (card.offsetWidth === 0) return; // hidden by the active-only filter: no routes
    const c = archOffsetIn(card, world);
    const cx = c.left + c.width / 2;
    const column = index % cols;
    const channel = Math.max(13, c.left - 13 - (column * 2));
    const rowTop = c.top - 16;
    const dispatchPoints = [
      { x: orX, y: shellBottom },
      { x: orX, y: busY },
      { x: channel, y: busY },
      { x: channel, y: rowTop },
      { x: cx, y: rowTop },
      { x: cx, y: c.top }
    ];
    const d = AM.routePath(dispatchPoints, 9);
    groups.push(archEdgeGroup('dispatch', card.dataset.archAgent, d, `Task assignment from Hermes to ${card.dataset.archAgent}. Press Enter to inspect.`));
    const resultChannel = Math.min(W - 13, c.left + c.width + 13 + (column * 2));
    const bottom = c.top + c.height;
    const resultPoints = [
      { x: cx, y: bottom },
      { x: cx, y: bottom + 12 },
      { x: resultChannel, y: bottom + 12 },
      { x: resultChannel, y: gateBusY },
      { x: gateX, y: gateBusY },
      { x: gateX, y: g.top }
    ];
    const dr = AM.routePath(resultPoints, 9);
    groups.push(archEdgeGroup('result', card.dataset.archAgent, dr, `Result return from ${card.dataset.archAgent} to the review gate. Press Enter to inspect.`));
  });
  layer.innerHTML = groups.join('') + `<circle class="edge-junction" cx="${orX}" cy="${shellBottom}" r="2.4"/><circle class="edge-junction" cx="${gateX}" cy="${g.top}" r="2.2"/>`;
  if (labels) {
    labels.innerHTML = `<text class="edge-label" x="${orX + 9}" y="${busY - 7}">assignment · Hermes</text><text class="edge-label" x="${gateX + 9}" y="${gateBusY - 7}">result · review</text>`;
  }
  applyArchSelection();
}

function scheduleArchLayout() {
  if (ARCH_LAYOUT_RAF) return;
  ARCH_LAYOUT_RAF = requestAnimationFrame(() => {
    ARCH_LAYOUT_RAF = null;
    if (!archVisible() || !ARCH_UI.model) return;
    if (ARCH_UI.mode === 'canvas') {
      // This pass never re-chooses columns: font loads, drawer slides and
      // observer callbacks must not reshuffle cards after the fact. Column
      // re-choice happens only on project/mode/arrangement changes and on
      // genuine window resizes while a fitted overview is pinned.
      if (!ARCH_LAYOUT.applied) archApplyArrangement();
      if (!ARCH_UI.view.manual) {
        if (ARCH_UI.viewMode === 'fit') fitArchView(false);
        else readableArchView(false);
      } else applyArchView(false);
      drawArchEdges();
    }
  });
}

function archPulse(agentIds, direction) {
  if (!agentIds || !agentIds.length) return;
  const motion = execMotion();
  const wanted = new Set(agentIds);
  const groups = [...document.querySelectorAll('.edge-group[data-edge-kind="dispatch"]')].filter((group) => wanted.has(group.dataset.edgeAgent));
  const hermes = document.querySelector('#arch-world [data-arch-hermes]');
  for (const group of groups.slice(0, 9)) {
    const agent = group.dataset.edgeAgent;
    const worker = document.querySelector(`#arch-world [data-arch-agent="${String(agent).replace(/"/g, '')}"]`);
    const path = group.querySelector('.edge');
    const inward = direction === 'in';
    if (!motion || !MOTION || !ARCH_UI.motion || ARCH_UI.paused || ARCH_UI.mode !== 'canvas' || !path) {
      if (worker) {
        worker.classList.add('is-pulsing');
        setTimeout(() => worker.classList.remove('is-pulsing'), 700);
      }
      if (group) execOneShot(group, 'is-static-flash', 800);
      continue;
    }
    motion.send({
      fromEl: inward ? worker : hermes,
      toEl: inward ? hermes : worker,
      pathEl: path,
      edgeGroup: group,
      edgeId: 'deploy:' + agent,
      tone: inward ? 'result' : 'flow',
      color: inward ? workerAccent(agent) : coordAccent('hermes'),
      ackColor: inward ? coordAccent('hermes') : workerAccent(agent),
      label: inward ? 'Result' : 'Assigning task',
      motion: true,
      reverse: inward
    });
  }
}

function archSettle(agentIds) {
  if (!agentIds || !agentIds.length) return;
  document.querySelectorAll('[data-arch-agent]').forEach((card) => {
    if (!agentIds.includes(card.dataset.archAgent)) return;
    card.classList.add('is-settling');
    setTimeout(() => card.classList.remove('is-settling'), 950);
  });
}

function archPulseLater(agentIds, direction) {
  requestAnimationFrame(() => {
    drawArchEdges();
    archPulse(agentIds, direction);
  });
}

/* ---------- actions ------------------------------------------------------------------------- */

function controllerSelect() {
  const busy = !!(ARCH_PLAN && (ARCH_PLAN.loading || ARCH_PLAN.applying || ARCH_PLAN.deploying));
  return `<select id="arch-controller" aria-label="Planning model for layout generation; does not change Hermes or JEV" ${busy ? 'disabled title="Wait for the current run to finish"' : ''}>
    <option value="opus" ${ARCH_CONTROLLER === 'opus' ? 'selected' : ''}>Opus 5.5</option>
    <option value="fable" ${ARCH_CONTROLLER === 'fable' ? 'selected' : ''}>Fable</option>
  </select>`;
}

async function generateProjectPlan(name, deep = false) {
  const project = S.scan.projects.find((p) => p.name === name);
  if (!project) return toast('unknown project');
  if (deep && !archProjectChecked(project)) return toast('check the project in Projects first');
  const op = ++ARCH_OP_GEN;
  ARCH_PLAN = { project: name, loading: true, mode: deep ? 'generator' : 'layout' };
  ARCH_SESSION.deploy = null;
  ARCH_SESSION.project = name;
  archLog('plan', deep ? 'Generator requested' : 'Plan requested', `${ARCH_CONTROLLER === 'fable' ? 'Fable' : 'Opus 5.5'} · ${name}`, 'violet');
  renderArchitecture();
  try {
    const r = await fetch(`/api/projects/${encodeURIComponent(name)}/architect`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ controllerModel: ARCH_CONTROLLER, mode: deep ? 'generator' : 'layout' })
    });
    const out = await r.json();
    if (op !== ARCH_OP_GEN) return;
    if (!r.ok) throw new Error(out.error || `HTTP ${r.status}`);
    ARCH_PLAN = {
      project: name, plan: out.plan, routing: out.routing, source: out.source,
      mode: out.mode || (deep ? 'generator' : 'layout'),
      controllerModel: out.controllerModel, controllerFallback: out.controllerFallback
    };
    archLog('plan', 'Plan ready', `${(out.plan?.agents || []).length} workers · ${out.source || 'controller'}`, 'mint');
  } catch (e) {
    if (op !== ARCH_OP_GEN) return;
    ARCH_PLAN = { project: name, error: String(e.message || e) };
    archLog('plan', 'Plan failed', short(String(e.message || e), 140), 'coral');
  }
  renderArchitecture();
}

async function applyProjectPlan(name) {
  const state = ARCH_PLAN;
  if (!state || !state.plan || state.applying) return;
  const op = ++ARCH_OP_GEN;
  ARCH_PLAN = { ...state, applying: true };
  archLog('apply', 'Apply requested', `writing ${state.plan.agents.length} lane(s) for ${name}`, 'cyan');
  renderArchitecture();
  try {
    const r = await fetch(`/api/projects/${encodeURIComponent(name)}/architect`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ apply: true, plan: state.plan, controllerModel: ARCH_CONTROLLER })
    });
    const out = await r.json();
    if (op !== ARCH_OP_GEN) return;
    if (!r.ok) throw new Error(out.error || `HTTP ${r.status}`);
    ARCH_PLAN = {
      project: name, plan: state.plan, routing: out.routing || state.routing,
      source: state.source, mode: state.mode, controllerModel: state.controllerModel,
      controllerFallback: state.controllerFallback, applied: true
    };
    archLog('apply', 'Plan applied', `${state.plan.agents.length} lane(s) written to fleet.json`, 'mint');
    toast('project lanes applied to fleet.json');
    await load(true);
  } catch (e) {
    if (op !== ARCH_OP_GEN) return;
    ARCH_PLAN = { ...state, error: String(e.message || e) };
    archLog('apply', 'Apply failed', short(String(e.message || e), 140), 'coral');
  }
  renderArchitecture();
}

async function deployProjectPlan(name) {
  const state = ARCH_PLAN;
  const cfg = S.strategy.projects[name] || {};
  if (!cfg.apply) return toast('check the project in Projects first');
  if (!state || !state.plan || state.deploying) return;
  if (typeof window !== 'undefined' && !window.confirm(`Deploy ${state.plan.agents.length} Orca worker(s) for ${name}?`)) return;
  const op = ++ARCH_OP_GEN;
  const ids = state.plan.agents.map((a) => a.id);
  ARCH_PLAN = { ...state, deploying: true, deployed: null };
  ARCH_SESSION.project = name;
  ARCH_SESSION.deploy = { status: 'inflight', agents: Object.fromEntries(ids.map((id) => [id, { status: 'inflight' }])) };
  archLog('deploy', 'Dispatch requested', `${ids.length} Orca worker(s) · ${name}`, 'violet');
  renderArchitecture();
  archPulseLater(ids, 'out');
  try {
    const r = await fetch(`/api/projects/${encodeURIComponent(name)}/deploy`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ plan: state.plan, controllerModel: ARCH_CONTROLLER, mode: state.mode })
    });
    const out = await r.json();
    if (op !== ARCH_OP_GEN) return;
    if (!r.ok) throw new Error(out.error || `HTTP ${r.status}`);
    const deployed = Array.isArray(out.deployed) ? out.deployed : [];
    const agents = { ...ARCH_SESSION.deploy.agents };
    for (const result of deployed) {
      if (!result || !result.agent) continue;
      agents[result.agent] = result.ok
        ? { status: 'ok' }
        : { status: 'failed', error: result.error || (result.skipped ? 'Orca does not support this agent' : 'worker-start failed') };
    }
    for (const id of ids) {
      if (!agents[id] || agents[id].status === 'inflight') agents[id] = { status: 'failed', error: 'No deployment result returned' };
    }
    const okCount = Object.values(agents).filter((a) => a.status === 'ok').length;
    const failedCount = Object.values(agents).filter((a) => a.status === 'failed').length;
    const skipped = deployed.filter((d) => d && d.skipped).length;
    ARCH_SESSION.deploy = { status: 'done', agents };
    ARCH_PLAN = {
      ...state, deploying: false, deployed,
      routing: out.routing || state.routing, applied: true
    };
    archLog('deploy', 'Dispatch returned', `${okCount} deployed · ${failedCount} failed${skipped ? ' · ' + skipped + ' skipped' : ''}`, okCount ? 'mint' : 'coral');
    toast(deployed.length ? 'Orca worker request returned' : 'No Orca worker request completed');
    await load(true);
    renderArchitecture();
    const okIds = Object.entries(agents).filter(([, value]) => value.status === 'ok').map(([id]) => id);
    archPulseLater(okIds, 'in');
    archSettle(okIds);
  } catch (e) {
    if (op !== ARCH_OP_GEN) return;
    const agents = { ...ARCH_SESSION.deploy.agents };
    for (const id of ids) agents[id] = { status: 'failed', error: short(String(e.message || e), 150) };
    ARCH_SESSION.deploy = { status: 'done', agents };
    ARCH_PLAN = { ...state, deploying: false, error: String(e.message || e) };
    archLog('deploy', 'Dispatch failed', short(String(e.message || e), 140), 'coral');
    renderArchitecture();
  }
}

/* ---------- render -------------------------------------------------------------------------- */

function renderArchitecture() {
  if (!S) return;
  const root = $('#arch-root');
  if (!root) return;
  if (!archVisible()) {
    ARCH_UI.mounted = false;
    panelFxSetPaused(true);
    renderTopStatus();
    return;
  }
  if (!AM) {
    const world = $('#arch-world');
    if (world) world.innerHTML = '<div class="agent-empty"><b>Architecture view model unavailable</b><span>public/arch-model.js did not load. Refresh the page.</span></div>';
    return;
  }
  if (ARCH_PROJECT && !archProject()) ARCH_PROJECT = '';
  const project = archProject();
  const mode = archMode();
  const viewKey = project ? project.name : '__fleet__';
  const viewChanged = ARCH_UI.viewKey !== viewKey;
  const modeChanged = ARCH_UI.mode !== mode;
  if (viewChanged) {
    archSaveView(ARCH_UI.viewKey);
    ARCH_UI.viewKey = viewKey;
    archRestoreView(viewKey);
    ARCH_SESSION.deploy = null;
    ARCH_SESSION.project = project ? project.name : '';
    const charCtrl = archCharController();
    if (charCtrl) charCtrl.reset();
  }
  ARCH_UI.mode = mode;
  root.dataset.mode = mode;
  root.dataset.motion = ARCH_UI.motion ? 'on' : 'off';
  root.dataset.paused = ARCH_UI.paused ? 'true' : 'false';
  archSyncInspector();
  archSyncHint();
  if (!archWatchToolbarOverflow.done) {
    archWatchToolbarOverflow.done = true;
    archWatchToolbarOverflow();
  } else archToolbarOverflow();
  if (modeChanged || viewChanged) root.classList.remove('has-interacted');
  let model;
  try {
    model = EXEC.mode === 'sim' && EM ? buildSimModel() : buildArchModel();
  } catch (error) {
    console.error('architecture model failed', error);
    const world = $('#arch-world');
    if (world) world.innerHTML = `<div class="agent-empty"><b>The map could not be built</b><span>${esc(String(error.message || error))}</span></div>`;
    return;
  }
  ARCH_UI.model = model;
  ARCH_UI.mounted = true;
  if (ARCH_UI.selection.kind === 'agent' && !model.cards.some((card) => card.id === ARCH_UI.selection.id)) {
    ARCH_UI.selection = { kind: 'orchestrator', id: 'orchestrator' };
  }
  if (ARCH_UI.selection.kind === 'task' && !model.taskIndex.some((task) => task.id === ARCH_UI.selection.id)) {
    ARCH_UI.selection = { kind: 'orchestrator', id: 'orchestrator' };
  }
  if (ARCH_UI.selection.kind === 'connection' && !model.cards.some((card) => card.id === ARCH_UI.selection.agentId)) {
    ARCH_UI.selection = { kind: 'orchestrator', id: 'orchestrator' };
  }
  if (model.sim) {
    renderSimHeader(model);
    renderSimMap(model);
  } else {
    renderArchHeader(model);
    renderArchProjects(model);
    renderArchConditions(model);
    renderArchMap(model);
  }
  renderArchInspector();
  CAP_RENDERED_VERSION = capSnapshotVersion();
  renderArchActivity();
  applyArchSelection();
  renderTopStatus();
  execPaintHeader();
  requestAnimationFrame(() => {
    if (!archVisible()) return;
    archSyncLayoutAttrs();
    if (ARCH_UI.mode === 'canvas') {
      // A manually panned/zoomed view keeps its arrangement; a fitted one re-chooses.
      if (!ARCH_UI.view.manual || !ARCH_LAYOUT.applied) archApplyArrangement();
      if (!ARCH_UI.view.manual) {
        if (ARCH_UI.viewMode === 'fit') fitArchView(false);
        else readableArchView(false);
      } else applyArchView(false);
      drawArchEdges();
    } else {
      archApplyArrangement();
      applyArchView(false);
    }
  });
  refreshRunTreePlans();
  startArchActivity();
  execSync();
}

/* ---------- pointer, keyboard and lifecycle ------------------------------------------------- */

// A hidden polling tab backs off to 10s; returning wakes it immediately.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  if (EXEC.mode === 'live' && EXEC.transport === 'polling' && EXEC.timer) execSchedule(() => execPollingLoop(false), 0);
});

function archSetPaused(paused) {
  ARCH_UI.paused = !!paused;
  const root = $('#arch-root');
  if (root) root.dataset.paused = ARCH_UI.paused ? 'true' : 'false';
  document.body.classList.toggle('arch-paused', ARCH_UI.paused);
  if (ARCH_UI.paused) {
    stopArchActivity();
    panelFxSetPaused(true);
  } else {
    startArchActivity();
    panelFxSetPaused(false);
    execReconcileFx();
  }
  execSync();
}

function archInspectorCollapsed() {
  return !ARCH_UI.drawerOpen;
}

function archSyncInspector() {
  const root = $('#arch-root');
  if (root) root.dataset.inspector = ARCH_UI.drawerOpen ? 'expanded' : 'collapsed';
  archSyncDetailsButton();
  try { localStorage.setItem('a2m-inspector', ARCH_UI.drawerOpen ? 'open' : 'closed'); } catch {}
}

function archToggleInspector(opener) {
  if (ARCH_UI.drawerOpen) {
    archCloseDrawer(true);
  } else {
    // Opening Details always reveals something.
    if (!ARCH_UI.selection || !ARCH_UI.selection.kind) {
      ARCH_UI.selection = { kind: 'orchestrator', id: 'orchestrator' };
      ARCH_UI.selectionExplicit = true;
      applyArchSelection();
    }
    archOpenDrawer(opener || document.querySelector('[data-arch-inspector-toggle]'));
  }
  // The docked drawer reserves its own column, so toggling keeps the map's
  // scale and arrangement; only a minimal pan keeps the selection accessible.
  archMarkInteracted();
}

function archSyncMotion() {
  const root = $('#arch-root');
  if (root) {
    root.dataset.motion = ARCH_UI.motion ? 'on' : 'off';
    const perfNote = typeof document !== 'undefined' ? document.getElementById('arch-char-perf-note') : null;
    const perfReduced = !!(perfNote && !perfNote.hidden);
    root.dataset.charMotion = ARCH_UI.motion && !perfReduced ? 'full' : 'static';
  }
  document.body.classList.toggle('motion-off', !ARCH_UI.motion);
  document.body.classList.toggle('motion-forced', !!(ARCH_UI.motion && ARCH_UI.motionOverride));
  const button = document.querySelector('[data-arch-motion]');
  if (button) {
    button.setAttribute('aria-pressed', ARCH_UI.motion ? 'true' : 'false');
    if (button.dataset) button.dataset.tip = ARCH_UI.motion ? 'Motion on — click to reduce' : 'Motion off — click to enable';
    else button.title = ARCH_UI.motion ? 'Motion on — click to reduce' : 'Motion off — click to enable';
  }
  // The stored value is an explicit user choice only (written by the toggle
  // handler), so a fresh visit keeps following the OS reduced-motion setting
  // instead of locking to an implicit default.
}

function initArchitecture() {
  const canvas = $('#arch-canvas');
  if (!canvas) return;
  archSyncMotion();
  archSyncInspector();
  archSyncFullscreen();
  initArchHover();
  // Native fullscreen (Esc exits it in the browser) only reports back here.
  document.addEventListener('fullscreenchange', () => {
    archSyncFullscreen();
    scheduleArchLayout();
  });
  // Hidden tabs freeze every panel timeline; returning reconciles motion
  // with the current execution state instead of replaying a backlog.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) panelFxSetPaused(true);
    else {
      panelFxSetPaused(false);
      execReconcileFx();
    }
  });
  // Fallback overlay has no browser exit: Esc leaves it.
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !document.fullscreenElement) archExitFallbackFullscreen();
  });

  canvas.addEventListener('pointerdown', (e) => {
    if (ARCH_UI.mode !== 'canvas' || e.button !== 0) return;
    if (e.pointerType === 'touch') return;
    if (e.target.closest('button,select,a,.orchestrator-panel,.agent-panel,.gate-panel')) return;
    ARCH_UI.drag = { x: e.clientX, y: e.clientY, ox: ARCH_UI.view.x, oy: ARCH_UI.view.y, moved: false, pointerId: e.pointerId };
    try { canvas.setPointerCapture(e.pointerId); } catch {}
  });
  canvas.addEventListener('pointermove', (e) => {
    const drag = ARCH_UI.drag;
    if (!drag) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    drag.moved = true;
    canvas.classList.add('is-panning');
    ARCH_UI.view = { scale: ARCH_UI.view.scale, x: drag.ox + dx, y: drag.oy + dy, manual: true };
    applyArchView(false);
    archMarkInteracted();
    e.preventDefault();
  });
  const endDrag = (e) => {
    const drag = ARCH_UI.drag;
    if (!drag) return;
    ARCH_UI.drag = null;
    canvas.classList.remove('is-panning');
    try { if (e && e.pointerId != null) canvas.releasePointerCapture(e.pointerId); } catch {}
    if (drag.moved) {
      ARCH_UI.suppressClick = true;
      setTimeout(() => { ARCH_UI.suppressClick = false; }, 30);
    }
    // A plain click on empty canvas background clears the selection. Edge,
    // panel and control clicks have their own targets and never land here.
    if (!drag.moved && e && e.target && (e.target === canvas || (e.target.classList && e.target.classList.contains('map-world')))) {
      selectArchNode({ kind: null, id: null });
    }
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('wheel', (e) => {
    if (ARCH_UI.mode !== 'canvas') return;
    if (!e.ctrlKey && !e.metaKey) {
      archMarkInteracted();
      return;
    }
    e.preventDefault();
    const factor = Math.exp(-e.deltaY * 0.0014);
    zoomArch(archClamp(factor, 0.75, 1.33), e.clientX, e.clientY);
  }, { passive: false });

  canvas.addEventListener('keydown', (e) => {
    const edge = e.target.closest ? e.target.closest('.edge-group') : null;
    if (edge && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      selectArchConnection(edge);
      return;
    }
    if (e.target !== canvas) return;
    if (e.key === '+' || e.key === '=') { e.preventDefault(); zoomArch(1.16); }
    else if (e.key === '-' || e.key === '_') { e.preventDefault(); zoomArch(0.86); }
    else if (e.key === 'r' || e.key === 'R') { e.preventDefault(); readableArchView(true); archMarkInteracted(); }
    else if (e.key === '0') { e.preventDefault(); fitArchView(true); archMarkInteracted(); }
    else if (e.key === 'c' || e.key === 'C') { e.preventDefault(); focusArchSelection(true); }
    else if (e.key === '1') { e.preventDefault(); resetArchView(); }
    else if (e.key === 'f' || e.key === 'F') { e.preventDefault(); archToggleFullscreen(); }
    else if (e.key === 'i' || e.key === 'I') { e.preventDefault(); archToggleInspector(); }
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const step = 42;
      ARCH_UI.view = {
        scale: ARCH_UI.view.scale,
        x: ARCH_UI.view.x + (e.key === 'ArrowLeft' ? step : e.key === 'ArrowRight' ? -step : 0),
        y: ARCH_UI.view.y + (e.key === 'ArrowUp' ? step : e.key === 'ArrowDown' ? -step : 0),
        manual: true
      };
      applyArchView(false);
      archMarkInteracted();
    }
  });

  document.addEventListener('click', (e) => {
    if (!archVisible() || ARCH_UI.suppressClick) return;
    const target = e.target;
    if (target.closest('[data-arch-zoom]')) {
      const direction = target.closest('[data-arch-zoom]').dataset.archZoom;
      zoomArch(direction === 'in' ? 1.16 : 0.86);
      return;
    }
    if (target.closest('[data-arch-hint-close]')) { archSetHint(true); return; }
    if (target.closest('[data-arch-hint]')) { archSetHint(!archHintHidden()); return; }
    if (target.closest('[data-arch-read]')) { readableArchView(true); archMarkInteracted(); return; }
    if (target.closest('[data-arch-fit]')) { if (atomicActive()) fitAtomicView(true); else fitArchView(true); archMarkInteracted(); return; }
    if (target.closest('[data-arch-focus]')) {
      // Stacked mode has no camera transform: bring the node into view instead.
      if (atomicActive()) {
        try {
          if (window.matchMedia('(max-width: 900px)').matches) {
            const el = archSelectedElement();
            if (el && el.scrollIntoView) {
              el.scrollIntoView({ behavior: ARCH_UI.motion ? 'smooth' : 'auto', block: 'center' });
              return;
            }
          }
        } catch {}
      }
      focusArchSelection(true);
      return;
    }
    if (target.closest('[data-arch-reset]')) { resetArchView(); return; }
    if (target.closest('[data-arch-inactive]')) {
      ARCH_UI.hideInactiveEdges = !ARCH_UI.hideInactiveEdges;
      const root = $('#arch-root');
      if (root) {
        if (ARCH_UI.hideInactiveEdges) root.dataset.hideInactive = 'true';
        else delete root.dataset.hideInactive;
      }
      const btn = target.closest('[data-arch-inactive]');
      if (btn) btn.setAttribute('aria-pressed', ARCH_UI.hideInactiveEdges ? 'false' : 'true');
      return;
    }
    if (target.closest('[data-arch-fullscreen]')) { archToggleFullscreen(); return; }
    if (target.closest('[data-arch-motion]')) {
      ARCH_UI.motion = !ARCH_UI.motion;
      ARCH_UI.motionOverride = true;
      try { localStorage.setItem('a2m-motion', ARCH_UI.motion ? 'on' : 'off'); } catch {}
      archSyncMotion();
      const motion = execMotion();
      if (motion) motion.clear();
      if (ARCH_UI.motion) execReconcileFx();
      else panelFxClear();
      return;
    }
    if (target.closest('[data-arch-inspector-toggle]')) { archToggleInspector(target.closest('[data-arch-inspector-toggle]')); return; }
    if (target.closest('[data-arch-active-only]')) {
      ARCH_UI.activeOnly = !ARCH_UI.activeOnly;
      const btn = target.closest('[data-arch-active-only]');
      if (btn) btn.setAttribute('aria-pressed', ARCH_UI.activeOnly ? 'true' : 'false');
      archApplyActiveFilter();
      requestAnimationFrame(() => drawArchEdges());
      return;
    }
    // Fleet view switch: Cards and Characters flip every worker panel through
    // the existing prefs; Atomic shows the orbital canvas instead.
    if (target.closest('[data-arch-view]')) {
      setFleetView(target.closest('[data-arch-view]').dataset.archView);
      return;
    }
    // Toolbar Characters toggle: one switch flips every worker panel between
    // the card and the character display (character replaces the panel).
    // Panels swap with a short stagger so the change reads as a wave, not a
    // flash; the controller owns the per-panel animation and motion opt-outs.
    if (target.closest('[data-arch-char-toggle]')) {
      const prefs = archCharPrefs();
      const ctrl = archCharController();
      const gState = prefs ? prefs.globalState(archDisplayedWorkerIds()) : 'none';
      const view = gState === 'all' ? 'card' : 'character';
      if (prefs) prefs.setAll(view);
      const panels = [...document.querySelectorAll('#arch-world [data-arch-agent]')];
      const animate = !!ARCH_UI.motion;
      if (ctrl) {
        if (animate) {
          panels.forEach((panel, i) => {
            setTimeout(() => { if (panel.isConnected) ctrl.setView(panel, view, { animate: true }); }, i * 35);
          });
        } else {
          panels.forEach((panel) => ctrl.setView(panel, view, { animate: false }));
        }
      }
      archSyncGlobalCharControl();
      if (ARCH_UI.selection && ARCH_UI.selection.kind === 'agent') renderArchInspector();
      return;
    }
    if (target.closest('[data-arch-filter-clear]')) {
      ARCH_UI.activeOnly = false;
      const btn = document.querySelector('[data-arch-active-only]');
      if (btn) btn.setAttribute('aria-pressed', 'false');
      archApplyActiveFilter();
      requestAnimationFrame(() => drawArchEdges());
      return;
    }
    if (target.closest('#arch-refresh')) { archRefreshState(); return; }
    // Execution layer controls. None of these start, route or stop a real run.
    const modeButton = target.closest('[data-exec-mode]');
    if (modeButton) { setExecMode(modeButton.dataset.execMode); return; }
    if (target.closest('[data-exec-failures]')) { selectArchNode({ kind: 'failures', id: 'failures' }); return; }
    const execTaskButton = target.closest('[data-exec-task]');
    if (execTaskButton) {
      selectArchNode({ kind: 'exec-task', id: execTaskButton.dataset.execTask });
      archOpenDrawer(execTaskButton);
      requestAnimationFrame(() => { const close = $('#arch-inspector [data-close-drawer]'); if (close) close.focus({ preventScroll: true }); });
      return;
    }
    if (target.closest('[data-exec-retry]')) { execRetryLive(); return; }
    if (target.closest('[data-exec-new-output]')) { const pre = $('#exec-output'); if (pre) pre.scrollTop = pre.scrollHeight; EXEC.newOutput = 0; const btn = $('#exec-new-output'); if (btn) btn.hidden = true; return; }
    const altSource = target.closest('[data-exec-source-alt]');
    if (altSource) { setExecSource('dispatch'); return; }
    const simButton = target.closest('[data-sim]');
    if (simButton) {
      if (simButton.dataset.sim === 'play') simPlay(!(EXEC.clock && EXEC.clock.playing));
      else if (simButton.dataset.sim === 'restart') simRestart();
      return;
    }
    const simCancelButton = target.closest('[data-sim-cancel]');
    if (simCancelButton) { if (EXEC.mode === 'sim') simCancel(simCancelButton.dataset.simCancel); return; }
    const simRetryButton = target.closest('[data-sim-retry]');
    if (simRetryButton) { if (EXEC.mode === 'sim') simRetry(simRetryButton.dataset.simRetry); return; }
    if (target.closest('#arch-project-trigger')) { archPickerToggle(); return; }
    const pick = target.closest('[data-arch-pick]');
    if (pick) { archPickerChoose(pick.dataset.archPick); return; }
    const projectTab = target.closest('[data-arch-project]');
    if (projectTab) {
      selectArchProject(projectTab.dataset.archProject === '__fleet' ? '' : projectTab.dataset.archProject);
      const browser = $('#arch-project-browser');
      if (browser) browser.open = false;
      return;
    }
    const selectAgent = target.closest('[data-select-agent]');
    if (selectAgent) { selectArchNode({ kind: 'agent', id: selectAgent.dataset.selectAgent }); return; }
    // Select, expand and inspect stay separate clicks: expansion and details
    // are checked before the panel-body selection branches below.
    const expand = target.closest('[data-expand]');
    if (expand) { archToggleExpand(expand.dataset.expand); return; }
    if (target.closest('[data-collapse-all]')) { archCollapseAll(); return; }
    const inspect = target.closest('[data-inspect]');
    if (inspect) { archInspect(inspect.dataset.inspect, inspect.dataset.inspectAgent, inspect); return; }
    if (target.closest('[data-select-gate]')) { selectArchNode({ kind: 'gate', id: 'gate' }); return; }
    const task = target.closest('[data-arch-task]');
    if (task) { selectArchNode({ kind: 'task', id: task.dataset.archTask }); return; }
    // RUN TREE: the mount owns clicks inside #arch-runtree; this pass only
    // covers stray markup outside it, so one activation toggles once.
    // Cards open the existing inspector via run-attempt; summary tiles focus
    // matches. Read-only: no dispatch, no record edits — Hermes owns dispatch.
    if (runtreeDocumentClick(target)) return;
    // ATOMIC summary strip: one expand control reveals the full panel; the
    // current-task link follows fleet status → active agent → task details.
    if (target.closest('[data-atomic-expand]')) {
      ARCH_UI.atomicExpanded = !ARCH_UI.atomicExpanded;
      if (ARCH_UI.model) renderArchMap(ARCH_UI.model);
      return;
    }
    const stripTask = target.closest('[data-arch-task-link]');
    if (stripTask) {
      selectArchNode({ kind: 'agent', id: stripTask.dataset.taskAgent });
      archOpenDrawer(stripTask);
      return;
    }
    if (target.closest('[data-close-drawer]')) { archCloseDrawer(true); return; }
    if (target.closest('#arch-sheet-scrim')) { archCloseDrawer(true); return; }
    const edge = target.closest('[data-edge]');
    if (edge) { selectArchConnection(edge); return; }
    if (target.closest('[data-arch-hermes]') && !target.closest('button,select,a')) { selectArchNode({ kind: 'hermes', id: 'hermes' }); return; }
    if (target.closest('[data-arch-jev]') && !target.closest('button,select,a')) { selectArchNode({ kind: 'jev', id: 'jev' }); return; }
    if (target.closest('[data-arch-orchestrator]') && !target.closest('button,select,a,[data-arch-hermes],[data-arch-jev]')) { selectArchNode({ kind: 'orchestrator', id: 'orchestrator' }); return; }
    if (target.closest('[data-arch-activity-retry]')) { startArchActivity(true); return; }
    if (target.closest('[data-open-projects]')) { openArchProjects(); return; }
    const openAgent = target.closest('[data-open-agent]');
    if (openAgent) {
      showTab('fleet', true);
      setTimeout(() => {
        const card = document.querySelector(`[data-agent="${String(openAgent.dataset.openAgent).replace(/"/g, '')}"]`);
        if (card) {
          card.scrollIntoView({ behavior: ARCH_UI.motion ? 'smooth' : 'auto', block: 'center' });
          card.classList.add('attention');
          setTimeout(() => card.classList.remove('attention'), 1600);
        }
      }, 50);
      return;
    }
  });
  document.addEventListener('change', (e) => {
    const t = e.target;
    if (!t || !t.matches) return;
    if (t.matches('[data-map-option]')) archSetLayoutOption(t.name.replace('map-', ''), t.value);
    else if (t.matches('#exec-source')) setExecSource(t.value);
    else if (t.matches('#exec-orca-run')) { EXEC.orcaRun = t.value; EXEC.primed = false; execRetryLive(); }
    else if (t.matches('#exec-sim-scenario')) { EXEC.scenario = t.value; simRestart(); }
    else if (t.matches('#exec-sim-speed')) {
      EXEC.speed = Number(t.value) || 1;
      if (EXEC.clock) EXEC.clock = { ...EXEC.clock, speed: EXEC.speed };
    } else if (t.matches('#arch-atomic-speed')) {
      ARCH_UI.atomicSpeed = Number(t.value) || 1;
      try { localStorage.setItem('a2m-atomic-speed', String(ARCH_UI.atomicSpeed)); } catch {}
    } else if (t.matches('[data-exec-filter]')) { EXEC.filter = t.value; renderArchActivity(); }
    else if (t.matches('[data-char-toggle]')) {
      const id = t.dataset.charToggle;
      const view = t.checked ? 'character' : 'card';
      const prefs = archCharPrefs();
      const ctrl = archCharController();
      if (prefs) prefs.setAgent(id, view);
      const panel = t.closest('[data-arch-agent]');
      if (ctrl && panel) ctrl.setView(panel, view, { animate: !!ARCH_UI.motion });
      archSyncGlobalCharControl();
      if (ARCH_UI.selection && ARCH_UI.selection.kind === 'agent' && ARCH_UI.selection.id === id) renderArchInspector();
    } else if (t.matches('[data-char-all]')) {
      const view = t.checked ? 'character' : 'card';
      const prefs = archCharPrefs();
      const ctrl = archCharController();
      if (prefs) prefs.setAll(view);
      document.querySelectorAll('#arch-world [data-arch-agent]').forEach((panel) => {
        if (ctrl) ctrl.setView(panel, view, { animate: !!ARCH_UI.motion });
      });
      archSyncGlobalCharControl();
      if (ARCH_UI.selection && ARCH_UI.selection.kind === 'agent') renderArchInspector();
    }
  });
  const railEl = $('#arch-projects');
  if (railEl) railEl.addEventListener('scroll', archRailEdges, { passive: true });
  window.addEventListener('resize', archRailEdges, { passive: true });
  // Hovering a panel lights its own two connections (assignment + return).
  const worldEl = $('#arch-world');
  if (worldEl) {
    worldEl.addEventListener('pointerover', (e) => {
      const card = e.target.closest && e.target.closest('[data-arch-agent]');
      archEdgeHover(card ? card.dataset.archAgent : null, !!card);
    });
    worldEl.addEventListener('pointerleave', () => archEdgeHover(null, false));
  }
  // One dropdown at a time: opening Project details or the browser closes
  // the other and the layout menu.
  document.addEventListener('toggle', (e) => {
    const opened = e.target;
    if (!opened || !opened.open || !(opened.classList.contains('ctx-details') || opened.classList.contains('map-layout-menu'))) return;
    document.querySelectorAll('.ctx-details[open], .map-layout-menu[open]').forEach((other) => {
      if (other !== opened) other.open = false;
    });
    archPickerClose(false);
  }, true);
  const pickerSearch = $('#arch-project-search');
  if (pickerSearch) {
    pickerSearch.addEventListener('input', () => renderArchPicker());
    pickerSearch.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); archPickerMove(1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); archPickerMove(-1); }
      else if (e.key === 'Enter') { e.preventDefault(); archPickerChoose(); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); archPickerClose(true); }
      else if (e.key === 'Home') { e.preventDefault(); ARCH_PICKER.activeValue = null; archPickerMove(1); }
      else if (e.key === 'End') { e.preventDefault(); ARCH_PICKER.activeValue = null; archPickerMove(-1); }
    });
  }
  const pickerList = $('#arch-project-options');
  if (pickerList) {
    pickerList.addEventListener('mousemove', (e) => {
      const row = e.target.closest ? e.target.closest('[data-arch-pick]') : null;
      if (row && ARCH_PICKER.activeValue !== row.dataset.archPick) {
        ARCH_PICKER.activeValue = row.dataset.archPick;
        archPickerPaintActive();
      }
    });
  }
  const pickerTrigger = $('#arch-project-trigger');
  if (pickerTrigger) {
    pickerTrigger.addEventListener('keydown', (e) => {
      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !archPickerIsOpen()) {
        e.preventDefault();
        archPickerOpen();
      }
    });
  }
  document.addEventListener('click', (e) => {
    const menu = document.querySelector('.map-layout-menu[open]');
    if (menu && !menu.contains(e.target)) menu.open = false;
    const drop = e.target.closest ? e.target.closest('.ctx-details') : null;
    document.querySelectorAll('.ctx-details[open]').forEach((other) => {
      if (other !== drop) other.open = false;
    });
    if (archPickerIsOpen() && !(e.target.closest && e.target.closest('#arch-project-picker'))) archPickerClose(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && archPickerIsOpen()) { archPickerClose(true); return; }
    const menu = document.querySelector('.map-layout-menu[open]');
    if (e.key === 'Escape' && menu) { menu.open = false; menu.querySelector('summary').focus(); return; }
    const drop = document.querySelector('.ctx-details[open]');
    if (e.key === 'Escape' && drop) { drop.open = false; const s = drop.querySelector('summary'); if (s) s.focus(); return; }
    if (e.key === 'Escape' && archDrawerOpen()) {
      const inspector = $('#arch-inspector');
      if (inspector && document.activeElement && inspector.contains(document.activeElement)) {
        archCloseDrawer(true);
        return;
      }
    }
    if (e.key === 'Escape' && archVisible() && !document.querySelector('.modal:not([hidden])')) {
      const root = $('#arch-root');
      if (root && document.activeElement && root.contains(document.activeElement)) {
        selectArchNode({ kind: null, id: null });
      }
    }
  });

  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver((entries) => {
      const visible = entries.some((entry) => entry.isIntersecting) && archVisible();
      archSetPaused(!visible);
    }, { threshold: 0.02 });
    observer.observe($('#arch-root'));
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) archSetPaused(true);
    else if (archVisible()) archSetPaused(false);
  });
  const tabsNav = $('#tabs');
  if (tabsNav) {
    let tabScrollT = null;
    tabsNav.addEventListener('scroll', () => {
      tabsNav.classList.add('no-slide');
      updateTabIndicator();
      clearTimeout(tabScrollT);
      tabScrollT = setTimeout(() => tabsNav.classList.remove('no-slide'), 140);
    }, { passive: true });
  }
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => updateTabIndicator()).catch(() => {});
  window.addEventListener('resize', () => {
    updateTabIndicator();
    clearTimeout(ARCH_RESIZE);
    ARCH_RESIZE = setTimeout(() => {
      if (!S || !archVisible()) return;
      if (archMode() !== ARCH_UI.mode) renderArchitecture();
      else {
        // A pinned fit-all re-adapts its columns to the new viewport; a
        // readable or hand-placed view keeps its anchor instead of shuffling.
        if (ARCH_UI.mode === 'canvas' && !ARCH_UI.view.manual) archApplyArrangement();
        scheduleArchLayout();
      }
    }, 140);
  });
  try {
    const mq = matchMedia('(prefers-reduced-motion: reduce)');
    if (mq.addEventListener) mq.addEventListener('change', (event) => {
      if (ARCH_UI.motionOverride) return;
      ARCH_UI.motion = !event.matches;
      archSyncMotion();
    });
  } catch {}
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => scheduleArchLayout()).catch(() => {});
  if ('ResizeObserver' in window) {
    const ro = new ResizeObserver(() => scheduleArchLayout());
    ro.observe($('#arch-world'));
  }
}

function selectArchProject(name) {
  ARCH_OP_GEN++;
  // The outgoing viewport is saved; renderArchitecture restores the incoming
  // project's remembered view (or the readable default) via viewChanged.
  archSaveView(ARCH_UI.viewKey);
  ARCH_PROJECT = name || '';
  ARCH_PLAN = null;
  ARCH_SESSION.deploy = null;
  ARCH_SESSION.project = name || '';
  ARCH_UI.activity = { name: '', data: null, at: 0, loading: false, error: null, gen: ARCH_UI.activity.gen + 1 };
  EXEC.primed = false; // a new scope's existing runs are history, not news
  EXEC.filter = '';
  stopArchActivity();
  const project = archProject();
  document.title = (project ? project.name : 'Fleet') + ' · agent2mind command';
  renderArchitecture();
  archAcknowledgeProject();
}

// Brief accent acknowledgment on the project selector. Purely visual, always
// interruptible: re-selecting restarts the flash instead of queueing one.
function archAcknowledgeProject() {
  const wrap = document.querySelector('.ctx-select');
  if (!wrap) return;
  wrap.classList.remove('is-ack');
  void wrap.offsetWidth;
  wrap.classList.add('is-ack');
  clearTimeout(archAcknowledgeProject.timer);
  archAcknowledgeProject.timer = setTimeout(() => wrap.classList.remove('is-ack'), 320);
}

/* ---------- project picker: one click, search, full keyboard control ------------------------ */

const ARCH_PICKER = { activeValue: null };

function archPickerRows() {
  const rows = [{
    value: '__fleet',
    label: 'Fleet overview',
    meta: `${S.summary.agents} agents · ${S.summary.projects} projects`,
    state: 'fleet',
    current: !ARCH_PROJECT
  }];
  for (const p of S.scan.projects) {
    const lanes = archProjectLaneCount(p);
    const checked = !!S.strategy.projects[p.name]?.apply;
    rows.push({
      value: p.name,
      label: p.name,
      meta: `${lanes} lane${lanes === 1 ? '' : 's'} · ${p.dispatches} dsp${checked ? ' · checked' : ''}`,
      state: checked && lanes ? 'ok' : lanes ? 'warn' : 'empty',
      current: ARCH_PROJECT === p.name
    });
  }
  return rows;
}

function archPickerIsOpen() {
  const drop = $('#arch-picker-drop');
  return !!drop && !drop.hidden;
}

// Rebuilds the option list. Skips work when nothing visible changed so polls
// never steal the list's scroll position from under the user.
function renderArchPicker() {
  const list = $('#arch-project-options');
  const search = $('#arch-project-search');
  if (!list || !S) return;
  const filter = (search ? search.value : '').trim().toLowerCase();
  const visible = archPickerRows().filter((row) => !filter || row.label.toLowerCase().includes(filter));
  const sig = visible.map((row) => `${row.value}:${row.meta}:${row.current ? 1 : 0}`).join('|');
  if (list.dataset.sig !== sig) {
    list.dataset.sig = sig;
    const st = list.scrollTop;
    list.innerHTML = visible.length
      ? visible.map((row, index) => `<li role="option" id="arch-opt-${index}" class="ctx-opt${row.current ? ' is-current' : ''}" data-arch-pick="${esc(row.value)}" aria-selected="${row.current ? 'true' : 'false'}">
          <span class="ctx-opt-dot" data-state="${row.state}" aria-hidden="true"></span>
          <span class="ctx-opt-name">${esc(row.label)}</span>
          <span class="ctx-opt-meta">${esc(row.meta)}</span>
          ${row.current ? '<span class="ctx-opt-open" aria-hidden="true">open</span>' : ''}
        </li>`).join('')
      : '<li class="ctx-opt-empty" aria-hidden="true">No project matches this filter.</li>';
    list.scrollTop = st;
  }
  if (ARCH_PICKER.activeValue == null || !visible.some((row) => row.value === ARCH_PICKER.activeValue)) {
    const fallback = visible.find((row) => row.current) || visible[0];
    ARCH_PICKER.activeValue = fallback ? fallback.value : null;
  }
  archPickerPaintActive();
}

function archPickerPaintActive() {
  const list = $('#arch-project-options');
  const search = $('#arch-project-search');
  if (!list) return;
  let activeId = '';
  list.querySelectorAll('[data-arch-pick]').forEach((el) => {
    const on = el.dataset.archPick === ARCH_PICKER.activeValue;
    el.classList.toggle('is-active', on);
    if (on) activeId = el.id;
  });
  if (search) search.setAttribute('aria-activedescendant', activeId);
  const active = activeId ? list.querySelector('#' + CSS.escape(activeId)) : null;
  if (active && archPickerIsOpen()) {
    const top = active.offsetTop;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (top + active.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = top + active.offsetHeight - list.clientHeight;
    }
  }
}

function archPickerOpen() {
  const drop = $('#arch-picker-drop');
  const trigger = $('#arch-project-trigger');
  const search = $('#arch-project-search');
  if (!drop || !trigger || archPickerIsOpen()) return;
  document.querySelectorAll('.ctx-details[open], .map-layout-menu[open]').forEach((other) => { other.open = false; });
  ARCH_PICKER.activeValue = ARCH_PROJECT || '__fleet';
  renderArchPicker();
  drop.hidden = false;
  trigger.setAttribute('aria-expanded', 'true');
  document.querySelector('#arch-project-picker')?.classList.add('is-open');
  if (search) {
    search.value = '';
    renderArchPicker();
    search.focus();
  }
}

function archPickerClose(returnFocus) {
  const drop = $('#arch-picker-drop');
  const trigger = $('#arch-project-trigger');
  if (!drop || drop.hidden) return;
  drop.hidden = true;
  document.querySelector('#arch-project-picker')?.classList.remove('is-open');
  if (trigger) {
    trigger.setAttribute('aria-expanded', 'false');
    if (returnFocus) trigger.focus();
  }
}

function archPickerToggle() {
  if (archPickerIsOpen()) archPickerClose(true);
  else archPickerOpen();
}

function archPickerMove(delta) {
  const list = $('#arch-project-options');
  if (!list) return;
  const values = [...list.querySelectorAll('[data-arch-pick]')].map((el) => el.dataset.archPick);
  if (!values.length) return;
  let index = values.indexOf(ARCH_PICKER.activeValue);
  index = index < 0 ? (delta > 0 ? 0 : values.length - 1) : (index + delta + values.length) % values.length;
  ARCH_PICKER.activeValue = values[index];
  archPickerPaintActive();
}

function archPickerChoose(value) {
  const target = value == null ? ARCH_PICKER.activeValue : value;
  if (target == null) return;
  archPickerClose(true);
  selectArchProject(target === '__fleet' ? '' : target);
}

function openArchProjects() {
  const name = ARCH_PROJECT;
  showTab('projects', true);
  if (!name) return;
  setTimeout(() => {
    const box = document.querySelector(`[data-project="${String(name).replace(/"/g, '')}"]`);
    if (!box) return;
    box.closest('tr')?.scrollIntoView({ behavior: ARCH_UI.motion ? 'smooth' : 'auto', block: 'center' });
    box.focus({ preventScroll: true });
  }, 60);
}

async function archRefreshState() {
  const buttons = [$('#arch-refresh'), $('#rescan')].filter(Boolean);
  buttons.forEach((button) => { button.disabled = true; });
  const label = $('#arch-refresh');
  const previous = label ? label.textContent : '';
  if (label) label.textContent = 'Refreshing…';
  try {
    await load(true, true);
    // The header/Architecture Refresh state button is the lane-health
    // refresh trigger. load() never refreshes the audit implicitly
    // (it only joins the flight), so ask for the refresh here.
    fetchLaneAudit(true);
    await fetchNotices().catch(() => {});
    archLog('observe', 'State refreshed', `${S.summary.ready}/${S.summary.agents} agents ready · ${S.scan.projects.length} projects`, 'cyan');
    toast('state refreshed');
  } catch (e) {
    toast('refresh failed: ' + String(e.message || e));
  } finally {
    buttons.forEach((button) => { button.disabled = false; });
    if (label) label.textContent = previous || 'Refresh state';
  }
}


function projectLaneData(p) {
  const cfg = S.strategy.projects[p.name] || {};
  // The map is the saved project manifest when it exists. Strategy is only a
  // preview for a project that has not been applied yet.
  if (p.fleet && Array.isArray(p.fleet.lanes)) {
    const lanes = p.fleet.lanes.filter((l) => l && l.agent).map((l) => ({
      id: l.agent,
      lane: l.lane || 'lane',
      model: l.model != null ? l.model : '—',
      effort: l.effort || '',
      fallback: Array.isArray(l.fallbackModels) ? l.fallbackModels : Array.isArray(l.fallback) ? l.fallback : [],
      flags: l.flags || '',
      seen: (l.usedHere ?? l.dispatches) === true
    }));
    return { cfg, lanes, source: 'fleet', updated: p.fleet.updated, laneCount: p.fleet.lanes.length, policy: p.fleet.policy };
  }
  const roster = new Map(S.scan.agents.map((a) => [a.id, a]));
  const dispatchable = (id) => roster.has(id) && roster.get(id).dispatchable !== false;
  const enabled = S.strategy.agents.filter((a) => a.enabled && roster.has(a.id) && dispatchable(a.id));
  const known = new Set(enabled.map((a) => a.id));
  const used = (p.agentsUsed || []).filter((id) => known.has(id));
  const wanted = (cfg.agents && cfg.agents.length ? cfg.agents : used).filter((id) => known.has(id));
  const rosterOnly = !wanted.length && !!cfg.apply;
  const ids = wanted.length ? wanted : rosterOnly ? enabled.map((a) => a.id) : [];
  const lanes = ids.map((id) => {
    const a = S.strategy.agents.find((x) => x.id === id) || {};
    const ov = (cfg.lanes && cfg.lanes[id]) || {};
    return { id, lane: a.lane || 'lane', model: ov.model || a.model || '—', effort: ov.effort || a.effort || '', fallback: ov.fallback || [], flags: '', seen: used.includes(id) };
  });
  return { cfg, lanes, source: 'strategy' };
}

function projectSvgNarrow(p) {
  const t = p.tooling || {};
  const { cfg, lanes } = projectLaneData(p);
  const node = (x, y, w, h, title, sub, d = 0, tone = 'execute', logo = '') => archNode(x, y, w, h, title, sub, d, tone, logo);
  const nodes = [];
  const flows = [];
  const N = (...a) => nodes.push(node(...a));
  const F = (d, tone = 'decide') => flows.push(archFlow(d, tone, 'p-arr'));
  const laneTop = 600;
  const laneBottom = lanes.length ? laneTop + lanes.length * 64 - 12 : laneTop + 56;
  const gateY = laneBottom + 22;
  const VH = gateY + 70;

  nodes.push(archStage(20, 'PROJECT', 'observe'));
  N(20, 40, 480, 60, p.name, `${p.stack} · ${p.dispatches} dispatches · ${p.lastDispatch || 'no dispatch'}`, 0, 'observe');
  nodes.push(archStage(20, 'TOOLING', 'apply', 112));
  N(20, 124, 230, 52, '.agent-setup.sh', p.hasSetupHook ? 'present' : 'missing', 0.02, 'apply');
  N(270, 124, 230, 52, 'fleet.json', p.hasFleet ? 'present' : 'missing', 0.05, 'apply');
  N(20, 186, 230, 52, 'RTK', t.rtk ? 'ready' : 'missing', 0.08, 'apply');
  N(270, 186, 230, 52, 'jCodeMunch', (t.agentsPolicy && t.claudePolicy) ? 'ready' : (t.agentsPolicy || t.claudePolicy) ? 'partial' : 'missing', 0.11, 'apply');
  nodes.push(archStage(20, 'ORCHESTRATOR', 'decide', 260));
  nodes.push(archHub(20, 270, 480, 190));
  N(190, 290, 140, 60, 'Claude', 'controller · plan · review', 0.1, 'claude', 'anthropic');
  N(35, 370, 130, 50, 'Jev', 'triage · classify', 0.15, 'jev', 'jev');
  N(355, 370, 130, 50, 'Hermes', 'context · recall', 0.2, 'hermes', 'hermes');
  nodes.push(archStage(20, 'WORKERS', 'execute', 500));
  N(20, 512, 480, 52, 'agent-dispatch', 'one worktree per task', 0.1, 'execute');
  lanes.forEach((a, i) => N(20, laneTop + i * 64, 480, 52, a.id, `${a.lane} · ${a.model}${a.effort ? ' · ' + a.effort : ''}${a.fallback.length ? ' · +' + a.fallback.length + ' fb' : ''}${a.flags ? ' · ' + a.flags : ''}${a.seen ? '' : ' · roster'}`, 0.04 * i, 'execute', agentLogo(a.id)));
  if (!lanes.length) N(20, laneTop, 480, 56, 'no dispatch history', cfg.apply ? 'roster configured' : 'not applied to this project', 0.1, 'observe');
  N(20, gateY, 480, 50, 'gate-push', `${p.dispatches} dispatches logged`, 0.2, 'gate');

  F('M260 100 V124', 'observe');
  F('M260 238 V270', 'observe');
  F('M260 350 C260 360 100 360 100 370', 'jev');
  F('M260 350 C260 360 420 360 420 370', 'hermes');
  F('M260 460 V512', 'decide');
  F('M260 564 V600', 'execute');
  F(`M260 ${laneBottom} V${gateY}`, 'gate');

  return `<svg class="arch-svg proj-svg narrow" viewBox="0 0 520 ${VH}" role="img" aria-label="${esc(p.name)} lane map (portrait)">
    <defs>${archMarkers('p-arr')}</defs>${nodes.join('')}${flows.join('')}</svg>`;
}

function projectSvg(p) {
  const { portrait } = viewMode();
  if (portrait) return projectSvgNarrow(p);
  const t = p.tooling || {};
  const { cfg, lanes } = projectLaneData(p);
  const node = (x, y, w, h, title, sub, d = 0, tone = 'execute', logo = '') => archNode(x, y, w, h, title, sub, d, tone, logo);
  const laneY = 550;
  const laneRows = Math.max(1, Math.ceil(lanes.length / 3));
  const lanesSvg = lanes.map((a, i) => node(40 + (i % 3) * 320, laneY + Math.floor(i / 3) * 70, 280, 56, a.id, `${a.lane} · ${a.model}${a.effort ? ' · ' + a.effort : ''}${a.fallback.length ? ' · +' + a.fallback.length + ' fb' : ''}${a.flags ? ' · ' + a.flags : ''}${a.seen ? '' : ' · roster'}`, 0.04 * i, 'execute', agentLogo(a.id))).join('');
  const laneBottom = lanes.length ? laneY + laneRows * 70 - 14 : laneY + 56;
  const gateY = laneBottom + 34;
  const VH = gateY + 70;
  const tooling = [
    node(40, 120, 210, 54, '.agent-setup.sh', p.hasSetupHook ? 'present' : 'missing', 0.02, 'apply'),
    node(270, 120, 210, 54, 'fleet.json', p.hasFleet ? 'present' : 'missing', 0.06, 'apply'),
    node(500, 120, 210, 54, 'RTK', t.rtk ? 'ready' : 'missing', 0.1, 'apply'),
    node(730, 120, 210, 54, 'jCodeMunch', (t.agentsPolicy && t.claudePolicy) ? 'ready' : (t.agentsPolicy || t.claudePolicy) ? 'partial' : 'missing', 0.14, 'apply')
  ].join('');
  const flows = [
    ['M500 82 V98', 'observe'], ['M145 98 H835', 'observe'], ['M145 98 V120', 'observe'], ['M375 98 V120', 'observe'], ['M605 98 V120', 'observe'], ['M835 98 V120', 'observe'],
    ['M500 174 V218', 'apply'], ['M500 218 V232', 'decide'],
    ['M500 292 C500 307 225 307 225 322', 'jev'], ['M500 292 C500 307 775 307 775 322', 'hermes'],
    ['M500 408 V460', 'decide'], ['M500 514 V532', 'execute'], ['M180 532 H820', 'execute'],
    ...[180, 500, 820].map((x) => [`M${x} 532 V${laneY}`, 'execute']),
    [`M500 ${laneBottom} V${gateY}`, 'gate']
  ].map(([d, tone]) => archFlow(d, tone, 'p-arr')).join('');
  return `<svg class="arch-svg proj-svg wide" viewBox="0 0 1000 ${VH}" role="img" aria-label="${esc(p.name)} lane map">
    <defs>${archMarkers('p-arr')}</defs>
    ${node(340, 24, 320, 58, p.name, `${p.stack} · ${p.dispatches} dispatches · ${p.lastDispatch || 'no dispatch'}`, 0, 'observe')}
    ${tooling}
    ${archStage(30, 'ORCHESTRATOR', 'decide', 208)}
    ${archHub(30, 218, 940, 190)}
    ${node(400, 232, 200, 60, 'Claude', 'controller · plan · review', 0.1, 'claude', 'anthropic')}
    ${node(150, 322, 150, 52, 'Jev', 'triage · classify', 0.15, 'jev', 'jev')}
    ${node(700, 322, 150, 52, 'Hermes', 'context · recall', 0.2, 'hermes', 'hermes')}
    ${lanesSvg}
    ${lanes.length ? '' : node(360, laneY, 280, 56, 'no dispatch history', cfg.apply ? 'roster configured' : 'not applied to this project', 0.1, 'observe')}
    ${node(360, 460, 280, 54, 'agent-dispatch', 'one worktree per task', 0.1, 'execute')}
    ${node(360, gateY, 280, 50, 'gate-push', `${p.dispatches} dispatches logged`, 0.2, 'gate')}
    ${flows}
    <text class="a-edge" x="705" y="92">tools</text>
    <text class="a-edge" x="650" y="458">dispatch</text>
  </svg>`;
}


let DIAG_NAME = null;
let DIAG_TIMER = null;
let DIAG_GEN = 0;
function stopActivity() {
  if (DIAG_TIMER) clearInterval(DIAG_TIMER);
  DIAG_TIMER = null;
  DIAG_NAME = null;
}
function renderActivity(el, a) {
  const g = a.git || {};
  const t = a.tooling || {};
  const dirty = g.dirty ? `${g.dirty} change${g.dirty === 1 ? '' : 's'}` : 'clean';
  const when = g.committedAt ? new Date(g.committedAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
  const fails = Object.entries(a.failures || {}).sort((x, y) => y[1] - x[1]).slice(0, 3).map(([k, v]) => `${k} ×${v}`).join(' · ') || 'no failures recorded';
  const cards = [
    `<div class="act-card"><span>HEAD</span><b>${esc(g.head || '—')}</b><em>${esc(short(g.subject || 'no commits', 46))}</em><small>${esc(when)}</small></div>`,
    `<div class="act-card"><span>working tree</span><b class="${g.dirty ? 'act-warn' : 'act-ok'}">${esc(dirty)}</b><em>${g.untracked ? g.untracked + ' untracked' : 'no untracked files'}</em><small>${esc(g.branch || '—')}</small></div>`,
    `<div class="act-card"><span>dispatches</span><b>${a.totalDispatches || 0}</b><em>${esc(fails)}</em><small>${(a.dispatches || []).length} recent</small></div>`,
    `<div class="act-card"><span>tooling</span><b>${t.rtk ? 'RTK' : '—'} · ${t.agentsPolicy ? 'jCM' : '—'} · ${t.te ? 'TE' : '—'}</b><em>${t.codexHook ? 'codex hook' : 'no codex hook'}</em><small>${t.claudePolicy ? 'CLAUDE pointer' : 'no CLAUDE policy'}</small></div>`
  ].join('');
  const feed = (a.dispatches || []).map((d) => {
    const cls = /merged|fixed|ok|accept/i.test(d.result) ? 'ok' : /drop|fail|escalat/i.test(d.result) ? 'bad' : '';
    return `<div class="act-row"><time>${esc(d.date)}</time><b>${esc(d.agent)}</b><span>${esc(short(d.lane, 18))}</span><em class="${cls}">${esc(d.result)}</em><small>${esc(short(d.note, 80))}</small></div>`;
  }).join('');
  el.innerHTML = `<div class="act-head"><span class="act-live"><i></i>live</span><span>branch <code>${esc(g.branch || '—')}</code></span><span class="${g.dirty ? 'act-warn' : 'act-ok'}">${esc(dirty)}</span><span class="src">updated ${new Date(a.generatedAt).toLocaleTimeString()}</span>${g.error ? `<span class="act-warn">${esc(short(g.error, 50))}</span>` : ''}</div>
    <div class="act-cards">${cards}</div>
    <div class="act-feed">${feed || '<div class="hint">no dispatches logged yet</div>'}</div>`;
}
async function pollActivity(name) {
  const box = document.getElementById('diagram-activity');
  if (!box || DIAG_NAME !== name) { stopActivity(); return; }
  try {
    const r = await fetch('/api/projects/' + encodeURIComponent(name) + '/activity');
    const a = await r.json();
    if (!r.ok) throw new Error(a.error || 'HTTP ' + r.status);
    if (DIAG_NAME !== name) return;
    renderActivity(box, a);
  } catch (e) {
    if (DIAG_NAME === name) box.innerHTML = `<div class="act-head"><span class="act-warn">activity unavailable</span><span class="src">${esc(short(String(e.message || e), 80))}</span></div>`;
  }
}
function startActivity(name) {
  stopActivity();
  DIAG_NAME = name;
  pollActivity(name);
  DIAG_TIMER = setInterval(() => pollActivity(name), 5000);
}
async function openDiagram(name) {
  const p = S.scan.projects.find((x) => x.name === name);
  if (!p) return;
  const el = $('#diagram');
  const gen = ++DIAG_GEN;
  el.innerHTML = `<div class="modal-bg" data-close-diagram></div>
    <div class="modal-panel diagram-panel">
      <div class="modal-head"><b>${esc(name)} · lane map</b><span class="src">loading docs/agents/fleet.json…</span><button class="x" data-close-diagram>×</button></div>
      <div class="diagram-body"><div class="scan-loading"><span class="spinner"></span><div><b>Reading the saved project manifest…</b><div class="why">The map is rendered from <code>docs/agents/fleet.json</code>, then falls back to strategy only if the file is absent.</div></div></div></div>
    </div>`;
  el.hidden = false;
  try {
    const r = await fetch(`/api/projects/${encodeURIComponent(name)}/fleet`);
    if (gen !== DIAG_GEN) return;
    let d = {};
    try { d = await r.json(); } catch {}
    if (r.ok && d.manifest) {
      p.fleet = d.manifest;
      p.fleetFile = d.file;
      p.fleetError = null;
    } else {
      p.fleet = null;
      p.fleetFile = d.file || p.fleetPath;
      p.fleetError = d.error || `HTTP ${r.status}`;
    }
  } catch (e) {
    if (gen !== DIAG_GEN) return;
    p.fleet = null;
    p.fleetError = String(e.message || e);
  }
  if (gen !== DIAG_GEN) return;
  const source = p.fleet
    ? `fleet.json · ${p.fleet.updated ? esc(p.fleet.updated) : 'saved manifest'}`
    : `strategy preview · ${esc(p.fleetError || 'fleet.json missing')}`;
  const shown = p.fleet ? Math.min(9, p.fleet.lanes.length) : 0;
  const cfg = S.strategy.projects[name] || {};
  const expected = Array.isArray(cfg.agents) ? cfg.agents : [];
  const missing = p.fleet ? expected.filter((id) => !p.fleet.lanes.some((l) => l.agent === id)) : [];
  const stale = missing.length
    ? ` · stale: ${missing.length} enabled agent(s) not saved${missing.slice(0, 4).length ? ' (' + missing.slice(0, 4).join(', ') + ')' : ''} — Apply to include them`
    : '';
  const cap = p.fleet?.policy?.maxConcurrent ?? null;
  const ceiling = p.fleet?.policy?.maxConcurrentCeiling;
  const capText = cap == null ? '—'
    : ceiling === null ? `${cap} (no ceiling)`
      : ceiling == null ? String(cap)
        : ceiling === cap ? String(cap)
          : `${cap} (ceiling ${ceiling})`;
  const note = p.fleet
    ? `${shown}${p.fleet.lanes.length > shown ? ' of ' + p.fleet.lanes.length : ''} lane(s) · maxConcurrent ${capText} · ${esc(p.fleet.project || name)}${esc(stale)}`
    : 'No saved manifest was loaded; this map is the strategy fallback and is not proof of what is on disk.';
  el.innerHTML = `<div class="modal-bg" data-close-diagram></div>
    <div class="modal-panel diagram-panel">
      <div class="modal-head"><b>${esc(name)} · lane map</b><span class="src">${source}</span><button class="x" data-close-diagram>×</button></div>
      <div class="diagram-body"><div class="fleet-map-note ${p.fleet && !missing.length ? '' : 'warn'}"><b>${p.fleet ? 'saved fleet.json' : 'fleet.json fallback'}</b><span>${note}</span></div><div id="diagram-activity" class="diagram-activity"><span class="hint">loading live activity…</span></div>${projectSvg(p)}</div>
    </div>`;
  startActivity(name);
}
function closeDiagram() {
  DIAG_GEN++;
  stopActivity();
  const el = $('#diagram');
  if (el) { el.hidden = true; el.innerHTML = ''; }
}

// The five project documents, scanned on demand. Presence is cheap and comes from
// /api/state; the commands and lint here need the repo, so they load when opened.
const PROJECT_DOCS = [
  ['CLAUDE.md', 'claude', 'lead map: commands, layout, what to read'],
  ['AGENTS.md', 'agents', 'worker protocol, scope rule, quality gate'],
  ['CONTEXT.md', 'context', 'glossary — the project\'s own language'],
  ['tasks/ROUTING-LOG.md', 'log', 'dispatch history, append-only'],
  ['docs/agents/LADDER.md', 'ladder', 'compiled order per task type'],
  ['docs/agents/fleet.json', 'fleet', 'lane map (agent2mind writes it)'],
  ['decisions.md', 'decisions', 'optional: run-level decision log']
];
function docsModal(name, facts, lint) {
  const coreKeys = ['claude', 'agents', 'context', 'log', 'ladder'];
  const have = coreKeys.filter((k) => facts.docs[k]).length;
  const rows = PROJECT_DOCS.map(([file, key, why]) => {
    const ok = !!facts.docs[key];
    return `<div class="docs-row"><b class="dot ${ok ? 'ok' : 'off'}"></b><span class="lbl">${esc(file)}</span><span class="why">${esc(why)}</span><span class="src" style="margin-left:auto">${ok ? 'present' : 'missing'}</span></div>`;
  }).join('');
  const cmds = facts.commands.length
    ? `<div class="docs-sec"><b>Commands detected</b>${facts.commands.map((c) => `<div class="docs-row"><span class="lbl">${esc(c.label)}</span><code>${esc(c.cmd)}</code><span class="src" style="margin-left:auto">${esc(c.source)}</span></div>`).join('')}</div>`
    : '<div class="docs-sec"><b>Commands detected</b><div class="hint">none — add scripts to the manifest instead of guessing.</div></div>';
  const findings = lint.findings.length
    ? lint.findings.map((f) => `<div class="docs-row"><span class="gap">${esc(f.level)}</span><span class="lbl">${esc(f.file)}</span><span class="why">${esc(f.message)}</span></div>`).join('')
    : '<div class="docs-row"><b class="dot ok"></b><span class="why">clean — the documents match the repo</span></div>';
  return `<div class="modal-bg" data-close-docs></div>
    <div class="modal-panel">
      <div class="modal-head"><b>${esc(name)} · project documents</b><span class="src">${esc(facts.stack)} · ${facts.files} files</span><button class="x" data-close-docs>×</button></div>
      <div class="docs-body">
        <div class="docs-sum">${have}/${coreKeys.length} core documents present · ${lint.findings.length} lint finding${lint.findings.length === 1 ? '' : 's'}</div>
        ${rows}
        ${cmds}
        <div class="docs-sec"><b>Lint</b>${findings}</div>
      </div>
      <div class="docs-foot"><span class="src">fill the gaps, then re-scan:</span><code>node src/cli.mjs bootstrap ${esc(name)} --yes</code></div>
    </div>`;
}
async function openDocs(name) {
  const el = $('#docs');
  if (!el) return;
  el.innerHTML = `<div class="modal-bg" data-close-docs></div>
    <div class="modal-panel">
      <div class="modal-head"><b>${esc(name)} · project documents</b><span class="src">scanning the repo…</span><button class="x" data-close-docs>×</button></div>
      <div class="docs-body"><span class="hint">reading ${esc(name)}…</span></div>
    </div>`;
  el.hidden = false;
  try {
    const r = await fetch('/api/projects/' + encodeURIComponent(name) + '/context');
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'HTTP ' + r.status);
    el.innerHTML = docsModal(name, d.facts, d.lint);
  } catch (e) {
    el.innerHTML = `<div class="modal-bg" data-close-docs></div>
      <div class="modal-panel"><div class="modal-head"><b>${esc(name)} · project documents</b><button class="x" data-close-docs>×</button></div>
      <div class="docs-body"><div class="hint">scan failed: ${esc(String(e.message || e))}</div></div></div>`;
  }
}
function closeDocs() {
  const el = $('#docs');
  if (el) { el.hidden = true; el.innerHTML = ''; }
}

// Projects → Rescan checked docs. The preview is read-only; Apply rewrites only
// generated document sections for projects already checked in the Projects table.
let RESCAN_NAMES = [];
function checkedProjectNames() {
  return S.scan.projects
    .filter((p) => S.strategy.projects[p.name]?.apply)
    .map((p) => p.name);
}
function rescanModal(data) {
  const results = data.results || [];
  const changes = results.reduce((n, r) => n + (r.plan?.entries || []).filter((e) => e.action !== 'skip').length, 0);
  const errors = results.filter((r) => r.error).length;
  const blocks = results.map((r) => {
    if (r.error) {
      return `<div class="docs-sec"><b>${esc(r.project)}</b><div class="docs-row"><span class="gap">error</span><span class="why">${esc(r.error)}</span></div></div>`;
    }
    const entries = (r.plan?.entries || []).filter((e) => e.action !== 'skip');
    const rows = entries.length
      ? entries.map((e) => `<div class="docs-row"><span class="src">${esc(e.action)}</span><span class="lbl">${esc(e.file)}</span><span class="why">${esc(e.note || '')}</span></div>`).join('')
      : '<div class="docs-row"><b class="dot ok"></b><span class="why">up to date</span></div>';
    return `<div class="docs-sec"><b>${esc(r.project)}</b>${rows}</div>`;
  }).join('');
  return `<div class="modal-bg" data-close-rescan></div>
    <div class="modal-panel">
      <div class="modal-head"><b>Rescan selected documents</b><span class="src">${results.length} project(s) · ${changes} change(s)${errors ? ` · ${errors} error(s)` : ''}</span><button class="x" data-close-rescan>×</button></div>
      <div class="docs-body">
        <div class="docs-sum">Only marker-delimited generated blocks are rewritten; hand-written text stays.</div>
        ${blocks}
      </div>
      <div class="docs-foot"><span class="src">checked projects only</span><button class="btn danger" data-rescan-apply ${changes ? '' : 'disabled'}>Apply ${changes} file(s)</button></div>
    </div>`;
}
async function openRescanDocs() {
  const names = checkedProjectNames();
  if (!names.length) return toast('check at least one project first');
  const el = $('#rescan-modal');
  if (!el) return;
  try {
    const r = await fetch('/api/projects/rescan', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ projects: names, apply: false })
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'HTTP ' + r.status);
    RESCAN_NAMES = names;
    el.innerHTML = rescanModal(d);
    el.hidden = false;
  } catch (e) { toast('rescan preview failed: ' + String(e.message || e)); }
}
async function applyRescanDocs() {
  if (!RESCAN_NAMES.length) return;
  try {
    const r = await fetch('/api/projects/rescan', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ projects: RESCAN_NAMES, apply: true })
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'HTTP ' + r.status);
    const written = (d.results || []).reduce((n, x) => n + (x.written?.length || 0), 0);
    const errors = (d.results || []).filter((x) => x.error).length;
    toast(`docs updated: ${written} file(s)${errors ? `; ${errors} project(s) failed` : ''}`);
    closeRescan();
    await load(true);
  } catch (e) { toast('rescan failed: ' + String(e.message || e)); }
}
function closeRescan() {
  const el = $('#rescan-modal');
  if (el) { el.hidden = true; el.innerHTML = ''; }
}

function renderPlan(plan) {
  const el = $('#plan');
  const changes = (plan && plan.changes) || [];
  const syncs = ((plan && plan.syncs) || []).filter((s) => s.action !== 'skip');
  const warnings = (plan && Array.isArray(plan.warnings)) ? plan.warnings : [];
  const warnHtml = warnings.length ? `<div class="plan-warn"><b>Warnings</b>${warnings.map((w) => `<div>${esc(w)}</div>`).join('')}</div>` : '';
  if (!changes.length && !syncs.length) {
    if (warnings.length) {
      el.className = 'plan';
      el.innerHTML = warnHtml + '<div class="plan-empty-note">No file changes. Review the warnings above.</div>';
    } else {
      el.className = 'plan empty';
      el.textContent = 'Nothing to change — the strategy matches every writable target.';
    }
  } else {
    const changesHtml = changes.map((c) => `<div class="chg">
      <div class="t">[${esc(c.kind)}] <b>${esc(c.file)}</b></div>
      <div class="m">${c.before.split('\n').length} → ${c.after.split('\n').length} lines · ${esc(c.target)}</div>
      <pre>${esc(c.after.slice(0, 1400))}${c.after.length > 1400 ? '\n… truncated' : ''}</pre>
    </div>`).join('');
    const syncHtml = syncs.map((s) => `<div class="chg sync">
      <div class="t">[sync] <b>${esc(s.bin)}</b> · ${esc(s.action)}</div>
      <div class="m">${s.source ? esc(s.source) : esc(s.reason || '')}${s.target ? ' → ' + esc(s.target) : ''}${s.reason && s.source ? ' · ' + esc(s.reason) : ''}</div>
    </div>`).join('');
    el.className = 'plan';
    el.innerHTML = warnHtml + changesHtml + syncHtml;
  }
  $('#privileged').innerHTML = plan && plan.privileged.length ? `<div class="priv"><b>needs sudo (not writable by this account)</b><div>${esc(plan.privileged[0].reason)}</div><pre>${esc(plan.privileged[0].commands.join('\n'))}</pre></div>` : '';
  $('#apply').disabled = !plan || (!changes.length && !syncs.some((s) => s.action === 'symlink' || s.action === 'mcp'));
}

function animate() {
  const g = window.gsap;
  document.querySelectorAll('.ring .fg').forEach((c) => {
    const score = Number(c.dataset.score || 0);
    const off = 113 * (1 - score / 100);
    if (g) g.to(c, { strokeDashoffset: off, duration: 1, ease: 'power2.out' }); else c.style.strokeDashoffset = off;
  });
  document.querySelectorAll('.bar i').forEach((b) => {
    const w = b.dataset.w + '%';
    if (g) g.to(b, { width: w, duration: .8, ease: 'power2.out' }); else b.style.width = w;
  });
  document.querySelectorAll('.spark i').forEach((s) => {
    const h = s.dataset.h + 'px';
    if (g) g.fromTo(s, { height: 0 }, { height: h, duration: .5, ease: 'power2.out' }); else s.style.height = h;
  });
  if (g) {
    g.from('.kpi', { y: 14, opacity: 0, duration: .45, stagger: .05, ease: 'power2.out' });
    g.from('.card', { y: 16, opacity: 0, duration: .5, stagger: .04, ease: 'power2.out', clearProps: 'opacity' });
    g.from('.rrow', { x: -10, opacity: 0, duration: .4, stagger: .04 });
    document.querySelectorAll('.card').forEach((c) => {
      if (c.querySelector('.tag')) g.to(c, { boxShadow: '0 0 0 1px #b28bff33 inset', duration: 1.6, repeat: -1, yoyo: true, ease: 'sine.inOut' });
    });
  } else document.body.classList.add('no-anim');
  if (window.anime) anime({ targets: '.spark i', opacity: [.5, .95], delay: anime.stagger(40), direction: 'alternate', loop: true, duration: 1200, easing: 'easeInOutSine' });
}

let saveTimer = null;
async function persistStrategy() {
  const r = await fetch('/api/strategy', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ strategy: S.strategy }) });
  const raw = await r.text();
  let d = {};
  try { d = raw ? JSON.parse(raw) : {}; } catch {}
  if (!r.ok) throw new Error(d.error || 'HTTP ' + r.status);
  return d;
}
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    try { await persistStrategy(); toast('strategy saved'); }
    catch (e) { toast('strategy save failed: ' + String(e.message || e)); }
  }, 400);
}
async function saveNow() {
  clearTimeout(saveTimer);
  await persistStrategy();
}
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('on'), 2200);
}

document.addEventListener('change', (e) => {
  if (e.target.id === 'assign-agent') { updateProjectTools(); queueAssignValidation(false); return; }
  if (e.target.matches('[data-scan-pick]')) return updateScanSelection();
  if (e.target.matches('[data-scan-all]')) {
    document.querySelectorAll('[data-scan-pick]').forEach((el) => { el.checked = e.target.checked; });
    return updateScanSelection();
  }
  if (e.target.id === 'arch-controller') {
    const next = e.target.value === 'fable' ? 'fable' : 'opus';
    if (next === ARCH_CONTROLLER) return;
    ARCH_CONTROLLER = next;
    ARCH_OP_GEN++;
    try { localStorage.setItem('a2m-controller', ARCH_CONTROLLER); } catch {}
    ARCH_PLAN = null;
    ARCH_SESSION.deploy = null;
    archLog('model', 'Plan model set', next === 'fable' ? 'Fable' : 'Opus 5.5', 'violet');
    renderArchitecture();
    return;
  }
  if (e.target.id === 'pk-provider') { PK.provider = e.target.value; return renderPicker(); }
  if (e.target.id === 'pk-sort') { PK.sort = e.target.value; return renderPicker(); }
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeProviderRemove(); closePicker(); closeDiagram(); closeEnvModal(); closeVerify(); } });
document.addEventListener('input', (e) => {
  if (e.target.id === 'provider-remove-input') {
    const modal = $('#provider-remove-modal');
    const id = (modal && modal.dataset.removeId) || '';
    const ok = e.target.value.trim() === id;
    const button = $('#provider-remove-confirm');
    if (button) button.disabled = !ok;
    const error = $('#provider-remove-error');
    if (error) error.textContent = e.target.value && !ok ? `id does not match ${id}` : '';
    return;
  }
  if (e.target.id === 'pk-search') { PK.search = e.target.value; return renderPicker(); }
  if (e.target.id === 'pk-free') { PK.freeOnly = e.target.checked; return renderPicker(); }
  if (e.target.id === 'assign-model') { queueAssignValidation(true); return; }
  const card = e.target.closest('.card');
  if (card) {
    const a = S.strategy.agents.find((x) => x.id === card.dataset.agent);
    if (!a) return;
    a[e.target.dataset.field] = e.target.value;
    const p = card.querySelector('.src[style]');
    if (p) p.textContent = '→ ' + preview(a, S.scan.agents.find((x) => x.id === a.id) || {});
    save(); return;
  }
  if (e.target.matches('[data-projects-all]')) {
    const checked = e.target.checked;
    for (const p of S.scan.projects) {
      S.strategy.projects[p.name] = S.strategy.projects[p.name] || { apply: false, agents: [] };
      S.strategy.projects[p.name].apply = checked;
    }
    if (checked) {
      if (!ARCH_PROJECT || !S.strategy.projects[ARCH_PROJECT]?.apply) ARCH_PROJECT = S.scan.projects[0]?.name || '';
      ARCH_PLAN = null;
    } else {
      ARCH_PROJECT = '';
      ARCH_PLAN = null;
    }
    renderProjects();
    renderArchitecture();
    saveNow().catch((e) => toast('strategy save failed: ' + String(e.message || e)));
    queueAssignValidation(false);
    return;
  }
  const cb = e.target.closest('[data-project]');
  if (cb) {
    const name = cb.dataset.project;
    S.strategy.projects[name] = S.strategy.projects[name] || { apply: false, agents: [] };
    S.strategy.projects[name].apply = cb.checked;
    if (cb.checked) {
      ARCH_PROJECT = name;
      ARCH_PLAN = null;
    } else if (ARCH_PROJECT === name) {
      const next = S.scan.projects.find((p) => p.name !== name && S.strategy.projects[p.name]?.apply);
      ARCH_PROJECT = next ? next.name : '';
      ARCH_PLAN = null;
    }
    cb.closest('tr')?.classList.toggle('project-on', cb.checked);
    const boxes = [...document.querySelectorAll('[data-project]')];
    const all = document.querySelector('[data-projects-all]');
    if (all) {
      const checked = boxes.filter((el) => el.checked).length;
      all.checked = boxes.length > 0 && checked === boxes.length;
      all.indeterminate = checked > 0 && checked < boxes.length;
    }
    updateProjectTools();
    renderArchitecture();
    saveNow().catch((e) => toast('strategy save failed: ' + String(e.message || e)));
    queueAssignValidation(false);
  }
});

$('#newproj').onsubmit = async (e) => {
  e.preventDefault();
  const name = $('#np-name').value.trim();
  if (!name) return toast('name required');
  const r = await fetch('/api/scaffold', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, stack: $('#np-stack').value, git: $('#np-git').checked }) });
  const out = await r.json();
  if (out.error) return toast(out.error);
  $('#np-out').textContent = 'created ' + out.dir;
  toast('created ' + name + ' — ' + out.created.length + ' entries');
  $('#np-name').value = '';
  load(true);
};
$('#addform').onsubmit = async (e) => {
  e.preventDefault();
  const spec = { id: $('#f-id').value, bin: $('#f-bin').value, lane: $('#f-lane').value, flag: $('#f-flag').value, openrouter: $('#f-or').value };
  const r = await fetch('/api/agents', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(spec) });
  const out = await r.json();
  if (out.error) return toast(out.error);
  toast('added ' + out.added.id);
  $('#addform').reset(); $('#f-flag').value = '--model';
  load(true);
};

// Fleet → Scan & register: discover known installed CLIs that are not in
// data/agents.json yet. Preview first; the operator decides to register.
let AGENT_SCAN = [];
let AGENT_SCAN_BUSY = false;
let AGENT_SCAN_GEN = 0;
let AGENT_SCAN_RESEARCH = [];

function scanSelectedIds() {
  return [...document.querySelectorAll('[data-scan-pick]:checked')].map((el) => el.value);
}
function updateScanSelection() {
  const picks = [...document.querySelectorAll('[data-scan-pick]')];
  const selected = picks.filter((el) => el.checked).length;
  const all = document.querySelector('[data-scan-all]');
  if (all) {
    all.checked = picks.length > 0 && selected === picks.length;
    all.indeterminate = selected > 0 && selected < picks.length;
    all.disabled = picks.length === 0 || AGENT_SCAN_BUSY;
  }
  const btn = document.querySelector('[data-agent-scan-apply]');
  if (btn) {
    btn.disabled = AGENT_SCAN_BUSY || selected === 0;
    btn.textContent = AGENT_SCAN_BUSY ? 'Researching & registering…' : selected ? `Research & register selected (${selected})` : 'Research & register selected';
  }
  const count = $('#scan-selected');
  if (count) count.textContent = `${selected} of ${picks.length} selected`;
}
function agentScanLoading() {
  return `<div class="modal-bg"></div>
    <div class="modal-panel">
      <div class="modal-head"><b>Scan &amp; register agents</b><span class="src">waiting for discovery</span><button class="x" data-close-agent-scan>×</button></div>
      <div class="docs-body">
        <div class="scan-loading"><span class="spinner"></span><div><b>Scanning installed CLIs…</b><div class="why">Checking PATH and <code>.agents/bin</code>. The form appears when the scan finishes; nothing is written yet.</div></div></div>
      </div>
      <div class="docs-foot"><span class="src">please wait for the candidate form</span><button class="btn danger" disabled>Scanning…</button></div>
    </div>`;
}
function agentScanError(message) {
  return `<div class="modal-bg" data-close-agent-scan></div>
    <div class="modal-panel">
      <div class="modal-head"><b>Scan &amp; register agents</b><span class="src">scan failed</span><button class="x" data-close-agent-scan>×</button></div>
      <div class="docs-body"><div class="docs-sum">${esc(message)}</div></div>
      <div class="docs-foot"><span class="src">no files were changed</span><button class="btn" data-agent-scan-retry>Retry scan</button></div>
    </div>`;
}
function agentScanModal(candidates) {
  const rows = candidates.length ? candidates.map((c) => {
    const needs = !c.flagVerified || c.dispatchable === false;
    const why = c.dispatchable === false ? 'dispatch unsupported' : needs ? 'needs setup' : 'ready to add';
    return `<div class="docs-sec scan-sec">
      <div class="scan-head">
        <label class="chk"><input type="checkbox" data-scan-pick value="${esc(c.id)}" checked aria-label="select ${esc(c.id)}" /> <b>${esc(c.id)}</b></label>
        <span class="src">${esc(c.bin)}${c.version ? ' · ' + esc(c.version) : ''}</span>
        <span class="tag ${needs ? 'warn' : 'ok'}">${esc(why)}</span>
      </div>
      <div class="docs-row"><span class="lbl">model flag</span><span class="why">${esc(c.flag)}${c.flagVerified ? ' · found in --help' : ' · unverified'}</span></div>
      ${c.headless ? `<div class="docs-row"><span class="lbl">headless</span><span class="why">${esc(c.headless.command)}</span></div>` : ''}
      <div class="docs-row"><span class="lbl">default model</span><span class="why">not set — choose it on the card after registering</span></div>
      ${c.flagNote ? `<div class="docs-row"><span class="why">${esc(c.flagNote)}</span></div>` : ''}
    </div>`;
  }).join('') : '<div class="docs-row"><b class="dot ok"></b><span class="why">No new known agent binaries found. The roster is unchanged.</span></div>';
  return `<div class="modal-bg" data-close-agent-scan></div>
    <div class="modal-panel">
      <div class="modal-head"><b>Scan &amp; register agents</b><span class="src">${candidates.length} new candidate(s)</span><button class="x" data-close-agent-scan>×</button></div>
      <div class="docs-body">
        <div class="docs-sum">Known CLIs found on PATH / <code>.agents/bin</code> that are not in <code>data/agents.json</code>. Nothing is written until you register the selected agents.</div>
        ${candidates.length ? `<div class="scan-tools"><label class="chk"><input type="checkbox" data-scan-all checked /> Select all candidates</label><span class="src" id="scan-selected"></span></div>` : ''}
        ${rows}
      </div>
      <div class="docs-foot"><span class="src">new agents land as <b>needs setup</b> until a model + verified flag are set</span><button class="btn danger" data-agent-scan-apply ${candidates.length ? '' : 'disabled'}>Research &amp; register selected</button></div>
    </div>`;
}
function agentScanResultModal(results, added) {
  AGENT_SCAN_RESEARCH = Array.isArray(results) ? results : [];
  const rows = AGENT_SCAN_RESEARCH.map((r, i) => {
    const fixed = r.status === 'fixed';
    const cmd = r.command || '';
    const docs = r.docs || '';
    const evidence = Array.isArray(r.evidence) ? r.evidence : [];
    return `<div class="docs-sec">
      <div class="scan-head"><b>${esc(r.id)}</b><span class="tag ${fixed ? 'ok' : 'bad'}">${esc(r.status)}</span><span class="src" style="margin-left:auto">${esc(r.source || 'none')}</span></div>
      ${cmd ? `<div class="docs-row"><span class="lbl">headless</span><span class="why">${esc(cmd)}</span></div>` : ''}
      ${docs ? `<div class="docs-row"><span class="lbl">docs</span><span class="why">${esc(docs)}</span></div>` : ''}
      ${r.error ? `<div class="docs-row"><span class="why">${esc(r.error)}</span></div>` : ''}
      ${evidence.length ? `<div class="docs-row"><span class="lbl">web</span><span class="why">${evidence.map((e) => `<a href="${esc(e.url)}" target="_blank" rel="noreferrer">${esc(e.title || e.url)}</a>`).join(' · ')}</span></div>` : ''}
      ${cmd ? `<div class="docs-row"><button type="button" class="btn ghost mini" data-copy-research="${i}">Copy command</button></div>` : ''}
      ${fixed ? '' : '<div class="docs-row"><span class="why">Not auto-fixed. Open the card and press Verify to see the manual steps.</span></div>'}
    </div>`;
  }).join('');
  return `<div class="modal-bg" data-close-agent-scan></div>
    <div class="modal-panel verify-panel">
      <div class="modal-head"><b>Research &amp; registration results</b><span class="src">${added} registered · ${AGENT_SCAN_RESEARCH.length} researched</span><button class="x" data-close-agent-scan>×</button></div>
      <div class="docs-body">
        <div class="docs-sum">Context7 docs were checked first; if no headless command was found, a web fallback was recorded. A fixed command is attached to the agent; unverified agents remain manual-only and <b>Verify</b> shows the exact outside steps.</div>
        ${rows || '<div class="docs-row"><span class="why">No research results returned.</span></div>'}
      </div>
      <div class="docs-foot"><span class="src">nothing was written outside the selected agents</span><button class="btn" data-close-agent-scan>Close</button></div>
    </div>`;
}
async function copyResearchCommand(i) {
  const r = AGENT_SCAN_RESEARCH[i];
  if (!r || !r.command) return;
  if (await copyText(r.command)) toast('headless command copied');
  else toast('copy blocked — select the command manually');
}

async function openAgentScan() {
  const el = $('#agent-scan');
  if (!el || AGENT_SCAN_BUSY) return;
  const gen = ++AGENT_SCAN_GEN;
  AGENT_SCAN_BUSY = true;
  AGENT_SCAN = [];
  el.innerHTML = agentScanLoading();
  el.hidden = false;
  try {
    const r = await fetch('/api/agents/discover', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    const d = await r.json();
    if (gen !== AGENT_SCAN_GEN) return;
    if (!r.ok) throw new Error(d.error || 'HTTP ' + r.status);
    AGENT_SCAN = d.candidates || [];
    el.innerHTML = agentScanModal(AGENT_SCAN);
    AGENT_SCAN_BUSY = false;
    updateScanSelection();
  } catch (e) {
    if (gen !== AGENT_SCAN_GEN) return;
    AGENT_SCAN_BUSY = false;
    el.innerHTML = agentScanError('Agent scan failed: ' + String(e.message || e));
  }
}
async function applyAgentScan() {
  if (AGENT_SCAN_BUSY) return;
  const ids = scanSelectedIds();
  if (!ids.length) return toast('select at least one agent to register');
  AGENT_SCAN_BUSY = true;
  updateScanSelection();
  try {
    const r = await fetch('/api/agents/discover', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ apply: true, ids }) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'HTTP ' + r.status);
    const failed = (d.errors || []).length;
    const added = (d.added || []).length;
    AGENT_SCAN_BUSY = false;
    if (Array.isArray(d.research) && d.research.length) {
      $('#agent-scan').innerHTML = agentScanResultModal(d.research, added);
    } else {
      closeAgentScan();
    }
    toast(`registered ${added} agent(s)${failed ? `; ${failed} failed` : ''}`);
    await load(true);
  } catch (e) {
    AGENT_SCAN_BUSY = false;
    updateScanSelection();
    toast('agent registration failed: ' + String(e.message || e));
  }
}
function closeAgentScan() {
  AGENT_SCAN_GEN++;
  const el = $('#agent-scan');
  if (el) { el.hidden = true; el.innerHTML = ''; }
  AGENT_SCAN_BUSY = false;
}
$('#scan-agents').onclick = openAgentScan;

let TOOLING_RESULT = null;

function toolingLoadingModal(project) {
  return `<div class="modal-bg"></div><div class="modal-panel verify-panel">
    <div class="modal-head"><b>${esc(project)} · tooling</b><span class="src">applying</span><button class="x" data-close-tooling>×</button></div>
    <div class="docs-body"><div class="scan-loading"><span class="spinner"></span><div><b>Applying RTK + jCodeMunch…</b><div class="why">Running the project initializers and waiting for the result form. Do not close the page.</div></div></div></div>
    <div class="docs-foot"><span class="src">project files are backed up before apply</span><button class="btn danger" disabled>Applying…</button></div>
  </div>`;
}

// Third-party tools are not ours. Show the credit, source, licence and
// terms, then require an explicit tick before any write.
async function openToolingConsent(project, button) {
  const box = $('#tooling-modal');
  if (!box) return;
  box.innerHTML = `<div class="modal-bg"></div><div class="modal-panel verify-panel">
    <div class="modal-head"><b>${esc(project)} · tooling</b><span class="src">review</span><button class="x" data-close-tooling>×</button></div>
    <div class="docs-body"><div class="scan-loading"><span class="spinner"></span><div><b>Loading the third-party notice…</b><div class="why">No files will be written before you accept.</div></div></div></div>
  </div>`;
  box.hidden = false;
  let payload;
  try {
    const r = await fetch('/api/third-party');
    if (!r.ok) throw new Error('HTTP ' + r.status);
    payload = await r.json();
  } catch (err) {
    box.hidden = true; box.innerHTML = '';
    if (button) { button.disabled = false; button.textContent = 'Tooling'; }
    return toast('Could not load the third-party notice: ' + String(err.message || err));
  }
  const tools = (payload.tools || []).map((t) => `<div class="verify-step">
    <div class="verify-step-head"><b>${esc(t.name)}</b><span class="src">${esc(t.vendor)}</span></div>
    <div class="why"><b>Credit:</b> ${esc(t.credit || t.vendor)}</div>
    <div class="why"><b>Source:</b> <a href="${esc(t.source)}" target="_blank" rel="noopener noreferrer">${esc(t.source)}</a></div>
    <div class="why"><b>Licence:</b> ${esc(t.license)} — <a href="${esc(t.licenseUrl)}" target="_blank" rel="noopener noreferrer">terms</a></div>
    <div class="why"><b>${t.nonCommercial ? 'Use' : 'Commercial'}:</b> ${esc(t.commercial)}</div>
    <div class="why"><b>What it does:</b> ${esc(t.why || '')}</div>
  </div>`).join('');
  box.innerHTML = `<div class="modal-bg" data-close-tooling></div>
    <div class="modal-panel verify-panel">
      <div class="modal-head"><b>${esc(project)} · third-party tools</b><span class="tag warn">review</span><button class="x" data-close-tooling>×</button></div>
      <div class="docs-body">
        <div class="docs-sum">${esc(payload.notice)} ${esc(payload.licenceControls)}</div>
        ${tools}
        <label class="chk" style="display:flex;gap:9px;align-items:flex-start;margin-top:14px;line-height:1.45">
          <input type="checkbox" id="third-party-accept">
          <span>I have reviewed each tool's source, licence and terms, and I will comply with them. I understand agent2mind does not bundle, warrant or support these projects.</span>
        </label>
      </div>
      <div class="docs-foot"><span class="src">nothing is written until you continue</span><button class="btn ghost" data-close-tooling>Cancel</button><button class="btn" data-confirm-tooling="${esc(project)}">Accept and continue</button></div>
    </div>`;
  box.hidden = false;
  if (button) { button.disabled = false; button.textContent = 'Tooling'; }
}

async function runTooling(project) {
  const box = $('#tooling-modal');
  if (box) { box.innerHTML = toolingLoadingModal(project); box.hidden = false; }
  try {
    const r = await fetch('/api/tooling', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ project, apply: true, acceptThirdParty: true })
    });
    const out = await r.json();
    const row = (out.results || []).find((x) => x.project === project);
    if (!row) { if (box) { box.hidden = true; box.innerHTML = ''; } return toast(out.error || 'tooling failed: no result'); }
    row.mcp = out.mcp;
    if (out.mcp && out.mcp.ok === false) { row.ok = false; row.error = row.error || out.mcp.error || 'MCP registration failed'; }
    if (out.mcp && Array.isArray(out.mcp.results)) {
      row.commands = [...(row.commands || []), ...out.mcp.results.map((m) => ({ cmd: m.cmd, exit: m.applied ? 0 : 1, stdout: '', error: m.error || '' }))];
    }
    box.innerHTML = toolingResultModal(project, row);
    box.hidden = false;
    toast(row.ok ? project + ' tooling ready' : project + ' tooling needs attention');
    await load(true);
  } catch (err) {
    if (box) {
      box.innerHTML = `<div class="modal-bg" data-close-tooling></div><div class="modal-panel verify-panel">
        <div class="modal-head"><b>${esc(project)} · tooling</b><span class="src">failed</span><button class="x" data-close-tooling>×</button></div>
        <div class="docs-body"><div class="docs-sum">Tooling apply failed: ${esc(err.message || err)}</div></div>
        <div class="docs-foot"><span class="src">no files were written</span><button class="btn" data-close-tooling>Close</button></div>
      </div>`;
      box.hidden = false;
    }
    toast('tooling failed: ' + String(err.message || err));
  }
}



function toolingResultModal(project, row) {
  TOOLING_RESULT = row;
  const flags = row.status || {};
  const flag = (on, label) => `<span class="tool-flag ${on ? 'on' : 'off'}"><b class="dot ${on ? 'ok' : 'off'}"></b>${esc(label)}</span>`;
  const commands = (row.commands || []).map((c, i) => `<div class="verify-step">
      <div class="verify-step-head"><b>${c.exit === 0 ? 'ok' : 'failed'} · ${esc(c.cmd)}</b><span class="src">exit ${esc(c.exit)}</span></div>
      ${c.stdout ? `<pre class="verify-cmd">${esc(c.stdout)}</pre>` : ''}
      ${c.error ? `<pre class="verify-cmd warn">${esc(c.error)}</pre>` : ''}
    </div>`).join('');
  const mcp = row.mcp;
  const mcpFlags = mcp && Array.isArray(mcp.results) ? mcp.results.map((r) => flag(r.applied, 'MCP ' + r.agent)).join('') : '';
  const mcpNote = mcp
    ? (mcp.error
      ? `<div class="docs-row"><span class="lbl">MCP</span><span class="why">${esc(mcp.error)}</span></div>`
      : mcpFlags
        ? `<div class="docs-row"><span class="lbl">MCP</span><span class="why">${mcpFlags}</span></div>`
        : `<div class="docs-row"><span class="lbl">MCP</span><span class="why">already registered</span></div>`)
    : '';
  return `<div class="modal-bg" data-close-tooling></div>
    <div class="modal-panel verify-panel">
      <div class="modal-head"><b>${esc(project)} · tooling ${row.ok ? 'ready' : 'needs attention'}</b><span class="tag ${row.ok ? 'ok' : 'bad'}">${row.ok ? 'ready' : 'failed'}</span><button class="x" data-close-tooling>×</button></div>
      <div class="docs-body">
        <div class="docs-sum">${row.ok ? 'RTK and jCodeMunch are configured for this project; TokenEconomizer is registered for the available agents and jCodeMunch MCP is registered for this account.' : esc(row.error || 'One or more tooling commands failed; see the output below.')}</div>
        <div class="tool-flags">${flag(flags.rtk, 'RTK')}${flag(flags.codexHook, 'codex hook')}${flag(flags.agentsPolicy, 'jCM AGENTS')}${flag(flags.claudePolicy, 'jCM CLAUDE')}${flag(flags.te, 'TokenEconomizer')}</div>
        ${mcpNote}
        ${row.backups && row.backups.length ? `<div class="docs-row"><span class="lbl">backups</span><span class="why">${row.backups.map(esc).join(' · ')}</span></div>` : ''}
        <div class="verify-steps-head"><b>Commands</b>${commands ? '<button type="button" class="btn ghost mini" data-copy-tooling>Copy commands</button>' : ''}</div>
        ${commands || '<div class="docs-row"><span class="why">No command output returned.</span></div>'}
      </div>
      <div class="docs-foot"><span class="src">project files are backed up before apply</span><button class="btn" data-close-tooling>Close</button></div>
    </div>`;
}
async function copyToolingCommands() {
  if (!TOOLING_RESULT) return;
  const text = (TOOLING_RESULT.commands || []).map((c) => c.cmd).join('\n');
  if (await copyText(text)) toast('tooling commands copied');
  else toast('copy blocked — select the commands manually');
}

let VERIFY_STEPS = [];
let VERIFY_AGENT = '';
let VERIFY_GEN = 0;

function verifyCheckRow(c) {
  const cls = c.status === 'pass' ? 'ok' : c.status === 'warn' ? 'warn' : c.status === 'fail' ? 'bad' : 'skip';
  const out = c.output != null && String(c.output) !== '' ? `<pre class="verify-cmd">${esc(c.output)}</pre>` : '';
  return `<div class="verify-check"><b class="dot ${cls}"></b><div><b>${esc(c.label)}</b><span>${esc(c.detail)}</span>${out}</div><span class="tag ${cls === 'bad' ? 'bad' : cls === 'warn' ? 'warn' : cls === 'ok' ? 'ok' : ''}">${esc(c.status)}</span></div>`;
}
// An agent can run the live headless test only through its run template
// (the generic A2M_RUN_<ID> fallback); agents with a dispatcher branch carry
// no run template and get no Live test button.
function canLiveTest(a) {
  return !!(a && Array.isArray(a.runTemplate) && a.runTemplate.length && a.dispatchVia !== 'branch');
}
function hasRunTemplate(id) {
  const list = (S && S.scan && Array.isArray(S.scan.agents) ? S.scan.agents : []);
  return canLiveTest(list.find((x) => x && x.id === id));
}
function isLiveVerifyResult(d) {
  return Array.isArray(d && d.checks) && d.checks.some((c) => c && c.id === 'live');
}
function verifyModal(d) {
  VERIFY_STEPS = Array.isArray(d.manual) ? d.manual : [];
  const cls = d.status === 'ready' ? 'ok' : d.status === 'needs_attention' ? 'warn' : 'bad';
  const steps = VERIFY_STEPS.length ? VERIFY_STEPS.map((m, i) => `<div class="verify-step">
      <div class="verify-step-head"><b>${i + 1}. ${esc(m.title)}</b><button type="button" class="btn ghost mini" data-copy-verify="${i}">Copy steps</button></div>
      <div class="why">${esc(m.why || '')}</div>
      ${(m.commands || []).length ? `<pre class="verify-cmd">${esc(m.commands.join('\n'))}</pre>` : ''}
    </div>`).join('') : '<div class="docs-sum">No outside-agent2mind steps are required by the static checks.</div>';
  const context = (d.context7 || []).length ? `<div class="verify-context"><b>Context7 / docs</b><span>Documentation only; it cannot prove local auth or a model response. Ask Hermes:</span>${d.context7.map((c) => `<code>${esc(c.library)} · ${esc(c.query)}</code>`).join('')}</div>` : '';
  return `<div class="modal-bg" data-close-verify></div>
    <div class="modal-panel verify-panel">
      <div class="modal-head"><b>${esc(d.agent)} · verify</b><span class="tag ${cls}">${esc(d.status)}</span><button class="x" data-close-verify>×</button></div>
      <div class="docs-body">
        <div class="docs-sum">${esc(d.summary)}${d.model ? ' · selected model <code>' + esc(d.model) + '</code>' : ''}. ${esc(d.note || '')}</div>
        <div class="verify-checks">${(d.checks || []).map(verifyCheckRow).join('')}</div>
        ${context}
        <div class="verify-steps-head"><b>Manual steps</b>${VERIFY_STEPS.length ? `<button type="button" class="btn ghost mini" data-copy-verify-all>Copy all</button>` : ''}</div>
        ${steps}
        <div class="src">Checked ${esc(new Date(d.checkedAt).toLocaleString())}. ${isLiveVerifyResult(d) ? 'Live test: one short prompt was sent with the current model.' : 'Static checks do not send a prompt; run a tiny live task before calling a model verified.'}</div>
      </div>
      <div class="docs-foot"><span class="src">${isLiveVerifyResult(d) ? 'one prompt was sent; the result is recorded for dispatch' : 'read-only verification; no files were written'}</span>${hasRunTemplate(d.agent) ? `<button type="button" class="btn ghost mini" data-verify-live="${esc(d.agent)}">Live test</button>` : ''}<button type="button" class="btn" data-verify-retry="${esc(d.agent)}">Re-run checks</button></div>
    </div>`;
}
function verifyLoading(live) {
  return `<div class="modal-bg"></div><div class="modal-panel verify-panel">
    <div class="modal-head"><b>verify</b><span class="src">checking the agent</span><button class="x" data-close-verify>×</button></div>
    <div class="docs-body"><div class="scan-loading"><span class="spinner"></span><div><b>${live ? 'Sending one prompt... (up to 2 minutes)' : 'Running static checks…'}</b><div class="why">${live ? 'One short prompt with the current model; the result is recorded for dispatch.' : 'Binary, CLI startup, model flag, advertised model, dispatcher branch and Orca support.'}</div></div></div></div>
    <div class="docs-foot"><span class="src">${live ? 'one prompt is being sent' : 'no prompt is sent'}</span><button class="btn danger" disabled>Checking…</button></div>
  </div>`;
}
async function openVerify(id, { live = false } = {}) {
  const el = $('#verify-modal');
  if (!el) return;
  if (live && typeof confirm === 'function' && !confirm(`Send one short prompt ("Reply with exactly: OK") to ${id} with its current model? This uses a little of its quota.`)) return;
  const gen = ++VERIFY_GEN;
  VERIFY_AGENT = id;
  VERIFY_STEPS = [];
  el.innerHTML = verifyLoading(live);
  el.hidden = false;
  try {
    const r = await fetch(`/api/agents/${encodeURIComponent(id)}/verify`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: live ? '{"live":true}' : '{}' });
    const text = await r.text();
    let d = {};
    try { d = JSON.parse(text); } catch { d = { error: text.slice(0, 300) || ('HTTP ' + r.status) }; }
    if (gen !== VERIFY_GEN) return;
    if (!r.ok) throw new Error(`HTTP ${r.status}${d.error ? ': ' + d.error : ''}${d.hint ? ' — ' + d.hint : ''}`);
    el.innerHTML = verifyModal(d);
    if (live && Array.isArray(d.checks) && (d.checks.find((c) => c && c.id === 'live') || {}).status === 'pass') load(true);
  } catch (e) {
    if (gen !== VERIFY_GEN) return;
    el.innerHTML = `<div class="modal-bg" data-close-verify></div><div class="modal-panel verify-panel">
      <div class="modal-head"><b>${esc(id)} · verify</b><span class="src">failed</span><button class="x" data-close-verify>×</button></div>
      <div class="docs-body"><div class="docs-sum">Verification failed: ${esc(e.message || e)}</div></div>
      <div class="docs-foot"><span class="src">no files were written</span><button class="btn" data-verify-retry="${esc(id)}">Retry</button></div>
    </div>`;
  }
}
function closeVerify() {
  VERIFY_GEN++;
  const el = $('#verify-modal');
  if (el) { el.hidden = true; el.innerHTML = ''; }
}
async function copyVerifyStep(i) {
  const m = VERIFY_STEPS[i];
  if (!m) return;
  const text = [m.title, m.why || '', ...(m.commands || [])].filter(Boolean).join('\n\n');
  if (await copyText(text)) toast('steps copied');
  else toast('copy blocked — select the command manually');
}
async function copyAllVerifySteps() {
  if (!VERIFY_STEPS.length) return;
  const text = VERIFY_STEPS.map((m) => [m.title, m.why || '', ...(m.commands || [])].filter(Boolean).join('\n')).join('\n\n');
  if (await copyText(text)) toast('all steps copied');
  else toast('copy blocked — select the commands manually');
}

const ENV_CMD = 'source ~/.config/agent2mind/env.sh';
// Blocking wait pop-up for a slow action. There is no percentage to report, so
// it shows an indeterminate bar, the current step and elapsed seconds (hidden
// from screen readers so they are not re-announced every second). It cannot be
// dismissed while running; close() hides it and returns focus to the trigger.
function openWaitModal(title, returnFocus) {
  const el = $('#wait-modal');
  const started = Date.now();
  let stepText = '';
  const paint = () => {
    if (!el) return;
    const secs = Math.floor((Date.now() - started) / 1000);
    const counter = el.querySelector('[data-wait-secs]');
    if (counter) counter.textContent = secs > 0 ? `${secs}s` : '';
  };
  if (el) {
    el.innerHTML = `<div class="modal-bg"></div>
      <div class="modal-panel wait-panel" role="alertdialog" aria-modal="true" aria-labelledby="wait-title" aria-describedby="wait-step" aria-busy="true" tabindex="-1">
        <div class="modal-head"><b id="wait-title">${esc(title)}</b><span class="src" data-wait-secs aria-hidden="true"></span></div>
        <div class="wait-body">
          <div class="bind-progress"><span class="bind-spinner" aria-hidden="true"></span><span id="wait-step" role="status">Please wait…</span></div>
          <div class="agent-progress indeterminate" aria-hidden="true"><i></i></div>
        </div>
      </div>`;
    el.hidden = false;
    el.querySelector('.wait-panel')?.focus();
  }
  // The pop-up covers the page; keep keyboard focus inside it too, so Tab or
  // Enter cannot start a second action underneath while this one runs.
  const keep = (ev) => {
    const panel = el && el.querySelector('.wait-panel');
    if (panel && !panel.contains(ev.target)) panel.focus();
  };
  const noTab = (ev) => { if (ev.key === 'Tab') ev.preventDefault(); };
  document.addEventListener('focusin', keep);
  el?.addEventListener('keydown', noTab);
  const tick = setInterval(paint, 1000);
  return {
    step(text) {
      stepText = text;
      const node = el && el.querySelector('#wait-step');
      if (node) node.textContent = `${stepText}…`;
    },
    close() {
      clearInterval(tick);
      document.removeEventListener('focusin', keep);
      el?.removeEventListener('keydown', noTab);
      if (el) { el.hidden = true; el.innerHTML = ''; }
      if (returnFocus && typeof returnFocus.focus === 'function' && document.contains(returnFocus)) returnFocus.focus();
    }
  };
}

// Run a slow action behind the wait pop-up; it always closes, even on error.
async function runWithWait(title, trigger, work) {
  const wait = openWaitModal(title, trigger);
  try { return await work(wait); }
  finally { wait.close(); }
}

function openEnvModal() {
  const el = $('#env-modal');
  if (!el) return;
  el.innerHTML = `<div class="modal-bg" data-close-env></div>
    <div class="modal-panel">
      <div class="modal-head"><b>One shell step remains</b><span class="src">after Apply</span><button type="button" class="x" data-close-env>×</button></div>
      <div class="docs-body">
        <div class="docs-sum">agent2mind wrote the files. <code>agent-dispatch</code> reads the environment, not the file, so run this in the coordinator shell that launches dispatches:</div>
        <div class="env-cmd"><code id="env-cmd-text" title="Click to select the command">${ENV_CMD}</code><button type="button" class="btn ghost" data-copy-env>Copy</button></div>
        <div class="docs-sum">A browser cannot change another terminal's environment. Run it once in every new coordinator shell before dispatching. If Copy is blocked, click the command to select it and press Ctrl+C.</div>
      </div>
      <div class="docs-foot"><span class="src">required once per shell</span><button type="button" class="btn" data-close-env>Done</button></div>
    </div>`;
  el.hidden = false;
}
function closeEnvModal() {
  const el = $('#env-modal');
  if (el) { el.hidden = true; el.innerHTML = ''; }
}
function selectEnvCommand() {
  const el = $('#env-cmd-text');
  if (!el) return false;
  const range = document.createRange();
  range.selectNodeContents(el);
  const sel = window.getSelection();
  if (!sel) return false;
  sel.removeAllRanges();
  sel.addRange(range);
  return true;
}
function legacyCopy(text) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.left = '-9999px';
  ta.style.top = '0';
  document.body.appendChild(ta);
  let ok = false;
  try { ta.select(); ta.setSelectionRange(0, ta.value.length); ok = document.execCommand('copy'); } catch {}
  ta.remove();
  return ok;
}
async function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) {
    try { await navigator.clipboard.writeText(text); return true; } catch {}
  }
  return legacyCopy(text);
}
async function copyEnvCommand() {
  if (await copyText(ENV_CMD)) { toast('env command copied'); return; }
  selectEnvCommand();
  toast('copy blocked — command selected; press Ctrl+C');
}
$('#rescan').onclick = () => archRefreshState();
$('#export').addEventListener('click', async (e) => {
  e.preventDefault();
  try {
    await saveNow();
    const a = document.createElement('a');
    a.href = '/api/export';
    a.download = 'STRATEGY.md';
    document.body.appendChild(a);
    a.click();
    a.remove();
    toast('strategy saved · export started');
  } catch (err) { toast('strategy save failed: ' + String(err.message || err)); }
});
$('#rescan-docs').onclick = openRescanDocs;
document.addEventListener('click', async (e) => {
  if (e.target.closest('[data-assign-jev-check]')) {
    if (projectChecked().length !== 1) return toast('check exactly one project for a JEV review');
    e.target.closest('[data-assign-jev-check]').disabled = true;
    try { await refreshAssignValidation(true); }
    finally { const b = document.querySelector('[data-assign-jev-check]'); if (b) b.disabled = projectChecked().length !== 1 || !($('#assign-agent') && $('#assign-agent').value); }
    return;
  }
  if (e.target.id === 'assign-selected' || e.target.id === 'remove-selected') {
    const projects = projectChecked();
    const agent = $('#assign-agent') ? $('#assign-agent').value : '';
    const model = $('#assign-model') ? $('#assign-model').value.trim() : '';
    if (!projects.length) return toast('check at least one project first');
    if (!agent) return toast('choose an agent');
    const action = e.target.id === 'assign-selected' ? 'assign' : 'remove';
    if (action === 'assign' && assignValWorst === 'block' && !confirm('This lane is blocked on at least one checked project. Assign anyway?')) return;
    const count = `${projects.length} project${projects.length === 1 ? '' : 's'}`;
    const title = action === 'assign' ? `Assigning ${agent} to ${count}` : `Removing ${agent} from ${count}`;
    try {
      await runWithWait(title, e.target, async (wait) => {
        wait.step('Saving the lane to strategy.json');
        const r = await fetch('/api/projects/agents', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ projects, agent, action, apply: true, ...(action === 'assign' && model ? { model } : {}) })
        });
        const out = await r.json();
        if (out.error) return toast(out.error);
        wait.step('Rescanning projects');
        await load(true);
        const a = out.applied || {};
        const wrote = (a.written || []).length;
        const notes = [
          wrote ? `wrote ${wrote} file${wrote === 1 ? '' : 's'} (${(a.written || []).some((w) => /goose[\\/]config\.yaml$/.test(w.file || '')) ? 'fleet.json, lane tables + goose config' : 'fleet.json + lane tables'}, backed up)` : 'project files already current',
          ...(out.warnings || []),
          (a.skipped || []).length ? `apply is off for ${a.skipped.join(', ')}: strategy only` : '',
          (a.errors || a.refused || []).length ? `not written: ${[...(a.errors || []), ...(a.refused || [])].map((e) => e.error || e.reason || e.file || e).join('; ')}` : ''
        ].filter(Boolean).join(' · ');
        toast(`${action === 'assign' ? 'assigned' : 'removed'} ${agent} on ${out.projects.length} project${out.projects.length === 1 ? '' : 's'} — ${notes}`);
      });
    } catch (err) {
      toast(`${action} failed: ${String((err && err.message) || err)}`);
    }
    return;
  }
  const gen = e.target.closest('[data-generate-plan]');
  if (gen) return generateProjectPlan(gen.dataset.generatePlan, false);
  const generator = e.target.closest('[data-generator-plan]');
  if (generator) return generateProjectPlan(generator.dataset.generatorPlan, true);
  const deployPlan = e.target.closest('[data-deploy-plan]');
  if (deployPlan) return deployProjectPlan(deployPlan.dataset.deployPlan);
  const applyPlanBtn = e.target.closest('[data-apply-plan]');
  if (applyPlanBtn) return applyProjectPlan(applyPlanBtn.dataset.applyPlan);
  if (e.target.closest('[data-close-diagram]')) return closeDiagram();
  const diag = e.target.closest('[data-diagram]');
  if (diag) return openDiagram(diag.dataset.diagram);
  if (e.target.closest('#env-cmd-text')) { selectEnvCommand(); return; }
  if (e.target.closest('[data-close-env]')) return closeEnvModal();
  if (e.target.closest('[data-copy-env]')) return copyEnvCommand();
  const verifyBtn = e.target.closest('[data-verify]');
  if (verifyBtn) return openVerify(verifyBtn.dataset.verify);
  const liveVerifyBtn = e.target.closest('[data-verify-live]');
  if (liveVerifyBtn) return openVerify(liveVerifyBtn.dataset.verifyLive, { live: true });
  if (e.target.closest('[data-close-verify]')) return closeVerify();
  const retryVerify = e.target.closest('[data-verify-retry]');
  if (retryVerify) return openVerify(retryVerify.dataset.verifyRetry || VERIFY_AGENT);
  const copyVerify = e.target.closest('[data-copy-verify]');
  if (copyVerify) return copyVerifyStep(Number(copyVerify.dataset.copyVerify));
  if (e.target.closest('[data-copy-verify-all]')) return copyAllVerifySteps();
  const copyResearch = e.target.closest('[data-copy-research]');
  if (copyResearch) return copyResearchCommand(Number(copyResearch.dataset.copyResearch));
  if (e.target.closest('[data-close-agent-scan]')) return closeAgentScan();
  if (e.target.closest('[data-agent-scan-apply]')) return applyAgentScan();
  if (e.target.closest('[data-agent-scan-retry]')) return openAgentScan();
  if (e.target.closest('[data-close-rescan]')) return closeRescan();
  if (e.target.closest('[data-rescan-apply]')) return applyRescanDocs();
  if (e.target.closest('[data-close-docs]')) return closeDocs();
  const docsBtn = e.target.closest('[data-docs]');
  if (docsBtn) return openDocs(docsBtn.dataset.docs);
  const tool = e.target.closest("[data-tool]");
  if (tool) {
    const project = tool.dataset.tool;
    tool.disabled = true; tool.textContent = 'review…';
    return openToolingConsent(project, tool);
  }
  const confirmTool = e.target.closest('[data-confirm-tooling]');
  if (confirmTool) {
    const check = document.getElementById('third-party-accept');
    if (!check || !check.checked) return toast('Review the source and licence terms, then tick the box first');
    return runTooling(confirmTool.dataset.confirmTooling);
  }
  if (e.target.closest('[data-close-tooling]')) {
    const box = $('#tooling-modal');
    if (box) { box.hidden = true; box.innerHTML = ''; }
    return;
  }
  if (e.target.closest('[data-copy-tooling]')) return copyToolingCommands();
  const pick = e.target.closest("[data-pick]");
  if (pick) return openPicker(pick.dataset.pick);
  if (e.target.closest("[data-close]")) return closePicker();
  const choose = e.target.closest("[data-choose]");
  if (choose) {
    const id = PK.agent;
    const value = choose.dataset.choose;
    const chosenProvider = choose.dataset.chooseProvider || PK.bindProvider || "native";
    const provider = chosenProvider === "all" ? "native" : chosenProvider;
    const st = S.strategy.agents.find((x) => x.id === id);
    closePicker(); renderFleet();
    if (provider !== "native") {
      const model = id === "opencode" && value.startsWith(provider + "/") ? value.slice(provider.length + 1) : value;
      const out = await providerPost("/api/providers", { action: "bind", agent: id, provider, model });
      if (out.error) return toast(out.error);
      await load(true);
      toast(id + " → " + provider + " / " + model);
    } else if (st && st.provider && st.provider !== "native") {
      const out = await providerPost("/api/providers", { action: "bind", agent: id, provider: "native", model: value });
      if (out.error) return toast(out.error);
      await load(true);
      toast(id + " → native / " + value);
    } else {
      if (st) { st.model = value; save(); }
      toast(id + " → " + value);
    }
    return;
  }
  if (e.target.id === "pk-custom-ok") {
    const v = ($("#pk-custom") || {}).value || "";
    const st = S.strategy.agents.find((x) => x.id === PK.agent);
    if (st && v.trim()) { st.model = v.trim(); save(); }
    const id = PK.agent; closePicker(); renderFleet(); toast(id + " → " + v.trim());
    return;
  }
  const rm = e.target.closest('[data-remove]');
  if (rm) {
    const id = rm.dataset.remove;
    if (!confirm('Remove ' + id + ' from the roster? Its history stays in the routing logs.')) return;
    const r = await fetch('/api/agents', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'remove', id }) });
    const out = await r.json();
    toast(out.error || ('removed ' + id));
    return load(true);
  }
  if (e.target.id === 'or-key-save') {
    const el = $('#or-key');
    const r = await fetch('/api/openrouter/key', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: el ? el.value : '' }) });
    const out = await r.json();
    toast(out.error || ('key saved ' + (out.masked || '')));
    return load(true);
  }
  if (e.target.id === 'or-key-rm') {
    if (!confirm('Remove the stored key file? pi and opencode auth files are untouched.')) return;
    await fetch('/api/openrouter/key', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'remove' }) });
    toast('stored key removed');
    return load(true);
  }
  if (e.target.id === 'aa-key-save') {
    const el = $('#aa-key');
    const r = await fetch('/api/keys/aa', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: el ? el.value : '', test: true }) });
    const out = await r.json();
    if (out.error) return toast(out.error + (out.detail && out.detail.error ? ': ' + out.detail.error : ''));
    toast('Artificial Analysis key saved ' + ((out.key && out.key.masked) || ''));
    if (out.key && !out.key.configHasAA) toast('AA key saved, but ~/.hermes/config.yaml has no artificial-analysis entry');
    return load(true);
  }
  if (e.target.id === 'aa-key-rm') {
    if (!confirm('Remove the stored Artificial Analysis key and the AA_API_KEY line from this account\'s ~/.hermes/.env?')) return;
    await fetch('/api/keys/aa', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'remove' }) });
    toast('Artificial Analysis key removed');
    return load(true);
  }
  if (e.target.id === 'probe') {
    const bin = $('#f-bin').value.trim() || $('#f-id').value.trim();
    const r = await fetch('/api/agents/probe', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ bin }) });
    const p = await r.json();
    $('#probe-out').textContent = p.found ? `found ${p.path} ${p.version || ''} · model flag ${p.modelFlag || 'none'} · ${p.providerLine || ''}` : 'not on PATH';
    if (p.modelFlag) $('#f-flag').value = p.modelFlag;
    return;
  }
  if (e.target.id !== 'or-refresh') return;
  e.target.disabled = true; e.target.textContent = 'refreshing…';
  await fetch('/api/openrouter/refresh', { method: 'POST' });
  await load(true);
});
$('#save-strategy').onclick = async (ev) => {
  try {
    await runWithWait('Saving strategy', ev.currentTarget, async (wait) => {
      wait.step('Writing data/strategy.json');
      await saveNow();
    });
    toast('strategy saved');
  } catch (e) { toast('strategy save failed: ' + String(e.message || e)); }
};
$('#preview').onclick = async (ev) => {
  try {
    await runWithWait('Previewing plan', ev.currentTarget, async (wait) => {
      wait.step('Computing env.sh, fleet.json and lane-table changes (read-only)');
      const r = await fetch('/api/plan', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ strategy: S.strategy, updateClaudeMd: $('#opt-claude').checked, syncOrca: $('#opt-sync-orca').checked }) });
      renderPlan(await r.json());
    });
    toast('plan previewed');
  } catch (e) { toast('preview failed: ' + String(e.message || e)); }
};
$('#apply').onclick = async (ev) => {
  const syncOrca = $('#opt-sync-orca').checked;
  let applied = false;
  try {
    await runWithWait('Applying plan', ev.currentTarget, async (wait) => {
      wait.step(syncOrca ? 'Writing files with backups and syncing with Orca' : 'Writing files with backups');
      const r = await fetch('/api/apply', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ strategy: S.strategy, confirm: true, updateClaudeMd: $('#opt-claude').checked, syncOrca }) });
      const out = await r.json();
      if (!out.applied) return toast(out.reason || 'not applied');
      const synced = (out.synced || []).filter((s) => s.applied).length;
      wait.step('Rescanning projects');
      await load(true);
      applied = true;
      toast(`applied ${out.written.length} file(s)${synced ? ` · synced ${synced} item(s)` : ''}`);
    });
  } catch (e) { toast('apply failed: ' + String(e.message || e)); }
  // The source-command dialog opens only after the wait pop-up has closed.
  if (applied) openEnvModal();
};
const TABS = ['dashboard', 'fleet', 'providers', 'projects', 'tooling', 'architecture', 'settings'];

function hashTarget(hash) {
  const raw = String(hash || '').replace(/^#/, '').split('?')[0];
  const first = raw.split('/')[0];
  if (!first || first === 'dashboard') return { tab: 'dashboard', mode: '' };
  if (first === 'providers') return { tab: 'providers', mode: '' };
  if (AM && AM.parseArchHash) {
    if (first === 'simulator' || first === 'architecture') return AM.parseArchHash(hash);
    if (TABS.includes(first)) return { tab: first, mode: '' };
    return { tab: 'dashboard', mode: '' };
  }
  return { tab: TABS.includes(first) ? first : 'dashboard', mode: '' };
}

// Arrow-key order for the tablist: ArrowLeft/ArrowRight move with wrap,
// Home/End jump to the first/last tab. Unknown keys keep the current index.
function tabKeyIndex(current, key, total) {
  const n = Number(total) || 0;
  if (n <= 0) return 0;
  const at = ((Number(current) || 0) % n + n) % n;
  if (key === 'ArrowRight') return (at + 1) % n;
  if (key === 'ArrowLeft') return (at - 1 + n) % n;
  if (key === 'Home') return 0;
  if (key === 'End') return n - 1;
  return at;
}

// Badge props for the tab bar: hidden at 0 (or when the count is unknown),
// otherwise the count as text with an aria-label naming what it counts.
function tabBadgeProps(count, label) {
  const n = Number(count);
  const visible = Number.isFinite(n) && n > 0;
  const text = visible ? String(Math.floor(n)) : '';
  return { hidden: !visible, text, ariaLabel: visible ? text + ' ' + label : label };
}

// The selected-tab underline is a single sliding bar rather than a static
// per-tab underline. Plain style writes plus a CSS transition keep it smooth
// with or without the GSAP CDN; the transition itself is interruptible.
function updateTabIndicator() {
  const nav = $('#tabs');
  const bar = $('#tab-indicator');
  const active = nav ? nav.querySelector('.tab.on') : null;
  if (!nav || !bar || !active) return;
  document.body.classList.add('tab-indicator-on');
  bar.style.left = (active.offsetLeft - nav.scrollLeft + 12) + 'px';
  bar.style.width = Math.max(8, active.offsetWidth - 24) + 'px';
}

function showTab(name, push, mode) {
  if (!TABS.includes(name)) name = 'dashboard';
  const nextMode = name === 'architecture' ? (mode === 'sim' ? 'sim' : 'live') : '';
  document.body.dataset.tab = name;
  document.querySelectorAll('.tab').forEach((b) => {
    const on = b.dataset.tab === name;
    b.classList.toggle('on', on);
    if (typeof b.setAttribute === 'function') b.setAttribute('aria-selected', on ? 'true' : 'false');
    if (typeof b.setAttribute === 'function') b.setAttribute('tabindex', on ? '0' : '-1');
  });
  updateTabIndicator();
  // The bar scrolls horizontally at narrow widths: keep the active tab visible.
  try {
    const nav = document.getElementById ? document.getElementById('tabs') : null;
    const active = nav && nav.querySelector ? nav.querySelector('.tab.on') : null;
    if (active && typeof active.scrollIntoView === 'function') active.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  } catch { /* indicator math already ran; scrolling is a nicety */ }
  TABS.forEach((t) => { const el = document.getElementById('tab-' + t); if (el) el.hidden = t !== name; });
  if (push) history.replaceState(null, '', '#' + name + (nextMode === 'sim' ? '/simulator' : ''));
  if (name === 'projects') refreshOrchestratorProfiles(true);
  if (name === 'dashboard') {
    try { renderNeedsOperator(); } catch (err) { warnNeedsOperator(err); }
  }
  if (name === 'architecture') {
    archSetPaused(false);
    if (nextMode && EXEC.mode !== nextMode) setExecMode(nextMode, { hash: false });
    if (S) renderArchitecture();
  } else {
    archSetPaused(true);
    stopArchActivity();
  }
  renderTopStatus();
}
document.addEventListener('click', (e) => {
  // Scoped to the tab bar: body carries data-tab for theming, so an unscoped
  // closest() would match every click on the page and rebuild the map.
  const tab = e.target.closest('#tabs > [data-tab]');
  if (tab) {
    e.preventDefault();
    const target = hashTarget('#' + tab.dataset.tab);
    showTab(target.tab, true, target.mode);
  }
});
window.addEventListener('hashchange', () => {
  const target = hashTarget(location.hash);
  showTab(target.tab, false, target.mode);
});
const initialTab = hashTarget(location.hash);
showTab(initialTab.tab, false, initialTab.mode);
if (window.__OA2M__ && window.__OA2M__.shell && typeof A2M_TABKEYS !== 'undefined') {
  const { platform } = window.__OA2M__;
  const modifier = platform === 'macos' ? 'Meta+' : 'Control+';
  document.querySelectorAll('#tabs > [data-tab]').forEach((tab, index) => {
    const n = index + 1;
    tab.title = `${tab.firstChild.textContent.trim()} (${A2M_TABKEYS.shortcutLabel(platform, n)})`;
    tab.setAttribute('aria-keyshortcuts', modifier + n);
  });
}

// Tab badges reuse the same pending tests the panels use: the dashboard badge
// shows the needs-operator decisions count (hidden when the live store is
// unavailable), the projects badge counts projects with a pending role or
// agent change.
function projectAgentPendingChanges(cfg, fleetAgents) {
  const strategyAgents = cfg && Array.isArray(cfg.agents) ? cfg.agents : null;
  if (!strategyAgents) return false;
  const fleet = Array.isArray(fleetAgents) ? fleetAgents : [];
  const removedPending = (Array.isArray(cfg.removed) ? cfg.removed : []).filter((id) => fleet.includes(id));
  const toAdd = strategyAgents.filter((id) => !fleet.includes(id));
  return toAdd.length > 0 || removedPending.length > 0;
}

function projectHasPending(p, cfg) {
  if (projectRolesPending(p, cfg)) return true;
  return projectAgentPendingChanges(cfg, p && p.fleetAgents);
}

function paintTabBadge(name, count, label) {
  const el = (typeof document !== 'undefined' && document.getElementById)
    ? document.getElementById('tab-badge-' + name)
    : null;
  if (!el) return;
  const props = tabBadgeProps(count, label);
  el.hidden = props.hidden;
  // The badge is a plain span, so an aria-label on it is inert: the meaning
  // lives in visually hidden text inside the badge instead.
  if (typeof el.removeAttribute === 'function') el.removeAttribute('aria-label');
  el.textContent = props.text;
  if (!props.hidden && typeof document !== 'undefined' && typeof document.createElement === 'function') {
    const sr = document.createElement('span');
    sr.className = 'sr-only';
    sr.textContent = ' ' + props.ariaLabel;
    el.appendChild(sr);
  }
}

function paintProjectsTabBadge() {
  if (!S || !Array.isArray(S.scan?.projects)) { A2M_LAST_PENDING_PROJECTS = 0; paintTabBadge('projects', 0, 'projects with pending changes'); return; }
  let n = 0;
  for (const p of S.scan.projects) {
    const cfg = (S.strategy.projects || {})[p.name] || { apply: false };
    if (projectHasPending(p, cfg)) n++;
  }
  // Last pending-projects count; read by the command palette facts (T5a).
  A2M_LAST_PENDING_PROJECTS = n;
  paintTabBadge('projects', n, 'projects with pending changes');
}

// Roving-tablist keys: arrows move focus with wrap, Home/End jump. Moving
// focus activates the tab (automatic activation, same as a click).
function handleTabKey(e) {
  if (!e || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End')) return false;
  const tabs = typeof document !== 'undefined' && document.querySelectorAll
    ? [...document.querySelectorAll('#tabs > [data-tab]')]
    : [];
  if (!tabs.length) return false;
  const from = e.target && e.target.dataset && e.target.dataset.tab
    ? TABS.indexOf(e.target.dataset.tab)
    : tabs.findIndex((t) => t.getAttribute && t.getAttribute('tabindex') === '0');
  const next = tabKeyIndex(from === -1 ? 0 : from, e.key, tabs.length);
  const el = tabs[next] || tabs[0];
  if (e.preventDefault) e.preventDefault();
  const target = hashTarget('#' + (el.dataset ? el.dataset.tab : TABS[next]));
  showTab(target.tab, true, target.mode);
  if (el.focus) el.focus();
  return true;
}

// Escape closes the top-layer popovers and returns focus to their opener:
// the notices popover returns to the bell, the header overflow back to its
// summary. Named so tests can drive it without a live key event.
function handleShellEscape(e) {
  if (!e || e.key !== 'Escape') return false;
  const byId = (id) => (typeof document !== 'undefined' && document.getElementById) ? document.getElementById(id) : null;
  const pop = byId('notices-pop');
  if (pop && !pop.hidden) {
    setNoticesOpen(false);
    const btn = byId('notices-btn');
    if (btn && btn.focus) btn.focus();
    return true;
  }
  const menu = byId('header-menu');
  if (menu && menu.open && e.target && menu.contains && menu.contains(e.target)) {
    menu.removeAttribute('open');
    syncHeaderMenuExpanded();
    const summary = menu.querySelector ? menu.querySelector('summary') : null;
    if (summary && summary.focus) summary.focus();
    return true;
  }
  return false;
}

function syncHeaderMenuExpanded() {
  const menu = (typeof document !== 'undefined' && document.getElementById) ? document.getElementById('header-menu') : null;
  if (!menu) return;
  const summary = menu.querySelector ? menu.querySelector('summary') : null;
  if (summary && typeof summary.setAttribute === 'function') {
    summary.setAttribute('aria-expanded', menu.open ? 'true' : 'false');
  }
}

(function initShellNavA11y() {
  const tabs = (typeof document !== 'undefined' && document.getElementById) ? document.getElementById('tabs') : null;
  if (tabs && tabs.addEventListener) tabs.addEventListener('keydown', handleTabKey);
  if (typeof A2M_TABKEYS !== 'undefined') document.addEventListener('keydown', (e) => {
    const shell = window.__OA2M__;
    const i = A2M_TABKEYS.shortcutIndex(e, { shell: !!(shell && shell.shell), platform: shell && shell.platform, count: TABS.length });
    if (i < 0) return;
    e.preventDefault();
    const target = hashTarget('#' + TABS[i]);
    showTab(target.tab, true, target.mode);
  });
  if (typeof document !== 'undefined' && document.addEventListener) document.addEventListener('keydown', handleShellEscape);
  const menu = (typeof document !== 'undefined' && document.getElementById) ? document.getElementById('header-menu') : null;
  if (menu && menu.addEventListener) menu.addEventListener('toggle', syncHeaderMenuExpanded);
  syncHeaderMenuExpanded();
})();

// Command palette (T5a): Ctrl+K / Cmd+K section launcher. Entries, filtering
// and the dialog live in public/palette.js; this block only joins the page's
// existing facts (the same numbers the tab badges already use) to go().
// Everything guards for the palette scripts being absent, so the dashboard
// keeps working without them. `var` (not `let`): showTab() can call the badge
// painters during script evaluation, before this block runs.
var A2M_LAST_DECISIONS = 0;
var A2M_LAST_PENDING_PROJECTS = 0;

function palettePlatform() {
  const shell = window.__OA2M__;
  if (shell && shell.platform) return shell.platform;
  try {
    if (/^mac/i.test(navigator.platform || '')) return 'macos';
  } catch { /* fall through to the Ctrl default */ }
  return 'other';
}

function paletteFacts() {
  let attention = 0;
  try { attention = dashAttentionIds().length; } catch { attention = 0; }
  return { decisions: A2M_LAST_DECISIONS, pendingProjects: A2M_LAST_PENDING_PROJECTS, attentionAgents: attention };
}

function paletteGo(entry) {
  if (!entry) return;
  const t = hashTarget('#' + entry.tab);
  showTab(t.tab, true, t.mode);
  if (!entry.target) return;
  const el = document.getElementById(entry.target);
  if (!el) return;
  let reduced = false;
  try { reduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch { /* smooth by default */ }
  try {
    el.scrollIntoView({ block: 'start', behavior: reduced ? 'auto' : 'smooth' });
  } catch { try { el.scrollIntoView(); } catch { /* staying put is fine */ } }
  const head = (el.matches && /^(H1|H2|H3)$/.test(el.tagName || '') && el) ||
    (el.querySelector ? el.querySelector('h1,h2,h3') : null);
  const focusEl = head || el;
  try {
    if (focusEl && !focusEl.hasAttribute('tabindex')) focusEl.setAttribute('tabindex', '-1');
    if (focusEl && focusEl.focus) focusEl.focus({ preventScroll: true });
  } catch { try { if (focusEl && focusEl.focus) focusEl.focus(); } catch { /* focus is a nicety */ } }
}

let A2M_PALETTE_CTL = null;
function paletteOpen() {
  if (typeof A2M_PALETTE === 'undefined' || !A2M_PALETTE) return;
  if (!A2M_PALETTE_CTL) {
    try {
      A2M_PALETTE_CTL = A2M_PALETTE.mount({ facts: paletteFacts, go: paletteGo, platform: palettePlatform() });
    } catch { return; }
  }
  try { A2M_PALETTE_CTL.open(); } catch { /* the dashboard stays usable */ }
}

if (typeof document !== 'undefined' && document.addEventListener) {
  document.addEventListener('keydown', (e) => {
    try {
      if (typeof A2M_PALETTE !== 'undefined' && A2M_PALETTE && A2M_PALETTE.openKey(e, palettePlatform())) {
        e.preventDefault();
        paletteOpen();
      }
    } catch { /* never break typing when the palette is unavailable */ }
  });
}

let ARCH_RESIZE = null;
initTheme();
initArchitecture();
renderTopStatus();
loadBuild();

// Version + running build: a quiet chip beside the brand, and the full line in
// the footer. It turns amber when the checkout moved past the running commit,
// which means the service still serves old code until it is restarted.
document.addEventListener('keydown', (e) => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.closest && e.target.closest('[data-restart-hint]')) { e.preventDefault(); openServiceModal(); }
});

async function loadBuild() {
  let b;
  try { b = await fetch('/api/version').then((r) => (r.ok ? r.json() : null)); } catch { b = null; }
  if (!b) return;
  const badge = $('#build-badge');
  const short = (b.version ? 'v' + b.version : 'v?') + (b.commit ? ' · ' + b.commit + (b.dirty ? '+' : '') : '');
  badge.textContent = b.restartNeeded ? short + ' · restart' : short;
  badge.classList.toggle('stale', !!b.restartNeeded);
  const started = b.startedAt ? new Date(b.startedAt).toLocaleString() : 'unknown';
  badge.title = [
    'version ' + (b.version || 'unknown'),
    'build ' + (b.commit || 'unknown') + (b.branch ? ' on ' + b.branch : '') + (b.dirty ? ' (uncommitted changes)' : ''),
    b.committedAt ? 'committed ' + new Date(b.committedAt).toLocaleString() : null,
    'running since ' + started + ' · node ' + b.node,
    b.restartNeeded ? 'checkout is at ' + b.pendingCommit + ': restart agent2mind to load it' : null
  ].filter(Boolean).join('\n');
  badge.setAttribute('aria-label', 'agent2mind ' + b.label);
  badge.hidden = false;
  const line = $('#build-line');
  line.textContent = b.label;
  line.classList.toggle('stale', !!b.restartNeeded);
  // When a restart is needed the notice opens the Service dialog (status + Restart, which asks to
  // confirm). Inside the Orca frame the panel can only read, so there it stays a label.
  const canRestart = !!b.restartNeeded && !document.body.classList.contains('a2m-orca');
  for (const el of [badge, line]) {
    el.classList.toggle('actionable', canRestart);
    if (canRestart) { el.setAttribute('role', 'button'); el.tabIndex = 0; el.dataset.restartHint = '1'; }
    else { el.removeAttribute('role'); el.removeAttribute('tabindex'); delete el.dataset.restartHint; }
  }
  if (canRestart) line.title = 'Click to open the service dialog and restart agent2mind to load ' + b.pendingCommit;
  else if (b.restartNeeded) line.title = 'Restart agent2mind from the dashboard (Service) to load ' + b.pendingCommit;
}

async function providerPost(url, body) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });
  return r.json();
}

document.addEventListener('click', async (e) => {
  if (e.target.closest('#open-providers')) { e.preventDefault(); return openProvidersModal(); }
  if (e.target.closest('[data-close-provider-bind]')) {
    closeProviderBindModal();
    return;
  }
  if (e.target.closest('#provider-bind-back')) {
    closeProviderBindModal();
    return openProvidersModal();
  }
  if (e.target.closest('[data-close-providers]')) {
    closeProvidersModal();
    return;
  }
  if (e.target.closest('[data-cancel-providers]')) {
    const form = $('#provider-form');
    if (form) {
      form.reset();
      delete form.dataset.providerId;
      clearProviderFormError();
    }
    closeProvidersModal();
    return;
  }
  if (e.target.closest('[data-copy-provider-cli]')) {
    e.preventDefault();
    const ok = await copyText($('#provider-cli-cmd').textContent);
    return toast(ok ? 'Command copied' : 'Copy failed; select the command manually');
  }
  if (e.target.closest('#provider-validate-btn')) {
    e.preventDefault();
    const form = $('#provider-form');
    if (!form.reportValidity()) return;
    const provider = providerFormRecord(form);
    const btn = $('#provider-validate-btn');
    const banner = $('#provider-validation-banner');
    const signature = JSON.stringify(Object.fromEntries(new FormData(form)));
    btn.disabled = true;
    banner.hidden = false;
    banner.className = 'wide provider-validation';
    banner.textContent = 'Validating…';
    try {
      const out = await providerPost('/api/providers/validate', { provider, method: provider.registrationMethod, key: form.elements.namedItem('key').value });
      if (signature !== JSON.stringify(Object.fromEntries(new FormData(form)))) return;
      form.dataset.validated = out.ok ? 'true' : 'false';
      banner.className = `wide provider-validation ${out.ok ? 'valid' : 'invalid'}`;
      banner.textContent = out.ok ? `Accepted · Valid — ${out.detail}` : `Validation failed — ${out.detail || out.error || 'Check endpoint and credentials'}`;
      if (out.ok && out.models?.length) renderDiscoveredModels(out.models);
    } catch {
      delete form.dataset.validated;
      banner.className = 'wide provider-validation invalid';
      banner.textContent = 'Validation unavailable. Check the dashboard connection and retry.';
    } finally { btn.disabled = false; }
    return;
  }
  if (e.target.closest('#provider-discover')) {
    e.preventDefault();
    const form = $('#provider-form');
    if (!form) return;
    const data = Object.fromEntries(new FormData(form));
    if (!data.kind) { providerFormError('Choose a provider kind first.'); return; }
    if (!data.endpoint) { providerFormError('Enter the endpoint first.'); return; }
    if (!data.key) { providerFormError('Paste the API key first. Test does not save the key; Register provider saves the provider.'); return; }
    const provider = { kind: data.kind, endpoint: data.endpoint, apiVersion: data.apiVersion, models: String(data.models || '').split(',').map((x) => x.trim()).filter(Boolean).map((id) => ({ id })), auth: { mode: 'api-key', envKey: data.envKey } };
    const btn = $('#provider-discover');
    if (btn) { btn.disabled = true; btn.textContent = 'Fetching…'; }
    clearProviderFormError();
    const out = await providerPost('/api/providers/discover', { provider, key: data.key });
    if (btn) { btn.disabled = false; btn.textContent = 'Test key & fetch models'; }
    if (out.error) {
      const detail = out.detail || {};
      providerFormError([String(out.error), detail.error, detail.hint].filter(Boolean).join(' — '));
      return;
    }
    renderDiscoveredModels(out.models || []);
    const filterNow = $('#provider-model-filter');
    if (filterNow) filterNow.focus();
    toast(out.source === 'deployments'
      ? `${out.count} deployment(s) on this endpoint`
      : out.source === 'catalog'
        ? `${out.count} catalog model(s) — deployments list not available; tick only the ones you deployed`
        : `${out.count} model(s) fetched`);
    const picker = $('#provider-model-picker');
    if (picker) picker.scrollIntoView({ block: 'nearest' });
    return;
  }
  const modelsAll = e.target.closest('[data-models-all]');
  if (modelsAll) {
    document.querySelectorAll('#provider-model-list .provider-model-option:not([hidden]) input[type="checkbox"]').forEach((el) => { el.checked = true; });
    syncProviderModels();
    return;
  }
  const modelsNone = e.target.closest('[data-models-none]');
  if (modelsNone) {
    document.querySelectorAll('#provider-model-list .provider-model-option:not([hidden]) input[type="checkbox"]').forEach((el) => { el.checked = false; });
    syncProviderModels();
    return;
  }
  const remove = e.target.closest('[data-provider-remove]');
  if (remove) {
    openProviderRemove(remove.dataset.providerRemove);
    return;
  }
  if (e.target.closest('[data-provider-remove-cancel]')) { closeProviderRemove(); return; }
  const confirmRemove = e.target.closest('#provider-remove-confirm');
  if (confirmRemove) {
    const modal = $('#provider-remove-modal');
    const id = modal && modal.dataset.removeId;
    const input = $('#provider-remove-input');
    if (!id || !input || input.value.trim() !== id) return;
    confirmRemove.disabled = true;
    const out = await providerPost('/api/providers', { action: 'remove', id, confirm: id });
    if (out.error) {
      const err = $('#provider-remove-error');
      if (err) err.textContent = out.error;
      confirmRemove.disabled = false;
      return;
    }
    closeProviderRemove();
    toast(`removed ${id}`);
    await load(true);
    return openProvidersModal();
  }
  const test = e.target.closest('[data-provider-test]');
  if (test) {
    const id = test.dataset.providerTest;
    const providerData = ((S.providers || {}).providers || []).find((p) => p.id === id) || null;
    test.disabled = true;
    const out = await providerPost(`/api/providers/${encodeURIComponent(id)}/test`, { provider: providerData });
    test.disabled = false;
    const reason = [out.test && out.test.error, out.test && out.test.hint, out.error].filter(Boolean).join(' — ');
    toast(out.ok ? `${id}: Accepted · Valid` : `${id}: ${reason || out.test?.detail || 'test failed'}`);
    await load(true);
    return;
  }
  const saveKey = e.target.closest('[data-provider-key]');
  if (saveKey) {
    const id = saveKey.dataset.providerKey;
    const input = document.querySelector(`[data-key-input="${id}"]`);
    const key = input ? input.value : '';
    if (!key) return toast('paste a key first');
    const providerData = ((S.providers || {}).providers || []).find((p) => p.id === id) || null;
    saveKey.disabled = true;
    let out = await providerPost(`/api/providers/${encodeURIComponent(id)}/key`, { key, test: true, provider: providerData });
    if (out.error) {
      const reason = [out.detail && out.detail.error, out.detail && out.detail.hint, out.error].filter(Boolean).join(' — ');
      if (confirm(`Key test failed (${reason}). Save it unverified anyway?`)) {
        out = await providerPost(`/api/providers/${encodeURIComponent(id)}/key`, { key, test: true, force: true, provider: providerData });
      }
    }
    saveKey.disabled = false;
    if (out.error) return toast('key not saved: ' + [out.detail && out.detail.error, out.detail && out.detail.hint, out.error].filter(Boolean).join(' — '));
    toast(`${id}: key saved ${(out.key && out.key.masked) || ''} · fp ${(out.key && out.key.fingerprint) || ''}`);
    await load(true);
    return openProvidersModal({ preserve: true });
  }
  const fetchModels = e.target.closest('[data-provider-models]');
  if (fetchModels) {
    const id = fetchModels.dataset.providerModels;
    const providerData = ((S.providers || {}).providers || []).find((p) => p.id === id) || null;
    const prevLabel = fetchModels.textContent;
    fetchModels.disabled = true;
    fetchModels.textContent = 'Fetching…';
    toast(`Fetching models for ${id}…`);
    const out = await providerPost(`/api/providers/${encodeURIComponent(id)}/discover`, { provider: providerData });
    fetchModels.disabled = false;
    fetchModels.textContent = prevLabel;
    if (out.error) return toast(out.error);
    toast(out.source === 'deployments'
      ? `${out.count} deployment(s) on ${id}`
      : `${out.count} model(s) fetched for ${id}${out.source === 'catalog' ? ' (full catalog, not only deployments)' : ''}`);
    await load(true);
    return openProvidersModal({ preserve: true });
  }
  const bind = e.target.closest('[data-provider-bind]');
  if (bind) {
    const agent = bind.dataset.providerBind;
    const provider = (document.querySelector(`[data-bind-provider="${agent}"]`) || {}).value || 'native';
    const fallback = (document.querySelector(`[data-bind-fallback="${agent}"]`) || {}).value || '';
    const model = (document.querySelector(`[data-bind-model="${agent}"]`) || {}).value || '';
    const out = await providerPost('/api/providers', { action: 'bind', agent, provider, fallback, model });
    if (out.error) return toast(out.error);
    toast(`${agent} → ${provider}${fallback ? ' · fallback ' + fallback : ''}`);
    await load(true);
    return openProviderBindModal();
  }
});

document.addEventListener('submit', async (e) => {
  // getAttribute, not .id: the form has an <input name="id">, so `form.id` is
  // that input and this guard used to bail before preventDefault — the browser
  // then GET-submitted the form (key in the URL) and nothing was registered.
  if (e.target.getAttribute('id') !== 'provider-form') return;
  e.preventDefault();
  clearProviderFormError();
  const form = e.target;
  const data = Object.fromEntries(new FormData(form));
  // The checkbox list is the source of truth for what was ticked, even if the
  // hidden/visible models field missed a change event. Only override when the
  // fetched picker actually has checked rows.
  const checkedModels = [...document.querySelectorAll('#provider-model-list input:checked')]
    .map((el) => el.dataset.modelId).filter(Boolean);
  if (checkedModels.length) data.models = checkedModels.join(', ');
  const provider = providerFormRecord(form);
  if (checkedModels.length) provider.models = checkedModels.map((id) => ({ id }));
  const editing = form.dataset.editId || form.dataset.providerId || '';
  // No double providers: adding the same kind + endpoint twice updates the
  // existing record instead of saving a suffixed twin (custom-openai-1).
  // Distinct endpoints still get distinct ids via uniqueProviderId; empty
  // endpoints never match, so endpoint-less kinds keep the old behavior.
  let targetId = editing;
  if (!targetId) {
    const same = (providerStateOrEmpty().providers || []).find((p) =>
      p.kind === provider.kind && sameProviderEndpoint(p.endpoint, provider.endpoint));
    if (same) targetId = same.id;
  }
  if (!targetId) {
    provider.id = uniqueProviderId(provider.id);
    provider.label = uniqueProviderLabel(provider.label || providerKind(provider.kind).label || provider.kind);
  } else {
    provider.id = targetId;
  }
  const submit = form.querySelector('button[type="submit"]');
  const submitLabel = submit.textContent;
  // Wait info while the save runs: validation, key write and the list
  // refresh each take seconds. Scoped to the form so the change is safe to
  // call in tests that stub querySelector.
  const saveStatus = (text) => { const el = form.querySelector('#provider-save-status'); if (el) el.textContent = text; };
  submit.disabled = true;
  submit.textContent = 'Registering…';
  saveStatus('Validating & saving provider…');
  try {
    const out = await providerPost('/api/providers', { action: targetId ? 'update' : 'add', id: targetId, provider,
      validate: true, key: data.key });
    if (out.error) { saveStatus(''); return providerFormError(out.error); }
    // Preserve the registered id if a subsequent key write fails, so retry updates rather than duplicates.
    // Select it too: the refreshed catalog highlights the saved provider even when the key write fails.
    form.dataset.providerId = provider.id;
    SELECTED_PROVIDER_ID = provider.id;
    if (data.key && provider.auth.mode === 'api-key') {
      saveStatus('Provider saved — saving key…');
      const keyPayload = { key: data.key, test: true };
      const keyOut = await providerPost(`/api/providers/${encodeURIComponent(provider.id)}/key`, keyPayload);
      if (keyOut.error) {
        saveStatus('');
        await load(true);
        return providerFormError(`Provider registered, but key not saved: ${keyOut.detail?.hint || keyOut.error}. Correct the key and save again.`);
      }
    }
    toast(`provider ${provider.id} validated & saved`);
    SELECTED_PROVIDER_ID = provider.id;
    saveStatus('Refreshing provider list…');
    await load(true);
    // render() already kicked a catalog refresh; await a settled one so the
    // tab lists/updates the saved provider (with its selection) before the
    // Manage modal closes. The setup call below usually hits the warm cache.
    await loadProviderCatalog();
    saveStatus('');
    closeProvidersModal();
    await openProviderBindModal(provider.id);
  } catch { saveStatus(''); providerFormError('Unable to save. Check the dashboard connection and retry.'); }
  finally { submit.disabled = false; submit.textContent = submitLabel; }
});

document.addEventListener('keydown', (e) => {
  // The provider form is deliberately persistent: Enter in a text/search field
  // must not submit it and close the modal. Only an explicit Register provider
  // click submits; Close/Cancel remain explicit buttons.
  if (e.key === 'Enter' && e.target.closest('#provider-form') && e.target.matches('input')) {
    e.preventDefault();
    if (e.target.id === 'provider-model-filter') filterProviderModels();
  }
});

document.addEventListener('input', (e) => {
  if (e.target.closest('#provider-form') && !e.target.closest('#provider-model-picker')) {
    delete $('#provider-form').dataset.validated;
    $('#provider-validation-banner').hidden = true;
    if (e.target.name === 'id') updateProviderRegistrationHints();
  }
  if (e.target.id === 'provider-model-filter') filterProviderModels();
});

document.addEventListener('change', (e) => {
  if (e.target.matches('[data-provider-kind]')) applyProviderKindHints();
  if (e.target.closest('#provider-form') && e.target.matches('select')) {
    delete $('#provider-form').dataset.validated;
    $('#provider-validation-banner').hidden = true;
    if (['kind', 'registrationMethod', 'authMode'].includes(e.target.name)) updateProviderRegistrationHints();
  }
  if (e.target.closest('#provider-model-list')) syncProviderModels();
  const bind = e.target.closest('[data-bind-provider]');
  if (bind) {
    const agent = bind.dataset.bindProvider;
    const cell = document.querySelector(`[data-bind-model="${agent}"]`);
    const td = cell && cell.closest('td');
    if (td) td.innerHTML = bindingModelCell({ agent, provider: bind.value, model: '' }, providerStateOrEmpty());
  }
});

document.addEventListener('focusin', (e) => {
  if (!e.target.closest('#provider-form')) return;
  if (e.target.matches('input[type="text"], input[type="password"], input:not([type])')) e.target.select();
});

document.addEventListener('focusout', (e) => {
  if (e.target.matches && e.target.matches('#provider-form [name="endpoint"]')) fillProviderEndpointDefault(e.target);
});



document.addEventListener('click', async (e) => {
  if (e.target.closest('#service-btn') || e.target.closest('[data-restart-hint]')) { e.preventDefault(); return openServiceModal(); }
  if (e.target.closest('[data-close-service]')) {
    const el = $('#service-modal');
    if (el) el.hidden = true;
    return;
  }
  if (e.target.closest('#service-restart')) {
    e.preventDefault();
    return restartService();
  }
  const adminBtn = e.target.closest('[data-admin-action]');
  if (adminBtn) {
    e.preventDefault();
    if (!adminBtn.disabled) runAdminAction(adminBtn.dataset.adminAction);
    return;
  }
  const copySetup = e.target.closest('[data-copy-service-setup]');
  if (copySetup) {
    const pre = $('#service-setup');
    if (!pre) return;
    const ok = await copyText(pre.textContent);
    toast(ok ? 'setup commands copied' : 'copy failed — select the text manually');
  }
});


load(false).then(refreshServiceBadge).catch(() => {});


// Catalog state is server-owned; this view only selects and renders records.
let PROVIDER_SETUP = null;
let PROVIDER_SELECTED = null;
let PROVIDER_LOAD = 0;
// Equirectangular display anchors; curves show configured relationships, not routes.
function renderGeoMap(geo) {
  const valid = (p) => p && p.status === 'known' && Number.isFinite(p.lat) && Number.isFinite(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180;
  const xy = (p) => ({ x: (p.lon + 180) * 2, y: (90 - p.lat) * 2 });
  const points = geo ? [geo.host, ...(geo.endpoints || [])].filter(valid) : [];
  const markers = points.map((p) => {
    const { x, y } = xy(p);
    const title = `${p.label} · ${p.location || p.hostname || 'host'} · ${p.source} · ${p.accuracy} · ${p.stale ? 'stale' : 'fresh'}${p.fetchedAt ? ' · observed ' + new Date(p.fetchedAt).toISOString() : ''}`;
    return `<circle class="${p === geo.host ? 'geo-marker-host' : 'geo-marker-endpoint'}${p.stale ? ' is-stale' : ''}" cx="${x}" cy="${y}" r="${p === geo.host ? 5 : (valid(geo.host) && p.lat === geo.host.lat && p.lon === geo.host.lon ? 8 : 4)}"><title>${esc(title)}</title></circle>`;
  }).join('');
  const arcs = (geo?.arcs || []).map((arc) => {
    const from = points.find((p) => p.id === arc.from), to = points.find((p) => p.id === arc.to);
    if (!from || !to) return '';
    const a = xy(from), b = xy(to);
    // Wrap the shortest display curve at the dateline with translated copies.
    let dx = b.x - a.x;
    if (dx > 360) dx -= 720;
    if (dx < -360) dx += 720;
    const end = a.x + dx;
    const path = Math.abs(dx) + Math.abs(a.y - b.y) < 1
      ? `M ${a.x} ${a.y} c -22 -30 22 -30 0 0`
      : `M ${a.x} ${a.y} Q ${(a.x + end) / 2} ${Math.max(8, (a.y + b.y) / 2 - Math.min(70, Math.abs(dx) / 4))} ${end} ${b.y}`;
    return [0, ...(end < 0 ? [720] : end > 720 ? [-720] : [])].map((offset) => `<path class="geo-arc${arc.stale ? ' is-stale' : ''}" d="${path}" transform="translate(${offset} 0)"><title>${esc(`${from.label} → ${to.label}: configured binding (${(arc.agents || []).join(', ')})`)}</title></path>`).join('');
  }).join('');
  const grid = [60, 120, 180, 240, 300].map((y) => `<path d="M0 ${y}H720"/>`).join('') + [60, 120, 180, 240, 300, 360, 420, 480, 540, 600, 660].map((x) => `<path d="M${x} 0V360"/>`).join('');
  const unknown = geo ? (geo.unknown || []).map((p) => `<li>Unknown location: ${esc(p.label)} (${esc(p.reason || 'no location evidence')})</li>`).join('') : '<li>Unknown location: geography snapshot unavailable</li>';
  const stale = points.filter((p) => p.stale).map((p) => `<li>Stale location: ${esc(p.label)}${p.fetchedAt ? ' · observed ' + esc(new Date(p.fetchedAt).toISOString()) : ''}</li>`).join('');
  return `<figure id="start-geo-map" class="geo-map-wrap"><figcaption>Fleet geography <span>● Host · ○ Endpoint · Dashed = stale</span></figcaption><svg viewBox="0 0 720 360" role="img" aria-labelledby="geo-map-title geo-map-desc"><title id="geo-map-title">Host and provider geography</title><desc id="geo-map-desc">Approximate anchors. Curves represent configured bindings, not traffic, network routes or model execution locations. Unknown locations are listed below.</desc><g class="geo-grid">${grid}<path class="geo-equator" d="M0 180H720M360 0V360"/></g><g class="geo-land"><path d="${WORLD_LAND_PATH}"/></g><g class="geo-borders"><path d="${WORLD_BORDERS_PATH}"/></g><g class="geo-arcs">${arcs}</g><g class="geo-markers">${markers}</g></svg><p class="geo-disclaimer">Approximate locations · configured bindings · no traffic or model-location inference</p><ul class="geo-location-status" aria-live="polite">${unknown}${stale}</ul></figure>`;
}
// Natural Earth 110m land (124 rings) and country borders (308 lines), public domain.
// Pre-projected equirectangular coordinates: x = (lon + 180) * 2, y = (90 - lat) * 2.
const WORLD_LAND_PATH = "M241 340L239.5 342L235.5 341.5L231 342L228.5 341L232 340.5L236 341L237.5 340L239 339.5L241 340Z M41.5 339L37.5 339.5L35 338.5L34 337.5L32.5 337L34 336.5L37.5 337L39.5 337.5L41 338Z M269.5 336L272 337L273 338L273.5 340L270 340.5L267 341L263 341.5L259 342L254.5 342L251.5 341.5L256.5 340L258 339L259.5 338.5L261.5 337L262.5 336L266.5 335.5L269.5 336Z M117.5 327L120 327.5L122.5 327L119.5 328L117 328L115 327.5L117.5 327Z M109 327L112 327.5L108 327.5L105.5 327L107 326.5L109 327Z M162 324L164 324L166.5 324L167.5 325L166 325L163.5 325L161 325L158.5 325L156.5 324.5L159 323.5L162 324Z M223 322L223 323.5L220 324.5L218 325L215 325L216 324L214 324.5L211.5 324.5L210 324L212 322.5L213.5 322.5L216 322.5L216.5 320.5L216.5 319L217.5 318L219.5 318L221 319L222 320L223 322Z M243 308.5L240.5 308.5L239 308.5L237.5 309L236 309.5L234.5 311L236 312.5L234.5 313L232.5 313L230 314.5L228.5 316L230.5 317.5L232 318L233.5 318.5L235 320L236.5 321.5L237 324L238 325L238.5 326.5L237 328L236 329L233.5 329L232.5 330L228.5 331.5L225.5 331.5L223 332L220.5 332.5L219 333.5L215.5 333.5L212 333.5L209 333.5L205.5 333.5L209 334.5L211.5 335L212.5 336L210.5 336.5L207 336L204 337L204 338.5L206.5 339L209.5 340.5L213.5 341L217 341.5L220 342L223.5 342.5L228.5 343L233.5 343.5L237 344L240.5 345L242.5 345.5L243.5 346.5L246 345.5L249.5 345L253 344.5L257 344L260.5 343.5L265.5 343.5L270.5 343.5L274.5 344L278.5 342.5L283.5 342.5L287.5 342L291 342L295.5 341.5L300 341L303 340.5L301.5 340L300.5 338.5L297 338.5L292.5 339L288.5 339L288.5 336.5L292 336L295.5 335.5L298 334.5L300.5 334L302 333.5L305 333L307.5 332.5L309 332.5L312 332.5L315 332L317.5 332L320 331.5L322 331L325 330.5L326.5 329.5L328.5 329L327 327.5L329 326.5L331 326L333.5 325.5L335.5 325L337 324L338 323L339.5 322.5L342 322.5L343 323.5L345 323.5L346.5 322L348.5 322L351.5 323L354 322.5L356.5 322.5L358.5 322.5L359.5 323.5L361.5 322.5L364 322.5L366 322L368.5 321.5L370.5 321L372.5 321L374.5 320.5L377 320.5L379 320L380.5 321L384 321.5L385 320.5L387 320L389.5 320L390.5 321L392 320L394 320L396.5 319.5L398.5 320L401 320L403 320L404 321L407.5 321L409.5 321L412 321L414 321L416 320.5L418.5 320.5L420 320L422 319.5L424 319.5L425.5 319L426.5 317.5L430 317.5L432.5 318.5L434.5 318.5L436 319L437.5 319.5L439.5 319L442 318L444 317L446 317L448 316.5L450 316L451.5 315.5L453 315L455 315.5L456.5 314.5L458 314L460 314L461.5 314L463.5 312.5L465 312L467 312L469 311.5L471 312L472.5 312L474.5 312.5L476.5 314L480 315L483 316L485 316L486.5 315.5L488 315L490 315L492 315.5L494 315.5L496 316L498 316L499.5 318L499 319.5L497 320L495.5 320.5L498 321.5L497 323L497.5 324.5L499.5 324.5L502 324L504 322.5L506 321.5L507.5 319.5L509 319.5L511.5 319.5L513.5 319L515.5 319L516.5 318L518 316.5L520 316L522 316L523 315L525.5 314.5L527.5 314.5L529.5 314.5L531.5 314L533.5 314.5L535 314L536 312.5L537.5 314L539.5 314.5L541.5 314.5L543 314L545 314.5L547 314.5L548.5 314L550 314.5L551.5 315L553.5 314.5L555.5 314.5L557.5 314L559.5 314.5L561 314L562 313L565.5 311L567 311.5L568.5 312L570 312.5L572.5 314L574.5 314L576 314L578.5 313.5L580.5 313.5L582 313L583.5 312.5L585.5 312L587 312L589 312L590 313L593.5 313.5L595 314L597 314.5L599.5 314.5L601.5 314.5L603.5 314L604.5 313L606.5 313L608 313L610.5 313.5L612 313L614 313L616 313.5L617.5 313.5L619.5 313L621.5 313L623.5 313L626 313L627.5 312.5L629.5 312.5L630 310.5L631.5 311L632.5 313L635 314L637 314L640 314L641.5 313.5L644 313.5L646 313.5L648.5 313.5L651 314L652.5 314.5L653.5 316L655.5 316.5L657.5 317L660.5 317L663 317.5L665 317.5L667.5 318L668.5 317L670.5 317.5L672 318.5L673.5 319L676 319L678.5 319L679.5 320L681.5 320.5L683 321L685.5 321.5L687.5 321.5L690 321.5L692 321.5L694.5 321.5L697 322L699 322.5L701 323L702.5 323.5L701 325L700 326L698.5 327.5L696 327.5L695 328.5L692 329L690 330.5L688.5 331L687 332.5L687 334L688 335L689.5 336.5L693 336.5L694 337.5L690.5 338L687.5 338L683.5 338.5L682 339.5L680.5 341L679.5 342L682 342.5L683.5 343.5L685 344L687.5 345L690 345.5L693 346L698 346.5L699 347.5L704.5 348L706.5 349L712 348.5L716.5 349L720 349.5L720 360L0 360L0 349.5L2 348.5L5.5 349L7 348.5L8.5 348L11 349L14 348L20 348L22 348L26 349L31.5 349.5L36 350.5L44 350.5L49.5 350L58 350.5L63 351L68 350.5L74 350L66.5 349L60 348.5L58 348L53 347.5L54 345.5L54.5 344L51 343.5L49.5 343L46.5 342L51 342.5L56 342L58.5 342.5L62.5 342L65.5 341.5L67 340.5L64 339.5L61 338.5L57 338.5L53 338.5L49.5 338L48 337.5L45.5 337L44 336L43.5 334L46 334.5L49.5 334.5L52.5 334L54 335L57.5 335L60 334.5L62.5 334L65 333L68 333L67 331.5L70 330.5L71.5 331L74.5 330.5L76.5 330L79.5 330L82.5 330L85 329.5L87 329L89.5 328.5L91 328.5L92.5 329L95.5 328.5L98 329L101 329L103.5 328.5L106 329L109 329L112 329L115 329L118 329L120.5 329L122.5 328.5L125 328L127.5 328.5L130 328L132 327.5L133.5 328L135.5 329.5L137.5 329L140 329.5L142.5 330L145 330.5L147.5 330.5L150 330L153.5 330L156 330.5L158.5 330.5L160 329.5L158.5 329L155 328L153.5 326.5L152.5 325L154 325.5L157 325.5L159.5 325.5L161.5 326L164 326.5L167.5 327L170 327L172.5 326.5L175 326.5L177 327L180 326.5L181.5 325L183 326L185.5 326.5L188 326L189.5 327L192 327L194.5 327.5L197 327.5L198.5 327L201.5 327L204 327L206 327.5L207.5 328L210 327.5L212.5 327.5L214.5 327L217 326.5L219.5 326.5L222 326L224 325.5L225.5 325L225.5 323.5L224 321.5L223 320L223 318.5L225 317L225 315.5L225.5 314L226.5 313L228 312.5L229.5 312L231 311L232.5 310L234 309.5L236 309L238.5 308L240 308L241.5 307.5L243 307L244.5 306.5L243 308.5Z M224.5 287.5L227 289L230 289.5L229 290.5L227 290.5L225.5 290.5L223.5 291L221.5 291L220 290.5L218 290L215.5 289L213.5 288L210.5 285.5L212.5 286L215 287.5L218 288L219 287L221.5 285L223.5 286L224.5 287.5Z M243 282L244.5 283L241 284.5L238.5 284.5L237.5 283.5L240 282.5L241.5 283L243 282Z M500.5 279.5L497.5 279.5L497.5 277.5L499 278L501 278L500.5 279.5Z M651 261.5L652.5 262.5L654 262L655.5 261.5L656.5 264L656 266.5L653.5 267.5L652 267L651 265.5L650.5 264L649.5 262.5L651 261.5Z M706 262L708 262L708.5 263.5L706.5 266L706 267.5L704.5 267.5L703 268.5L702.5 270L701 272L699.5 272.5L698.5 273.5L697 273L695.5 272.5L693.5 272.5L694 270L696.5 268L698 268L699.5 267L701 266L702.5 265L703 263.5L704 262L705.5 261Z M709 252.5L710.5 254.5L710.5 253L712 255L713.5 256L715 256L716 255L716.5 257L716 258.5L714.5 258.5L714 260L713 261L712 262.5L710.5 263.5L709.5 262.5L710.5 261L707.5 259L709 257.5L709.5 256L708.5 253.5L707.5 252L706 250.5L705.5 249L707 250L708.5 250.5L709 252.5Z M694 224.5L692.5 224.5L691 223.5L689.5 222.5L688.5 221L690 221L691.5 222L693 223.5L694 224.5Z M716.5 214.5L717.5 215.5L716 216.5L714.5 215.5L716.5 215Z M718.5 213.5L717 213.5L719 213L720 212L718.5 213.5Z M695.5 213L694.5 212L695.5 213Z M694 210L694.5 211.5L693.5 209.5Z M460 207L460.5 209.5L461 211.5L459.5 211L459.5 213L459 216L458 218L457 221L456 225L455 227.5L454 230L452.5 230.5L451 231L449.5 230.5L448 230L447.5 227L446.5 225.5L446.5 224L447 222.5L448 221.5L448.5 220L448.5 218L448 216.5L448 215L448.5 213.5L450 212.5L451.5 211.5L454 210.5L455.5 209L455.5 207.5L457.5 206L458.5 204L459.5 206Z M647 207.5L648 209L650 209L650.5 211L651 212.5L652 214L652.5 215.5L653 218L655 219L656.5 220L657.5 221L658.5 222.5L659.5 224.5L661 225L662 227L663 228L664 229L665.5 230.5L666.5 232L666.5 233.5L667 236L667 238L666 240.5L666 242L666 243.5L665 245L663.5 246L662.5 247.5L661.5 250.5L660.5 251.5L660 253L660 255L656.5 255.5L655 256.5L652.5 258L651 257L650 256L647 257.5L645.5 257L643 256.5L641.5 256L640 255L639.5 253.5L638 251.5L636 251L636.5 249L635.5 250L633.5 250.5L634.5 249.5L636 247.5L635.5 246L634 247.5L632.5 248L632 250L630.5 249L629 246.5L628 245.5L626 244L624.5 244L622.5 243L619 243L616.5 244L614 244.5L612.5 244.5L610 245.5L608.5 246L607.5 248L605.5 248L602.5 247.5L601 248L598.5 249L597 249.5L594.5 250L591 249L590 247L591.5 246.5L591.5 244.5L591.5 243L590.5 241L590 239L589.5 237.5L588.5 236L588 234.5L587 233L587 231L588 232L587.5 230L587 227.5L587.5 226L588.5 223.5L588.5 225L589.5 223.5L591 223L592 222L593.5 221.5L595 221.5L596.5 220.5L598 220L599.5 220L601.5 219.5L603 218.5L604.5 216.5L604.5 214.5L606 213L607 214.5L607 213L608.5 212.5L609 211L610 210L611.5 209L612.5 208L614 207.5L615.5 208.5L616.5 209.5L618 210L619 209L620 207L621 205L622.5 204.5L625 204L623.5 202.5L626 203L629 204L630.5 204.5L632 204L634 204.5L633.5 206L632 206.5L631.5 208.5L631 210L632.5 211L634 211.5L635 212.5L636.5 213.5L638 214L640.5 215.5L642 214.5L642.5 213L643 211.5L643.5 210L643.5 208.5L643.5 206L644 204L644 202.5L645 201.5L645.5 203.5L646.5 204.5L647 207Z M684 201L682.5 200.5L684 201Z M601.5 200.5L598 199L600 198.5L601 199.5Z M681.5 199.5L679.5 199.5L681.5 199Z M683.5 199L681.5 198L681 196.5L682.5 198L683.5 199Z M609 200.5L607 200.5L608 198.5L610 198L612 197L613.5 197L612 198L610 199L609 200.5Z M596 196L598 196.5L596 198L594.5 198L595.5 197Z M606 196L605.5 197.5L602.5 198L600 197.5L601.5 196.5L604 197L606 196Z M680 196.5L678.5 196L677 195.5L679.5 196Z M675 194.5L673 193.5L674.5 194Z M577 193.5L581 194L585 194L586 195L589 195.5L591.5 196.5L589 197.5L587 196.5L585 197L583 196.5L581 196L579 195.5L577.5 195.5L573 194.5L570.5 193.5L572 192L574.5 192L576 192.5L577 193.5Z M629.5 192.5L628.5 194L628 192.5L629 191L629.5 192.5Z M672 193.5L670.5 193L669.5 192L669 190.5L671 192.5L672 193.5Z M664 191L662.5 191.5L660.5 192.5L658 192L656.5 191.5L658.5 191L660 190L661.5 191L663.5 189.5L664.5 188.5L664 191Z M614.5 187L612.5 187L614 186.5Z M621 186L621.5 187.5L620 187L618.5 186.5L617 187L616.5 185.5L618.5 185.5L621 186Z M666.5 189L665 187.5L663 186L661.5 185.5L663 185.5L664.5 186.5L665.5 187.5L666.5 189Z M628.5 182.5L629 185.5L631 186.5L632.5 184.5L635 183.5L636.5 183.5L638.5 184L640 185L642 185L645.5 186.5L649 187.5L650.5 188.5L651.5 190L655.5 192L654 193.5L654.5 195L656 196L657.5 198L658.5 199L660 199.5L661.5 200.5L660 201.5L658 200.5L656 200.5L654.5 199L653 198L652 196L649.5 195.5L648 196L646.5 196.5L647 198L645.5 198.5L644 198.5L642 198L640.5 196.5L638.5 196L635 197L636 195L637.5 194.5L637 192.5L636 191L632 189L630.5 189L627.5 187L626.5 188L625.5 186.5L624 185.5L626 185L627.5 185L624.5 184.5L623.5 183L622 183L621 182L623.5 181.5L625 180.5L628 181.5Z M610.5 177L609 179L607.5 179.5L605.5 179L602 179L600.5 179.5L600 181L602 183L603 182L606.5 181L605.5 182L603 184L605 186.5L606.5 189.5L605.5 191.5L604.5 190.5L605.5 189L603.5 189.5L602 187L602 185.5L600.5 186L601 188L601 191L599.5 191.5L599.5 189L599 187L597.5 185.5L598.5 184.5L598.5 182.5L599.5 179.5L602 177.5L603.5 178L606 178L608 178L610 176.5Z M617.5 177.5L617.5 179.5L616 179.5L617 181.5L615.5 180.5L615 178L615 176.5L616 175.5L617 177Z M571.5 191.5L569.5 191.5L567.5 190L565 188.5L564.5 187L563 185.5L562 184L560.5 181.5L558.5 179.5L558 178L557 176.5L555.5 175L554.5 173.5L553 172.5L551 170L552 169L555 169.5L556.5 171.5L558.5 173L561.5 176L563.5 176L565 177L566 179L567.5 180L567 181.5L568.5 182L569 183.5L570 184.5L572 186L571.5 188.5L571.5 191.5Z M596 176.5L598 178L595.5 178.5L595 180L595 181.5L593 183L593 185L592.5 188L589.5 188L587.5 187L586.5 186L584 187L582 186L580.5 186L580 183L578 181L578 179L578 177.5L579.5 176L581 176.5L582.5 176.5L582.5 174.5L586 174L587.5 172L588.5 171L591 169L592.5 167.5L593.5 166L595.5 167L596.5 168.5L598.5 169L597 170L596 171.5L594.5 173.5L596 175.5Z M613 163L613 164.5L612.5 167.5L611.5 165.5L610.5 166.5L611.5 168L608.5 167.5L608 166L607 164.5L605.5 165L604 166L604.5 164L606 163.5L607 162.5L609 163L611 162L611 160.5L612.5 161.5L613 163Z M522.5 167.5L520.5 168L519.5 166.5L519.5 163.5L520.5 160.5L521.5 161.5L522.5 163L523.5 165L523.5 167Z M238 160L236.5 160L236.5 158.5L238 158L238 160Z M608 159.5L606.5 161.5L605 160.5L606 158L606.5 159.5L608 157.5L608 159.5Z M597 161.5L594.5 163.5L595.5 162L597 160.5L598 159L599 157.5L599.5 159L598 160L597 161.5Z M604 156L605 157L605.5 158.5L604 159L604 157Z M611 155.5L611.5 158L610 157.5L610.5 159.5L609.5 158.5L608.5 157L610 157L608.5 155L610.5 155Z M603 154L602.5 155.5L601.5 154.5L600.5 153L602.5 153Z M602.5 143L604 143.5L605 146L604.5 147.5L603 150L603.5 151.5L605.5 151.5L608 152.5L608.5 154L606.5 154L604 152.5L602.5 152.5L601.5 151.5L600 150L600 147.5L601 145L601.5 143Z M229 143.5L227 144L225.5 144L227.5 143L229 143.5Z M206 144.5L204.5 144.5L203.5 143.5L205 143L207.5 143.5L206 144.5Z M215 140.5L216.5 140.5L218.5 140L219.5 141L221.5 141.5L223.5 143L221.5 143L220 143L218.5 143L217 145L215.5 143.5L213 143.5L211 143.5L213 143L214.5 143L214.5 141L213 140.5L215 140.5Z M580.5 142.5L579 143.5L577.5 143L577.5 141.5L580.5 140L582 140.5L581 141.5Z M49 142L48 140.5L49.5 140L50.5 141L49 142Z M48 138.5L46.5 138.5L48 138.5Z M200.5 134.5L203.5 135L205.5 136.5L207 137.5L209 138L211.5 139.5L210 140L208.5 140.5L204.5 140.5L206 139L203.5 138.5L202.5 137L199.5 136.5L196.5 135.5L194.5 134.5L193 135.5L191 136.5L191.5 135L193.5 134L195 134L197 134L199 134L200.5 134.5Z M205 132.5L204 131.5L203.5 129.5L205 131.5Z M602.5 134.5L601.5 136L600.5 134.5L600 133L601.5 131L603 129.5L603.5 131L602.5 134.5Z M204.5 127L202 127L204.5 126.5Z M206 127L204.5 126L206 127Z M629.5 111.5L628.5 113.5L626.5 113.5L624.5 114L626 112L628 111.5L629.5 111.5Z M429 108.5L428 109.5L426 111L424.5 110L426 109L427.5 109.5L429 108.5Z M407.5 108.5L408.5 109.5L410 109L411.5 109.5L409.5 110L407 109.5Z M391 103.5L390.5 105L390 107L388.5 106L385 105L385 103.5L387.5 104L389.5 103.5L391 103.5Z M378.5 97.5L379.5 99L379.5 101.5L377.5 102L377 99L378.5 97.5Z M642 105.5L641 107.5L640.5 109.5L638 110.5L634.5 111L631.5 113L630 112.5L630 111L626.5 111L624.5 112L622 112L624 113.5L622.5 117L621.5 118L620.5 117L621 115.5L619.5 115L619 113.5L620.5 113L622 111.5L624 110.5L625 109L629 108.5L631.5 109L633.5 105.5L635 106.5L637.5 104.5L639 103.5L640 101L640 99L640.5 97.5L642.5 97L644 100L644 101.5L642 103.5L642 105.5Z M379 95.5L378.5 97L377 95.5L379 94L379 95.5Z M648 91.5L650.5 91L651 93.5L648 94L646.5 96L643 94.5L642 97L640 97L639.5 95L640.5 93.5L643 93L643.5 90.5L644 89L646.5 91L648 91.5Z M232.5 87L234 87L236 87L235 88L231.5 87Z M236.5 82L233 81L231 80.5L234.5 80.5L236.5 81.5Z M113 83L108.5 82.5L106.5 81L104 80L103 79L105.5 79L108.5 79.5L110 81L112 82L113 83Z M247.5 78.5L246.5 80.5L247.5 79.5L249 80L250 81.5L253 81.5L252.5 83L254 82.5L254.5 85L254 86.5L251.5 86.5L252 84.5L249 86L247.5 84.5L245.5 85L241.5 85L242.5 83.5L243 81.5L245.5 78.5L246.5 77.5L248.5 76.5L247.5 78.5Z M94.5 72L96.5 72L96 74L97.5 75.5L95.5 74.5L94 73L93.5 71.5Z M647.5 78.5L649.5 82L646.5 81.5L645 84.5L647 86.5L645.5 86.5L644 88L644 86.5L644 84.5L644 82.5L644.5 81L644.5 78L643 76L643.5 73.5L645 72.5L646.5 74.5L646.5 76.5L647.5 78.5Z M346.5 75.5L343 76.5L340 76.5L341.5 74.5L340.5 72L343.5 70.5L345 69.5L346.5 69.5L348.5 71L347.5 72.5L346.5 75.5Z M385.5 69L384 70.5L382 69.5L384.5 68L385.5 69Z M54 66L52 66.5L50.5 65L52.5 64.5L55 64L54 66Z M354 62.5L352 65L354 64.5L356 64.5L355.5 66.5L354 68L356 68L358 71L360.5 73.5L363.5 74.5L363 76L363 77.5L361 78.5L358.5 78.5L355 79L353 79.5L351 79.5L349.5 80L351.5 77.5L353 77L350 77L351.5 75.5L350.5 74.5L351 73L354 73L352.5 71L350.5 70.5L350.5 69L349 69.5L348.5 67.5L347.5 66.5L348.5 64.5L350 62.5L351.5 63L354 62.5Z M29 60L27.5 60.5L25 59.5L27 59L28.5 59.5Z M201.5 55.5L200.5 56.5L200 55L201.5 55.5Z M196 54.5L194 55.5L192.5 55.5L193.5 54L196 54Z M16.5 52.5L18 53L20.5 53L22.5 53.5L21 54L19.5 53.5L17 53.5Z M189.5 48.5L191 49.5L194.5 50.5L196.5 51L198.5 52L200 52.5L198 53L195 52.5L192 53L189 54L188.5 52.5L185.5 53L187.5 52L187.5 50.5L188 48.5L189.5 48.5Z M331 47L330.5 48.5L333 49.5L330 51.5L324.5 52.5L322.5 53L320 52.5L314.5 52L316.5 51L312 50L315.5 50L311.5 49L312.5 47.5L315.5 47L319 48.5L322 47.5L324.5 48L327.5 47L331 47Z M208.5 45.5L206 46L206.5 43.5L208 43.5L210 44L208.5 45.5Z M10 47L11.5 47.5L11 46L16.5 46L20 48L18 49L15 49L15 51L12 51.5L10.5 50.5L8 50L5.5 49L3.5 49L2 48.5L0 48.5L0 50L0 42L5 43.5L10 45.5L10 47Z M168.5 42L165 42L163 42L160.5 41L162 40.5L163.5 39.5L165.5 40.5L167 40.5L168.5 42Z M720 38.5L718 38.5L720 37L720 38.5Z M2.5 38L0 38.5L0 37L2 37L5 37.5L2.5 38Z M179 41L179 43L181.5 41.5L184 43L183.5 44.5L185.5 45.5L187.5 44L189 42.5L189 40L192 40.5L195 40.5L197.5 41.5L196 43.5L197.5 45L193.5 47L190.5 47.5L188.5 47L186 49.5L183 52L180 52L178.5 53L176 54.5L173.5 56L171.5 58L170.5 60L170.5 62L173.5 62.5L174.5 64.5L175.5 66L178 65.5L182 66.5L184 67L185.5 68L188 68.5L190 69.5L193.5 69.5L195.5 69.5L195 71.5L196 73.5L197 75.5L200 77.5L201.5 77L203 75L202 71.5L200.5 70.5L203.5 69.5L206 68.5L207 67L207 65.5L205.5 64L203 62.5L205.5 60.5L204.5 58.5L204 55.5L208.5 55.5L210.5 55.5L212.5 55L214 56L216.5 57L221 58L221 59.5L221.5 62L223.5 62.5L224.5 63.5L227.5 62.5L229.5 60.5L231 59.5L232.5 61L235 63.5L237 66L236.5 67.5L239 68.5L241 69.5L244 70L245.5 70.5L246 72.5L247.5 72.5L248.5 73.5L248.5 75.5L247 76.5L245.5 77L242.5 78L240 79.5L236.5 80L232.5 79.5L229.5 79.5L227 79.5L225.5 81L223 82L220 84.5L218 86.5L219.5 86L222.5 83.5L227 81.5L230 81.5L231.5 82.5L230 84L230.5 86L231 87.5L233.5 88.5L237 88L239 86L239 87.5L240.5 88L238 89.5L233.5 90.5L231.5 91.5L229.5 93L228 93L227.5 91L231 89.5L228 89.5L225.5 89.5L224 91.5L222 92L220 92.5L218.5 94L218.5 95.5L220 96.5L218.5 97L216.5 97.5L214 97.5L212.5 98L215.5 98L213.5 98.5L212 98.5L211.5 100.5L210 102L209 101L210 102.5L209 104L208 105.5L208.5 104L207.5 101.5L207.5 104L206 103.5L207.5 104L207.5 106L208.5 107L208.5 109L207.5 110.5L205 111L204 112L202 113L199.5 115L198.5 116L197.5 117L197 118.5L197.5 120L198 121.5L199 123L200 126L200 127.5L199 129.5L197.5 129.5L196.5 128.5L195.5 126.5L194.5 125L194.5 123L192.5 120L190 120.5L188.5 119.5L187 119L185 119.5L183 119L181.5 119.5L181 121L179.5 122L178 121.5L176.5 120.5L175 121L173.5 120.5L170.5 121L169 122.5L167 123.5L165.5 124.5L165 126.5L165.5 128.5L165 130L164.5 131.5L164.5 134L164.5 136L165.5 138.5L167 140L167.5 141.5L170.5 143L173 143L174.5 143L176 142.5L178.5 141.5L179 138.5L181 137.5L183 137L184.5 137L186 137L186.5 138.5L185 139.5L185 141L184.5 143.5L183.5 144.5L183.5 146L183 147.5L184 148.5L185.5 148.5L187 148.5L188.5 148L190 148L191.5 148.5L193 149.5L193.5 151.5L193 153L193 154.5L192.5 156L192.5 157.5L193 159L194 160L195 161L196.5 162L198 162.5L200 161.5L202 161L204 161.5L205.5 162.5L208 161.5L209 159L210 158L211.5 158L213 157.5L214.5 156.5L216.5 155L217.5 156L216 157L217 158L216 160.5L216.5 162L218 160.5L217 158L219.5 157L220 155.5L221 157L223.5 158L225.5 159L227.5 158.5L228.5 159.5L230 160L231.5 159L234 158.5L236 158.5L234.5 159L237 160.5L238.5 161L238.5 163L240.5 163.5L242 164L243 165.5L244 166.5L245 167.5L248 168.5L250 168L252 168.5L254 169L256.5 171L258 172.5L259 176L260 178L258.5 179.5L263 180.5L263 182.5L264.5 181L267 182L270 183L271 184.5L273 185L277 186L280 185.5L283 187.5L285.5 189.5L287 190L289 190.5L290 193.5L289.5 198L288.5 199.5L286 202L284.5 204.5L283 206L282 207.5L282 211.5L281.5 214.5L281 216.5L280.5 219L278.5 222L278 224L276.5 224.5L276 226L274 226L270.5 226.5L269.5 227.5L267 228L264.5 230L263 232L263 234.5L262.5 236.5L261 238.5L258.5 242L257 243.5L255.5 244.5L254.5 246.5L253.5 247.5L252.5 249L250 250L248.5 249.5L245.5 249L243 248L245.5 250.5L245.5 252L246.5 253L244.5 256.5L241.5 257.5L237.5 258L235.5 257.5L235.5 259L235.5 260.5L234.5 262L232.5 262.5L230.5 261.5L230 264L231.5 264.5L233 265L231 265.5L229.5 267L229.5 269L227 270L225.5 271L225 272.5L227 274L228.5 274.5L228 276.5L225.5 277.5L224.5 279.5L222.5 280.5L221.5 281.5L222.5 283.5L223.5 284.5L221 284.5L218.5 286L218 287.5L215 287L212.5 285.5L210 284.5L210 282L209 281L209 277.5L209.5 275.5L211.5 274L208.5 273.5L210.5 271.5L211.5 268L213.5 269L214.5 265L213 264L212.5 266.5L212 263.5L212.5 260L213.5 258.5L213 256.5L213 254.5L215 251L216.5 248L217 245L216.5 242L217.5 240L217 237.5L218 235.5L218.5 231.5L219 227.5L220 223L219.5 219.5L219.5 216.5L217 215.5L213 212.5L209.5 210.5L208 209.5L207 207.5L206 204.5L204 201L202 197L201 196L200.5 194.5L199 193L197.5 192.5L197 189.5L198 188L199.5 187L200.5 185.5L198 184.5L198 182L199 180.5L200 179.5L201 178L202.5 177L202.5 175.5L204 174.5L205 173.5L205 172L205.5 170.5L205 169L205 166.5L204 165.5L203 164L203 162.5L201 162L199.5 163.5L200 165L198 165.5L197 164.5L195.5 163.5L194 163.5L192.5 162.5L191.5 161L190.5 160L188.5 160L188.5 158.5L188 157L186.5 155.5L184.5 154L183 153.5L181.5 153L180 152.5L177.5 152L175.5 151L173.5 149L172 148L170.5 147.5L168 148.5L165.5 148L164 148L162 147L160.5 146.5L158.5 145.5L156.5 144.5L155 144L153 143.5L152 142.5L150 141.5L149 140L149 138.5L149.5 137L148.5 135.5L146 132.5L144 131L143 129.5L141.5 129L141.5 127L139 125.5L137.5 124L136.5 123L135.5 122L134.5 120L133.5 118.5L132.5 117L130.5 116.5L130.5 118L130.5 119.5L131.5 120.5L133 122L134 123L134.5 124.5L135.5 125.5L137 126.5L137.5 128.5L138.5 130.5L139.5 131.5L140.5 132.5L140.5 134.5L139.5 133L138 132L136.5 131L135.5 129L134.5 127.5L133 126.5L131 125.5L130 124.5L131.5 124L130 121.5L128 119.5L126.5 116.5L125.5 115L124 113L123 112L121 111.5L119.5 111L118.5 109.5L116.5 107.5L115 105L114 104L112.5 102L112.5 100.5L111 99.5L111.5 97.5L111.5 96L111 94.5L111.5 92.5L112 89L112 86.5L111 84.5L111 83L114 84L115 86L115 83.5L114.5 82L110 80L109 79L105 78.5L104 76.5L101.5 74.5L101.5 73L99 71.5L98 69.5L96 69L95.5 67.5L93 65.5L92 64L90 63.5L86.5 63.5L84.5 63L80.5 61L78.5 60.5L75 60L72 60L68 59L66 58L63.5 58.5L64 60L60.5 60.5L59 61.5L56.5 61.5L57 58.5L59.5 58L56 58.5L55 60L52 61.5L53.5 62.5L51.5 63.5L49.5 64.5L47.5 65L44 67L43 68L41 69L39.5 68.5L37.5 69.5L35.5 70L34 70.5L30.5 71L32.5 70L34.5 69.5L36.5 68L39 68L40 67L42.5 66L44.5 65L45 63.5L46 62L43.5 63L42 63L40.5 62L37.5 62.5L36 62.5L36.5 60.5L35 60L32.5 60.5L30.5 59.5L29.5 58L28 57L30 54.5L31 53.5L32.5 53.5L34 54L35.5 53L37 53L38.5 52.5L37 51L38.5 50.5L37 50.5L35 51L33 51L30 51L27 50.5L24 48.5L26.5 48L31 47L32.5 47L36.5 48L35 46.5L32.5 46L31 45L29 44L26.5 43.5L27.5 42L31 42L33.5 41.5L36 39.5L38 39L42 38L44 38.5L47 37.5L50 37.5L51.5 38.5L55.5 38.5L58.5 39L60.5 39L65 39.5L68.5 40L70 40L73 39.5L76 40.5L78 40.5L82 41L85 42L87 42L88.5 41.5L91 40.5L94 41L97 40L100.5 39.5L102 40.5L103.5 40L105 39L108.5 41L111 39.5L111.5 41L114 41L117 40.5L120 41L125 42L127.5 42.5L129.5 42L132 43L129.5 44L133 44.5L138.5 44.5L140 44L142 45L144.5 44L142.5 43.5L143.5 42.5L146 42.5L147.5 42.5L149.5 43L151.5 44L153.5 44L157 44.5L160 44.5L163 44.5L163 43L164.5 43L168 43.5L167.5 45.5L169 44L170.5 44L171.5 42L169.5 40.5L167 40L167 37.5L169.5 36L172 36.5L174 37.5L177 39.5L175 40.5L179 41Z M131.5 34L135 34L138 35L140 34L142 34.5L143.5 36.5L143 34L145 33.5L147 34L149 34.5L150.5 36.5L151 38L154.5 39L158 40L154.5 41L156 42L151.5 42L148 41.5L146 42L142 42.5L136 43L133.5 43L132.5 42L129.5 41.5L128 41.5L125.5 40L129.5 39.5L132.5 39.5L135 39.5L131.5 39L127 39L124 39L123 38L128 37.5L124.5 37.5L121 37L123 35.5L124.5 34.5L129.5 33.5L131.5 34Z M151 33L149 34.5L146 33L149.5 32.5L151 33Z M207.5 34L205.5 34.5L203 34L201 34.5L198 33.5L199.5 32.5L204 32.5L207.5 34Z M187 33.5L188.5 35L190.5 33.5L195.5 32.5L199 34.5L198.5 36L202.5 35.5L204.5 34.5L209 35.5L211.5 36.5L215.5 37L217.5 38L222.5 39L224 40L226 41.5L222.5 42.5L227 44L230.5 44.5L233 46L236.5 46.5L235.5 47.5L232 50L229.5 49L226.5 47L224 47.5L226 50L228.5 50.5L230.5 53L230 54.5L227.5 54L222.5 52.5L225.5 54L227.5 55.5L222 55.5L218 54L215.5 53L213 51.5L210.5 50.5L204.5 51.5L203 51L204 49.5L208 49.5L212 49L212 47.5L214.5 45.5L213.5 44L210.5 43L206.5 42L205.5 40.5L203.5 40.5L202 39.5L201 40.5L197.5 40.5L190 40L186 39.5L182.5 39L181 38.5L183 37.5L180 37.5L179.5 35.5L181 33.5L183 33L188.5 32.5L187 33.5Z M159.5 32.5L161.5 32.5L165 32.5L164 34L167 35L166.5 36.5L163.5 37.5L161.5 37.5L160 36.5L155 35L159 34.5L157 33.5L159.5 32.5Z M647 33.5L644 33.5L640 33.5L641.5 32.5L644 32.5L647 33Z M173.5 34.5L171.5 36L169 36L168 34L169 32.5L171 31.5L175 32L179 32.5L176 34L173.5 34.5Z M119 37L114 38L108 36.5L109 35.5L110.5 34L112 32.5L110 31.5L117 31L120 31.5L125 31.5L127 32L129 33L126.5 33.5L121.5 35L119 36.5Z M661.5 30L659 30.5L656 30.5L652 29.5L656.5 29.5L661.5 30Z M173 30L171.5 31L169 30.5L166.5 30L167.5 29L170.5 28.5L172 29.5Z M650 29L648.5 30.5L641 30.5L638 31L634 29.5L635 28L637.5 27.5L643 28L650 29Z M163 26.5L164.5 27.5L163.5 30L160.5 30L158 30L158.5 28.5L155 29L155 27.5L157 27.5L160 26.5L163 27Z M143.5 27.5L144.5 28.5L146 28L148 28L147.5 30L140.5 30.5L135.5 31L132.5 31L136.5 29.5L127.5 30L124.5 29.5L127.5 27.5L129 27L135 27.5L138.5 29L142 29L139 27L141 26.5L143 26.5Z M475 38.5L467.5 38.5L463 37L465 35.5L469 32.5L467 32.5L472 30.5L475.5 29L482.5 27.5L489 27L492.5 26.5L496.5 26L497.5 27L489.5 28.5L483 29.5L477 31.5L474 33.5L471 35.5L471 37L475 38.5Z M170.5 26L173 26.5L177 26.5L178.5 27L180.5 28.5L184.5 29L187 29L190.5 28.5L194.5 28.5L197.5 28.5L200 29.5L199 30.5L196 31L193.5 31L188 31L183.5 31L180.5 31L175 30.5L174.5 29L172 27.5L168 27L166 26.5L170.5 26Z M127.5 24.5L127.5 26L126 27L124 27L120 28L117 28L114.5 28L117.5 26.5L122 25L125 25L127.5 24.5Z M574 26L576.5 26.5L582 26.5L586.5 27.5L588.5 28.5L585.5 30L580.5 31L579 31.5L581.5 32L584 32.5L586 32L587 33.5L591 32.5L597.5 33L606.5 34L606.5 32.5L611 33L614 33L617 34L618 35L617 36L619.5 37.5L622.5 38.5L624.5 36.5L627.5 37L631 36.5L635 37.5L636.5 36.5L639.5 37L638.5 35L641 34.5L659 35.5L660.5 37L666 38.5L674 38L678 38.5L679.5 39L679.5 40.5L682 41L684.5 40.5L688 40.5L692 41L695.5 41L699 42.5L701.5 42L700 40.5L707.5 40.5L711.5 40L717 41L720 42L720 50L717.5 51L715 51L716.5 52L718 53.5L719 55L714.5 55L709 56.5L707.5 56.5L704.5 58L701.5 59.5L698 59L692.5 60.5L691.5 59.5L690 60.5L687 60.5L684 63.5L686.5 65L686 67.5L684.5 68L683.5 69.5L680.5 71.5L680 73.5L677 74L676.5 76L673.5 78L673 76.5L672 73.5L671 69L672 66.5L673.5 65.5L676.5 64L680.5 61.5L683.5 59.5L687.5 57.5L689 55L686.5 55L685.5 56.5L680 59L678.5 56.5L673.5 57L668.5 60.5L670 61.5L665.5 62L662.5 62.5L662.5 61L659.5 60.5L657 61.5L651 61.5L644.5 62L638 66L630.5 70.5L633.5 71L634.5 72L636.5 72.5L637.5 71.5L640 71.5L642.5 74L643 75.5L641 77.5L641 80L640 83L637 86L636.5 87.5L633.5 89.5L631 92L629.5 93L627 94.5L624.5 93.5L622 95L620 96L619.5 98L618 99L616 100L615 101.5L616.5 103L618.5 105L619 106.5L619 108.5L618 110L616.5 110L615 111L613 111L613 108.5L612 106.5L613.5 106L612.5 104.5L611 104.5L609.5 104L610.5 102.5L611 101L609.5 100.5L605.5 100.5L604.5 101.5L602 102L603 100.5L604.5 99L603.5 98L601.5 99L599.5 100L598 101.5L596 101.5L595 102.5L596 104L598 104L599.5 105.5L601.5 104.5L603.5 105L605 106L602 106.5L601.5 108L599.5 109L598.5 110L600.5 111.5L601 113L602.5 115L604 116.5L604 118L602.5 118.5L604 120.5L604 122L603.5 123.5L601 126L599 128.5L597.5 131L594.5 133L592 134.5L589.5 134.5L588.5 135.5L586.5 136L583.5 137L581.5 137L581 139.5L579.5 138L577 136.5L573.5 138.5L572 140.5L571.5 142L573 144L574.5 146.5L576.5 148L578 149.5L578.5 153L578.5 156.5L576.5 158L574.5 159.5L573 161L570.5 163L569.5 161.5L570 160L568.5 159L567 158.5L566 157.5L565 155.5L563.5 154.5L561.5 154.5L562 153L560 153L560 155.5L559 158.5L558.5 160L558.5 161.5L560.5 163.5L561 165L562 166.5L564.5 167.5L566 169L567 170.5L566.5 172.5L567 174.5L568.5 176.5L567 177.5L565 176L563 174.5L561.5 172L561 170.5L560.5 168L559.5 166.5L558 164L557 163L556.5 164.5L556.5 162L557 160L557 158.5L557.5 157L557 154L556 152.5L555.5 150.5L555 148L554.5 146L553 147L550.5 148.5L548.5 148L549 145.5L548.5 143.5L547 141.5L546 140.5L544.5 138.5L544 136.5L543 134.5L541 134.5L540.5 136.5L539 136L536.5 136.5L534 137L534 138.5L533 139.5L530 141L528 143.5L526.5 144.5L524.5 146L523.5 147.5L521.5 148L520 149.5L520.5 152.5L520.5 154L519.5 156L519.5 159.5L518 161L516.5 162L516 163.5L513 162L512.5 159.5L511.5 157.5L509.5 154.5L509 152L507 148L506 144L505.5 141.5L505.5 139L505.5 137.5L502.5 138.5L501 138L498.5 136L499.5 135L496.5 132.5L495 132L494.5 130.5L492.5 129L489 129.5L486 129.5L483 130L479 129L477 129L475 128.5L474 126L471.5 126L469.5 127L467 126.5L465 125L463 124.5L461.5 122.5L460 119.5L458 119.5L456 120L456 121.5L457 123L457.5 124.5L459 126L460.5 126.5L460 128L461 129.5L462 128L463 129.5L463 131.5L465 131.5L467 131.5L469.5 130.5L471 129L472 128L473 130L473.5 131.5L475 132L476.5 132.5L478.5 134L479.5 135L479 136.5L477.5 138L476 139L475.5 140.5L475.5 142L473 143L471.5 144L470.5 145.5L468.5 146L467 146.5L465 147L464.5 149L462.5 149.5L459 150.5L457.5 152L456 152L454.5 153L452 153.5L450.5 154L449 154.5L447 154.5L446.5 152.5L446 150.5L445 149.5L445.5 148L445.5 146.5L444.5 145L442.5 142.5L442 141L440.5 139.5L438.5 137.5L438 136L437 132.5L435 131.5L434.5 130L433.5 128.5L432.5 127L431.5 125L430.5 124L429.5 123L430 121.5L429 123.5L428 124.5L426.5 123L425 120.5L425.5 122.5L426.5 124.5L428 127.5L429 129L431.5 132L431 134L433.5 135.5L434.5 138L434 140.5L435 143L437 144L438 146.5L438.5 148L439.5 149L442.5 151L443.5 152L444.5 153.5L446 154.5L446.5 156L447 157.5L448 159L451 158.5L453.5 158.5L455 157.5L457 157L458.5 157L460.5 156.5L462 156L462 157.5L461.5 159.5L461 161.5L460 164L459 166.5L457 169.5L455.5 171.5L453 174.5L451 176L448 178L446.5 179.5L444 182L443 183.5L441.5 185L440 186.5L439 188.5L437.5 192L439 193.5L438.5 195.5L438.5 197L440 200L441 201.5L441 203.5L441 205.5L441 208.5L441 211L440 212L439 213.5L437 214L435 215L432.5 217.5L430.5 219L429.5 221L430.5 222.5L431 224.5L431 226L431 227.5L430 229L428.5 229.5L426 230.5L425 231.5L426 232.5L425 235L425 236.5L423 238.5L422 240L421 241L420 242.5L418 244.5L416.5 245.5L415 246.5L413 247L411.5 248L409.5 248L407 247.5L405 247.5L403 248.5L401.5 249L400 249.5L398.5 249L397 248L396.5 246.5L396 245L396.5 243.5L395 241.5L394 240L392.5 237L391 235.5L390.5 234L390 232L389 227.5L389 225.5L388.5 224L386.5 221.5L385.5 219.5L385 218L383.5 216L383.5 214.5L383.5 211.5L384 210L385 207L386.5 205L387.5 204L387.5 202.5L387 200.5L386 199.5L386 198L386 195L384.5 192.5L384 190L382 188L380 186L379 184.5L377.5 182L378.5 179.5L379 178L379.5 175.5L379.5 174L379 172.5L377.5 171.5L375 171L373.5 171.5L372 171.5L370.5 170L368.5 167.5L367 167.5L365.5 167.5L363.5 167.5L362 168L359 169.5L356 170.5L354.5 170L352 169.5L350.5 169.5L348.5 170L347 170.5L345 171.5L342 170.5L340 169L338.5 167.5L337 166.5L335 165.5L334 164.5L333.5 162L332.5 161L331.5 160L330.5 158.5L328.5 157L327.5 156L326.5 155L326.5 153.5L325.5 151.5L325.5 150L326.5 149L327 147.5L327.5 145.5L327.5 144L327.5 142L327.5 140L326 138L326 136L327.5 134.5L328 132.5L329 131.5L330.5 130L330.5 128.5L332.5 127L333.5 124.5L335 124L336.5 123.5L338 122.5L341 120L340.5 117.5L341 116L342.5 113.5L344.5 112.5L346 112L347.5 109.5L349.5 108.5L351 109.5L352.5 109L355 109.5L357.5 108.5L359.5 108L361 107.5L363 107L366.5 106.5L369.5 106.5L372.5 106L374.5 106L377 106L379 105.5L380.5 105.5L382 106L381 107L382 108.5L381.5 110.5L380.5 111.5L381.5 112.5L383 113.5L385.5 114.5L388 114.5L390.5 115.5L391.5 117L393 117.5L396 118.5L398 119.5L400 118L399.5 116.5L400.5 115.5L401.5 114.5L403 114.5L406 114.5L407 115.5L410 116L413 117L415 117.5L417 118L419.5 117.5L422 117L423.5 117L426 118L427.5 118L429 117L430 114.5L431 112L432 111L432 109L431.5 107.5L432.5 106.5L431 107L429.5 106.5L428 107.5L425 108L423.5 106.5L421 106.5L419.5 107.5L417.5 106.5L415.5 106.5L414 104.5L412.5 103.5L413.5 102L412.5 101L414.5 99L417.5 99L418.5 97.5L422.5 98L424.5 96.5L427 96L430.5 96L434 97.5L436.5 98L439 98L440.5 98L443 97L443 94.5L440.5 93.5L437.5 91.5L435 90.5L433.5 89.5L435 89L436.5 87.5L435.5 86.5L438.5 86L436.5 86L435 86L433.5 86.5L431.5 86.5L430 87.5L431 89L433 89L430.5 90L428 91.5L426.5 91L425 89.5L427 88.5L423.5 87.5L421.5 87L419 89.5L417.5 90L417 92.5L416 93.5L415.5 95L416 97L418 97.5L415 98L412.5 99.5L411 98.5L407.5 98.5L409 99.5L406.5 100L405.5 99L405.5 100.5L406.5 101.5L407 103L408 104.5L406 104L407 105L405.5 105.5L406.5 107L405 107L403.5 106.5L402.5 104.5L401.5 102.5L400.5 101.5L400 100L398.5 98.5L399 97L398 95.5L395 94.5L394 93.5L392 93L390.5 91.5L390 90L388.5 89.5L386.5 88.5L384.5 89L384.5 91L387 93L388 94.5L390.5 96L392 96L393.5 97.5L395 98L397 99.5L395.5 99.5L393.5 99L393 100.5L394.5 101L393.5 102.5L392 104L392 102.5L391.5 101L390 99.5L388 98.5L386 97.5L384 96.5L382.5 95.5L381 94L380.5 92L378 91.5L375.5 92.5L373 93.5L369 93L366 94L366 96L364 97.5L361.5 98L360 100L359.5 101.5L359 103.5L357 105L355.5 106.5L353 106.5L351.5 106.5L350 107.5L348.5 108L347 106L345 106L343 106L342.5 104.5L341.5 103.5L341 101L342 99.5L342.5 97.5L342 96L341 94L344 92.5L346.5 93L349 93L351.5 93L353 93L356 93L357 92L357.5 88L355.5 86L354 85L351 84L351 82.5L353.5 82L357 82.5L356 80.5L358 81.5L362.5 79.5L363.5 78L365 77.5L366.5 77.5L369.5 74L372 73L374 73L376 72.5L377.5 72L377 70L376 69L376 67L377 66L379 65.5L381 64.5L380.5 66L382 67L380.5 67.5L379.5 69L380 71L382 71.5L384 71.5L387.5 72L389.5 72L392.5 71L395 70.5L397 70.5L399.5 71L402.5 69.5L402 68L402 66.5L403 65L405 64.5L406.5 66L408 66L408.5 64.5L409 63L407 63L406.5 61.5L409 61L411.5 61L414 61L416 61L418 60L416 59L412.5 59L409 60L405.5 60.5L404.5 59L402.5 58.5L403 56.5L402 55L403 53.5L405 52.5L409.5 50L411 50L408 48L404.5 48.5L402.5 50L399.5 53L395.5 54.5L394 57.5L395.5 58.5L397.5 60L395.5 62L393.5 62.5L393 66L392 68L389.5 67.5L388 69L386 69.5L385.5 67.5L383.5 65L382 62.5L380.5 61L377 63.5L374 64L371.5 63L370.5 60.5L370 56L372 55L377 53L381 51L384.5 48L389.5 44.5L393 43L398.5 40.5L403 39.5L406 39.5L409 38L412.5 38L416.5 37.5L422.5 39L420 39.5L422 41L424.5 40L427.5 41.5L433 42L440.5 44L442 45L442.5 46.5L440 47.5L437 48L428 46.5L426.5 46.5L429.5 48L430 51L432.5 52L434 52.5L433 50.5L434.5 49.5L439 51L441 50.5L439.5 49L444 47L446 47L448 48L449 46.5L447.5 45.5L448.5 44L447 43L452.5 43.5L453.5 44.5L451 45L452.5 46.5L456 46L460.5 44L467.5 42.5L469 42.5L467 43.5L469.5 44L471 43L474.5 43L477.5 42L480 43.5L482 42L480 41L487 41L490 41.5L497 44L498.5 43L496.5 41.5L494 41L493.5 38.5L497 36L498.5 34.5L500 34L505 34.5L503.5 37L505 38L505 42L507.5 43L506.5 44.5L502.5 47.5L505 47.5L508 46.5L510 44.5L509 43.5L510 42L507.5 42L507 40.5L509 38.5L506 37L510 36L509.5 34.5L511.5 35.5L510.5 37.5L512.5 37.5L515 35.5L519.5 35.5L523 36.5L521 35L521 32.5L524.5 32.5L529.5 32.5L533.5 32L532 31L534.5 30L536.5 29.5L540.5 28.5L546 28.5L551.5 27.5L553.5 28L558 27L561.5 27L564 25.5L568.5 24.5L572 25.5L569.5 25.5L574 26Z M458 97.5L459 99L461 99.5L459 99.5L459 101L457.5 102.5L458.5 105L460.5 105.5L461.5 106.5L464.5 106.5L467.5 106L467.5 104L468 102L466 101.5L466.5 100L466 98L467.5 98.5L469.5 98L468 97L466 96.5L465.5 95L462.5 93.5L462 92L460.5 91.5L462.5 91L462.5 89.5L464.5 89L466 89.5L466.5 87.5L464 86.5L462.5 86L460 87L458 87L457.5 88.5L455.5 88.5L453.5 91L455 92.5L455 94L457 96.5L458 97.5Z M172.5 25L167.5 25L171 24.5L172.5 24.5Z M139.5 24.5L136 25L133 24.5L134.5 24L137.5 23.5L140.5 24Z M409.5 24.5L405 25L401.5 24.5L403 24L401.5 23.5L406 23L409.5 24.5Z M140.5 23L138 23L135 23L137 22.5L140.5 23Z M168.5 24L165.5 24.5L164 24L163 23L165.5 22.5L169 23Z M160 23.5L157.5 24L154 23.5L149.5 23L151.5 22.5L149 22L153 21.5L158.5 22.5L160 23.5Z M570 23.5L559 24L562.5 21.5L564 21.5L565.5 21.5L570.5 22.5Z M396.5 20.5L403 22L398 23L397 24.5L395 24.5L394 26.5L392 26.5L387.5 25L389.5 24.5L386.5 24L382.5 22.5L381 20.5L386.5 20L390.5 20.5L394 20L396.5 20.5Z M411 19L415 20L412 21L406 21L400 21L397 20.5L394.5 19.5L401 19L404 19.5L406 18.5L411 19Z M462.5 19L459.5 19L458 19.5L455 20L453 19.5L449.5 19L453.5 18.5L456.5 18.5L458 18.5L460 18L463 18.5Z M560 22L555.5 22.5L550 22L546.5 21L545 19.5L542.5 19.5L547.5 18L552 17.5L556 18.5L560.5 20.5L560 22Z M186 20.5L188.5 21.5L185.5 22L182 23.5L178.5 23.5L174 23.5L172 22.5L173.5 21L170 21.5L168 20.5L166.5 19.5L168 19L169.5 18L171.5 18L175 17.5L177.5 18.5L181 19L184.5 19.5L186 20.5Z M223 14L228.5 14L232.5 14L236.5 14.5L231.5 16L226.5 16.5L224.5 17L229 17L224.5 18L221 19L217.5 20.5L213.5 20.5L212 21L206 21.5L209 21.5L207.5 22L209 23L207.5 23.5L204 24L200.5 25.5L204 26L199 27.5L193.5 27L188 27.5L185 27L181 27L184.5 25.5L183.5 24L190 25L187.5 23.5L184 23.5L185.5 22.5L189 22L187 20.5L186 19.5L191.5 19.5L193 20L196.5 19L192 19L185 19L181.5 18.5L179.5 17.5L177.5 17L180 16L182 16L186 15.5L189 14.5L191.5 15L193.5 15.5L195 14.5L198 14L201.5 13.5L207.5 13.5L214.5 13.5L218.5 13.5L223 14Z M306 13L318.5 14.5L314.5 15.5L307 15.5L296 15.5L304.5 15.5L310.5 16.5L314 16L316 16.5L313.5 17.5L319 17L328.5 16L334.5 16.5L335.5 17.5L327.5 19L320 19.5L324.5 19.5L322 21L320.5 22.5L320.5 24.5L323 26L320 26L316.5 26.5L320.5 28L321 29.5L318.5 29.5L321.5 31.5L317 31.5L319 32.5L315.5 33.5L313 33.5L315.5 34.5L311.5 35L313 36L315.5 37L316.5 38.5L313 39L311.5 38.5L309 37L309.5 38.5L307.5 39.5L312.5 39.5L315.5 39.5L310 41.5L304.5 43L298.5 43.5L296.5 44L294.5 44.5L291.5 46.5L287.5 48L286 48L283 48.5L280.5 49L278.5 50.5L277.5 53L274.5 54.5L275 56L274.5 58L273 60L270.5 60L267.5 58.5L263.5 58.5L261.5 57L260 55L256.5 52.5L255.5 51.5L255.5 49.5L252.5 48L253.5 46.5L252 45.5L254 43.5L257 42.5L258 41.5L258.5 40L256 41L253 41.5L250.5 41L250.5 39.5L251.5 38.5L253 38.5L257 39L254 37.5L252 37L250 37L248.5 36.5L250.5 35L249.5 34L248 32.5L245.5 30.5L243 30L237.5 28L233 27.5L228 27.5L223 28L220.5 27L217 26L222.5 25.5L226.5 25L218 24.5L213.5 24L221.5 22L228.5 21L224 20L225.5 19L232.5 17.5L235.5 17.5L234.5 16.5L239.5 16L245.5 15.5L251.5 15.5L254 16L259 15L264 16L267 16L271 16.5L266 15.5L273 13.5L280 13.5L283 13L290 12.5L306 13Z";
const WORLD_BORDERS_PATH = "M99 70.5L100 68L96.5 67L94.5 64.5L93.5 63L91.5 62.5L90 61.5L87 61L85 62L83.5 61L82 60L80 59.5L78 59.5L78 48L78 40.5M125.5 115L128 115L130.5 114.5L133.5 116L138 117.5L142 117.5L143.5 117.5L147 116.5L148.5 118L150 118.5L150.5 120L152 121.5L154 122L155 120.5L156.5 120.5L158 121L159 122.5L160 124L161.5 126.5L163.5 128L165 128.5M180 152.5L181.5 151M175.5 151L175.5 149.5L176.5 148L179 148L178.5 146.5L177 145.5L180 144.5L181.5 144.5M182 148L181.5 146L181.5 144.5M181.5 151L183 152L184.5 152M185.5 154L186.5 152.5L188 152L189.5 151.5L191 151L192.5 150M194 163.5L194.5 162M192.5 158L190.5 158L189 157.5M205.5 162.5L205.5 164L204 165.5M217.5 156.5L216 157L215 158.5L214 160.5L214.5 162L215.5 164L215.5 165.5L218.5 166L220 166L221 168L223.5 167.5L225.5 168L224.5 169.5L224.5 171L225 172.5L224.5 174.5L226 177.5M209.5 180.5L209.5 182L206.5 185L204.5 186L203 187.5L202.5 189L201 189L199 189L199.5 187.5M221 202L219 202L219 199L217.5 200L215.5 200L213.5 199L213 197L212 195L214 193.5L213.5 192L214 190.5L216.5 189L218 189L220 188.5M226 290L222.5 289.5L222.5 285.5M222.5 284.5L221 284.5L216 284L215.5 281.5L214 281.5L213 278.5L214.5 278L215.5 276.5L216 274L217 271L217.5 269.5L217 267.5L215.5 264.5L216 261.5L216.5 259.5L217 258L218.5 257L218 255L218 253.5L219.5 252L219 250.5L220.5 248.5L220.5 246.5L219 242.5L220 240.5L220 238.5L220.5 237L222 235L223.5 234L223 232.5L223 229L225.5 228L226 226M243 248L243.5 246.5L243.5 244L244.5 242L244.5 240.5M250.5 231.5L250.5 233L248.5 235L247 235L245 235L243 234L244.5 231L242.5 229.5L240 228L238.5 228L234.5 224.5M243.5 220.5L244 224L246 224.5L248.5 224.5L249 227L250.5 227.5L251.5 229L251 230.5M240.5 163.5L239 164.5L239.5 166L237.5 166.5L237 168L238.5 169.5M247 176L245.5 176L244 177L242 177.5L240.5 176.5L240 174.5L240.5 173L240.5 171L239.5 169.5M251 175.5L249 175L248 176.5M256.5 171.5L255.5 173.5L255 175L253 176L251 175.5M591 169L590.5 171.5L588.5 171M347.5 72.5L346 72L345 69.5M326.5 153L329 153L330.5 152.5L332 152.5L330.5 153.5L329 153.5L326.5 153.5M431 115L431 116.5M418 238L418 239.5L416.5 240.5L414 240L415 238.5L417 237.5M342.5 124.5L342.5 128L336 128L336 133.5L334.5 133.5L334 137.5L326.5 137.5M342.5 125L350 130M335.5 151L336 153L337 154.5M332.5 155L332.5 156.5L331 157L329.5 158M337 155L338.5 155.5L340 156L341.5 155.5L343 157L343 158.5M337 166.5L337.5 165L339.5 163M343 164.5L343 166L343.5 167.5L345 168.5L344.5 171.5M377 106L377 109L376.5 110.5L375 112L375 113.5L377 114.5L378 116L379 119.5M383 113.5L383 115.5L381.5 116.5L380 117L380 119M410.5 117L410 118.5L409.5 120L410 121.5L410 128.5L410 136M368.5 141.5L368.5 146.5L367.5 149L365.5 149L363 149.5L360.5 150M360.5 150L361 152L362 153.5L364.5 154.5L364.5 156M354.5 170L353.5 167.5L354 165L355 163.5L354.5 160.5M362 168L361 166L361.5 163.5L360.5 161L360.5 159.5L360 158M362 158L362 159.5L363 161.5L363 166.5M364.5 156L367 156.5M367 156.5L367.5 155L368 153L371 152.5L373 153L374.5 154L378 154.5L380 153.5L381.5 153.5L383 153.5L384.5 154L386 153M433.5 136L426 136L418 136L410 136M389.5 134.5L390 137.5L392 139L390.5 144L390.5 146.5L388 148.5L387 151.5L388 153.5M407.5 141L408 149L406 148.5L405 150L404.5 151.5L404.5 153.5L404 155L405 156.5M390.5 165L389.5 167L389 169L389 170.5L390 172.5L391.5 174L392 175.5M382.5 175.5L382.5 178L379.5 178M386 175.5L386.5 177.5L388 177L387.5 180L389 182.5L388.5 184L386 185L383.5 185L383.5 187L382 188M392 175.5L393 173.5L394.5 172.5L397 173M405.5 157.5L407 160L407 161.5M433 151L435 151.5L436 150L438 150.5L440 151L442 152L444 154.5M419 182.5L421 182.5M421 182.5L421.5 184.5M408 202L408 203.5L408 205L404 206L404 212L405 214L406.5 215M406.5 215L408 214.5L409.5 214.5M424 233.5L422.5 234.5L421.5 233L422 231.5L423.5 231.5M410.5 215.5L411.5 217L412.5 218.5L414.5 221L416 223L417.5 223.5L419 224M420.5 211L422.5 211.5L424.5 213L425.5 216L425.5 217.5L425 219L425.5 220.5L424.5 222L422.5 224.5M425.5 233.5L424 233.5M342 96L343.5 95.5L345 96.5L346.5 96L346.5 98L346.5 99.5L345 100.5L346 102L345.5 103.5L345 105M366 95L363.5 95.5L361.5 94.5L357 94M380 70L378.5 70.5L377 70M372.5 81L376 82L375 83.5L375 85M388 72.5L388 74L389.5 76L390 78M379 85L381 86M381 86L382.5 86L384.5 86L387.5 87M399.5 71L402 71.5L405.5 71.5L407 72L407.5 74L407 76L408 78.5L405 81L403 81L401 81L399.5 81.5L398 81L395.5 80L393.5 79L391 78.5M408.5 64.5L410.5 64L413 65L414.5 65M416 61L415 62.5L415.5 64.5M416.5 67.5L418.5 68L420 68.5L421.5 69L421.5 70.5L423 71.5L425 73L423 73.5L423.5 76M374 73L373.5 75.5L372 76.5L372.5 78.5M372 79.5L372.5 81M402.5 69.5L404.5 70L405.5 71.5M402 68L404.5 67.5L408 67.5L409.5 67.5L411 68L413 69M397.5 81L396 82L394 82.5M404 83L405.5 83.5L404 84.5L403.5 86L402 87.5L400.5 87.5L399 87.5L397.5 88L395.5 88L394 87L392.5 86.5M397 95L395.5 94L394 92.5L392.5 91.5L392 89.5L394 89.5L395.5 90L397 90M405 82L403.5 83.5L401.5 83L399.5 83.5L397.5 84L395.5 84.5L394 84M393 87L391.5 87.5L390.5 89L389 88.5L387.5 89M413 83.5L414.5 84.5L416.5 86.5L416 88M417 92.5L414.5 91.5L412 92L408 92.5L406.5 92M405.5 91.5L406 93.5L405 95M405.5 84L407.5 84L409 84L410.5 84L412 84M423.5 76L425 75.5L427.5 75.5L429 76.5L431 78.5L433.5 79.5L435 79L437 80L440 81L439.5 82.5L439.5 84L437.5 84.5L436.5 86M416 96L414.5 95.5L412 96.5L410.5 97.5L409 97L407.5 97.5L406 97.5L406 96M406 97.5L404 97.5L402 98.5M412 96.5L412.5 98M402 98.5L401 100M443 97L445 97L447 98M440 93L442 93L445 93.5L447.5 94.5L449 94.5L451 95L453 96.5L453 98L450.5 97M417 42L417 43.5L420 44.5L418 46L420.5 48.5L419 50L421 51.5L420 53L423 54.5L420.5 56.5L416 59M431 117L430 121M437.5 113L438.5 115.5M456 120L454.5 120L453 122M457 120L456 118L455.5 116.5L454.5 115L452 114L451 112L451.5 110.5L452 108.5L449.5 105.5M468 105.5L469.5 105L471 104L472.5 104L474.5 104L477 105L478.5 105L481 107L482.5 108.5M466 146.5L464 142M445.5 147.5L446 146L447.5 145.5L450.5 145L452.5 145.5L454 146L456.5 143.5L458 143L464 142M401.5 42L404 43L407 44L407 47M457 123L455.5 123L453 122M463 130.5L461.5 130.5M473 130L471.5 131.5L471 133L470.5 134.5M458 87L456 84.5L454.5 84.5L453 83L454 81.5L455 79L457 80.5L457.5 79L461.5 76.5L464.5 76.5L469 78L471.5 79L473.5 78L476.5 78L479.5 79L482.5 78.5L480 76L482 75L483.5 74L482 72.5L490.5 71.5L496.5 70L498 69L501.5 69.5L502.5 71.5L504.5 71L507 72L509 73L514 71L515.5 73L520 78.5L521 77L524 78.5L527 78L529 79.5L531 80.5L533.5 80.5M502 95.5L501 97L502.5 97.5L506 98.5L503.5 99.5L502 99.5L501.5 98L498.5 98.5L498 100L495.5 101L497 103.5L495.5 105.5M493 105.5L491.5 104.5L489.5 106L489 107.5L486.5 108.5L484.5 109.5L482.5 108.5M495.5 105.5L497.5 105.5L499 105L500.5 104.5L501.5 103L503 104L503 106L504.5 106L506.5 105L508 105L510 105M520.5 95.5L517 97L514 98L511 99L509.5 99.5L507.5 100M507.5 101L508 103L509.5 103L510 105M509 114.5L510.5 115.5M554.5 123.5L554.5 126L553 125.5L550 127L549 129.5L548 132.5L546.5 132L546.5 134L546.5 135.5M536 124L534 124L531.5 123.5L530 122.5L528.5 122.5L526.5 121L524.5 120L523 119M537.5 125.5L539 124L541.5 124L543.5 124.5M544.5 138.5L544.5 137M554.5 123.5L556 123.5L557.5 125L557.5 126.5L557.5 128L555.5 130L555 132L557.5 132L558 133.5L558.5 136L560 136.5L562.5 136.5M560 139L561 141L562.5 141L562 143L562 145L564 144L566 144L568 143.5L569.5 145L569.5 147L571 149L571 150.5L568.5 151L566 151.5L564.5 153L565 155.5M562.5 137L563.5 135.5M575 151.5L575 153L575 155.5L571.5 157L568.5 159M564.5 135L567 134.5L569 134.5L570.5 133.5L573.5 134.5L574 136.5L576 137M564.5 167.5L562.5 168.5L560.5 166.5M596 171.5L594 171.5L591.5 171.5L591 173.5L589 177L587.5 177.5L585.5 177L583.5 178L581 178.5L579.5 177.5L579.5 176M535.5 81.5L537.5 81L541.5 79.5L544.5 78.5L546 79L548.5 79L551.5 80L554.5 80.5L556.5 79L557.5 76L560 76.5L562 77L564 77.5L564.5 79L567.5 80L569 79.5L572 79L574 79.5L575.5 80.5L577 81.5L579 81.5L581.5 81.5L583 81L586 81L588.5 79.5L590 79.5L593.5 80M608.5 100L610 99L612.5 98L613.5 96.5L616.5 97L619 95L621.5 95M616.5 103L614 103.5L612.5 104.5M642 185L642 191.5L642 198M384 190L386 189.5M398 90.5L399 92M457 96.5L455.5 97.5L453.5 96.5M444.5 105.5L443.5 107L443 108.5L442 111L437.5 113M425.5 109.5L427 109.5M398.5 93L400 94M450 97.5L450.5 99L452 99.5L453 101L453 102.5M114.5 82L120 82L126 82L128 82L134 82L140 82L146 82L152 82L158.5 82L165.5 82L169.5 82L171.5 82.5L175 83L176.5 83.5L178.5 83.5L181 84L183 83.5L185 84L187 85L188.5 85.5L190 86L191.5 87L193 88L195 89.5L195.5 91L195.5 93L194 95L194 96.5L197.5 95.5L199.5 95.5L202 94.5L201.5 93L204.5 92.5L206.5 92.5L209.5 90.5L213.5 90L217 90L218.5 89L220 86.5L221.5 85L223.5 85.5L224.5 88.5M437 144L434.5 145.5L433.5 147.5L432.5 150.5M455.5 164L450 170L447.5 170L445.5 171.5L443.5 172M443.5 172L441.5 171.5L439.5 172.5L438 173L436 173L433.5 171L431.5 170.5M438.5 189.5L435.5 187.5L435.5 186L428 182M342.5 124.5L342.5 126L341 126L339.5 126.5L337 126L336.5 128L335 130.5L332 132.5L331.5 135.5L330.5 137L326 137M382 62.5L383 61L384.5 60L385.5 57.5L384 56.5L384 53.5L385 52L387 52L387 50.5L390 47.5L392 45.5L393.5 44L395.5 44L400 43L401.5 42M440.5 200.5L439 202L437 202.5L435.5 202.5L433.5 203L430.5 203L429 203M425.5 198.5L427 201L426 203L426.5 205L425.5 207.5M429 203L428.5 204.5L429 207L430.5 208L431.5 212L430 213.5L428.5 211L429 209L427.5 209M421.5 173L421.5 175.5L421 177L420 179L419.5 180.5L419 182.5M421 185L421.5 186.5L420 188L418.5 189M400.5 94.5L402 93.5L403.5 94.5M216.5 144L216.5 142.5L216.5 140.5M458 157L458 160L457 162.5L455.5 164M221 215L219.5 216.5M430 121L428.5 117.5M431.5 113.5L433 111.5M431 115L430 116.5M418 161L420 159.5L421.5 160.5L423.5 159L425 158L424.5 156.5L426.5 155.5L426 157L426.5 158.5L427.5 160M408 163L409.5 160.5L411.5 159L413 161L415.5 161M428 171.5L425.5 172.5L424 173L422.5 172.5M415.5 161L418 161M432 171L429 170.5M431.5 170.5L430.5 169M428 199.5L425.5 198.5M429 203L428.5 200.5M355.5 109.5L356.5 111L357 114.5M357.5 115.5L355 116L352.5 116.5L352.5 118L350.5 119L348 120.5L346 121L342.5 122.5L342.5 124.5M510.5 105.5L512 106.5M515.5 109L518 111.5L517.5 113M543.5 124.5L545 124L547 122.5L549 121.5L551 122L553 122.5L554.5 123.5M245.5 168L245.5 170L244 170.5L244 172L245 173.5M252 168.5L251 170L251 171.5L252 173M245 173.5L247 176M251.5 173.5L251 175.5M445.5 158L446 160L447.5 161.5L454 164L455.5 164M443.5 172L442 174.5L442 181.5L443 183.5M427 88L429 88M510.5 115.5L509 116.5L509 118L507 120L505.5 122L503.5 124L501 124L499 126L500.5 127L500.5 128.5L502 131.5L497.5 131.5M238.5 169.5L238 171L236 171.5L234.5 172L232 172L230.5 171.5L231 173.5L231.5 175L233 175L231.5 177L229.5 178L227.5 178.5L226 177.5M449.5 100.5L451.5 101L452.5 102.5M450 97.5L447 98M447 98L447.5 99.5L449 100M449.5 100.5L448 101L449 103.5L449.5 105.5M449.5 105.5L448 105.5L445.5 105M444.5 105.5L442.5 106L439 106.5L437.5 106.5L434 107L432.5 108.5M437.5 113L433.5 115.5L431.5 114.5M438.5 115.5L434 117L436 119L433.5 120.5L432 121.5L430 121.5M453 122L449.5 121.5L444 117.5L441 116L438.5 115.5M464 142L470 140L471.5 136L470.5 134.5M470.5 134.5L464 134L463 132M482.5 108.5L481.5 111L481 112.5L481 114L481.5 115.5L482 117L483.5 117L483.5 118.5L481.5 120.5M481.5 120.5L483.5 122.5L485.5 123.5L485.5 125L486.5 126.5L483.5 127.5L483 130M495.5 105.5L494 105.5M493 105.5L493 104L490.5 103L488.5 102L487 101.5L484.5 100L484 98L481 97.5L480 95.5L477.5 94.5L475.5 95.5L474 96.5L472 97.5M510.5 105.5L509 106L506 106.5L503.5 107L503 108.5L502 110.5L502 112L500 112L500.5 113.5L498.5 115L498 117L495.5 117L494 117.5L492.5 120L490 121L488.5 121L487 121L485 121.5L481.5 120.5M507.5 101L503.5 101.5L501 101L499 101L501.5 100M534.5 81.5L533 83L531.5 83L531.5 85L526.5 85.5L525 89L520 90L521.5 93.5L520.5 95.5M520.5 95.5L518.5 94.5L515.5 94L512 94L508.5 93.5L507 95L503.5 94.5L502 95.5M502 95.5L498 97L497.5 98.5L496 97.5L493.5 97.5L493 96L492 94L490 92.5L486.5 92.5L484 93L482 91L480.5 90.5L477.5 89L472 90L472 97.5M472 97.5L469.5 96L468 95.5L466 96M513.5 108.5L515.5 109M522 119.5L520 122.5L522 123L524 124L526.5 125.5L529.5 125.5L532 126.5L534.5 127L536 127L536 125M537.5 125.5L539.5 126.5L542.5 126.5L544 126.5L544 125M536 124L537.5 124L537.5 125.5M545.5 136L544.5 132.5L543.5 134L543 132L545 130L543.5 129.5L541.5 129.5L540 129.5L539.5 128L537 127L536.5 128.5L538 129.5L536.5 130.5L537 132.5L538 134L538 136M562.5 137L560.5 138.5M560 139L558 140.5L556.5 140.5L555.5 142.5L555.5 145L557 146.5L557 149.5L557 151L558 152.5L558.5 154.5L559 156L558 158L557 160M564.5 135L565.5 136.5L566.5 138.5L569 138.5L569.5 140L568 141.5L570 142.5L572 145L573 147L574.5 148L575 149.5L575 151.5M575 151.5L573 151L570.5 151.5M414.5 65L415.5 66.5M416.5 67.5L414 68.5M423.5 76L422 76L421 77.5L418.5 77.5L417 77L415 77L412.5 76.5L410.5 76L409 76L407 77M413 69L411.5 70.5L409 72L407 72M401.5 42L404.5 42.5L407.5 42L409.5 42.5L411.5 42L412.5 40.5L415.5 39.5L418 40.5L417 42M417 42L419 41.5L422 41M413 83.5L415 83L416.5 83.5L418 84.5L419 86L419.5 87.5L418 87L417 89M416.5 89L418.5 89M405.5 91.5L403 90.5L401.5 89L400.5 87.5M402 98.5L401 97M403 95.5L401.5 96M401 96.5L400 95M400 95L398.5 95.5M404.5 95.5L403 95.5M398.5 93L397 94.5M398 90.5L398 89M390 78L388.5 78L386.5 78.5L384.5 79.5L385 81L387 82M387 82L386 83.5L386 85L384.5 84.5L383 85L381 85L379 85M379 85L377 84.5L375 85M394 83L392 82.5L390.5 82L388.5 83L387 82M394 84L392.5 84.5L392.5 86.5M392.5 86.5L390.5 86.5L387.5 87M387.5 87L388 89M381 86L380 87.5L378.5 87L377 88L375.5 88.5L373.5 88M375 85L373.5 85L372 86.5L373.5 88M373.5 88L374 89.5L374 91.5M372 79.5L371.5 81M371.5 81L369.5 80L367 79L365.5 78.5M372.5 78.5L371 78L368 77.5L366.5 77.5M350 130L347 130L348 138.5L349 147.5L349 149L341 149L338.5 149.5L336.5 149L336.5 150.5M335.5 151L334.5 149.5L333 148L331 147L329.5 147L328 147M379 119.5L379.5 121L379.5 123.5L379.5 125.5L379.5 127L380 129.5L380.5 131L383 132M384 133L377 137L371.5 141L368.5 141.5M368.5 141.5L366.5 142L366.5 140.5L364 139.5L357 134.5L350 130M389.5 134.5L387 134L384 133M410 136L410 140L407.5 140M407.5 141L399.5 137L391.5 133L389.5 134.5M405.5 157.5L403.5 159L402 161L400 162L398 162L397 163.5L393.5 165L392 165L390.5 165M390.5 165L390 163L388 161L389.5 160L391 160L390 158L390 155.5M388.5 155L389 157L387 158.5L386.5 160.5L385.5 162.5L384 164.5L383.5 166L382 166.5L380 166L378.5 167L377.5 169L377 170.5M337 155L335.5 155L333.5 155M344 159.5L344 161L344.5 163L343.5 164.5M343 164.5L341.5 165.5L341.5 164L340 163M339.5 163L339 161.5L338 160L336 160L334.5 161.5M360.5 150L359 150L356 151L354 152.5L352 153L351 155L349.5 156.5L349 158L349 159.5M349 159.5L347.5 159L345 159.5M364.5 156L363 157M362 158L360 158M354.5 160.5L353 160L351.5 161L350 159.5M360 158L358.5 158L354 158L354.5 160.5M367 156.5L367.5 158.5L367.5 160L366 161.5L365.5 163L365.5 164.5L365.5 167.5M392 175.5L390.5 176L388.5 175.5L386 175.5M386 175.5L384.5 175.5L382.5 175.5M382.5 175.5L379.5 175.5M407.5 162.5L409 163.5L410 165L411.5 166L413 168L414.5 169M414.5 169.5L413 169.5L411.5 169.5L409.5 170L406.5 171L405 172L403.5 171.5L402 171.5L400.5 170.5L399 170L397 171.5L397 173M433 151L432.5 153L431.5 155L429.5 157.5L428 161M428 161L428 162.5L426.5 163.5L428 165.5L429.5 167L430.5 169M444.5 155L446 154.5M445.5 158L443.5 158L443.5 156.5L444.5 155M428 182L428 180L429.5 177.5L430 176L429 174L428 171.5M421.5 173L420 171.5L418.5 171L417 171.5L414.5 169.5M397 173L396 175.5L395.5 178.5L395.5 180L395 181.5L393.5 182.5L392 185.5L392 187L390.5 188.5L389 190L387 189M386 189.5L385 191.5M419 182.5L418.5 184.5M418 185.5L418.5 189M418.5 189L419 191L419 193L420.5 194L421.5 196.5M421.5 196.5L418 197L417 198.5L417 201.5L416.5 203.5L418.5 204.5L419.5 206.5L418 206.5L416.5 204.5L415 204.5L414.5 203L413 204L411.5 203.5L409.5 202.5L408 202M408 202L405.5 202L404.5 200L403.5 198L404 196.5L403.5 194.5L401 194.5L399 194.5L398 196L396.5 196L395 196L393.5 194.5L393 193L387 191.5L385.5 192M421 185L419.5 186L418 185.5M421 182.5L423.5 182L428 182M425.5 198.5L423 197.5L421.5 196.5M426.5 208L420.5 209.5L420.5 211M420.5 211L419 211.5L417.5 213L415 214.5L414 216L410.5 215.5M406.5 215L403 216L398 215.5L396.5 214.5L388.5 214.5L387 214L385.5 214L383.5 214.5M410 215.5L408.5 216L407 216.5L403.5 216.5L402 216.5L402 223.5L400 223.5L400 229.5M419 224L416 225.5L414 227L413.5 228.5L412 229.5L411.5 231L410 231.5L408.5 231.5L406.5 230.5L405 232L403 233.5L401.5 233L401.5 231.5L400.5 230M422.5 224.5L420.5 224.5L419 224M424 233.5L423.5 231.5M423.5 231.5L424 228.5L422.5 224.5M181.5 144.5L183 143M181.5 151L182.5 149.5M226 177.5L225 176L220.5 176.5L220.5 178L220 180.5L221 182L220 188.5M220 188.5L218.5 187.5L220 185.5L218.5 184.5L217 184.5L215.5 185L214 184.5L212.5 182.5L211 181L209.5 180.5M209.5 180.5L207.5 179L205 179L202.5 177M226 225.5L224.5 225.5L223.5 223L222.5 220.5L223 219L222 216.5L221 215M243.5 220.5L242 218.5L240 218.5L236.5 219.5L235.5 221L234.5 224.5M250.5 231.5L252.5 232L252.5 234L251 235L249.5 236L247.5 237.5L244.5 240.5M244.5 240.5L246 240L248 242L251 243L252.5 244L253.5 245.5L253.5 247.5M221 215L222 213L221 211.5L221.5 210L222 207L222.5 205L221 202M386.5 153L388 155M452.5 102.5L451 102.5L449.5 100.5M453 102.5L455.5 101L456 102.5L457.5 103.5M332.5 155L329 154.5L327.5 155M400 229.5L400 237L398 238L395.5 237.5L393.5 236M234.5 224.5L232 224L231 225.5L230 224L227.5 223.5L226 225.5M221 202L222.5 202L224 201.5L225.5 200.5L229.5 199.5L229 201L229 203L231.5 205L233.5 205.5L235.5 206.5L238 207L239 208.5L239.5 210L239.5 212.5L243.5 212.5L243 214L244.5 215L245 216.5L244.5 218L244.5 220M512 106.5L512.5 108M518.5 115L517 115M520.5 119L522 119.5M534.5 81.5L536 83L537.5 84L540.5 84.5L542 86L541 88.5L544.5 90L547 90L549.5 91.5L551.5 93.5L555 94.5L559 95L561.5 94.5L563.5 95L566.5 96L569 96L572.5 95.5L575.5 95L578.5 95L581 94.5L582.5 93L582.5 91L585 90L587 90.5L589 89.5L592 88.5L593.5 87L595 86.5L597.5 86.5L599.5 86.5L597.5 84.5L596 84L594.5 84.5L592.5 84.5L591 83.5L592.5 81.5L593.5 80M593.5 80L596 81L598.5 79.5L600.5 76.5L601.5 75L602 73.5L604.5 73L607 73L610 73.5L612 74.5L613 76.5L614.5 78.5L615.5 80.5L619 81L621 82.5L622 84.5L625 84.5L626.5 83.5L630 83L629 85L627.5 88L626 89.5L624 89.5L622 90L622.5 92L622.5 94M510.5 111L508.5 110.5L508 113L509 114.5M514.5 110L511.5 111";
function renderStartOverview() {
  try { renderNeedsOperator(); } catch (err) { warnNeedsOperator(err); }
  renderDashKPIs();
  renderGeoPanel();
  renderDashAgents();
  renderFeed();
  updateDriftChip();
}

// ---- Dashboard tab: 12-col grid (KPIs / map+feed / agents / why+spend) ----
let DASH_FILTER = null; // null | 'attention'
let DASH_HIGHLIGHT = null;
let DASH_LAST_ASSIGN = null;

const dashCaps = () => new Map((S?.capabilities?.agents || []).map((a) => [a.id, a.capacity || {}]));
const dashDrift = () => new Set(S?.summary?.drift || []);
const dashBusy = () => new Set((S?.capabilities?.agents || []).filter((a) => (a.capacity || {}).status === 'busy').map((a) => a.id));
const dashAttentionIds = () => {
  const caps = dashCaps(), drift = dashDrift(), out = [];
  for (const a of S?.scan?.agents || []) {
    const c = caps.get(a.id) || {};
    if (drift.has(a.id) || c.tokenHeadroom === 'low' || c.tokenHeadroom === 'exhausted') out.push(a.id);
  }
  return out;
};
const dashAgentMeta = () => {
  const caps = dashCaps(), out = {};
  for (const a of S?.scan?.agents || []) {
    const c = caps.get(a.id) || {};
    out[a.id] = { model: c.model || a.model?.value || 'unknown',
      status: a.ready === false ? 'setup required' : (c.status || 'ready'),
      headroom: c.tokenHeadroom || 'unknown', provider: c.provider || 'unknown' };
  }
  return out;
};

function dashSpark(days, scale) {
  const max = Math.max(1, ...days.map(([, v]) => v));
  return `<span class="sparkline" role="img" aria-label="14-day token shape">${days.map(([d, v]) => {
    const h = Math.max(2, Math.round(((v * (scale ?? 1)) / max) * 16));
    return `<i style="height:${h}px" title="${esc(d)} · ${human(Math.round(v * (scale ?? 1)))} tokens"></i>`;
  }).join('')}</span>`;
}

function needsOperatorModel(review, counts, available) {
  if (!available) return { state: 'unavailable', decisions: 0, review: 0, failed: 0, labels: [] };
  const r = review || {};
  const awaitingReview = Number(r.awaitingReview) || 0;
  const awaitingOrchestrator = Number(r.awaitingOrchestrator) || 0;
  const awaitingHuman = Number(r.awaitingHuman) || 0;
  const decisions = awaitingOrchestrator + awaitingHuman;
  const failed = Number(counts && counts.fleet && counts.fleet.failed) || 0;
  const labels = ((r.items || [])
    .filter((it) => it && (it.state === 'awaiting_orchestrator' || it.state === 'awaiting_human'))
    .map((it) => it.label || it.taskId)
    .filter(Boolean)).slice(0, 5);
  const state = (decisions === 0 && awaitingReview === 0 && failed === 0) ? 'empty' : 'ready';
  return { state, decisions, review: awaitingReview, failed, labels };
}

function needsOperatorHtml(model) {
  if (!model || model.state === 'unavailable') {
    return '<p class="needs-op-unavailable">Live state unavailable — counts unknown.</p>';
  }
  const title = model.labels.length
    ? 'Awaiting a decision: ' + model.labels.join(' · ')
    : 'Tasks awaiting an orchestrator or human decision';
  const btn = (key, n, label, tone) =>
    `<button type="button" data-needs-op="${key}" class="needs-op-btn ${n > 0 ? tone : 'muted'}"` +
    `${key === 'decisions' ? ` title="${esc(title)}"` : ''} aria-label="${n} ${label} — open the review gate">` +
    `<b>${n}</b><span>${label}</span></button>`;
  const empty = model.state === 'empty' ? '<p class="needs-op-note">Nothing needs you right now.</p>' : '';
  return `<div class="needs-op-counts">${btn('decisions', model.decisions, 'Decisions', 'amber')}` +
    `${btn('review', model.review, 'In review', 'amber')}` +
    `${btn('failed', model.failed, 'Failed', 'coral')}</div>${empty}`;
}

// One shared failure path for the optional dashboard panel: a throwing
// render is logged once instead of silently swallowed.
function warnNeedsOperator(err) {
  if (typeof console !== 'undefined' && typeof console.warn === 'function') {
    console.warn('needs-operator render failed', err);
  }
}

function renderNeedsOperator() {
  const el = document.getElementById('needs-op');
  if (!el) return;
  const store = typeof execStore === 'function' ? execStore() : null;
  const available = !!(LIVE && store && typeof execIsLiveStore === 'function' && execIsLiveStore(store) && EXEC.transport !== 'legacy');
  const scope = typeof execCurrentScope === 'function' ? execCurrentScope() : {};
  const review = available ? LIVE.reviewGate(store, scope) : null;
  const counts = available ? LIVE.countsFor(store, scope) : null;
  const model = needsOperatorModel(review, counts, available);
  el.innerHTML = needsOperatorHtml(model);
  // Last needs-operator count; read by the command palette facts (T5a).
  A2M_LAST_DECISIONS = available ? model.decisions : 0;
  paintTabBadge('dashboard', A2M_LAST_DECISIONS, 'decisions need review');
}

function renderDashKPIs() {
  const el = $('#dash-kpis');
  if (!el) return;
  const agents = S?.scan?.agents || [];
  const ready = S?.summary?.ready ?? agents.filter((a) => a.ready).length;
  const busy = dashBusy();
  const attention = dashAttentionIds();
  const providersList = PROVIDER_SETUP?.providers || S?.providers?.providers || [];
  const bindingsList = PROVIDER_SETUP?.bindings || S?.providers?.bindings || [];
  const boundAgents = bindingsList.filter((b) => b.provider && b.provider !== 'native').length;
  const spendTotal = S?.spend?.total || { input: 0, output: 0, total: 0 };
  const days = Object.entries((S?.gate && S.gate.byDay) || {}).sort().slice(-14);
  el.innerHTML =
    `<div class="kpi"><div class="v">${esc(ready + '/' + (S?.summary?.agents ?? agents.length))}</div><div class="l">Fleet ready</div><div class="s">${esc((S?.scan?.coordinators || []).length + ' coordinators · ' + agents.filter((a) => a.dispatchable !== false).length + ' dispatchable')}</div></div>` +
    `<div class="kpi"><div class="v">${busy.size}</div><div class="l">Busy now</div><div class="s">${esc(busy.size ? [...busy].join(', ') : 'all idle')}</div></div>` +
    `<button type="button" class="kpi kpi-btn${DASH_FILTER === 'attention' ? ' is-on' : ''}" data-dash-attention title="Filter the agent table to low headroom + drift"><div class="v">${attention.length}</div><div class="l">Attention</div><div class="s">${esc(attention.length ? attention.join(', ') : 'low headroom + drift: none')}</div></button>` +
    `<div class="kpi"><div class="v">${providersList.length}</div><div class="l">Providers</div><div class="s">${esc(bindingsList.length + ' bindings · ' + boundAgents + ' bound agents')}</div></div>` +
    `<div class="kpi kpi-tokens"><div class="v">${esc(human(spendTotal.total || 0))}</div><div class="l">Tokens</div>${days.length ? dashSpark(days, 1) : '<div class="s">no gate history yet</div>'}<div class="s">${esc(human(spendTotal.input || 0) + ' in / ' + human(spendTotal.output || 0) + ' out')}</div></div>`;
}

// Map project filter: '' = whole fleet. Persisted per browser; falls back to
// the Architecture project the first time, and to '' if the project is gone.
let GEO_PROJECT = (() => {
  try { return localStorage.getItem('a2m-geo-project') || ''; } catch { return ''; }
})();

function geoProjectName() {
  const names = (S?.scan?.projects || []).map((p) => p.name);
  if (GEO_PROJECT && !names.includes(GEO_PROJECT)) GEO_PROJECT = '';
  return GEO_PROJECT;
}

// Agents with an active task in the selected project (live dispatch store);
// the whole-fleet capacity view when no project is selected.
function geoBusy() {
  const project = geoProjectName();
  if (!project) return dashBusy();
  const store = EXEC.lives?.dispatch;
  const busy = new Set();
  if (!LIVE || !store) return busy;
  for (const task of LIVE.scopeTasks(store, { project, scopeKind: 'project' })) {
    if (task.agent && LIVE.isActive(task)) busy.add(task.agent);
  }
  return busy;
}

let GEO_SELECT_SIG = '';
function syncGeoProjectSelect() {
  const sel = $('#geo-project');
  if (!sel) return;
  const project = geoProjectName();
  const names = (S?.scan?.projects || []).map((p) => p.name);
  const html = '<option value="">All projects</option>' +
    names.map((n) => `<option value="${esc(n)}">${esc(n)}</option>`).join('');
  if (GEO_SELECT_SIG !== html) { sel.innerHTML = html; GEO_SELECT_SIG = html; }
  sel.value = project;
}

// Live task and coordination events drive the globe activity engine:
// dispatch (cyan), inference (violet + server breathing glow), response
// (mint-green reverse + coordinator return hop), and failure (amber flicker).
let GEO_COORD_SEEN = new Set();
function geoLiveEffects(effects, result, suppliedStore) {
  if (!window.A2MGeoMap || !$('#geo-map-host')) return;
  const project = geoProjectName();
  const store = suppliedStore || EXEC.lives?.dispatch;
  const bindings = PROVIDER_SETUP?.bindings || [];
  const inScope = (p) => !project || !p || p === project;
  const providerFor = (agent) => {
    const b = bindings.find((x) => x.agent === agent);
    return (b && (b.provider || b.providerId)) || null;
  };
  const emit = (ev) => {
    try {
      if (typeof A2MGeoMap.handleEvent === 'function') A2MGeoMap.handleEvent(ev);
      else if (ev.kind === 'dispatch' && ev.agent) A2MGeoMap.burst(ev.agent);
      else if (ev.kind === 'fail' && ev.server) A2MGeoMap.pulse(ev.server);
    } catch { /* decorative */ }
  };

  // 1. Authoritative task lifecycle changes from patch.changes (e.g. dispatching).
  for (const task of (result && result.changes) || []) {
    if (!task || !task.agent || !inScope(task.project)) continue;
    if (task.lifecycle === 'dispatching') {
      emit({ kind: 'dispatch', from: 'hermes', agent: task.agent, taskId: task.id, label: task.label || task.id });
    }
  }

  // 2. Live effects emitted by live-store (assign, return, complete, fail, collab, tool).
  for (const fx of effects || []) {
    if (!fx) continue;
    const task = (fx.taskId && store?.tasks?.[fx.taskId]) || null;
    const fxProj = fx.project || (task && task.project) || null;
    if (!inScope(fxProj)) continue;
    const agent = fx.agent || (task && task.agent) || null;
    const server = fx.server || fx.provider || (agent ? providerFor(agent) : null);
    if (fx.kind === 'orchestrator-dispatch') {
      emit({ kind: 'collab', from: 'claude', to: fx.to || 'hermes', stage: 'dispatch', label: fx.label || 'objective dispatched' });
    } else if (fx.kind === 'collab') {
      const from = fx.from || 'hermes';
      const to = from === 'jev' ? 'hermes' : 'jev';
      emit({ kind: 'collab', from, to, stage: from === 'jev' ? 'response' : 'inference', label: fx.label || 'JEV routing check' });
    } else if (fx.kind === 'assign' && agent && task && task.sourceKind === 'session') {
      // An interactive session was not dispatched by Hermes: it starts inferring.
      emit({ kind: 'inference', agent, server, taskId: fx.taskId, label: fx.label || (task && task.label) || agent });
    } else if (fx.kind === 'assign' && agent) {
      emit({ kind: 'dispatch', from: 'hermes', agent, server, taskId: fx.taskId, label: fx.label || (task && task.label) || agent, startInference: true });
    } else if (fx.kind === 'tool' && agent && !fx.local) {
      emit({ kind: 'inference', agent, server, taskId: fx.taskId, label: fx.label || 'inference request' });
    } else if ((fx.kind === 'return' || fx.kind === 'complete') && agent) {
      if (task && task.lifecycle === 'failed') continue;
      if (fx.kind === 'complete' && (effects || []).some((x) => x && x.kind === 'return' && x.taskId === fx.taskId)) continue;
      const session = task && task.sourceKind === 'session';
      emit({ kind: 'response', agent, server, toCoordinator: session ? null : 'hermes', taskId: fx.taskId, label: fx.label || (task && task.label) || 'completed' });
    } else if (fx.kind === 'fail' && agent) {
      emit({ kind: 'fail', agent, server, taskId: fx.taskId, reason: (task && (task.reason || task.statusRaw)) || fx.reason || 'task failed' });
    }
  }

  // 3. Direct coordination records (dispatch.requested, jev.check.failed, dispatch.failed, etc.).
  const recent = (result && result.coordination && result.coordination.recent) || [];
  for (const ev of recent) {
    if (!ev || !ev.id || GEO_COORD_SEEN.has(ev.id) || !inScope(ev.project)) continue;
    GEO_COORD_SEEN.add(ev.id);
    if (GEO_COORD_SEEN.size > 600) {
      const first = GEO_COORD_SEEN.values().next().value;
      GEO_COORD_SEEN.delete(first);
    }
    const agent = ev.agent || ev.to || null;
    const server = agent ? providerFor(agent) : null;
    if (ev.type === 'objective.submitted') {
      emit({ kind: 'collab', from: 'claude', to: 'hermes', stage: 'dispatch', label: ev.objective || ev.detail || 'objective submitted' });
    } else if (ev.type === 'dispatch.requested' && agent) {
      emit({ kind: 'dispatch', from: ev.from || 'hermes', agent, server, taskId: ev.taskId, label: ev.detail || ev.objective || 'dispatch requested' });
    } else if ((ev.type === 'dispatch.failed' || ev.type === 'plan.task.failed') && (agent || ev.from)) {
      emit({ kind: 'fail', agent: agent || ev.from, server: null, taskId: ev.taskId, reason: ev.detail || ev.type });
    } else if (ev.type === 'jev.check.failed' || ev.type === 'assignment.rejected') {
      emit({ kind: 'fail', actor: 'jev', agent: agent || 'jev', server: null, reason: ev.detail || ev.type });
    }
  }
}

// fleet-geo observe_endpoints evidence: the hosts each agent really connected to.
// Control plane only — an edge host is where TLS ends, not where inference runs.
function geoObservedItems(observed) {
  const agents = Object.entries((observed && observed.agents) || {});
  if (!agents.length) return '';
  return agents.sort(([a], [b]) => a.localeCompare(b)).map(([agent, o]) => {
    const hosts = (o.hosts || []).slice(0, 2).map((h) =>
      `${esc(h.host)} <span class="geo-tip-dim">${esc(h.region ? h.region.label : h.plane === 'EDGE' ? 'edge' + (h.edgeOrg ? ' · ' + h.edgeOrg : '') : h.plane.toLowerCase())}</span>`).join(', ');
    const gw = (o.gateways || [])[0];
    const local = hosts ? '' : gw
      ? `local gateway ${esc(gw.process || 'process')} (127.0.0.1:${esc(gw.port)}) <span class="geo-tip-dim">${gw.newConnections ? esc(gw.newConnections) + ' outbound during run' : 'no new outbound during run'}</span>`
      : (o.loopbackPorts || []).length ? `local gateway (127.0.0.1:${esc(o.loopbackPorts[0])})` : '';
    const when = o.observedAt ? ` · <span class="geo-tip-dim" title="${esc(o.observedAt)}">observed ${esc(String(o.observedAt).slice(0, 10))}</span>` : '';
    return `<li class="geo-observed" title="fleet-geo observe_endpoints · lane ${esc(o.lane || '?')}">Observed: ${esc(agent)} → ${hosts || local || 'no outbound host seen'}${when}</li>`;
  }).join('');
}

function syncDashMapDetails() {
  let d = null;
  try { d = (typeof $ === 'function' ? $('.dash-map-details') : null); } catch { d = null; }
  if (!d) return;
  try {
    const saved = localStorage.getItem('a2m-dash-map-open');
    if (saved !== null) d.open = saved === '1';
  } catch { /* private mode: stay with the markup default */ }
}

document.addEventListener('toggle', (e) => {
  const d = e.target && e.target.closest ? e.target.closest('.dash-map-details') : null;
  if (!d) return;
  try { localStorage.setItem('a2m-dash-map-open', d.open ? '1' : '0'); } catch { /* private mode */ }
}, true);

function renderGeoPanel() {
  const host = $('#geo-map-host');
  if (!host) return;
  syncDashMapDetails();
  syncGeoProjectSelect();
  const geo = PROVIDER_SETUP?.geo;
  const providers = PROVIDER_SETUP?.providers || [];
  const bindings = PROVIDER_SETUP?.bindings || [];
  const ctx = { busy: geoBusy(), agentMeta: dashAgentMeta(),
    selectedAgent: DASH_HIGHLIGHT, onAgentClick: dashAgentClick };
  let ok = false;
  try {
    ok = !!(window.A2MGeoMap && A2MGeoMap.update(host, geo, providers, bindings, ctx));
  } catch { ok = false; }
  if (!ok) {
    // WebGL or CDN unavailable: keep the existing inline SVG map in place.
    try { host.innerHTML = renderGeoMap(geo); host.classList.add('is-fallback'); }
    catch { host.innerHTML = '<p class="geo-disclaimer">Map unavailable.</p>'; }
  }
  const badge = $('#geo-unknown');
  if (badge) {
    const items = (window.A2MGeoMap && ok) ? A2MGeoMap.unknownList()
      : (geo && geo.unknown) || [];
    const stale = (geo && geo.endpoints || []).filter((p) => p && p.stale && p.status === 'known');
    if (geo && (geo.host || {}).stale) stale.unshift(geo.host);
    badge.innerHTML = items.map((p) =>
      `<li>Unknown location: ${esc(p.label || p.id)} (${esc(p.reason || 'no location evidence')})${
        p.edge && p.edge.pop ? ` <span class="geo-tip-dim" title="ingress nearest this host, not where inference runs">edge · ${esc(p.edge.pop)} · ${esc(p.edge.cdn || 'cdn')}</span>` : ''}${
        providers.some((x) => x.id === p.id)
          ? ` <button type="button" class="btn ghost" data-edit-provider="${esc(p.id)}">Set location</button>` : ''}</li>`).join('') +
      stale.map((p) => `<li>Stale location: ${esc(p.label || p.id)}${p.fetchedAt ? ' · observed ' + esc(new Date(p.fetchedAt).toISOString()) : ''}</li>`).join('') +
      geoObservedItems(geo && geo.observed);
  }
  syncGeoButtons();
  // New assignment arrivals: burst along the agent arc, pulse on blocked.
  const rows = S?.assignments || [];
  const last = rows.length ? rows[rows.length - 1] : null;
  const lastKey = last ? (last.at || '') + '|' + (last.taskId || '') + '|' + (last.decision || '') : '';
  if (last && lastKey !== DASH_LAST_ASSIGN) {
    DASH_LAST_ASSIGN = lastKey;
    const agent = last.selected && (last.selected.agent || last.selected.id);
    // Assignment records carry no project; with a project selected the live
    // task effects (geoLiveEffects) drive bursts instead.
    if (agent && window.A2MGeoMap && ok && !geoProjectName()) {
      const b = bindings.find((x) => x.agent === agent);
      const server = (b && (b.provider || b.providerId)) || null;
      if (last.decision === 'blocked') {
        if (typeof A2MGeoMap.handleEvent === 'function') {
          A2MGeoMap.handleEvent({ kind: 'fail', agent, server, taskId: last.taskId, reason: (last.reasons && last.reasons[0]) || 'assignment blocked' });
        } else if (server) A2MGeoMap.pulse(server);
      } else if (typeof A2MGeoMap.handleEvent === 'function') {
        A2MGeoMap.handleEvent({ kind: 'dispatch', from: 'hermes', agent, server, taskId: last.taskId, label: last.taskId || agent, startInference: true });
      } else {
        A2MGeoMap.burst(agent);
      }
    }
  }
}

function dashAgentClick(id) {
  DASH_HIGHLIGHT = id;
  renderGeoPanel();
  renderDashAgents();
  const row = id && document.getElementById('dash-agent-' + id);
  if (row) {
    row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    row.classList.add('flash');
    setTimeout(() => row.classList.remove('flash'), 1200);
  }
}

function renderDashAgents() {
  const el = $('#dash-agent-table');
  if (!el) return;
  const fmtNum = human;
  const agents = [...(S?.scan?.agents || [])];
  const caps = dashCaps();
  const byAgentSpend = S?.spend?.byAgent || {};
  const drift = dashDrift();
  const busy = dashBusy();
  const total = Math.max(1, S?.spend?.total?.total || 0);
  agents.sort((a, b) => ((busy.has(b.id) ? 1 : 0) - (busy.has(a.id) ? 1 : 0)) || String(a.id).localeCompare(String(b.id)));
  const list = DASH_FILTER === 'attention' ? agents.filter((a) => dashAttentionIds().includes(a.id)) : agents;
  const days = Object.entries((S?.gate && S.gate.byDay) || {}).sort().slice(-14);
  const note = $('#dash-agent-filter-note'), clear = $('#dash-agent-clear');
  if (note) note.textContent = DASH_FILTER === 'attention' ? `filtered: attention only (${list.length}/${agents.length})` : `${agents.length} agents · busy first`;
  if (clear) clear.hidden = DASH_FILTER !== 'attention';
  el.innerHTML = `<div class="dash-table-wrap"><table class="tbl dash-table"><caption class="sr-only">Agents: status, model, headroom and observed tokens</caption><thead><tr><th>Agent</th><th>Status</th><th>Model</th><th>Provider</th><th>Headroom</th><th>Observed tokens</th><th>Trend</th></tr></thead><tbody>${list.map((a) => {
    const c = caps.get(a.id) || {};
    const ag = byAgentSpend[a.id] || {};
    const tot = ag.total ?? ((ag.input || 0) + (ag.output || 0));
    const status = a.ready === false ? 'setup required' : (c.status || 'ready');
    const statusCls = a.ready === false ? 'bad' : busy.has(a.id) ? 'warn' : 'ok';
    const head = c.tokenHeadroom || 'unknown';
    const headCls = head === 'low' || head === 'exhausted' ? 'bad' : head === 'ok' ? 'ok' : '';
    const share = tot / total;
    return `<tr id="dash-agent-${esc(a.id)}"${DASH_HIGHLIGHT === a.id ? ' class="is-selected"' : ''} data-dash-agent="${esc(a.id)}">` +
      `<th scope="row">${esc(a.id)}${drift.has(a.id) ? ' <span class="tag warn" title="Observed model differs from strategy">drift</span>' : ''}</th>` +
      `<td><span class="chip ${statusCls}">${esc(status)}${c.activeRuns ? ' · ' + c.activeRuns : ''}</span></td>` +
      `<td class="mono">${esc(c.model || a.model?.value || 'unknown')}</td>` +
      `<td>${esc(c.provider || 'unknown')}</td>` +
      `<td title="${esc(c.tokenSource || 'Not exposed by agent')}"><span class="chip ${headCls}">${esc(head)}</span></td>` +
      `<td class="num">${esc(fmtNum(tot) + ' (' + fmtNum(ag.input || 0) + ' in / ' + fmtNum(ag.output || 0) + ' out)')}</td>` +
      `<td>${days.length && tot > 0 ? dashSpark(days, share) : '<span class="src" title="no per-agent daily history">—</span>'}</td></tr>`;
  }).join('') || '<tr><td colspan="7" class="src">no agents match this filter</td></tr>'}</tbody></table></div>`;
}

function renderFeed() {
  const feed = $('#activity-feed'), meta = $('#feed-meta'), coords = $('#coord-list');
  if (!S) {
    if (coords) coords.innerHTML = '<span class="src">Live feed unavailable — reload to retry.</span>';
    if (meta) meta.textContent = 'unavailable';
    if (feed) feed.innerHTML = '<li class="src">Live feed unavailable — reload to retry.</li>';
    return;
  }
  if (coords) {
    const list = S?.scan?.coordinators || [];
    coords.innerHTML = list.length
      ? list.map((c) =>
        `<span class="coord ${!c.bin ? 'service' : (c.found ? 'on' : 'off')}"><i class="coord-dot"></i><b>${esc(c.id)}</b><span class="role">${esc(c.role || '')}</span></span>`).join('')
      : '<span class="src">no coordinators observed</span>';
  }
  if (!feed) return;
  const events = [];
  for (const r of [...(S?.assignments || [])].reverse().slice(0, 20)) {
    const agent = r.selected && (r.selected.agent || r.selected.id);
    const tone = r.decision === 'blocked' ? 'bad' : r.type === 'exception' ? 'warn' : agent ? 'ok' : '';
    events.push({ at: r.at || '', tone,
      text: `${r.decision || r.type || 'assignment'}${r.taskId ? ' · ' + r.taskId : ''}${agent ? ' → ' + agent : ''}`,
      sub: (r.reasons || []).slice(0, 2).join(' · ') || (r.actor ? 'by ' + r.actor : '') });
  }
  for (const [id, h] of Object.entries(S?.health?.agents || {})) {
    if (!h || !h.lastDate) continue;
    const results = Object.entries(h.byResult || {}).map(([k, v]) => `${k} ${v}`).join(', ');
    events.push({ at: h.lastDate, tone: /fail|drop|error/i.test(results) ? 'bad' : '',
      text: `dispatch · ${id}${results ? ' — ' + results : ''}`,
      sub: (h.lastNote || '').slice(0, 120) });
  }
  events.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const top = events.slice(0, 20);
  if (meta) meta.textContent = top.length ? `${top.length} recent events` : 'no events yet';
  feed.innerHTML = top.map((e) =>
    `<li class="feed-item"><span class="dot ${e.tone || 'idle'}"></span><div><div class="feed-text">${esc(e.text)}</div>` +
    `${e.sub ? `<div class="src">${esc(e.sub)}</div>` : ''}</div><time>${esc(String(e.at).slice(0, 16).replace('T', ' '))}</time></li>`).join('')
    || '<li class="src">All idle — no events yet.</li>';
}

function updateDriftChip() {
  const chip = $('#drift-chip');
  if (!chip) return;
  const drift = S?.summary?.drift || [];
  chip.hidden = !drift.length;
  chip.textContent = drift.length ? `DRIFT: ${drift.slice(0, 3).join(', ')}${drift.length > 3 ? ` +${drift.length - 3}` : ''}` : 'DRIFT';
  chip.title = drift.length ? `Observed model differs from strategy: ${drift.join(', ')} — jump to the drifted agent` : chip.title;
}

function syncGeoButtons() {
  const proj = (window.A2MGeoMap && A2MGeoMap.currentProjection && A2MGeoMap.currentProjection()) || 'globe';
  const g = $('#geo-proj-globe'), f = $('#geo-proj-flat'), m = $('#geo-motion');
  if (g) { g.setAttribute('aria-pressed', String(proj === 'globe')); g.classList.toggle('is-on', proj === 'globe'); }
  if (f) { f.setAttribute('aria-pressed', String(proj === 'flat')); f.classList.toggle('is-on', proj === 'flat'); }
  if (m) {
    const reduced = !!(window.A2MGeoMap && A2MGeoMap.motionReduced && A2MGeoMap.motionReduced());
    m.setAttribute('aria-pressed', String(reduced));
    m.classList.toggle('is-on', reduced);
  }
  const bg = $('#geo-bg');
  if (bg && window.A2MGeoMap && A2MGeoMap.currentBackground) {
    try { bg.value = A2MGeoMap.currentBackground(); } catch { /* keep markup default */ }
  }
  const sun = $('#geo-sun');
  if (sun && window.A2MGeoMap && A2MGeoMap.currentSun) {
    try { sun.value = A2MGeoMap.currentSun(); } catch { /* keep markup default */ }
  }
  const act = $('#geo-activity');
  if (act && window.A2MGeoMap && A2MGeoMap.currentActivityMode) {
    try { act.value = A2MGeoMap.currentActivityMode(); } catch { /* keep markup default */ }
  }
  const spd = $('#geo-speed');
  if (spd && window.A2MGeoMap && A2MGeoMap.currentSpeed) {
    try { spd.value = String(A2MGeoMap.currentSpeed()); } catch { /* keep markup default */ }
  }
}

document.addEventListener('click', (e) => {
  if (e.target.closest && e.target.closest('[data-needs-op]')) {
    showTab('architecture', true);
    selectArchNode({ kind: 'gate', id: 'gate' });
    return;
  }
  if (e.target.closest && e.target.closest('[data-dash-attention]')) {
    DASH_FILTER = DASH_FILTER === 'attention' ? null : 'attention';
    renderDashKPIs(); renderDashAgents(); syncGeoButtons();
    return;
  }
  if (e.target.closest && e.target.closest('#dash-agent-clear')) {
    DASH_FILTER = null;
    renderDashKPIs(); renderDashAgents();
    return;
  }
  if (e.target.closest && e.target.closest('#drift-chip')) {
    DASH_FILTER = 'attention';
    renderDashKPIs(); renderDashAgents();
    return;
  }
  const row = e.target.closest && e.target.closest('[data-dash-agent]');
  if (row && row.dataset.dashAgent && !e.target.closest('button')) {
    dashAgentClick(row.dataset.dashAgent === DASH_HIGHLIGHT ? null : row.dataset.dashAgent);
    return;
  }
  if (e.target.closest && e.target.closest('#geo-proj-globe')) {
    try { window.A2MGeoMap && A2MGeoMap.setProjectionMode('globe'); } catch {}
    syncGeoButtons();
    return;
  }
  if (e.target.closest && e.target.closest('#geo-proj-flat')) {
    try { window.A2MGeoMap && A2MGeoMap.setProjectionMode('flat'); } catch {}
    syncGeoButtons();
    return;
  }
  if (e.target.closest && e.target.closest('#geo-motion')) {
    try {
      const reduced = !(window.A2MGeoMap && A2MGeoMap.motionReduced && A2MGeoMap.motionReduced());
      window.A2MGeoMap && A2MGeoMap.setMotionMode(reduced ? 'reduced' : 'full');
      renderGeoPanel();
    } catch {}
    syncGeoButtons();
    return;
  }
});

document.addEventListener('change', (e) => {
  if (e.target && e.target.id === 'geo-bg') {
    try {
      if (window.A2MGeoMap && A2MGeoMap.setBackgroundMode) A2MGeoMap.setBackgroundMode(e.target.value);
    } catch { /* map is optional */ }
    syncGeoButtons();
    return;
  }
  if (e.target && e.target.id === 'geo-sun') {
    try {
      if (window.A2MGeoMap && A2MGeoMap.setSunMode) A2MGeoMap.setSunMode(e.target.value);
    } catch { /* map is optional */ }
    syncGeoButtons();
    return;
  }
  if (e.target && e.target.id === 'geo-activity') {
    try {
      if (window.A2MGeoMap && A2MGeoMap.runActivityPreview) A2MGeoMap.runActivityPreview(e.target.value);
    } catch { /* map is optional */ }
    syncGeoButtons();
    return;
  }
  if (e.target && e.target.id === 'geo-speed') {
    try {
      if (window.A2MGeoMap && A2MGeoMap.setSpeedMode) A2MGeoMap.setSpeedMode(e.target.value);
    } catch { /* map is optional */ }
    syncGeoButtons();
    return;
  }
  if (!(e.target && e.target.id === 'geo-project')) return;
  GEO_PROJECT = e.target.value || '';
  try { localStorage.setItem('a2m-geo-project', GEO_PROJECT); } catch { /* private mode */ }
  renderGeoPanel();
});

async function loadProviderCatalog() {
  const generation = ++PROVIDER_LOAD;
  try {
    const response = await fetch('/api/setup');
    if (!response.ok) throw new Error(`Setup unavailable (${response.status})`);
    const setup = await response.json();
    if (generation !== PROVIDER_LOAD) return;
    PROVIDER_SETUP = setup;
    renderStartOverview();
    renderProviderCatalog();
  } catch (error) { if (generation === PROVIDER_LOAD) $('#providers-status').textContent = error.message; }
}
function providerCatalogModels(provider) {
  const models = [...(provider.models || []), ...(PROVIDER_SETUP?.models || []).filter((m) => m.providerId === provider.id)];
  return [...new Map(models.map((m) => [typeof m === 'string' ? m : m.id, m])).values()];
}
function renderProviderCatalog() {
  const setup = PROVIDER_SETUP;
  const C = window.CATALOG;
  // Display-only Azure resource names (public/provider-display.js): the
  // stored id stays in value/data/title attributes so selection still works.
  const PD = (typeof window !== 'undefined' && window.PROVIDER_DISPLAY) || null;
  const displayName = (p) => (PD ? PD.providerDisplayName(p, setup.providers) : (p.label || p.name || p.id));
  const validated = setup.providers.filter((p) => p.validationStatus === 'accepted');
  if (validated.length && (!SELECTED_PROVIDER_ID || !validated.some((p) => p.id === SELECTED_PROVIDER_ID))) SELECTED_PROVIDER_ID = validated[0].id;
  if (!validated.length) SELECTED_PROVIDER_ID = '';
  if ($('#providers-assign')) $('#providers-assign').textContent = SELECTED_PROVIDER_ID ? `Assign · ${SELECTED_PROVIDER_ID}` : 'Assign to agents';
  const radio = (p, view) => `<input form="provider-${view}-selection" type="radio" class="provider-select-radio" name="selected-provider" value="${esc(p.id)}" ${p.id === SELECTED_PROVIDER_ID ? 'checked' : ''} aria-label="Select ${esc(p.label || p.name || p.id)}" />`;
  const pending = setup.providers.filter((p) => p.validationStatus !== 'accepted');
  $('#providers-status').textContent = `${validated.length} validated provider(s)${pending.length ? ` · ${pending.length} awaiting validation in Manage providers` : ''} · ${setup.summary.changes} pending file changes · ${setup.summary.findings.length} findings`;
  const empty = '<p>No validated providers yet. Open Manage providers to validate and register a provider.</p>';
  const badge = (p) => `<span class="tag ${p.validationStatus === 'accepted' ? 'good' : 'warn'}">${p.validationStatus === 'accepted' ? 'Accepted · Valid' : p.validationStatus === 'registered' ? 'Registered · Needs validation' : 'Needs setup'}</span>`;
  const method = (p) => PROVIDER_METHOD_LABELS[p.registrationMethod || (p.auth?.mode === 'azure-cli' ? 'cli' : p.auth?.mode === 'none' ? 'endpoint' : 'api-key')];
  // Action icons reuse the dashboard's inline stroke-icon language (12x12
  // viewBox, currentColor strokes, round caps — same as the panel toolbar in
  // index.html). No icon library; marks stay decorative (aria-hidden) with
  // the visible label carrying the accessible name.
  const ICO = {
    validate: '<svg class="btn-ico" viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="6" r="4.4"/><path d="M4.1 6.2l1.4 1.4 2.5-2.9"/></svg>',
    models: '<svg class="btn-ico" viewBox="0 0 12 12" aria-hidden="true"><path d="M10 6a4 4 0 1 1-1.2-2.9"/><path d="M10 1.4v2.6H7.4"/></svg>',
    assign: '<svg class="btn-ico" viewBox="0 0 12 12" aria-hidden="true"><circle cx="3.4" cy="4" r="1.8"/><path d="M1 9.6c.4-1.7 1.3-2.4 2.4-2.4s2 .7 2.4 2.4"/><path d="M7 6h4M9 4l2 2-2 2"/></svg>',
    key: '<svg class="btn-ico" viewBox="0 0 12 12" aria-hidden="true"><circle cx="3.8" cy="6" r="2.2"/><path d="M5.8 6H11M9.3 6v1.9M10.8 6v1.3"/></svg>',
    details: '<svg class="btn-ico" viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="6" r="4.4"/><path d="M6 5.5v2.7"/><circle cx="6" cy="3.7" r="0.2"/></svg>',
    support: '<svg class="btn-ico" viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="6" r="4.4"/><circle cx="6" cy="6" r="1.4"/><path d="M6 1.6v1.5M6 8.9v1.5M1.6 6h1.5M8.9 6h1.5"/></svg>'
  };
  // Support links are never invented here: they resolve from the kind
  // registry's docs/portalUrl fields (verified sources in
  // src/provider-kinds.mjs, served via setup.kinds). Empty means the kind
  // configures no support page, and the card says so.
  const kindMeta = (p) => (setup.kinds || []).find((k) => k.id === p.kind) || {};
  const supportUrl = (p) => {
    const meta = kindMeta(p);
    if (/^https?:\/\//i.test(meta.docs || '')) return meta.docs;
    if (/^https?:\/\//i.test(meta.portalUrl || '')) return meta.portalUrl;
    return '';
  };
  // Tooltip copy is verified against the handlers wired below: Validate posts
  // a test, Fetch models posts a discover, Assign opens the bind modal,
  // Configure opens the provider form, Details opens the detail drawer, and
  // Support opens the kind's docs. Nothing here saves or applies.
  const TIPS = {
    validate: 'Check whether the provider is reachable and the configured credentials work.',
    models: 'Refresh the model list from this provider.',
    assign: 'Choose which agents use this provider.',
    key: 'Edit the endpoint and manage credentials.',
    details: 'View provider details, models, and available checks.',
    support: 'Open help and documentation for this provider.',
    noSupport: 'No support link is configured for this provider kind.'
  };
  const actionBtn = (attrs, icon, label, tip) => `<button type="button" class="btn ghost mini provider-action-btn" ${attrs} data-tip="${esc(tip)}">${icon}<span>${label}</span></button>`;
  const detailsBtn = (p, label) => actionBtn(`data-catalog-detail="${esc(p.id)}"`, ICO.details, 'Details', TIPS.details);
  const supportAction = (p, label) => {
    const url = supportUrl(p);
    if (url) return `<a class="btn ghost mini provider-action-btn" href="${esc(url)}" target="_blank" rel="noopener noreferrer" data-tip="${esc(TIPS.support)}" aria-label="Support for ${esc(label)} (opens in a new tab)">${ICO.support}<span>Support</span><span class="new-tab" aria-hidden="true">↗</span></a>`;
    return `<span class="provider-support-none" tabindex="0" role="note" data-tip="${esc(TIPS.noSupport)}">No support link configured</span>`;
  };
  const actions = (p, label, models = false) => `${actionBtn(`data-provider-test="${esc(p.id)}"`, ICO.validate, 'Validate', TIPS.validate)}${models ? actionBtn(`data-provider-models="${esc(p.id)}"`, ICO.models, 'Fetch models', TIPS.models) : ''}${actionBtn(`data-assign-provider="${esc(p.id)}"`, ICO.assign, 'Assign agents', TIPS.assign)}${actionBtn(`data-edit-provider="${esc(p.id)}"`, ICO.key, models ? 'Configure / Key' : 'Configure', TIPS.key)}`;
  $('#providers-catalog').innerHTML = validated.length ? `<form id="provider-catalog-selection"></form><div class="fleet provider-fleet">${validated.map((p) => {
    const label = p.label || p.name || p.id;
    const modelCount = providerCatalogModels(p).length;
    const credLabel = p.auth?.mode === 'none' ? 'No key needed' : p.auth?.mode === 'azure-cli' ? 'App-managed' : p.credential?.found ? 'Key present' : 'Missing key';
    const credOk = p.credential?.found || p.auth?.mode === 'azure-cli' || p.auth?.mode === 'none';
    return `<div class="card provider-fleet-card${p.id === SELECTED_PROVIDER_ID ? ' is-selected' : ''}" data-provider-card="${esc(p.id)}">
      <div class="provider-card-head">${radio(p, 'catalog')}${C.icon(p.kind, label)}<span class="provider-card-title"><span class="name">${esc(label)}</span><span class="lane">${esc(p.kindLabel || p.kind)}</span></span><span class="provider-card-status">${badge(p)}</span></div>
      <div class="provider-card-endpoint"><div class="lbl"><span>endpoint</span><span class="src">${esc(p.id)}</span></div><div class="src catalog-endpoint" title="${esc(p.endpoint || 'Default endpoint')}">${esc(p.endpoint || 'Default endpoint')}</div></div>
      <div class="provider-card-meta"><div class="lbl"><span>models · auth · key · agents</span></div><div class="chips provider-card-chips"><span class="tag">${modelCount} model${modelCount === 1 ? '' : 's'}</span><span class="tag">${esc(method(p))}</span><span class="tag ${credOk ? 'ok' : 'warn'}">${credLabel}</span><span class="tag provider-card-agents">${(p.agents || []).length ? 'Agents: ' + esc(p.agents.join(', ')) : 'No agents bound'}</span></div></div>
      <div class="card-actions provider-card-actions">${actions(p, label, true)}${detailsBtn(p, label)}${supportAction(p, label)}</div>
    </div>`;
  }).join('')}</div>` : empty;
  $('#providers-list').innerHTML = validated.length ? `<form id="provider-list-selection"></form><div class="catalog-scroll"><table class="overview-table"><caption>Validated providers</caption><thead><tr>${['Provider', 'Kind', 'Endpoint', 'Auth / Method', 'Validation', 'Models', 'Bound agents', 'Actions'].map((x) => `<th>${x}</th>`).join('')}</tr></thead><tbody>${validated.map((p) => {
    const label = p.label || p.id;
    return `<tr class="${p.id === SELECTED_PROVIDER_ID ? 'is-selected' : ''}"><th class="provider-list-cell" title="${esc(p.id)}">${radio(p, 'list')}${C.icon(p.kind, label)}<span>${esc(displayName(p))}</span></th><td>${esc(p.kindLabel || p.kind)}</td><td class="catalog-endpoint">${esc(p.endpoint || 'Default endpoint')}</td><td>${esc(p.auth?.mode || 'api-key')} / ${esc(method(p))}</td><td>${badge(p)}</td><td>${providerCatalogModels(p).length}</td><td>${esc((p.agents || []).join(', ') || 'none')}</td><td class="provider-list-actions">${actions(p, label, false)}${detailsBtn(p, label)}${supportAction(p, label)}</td></tr>`;
  }).join('')}</tbody></table></div>` : empty;
  $('#providers-directory').innerHTML = '';
  const columns = ['native', ...setup.providers.map((p) => p.id)];
  $('#providers-routing').innerHTML = `<div class="catalog-scroll"><table class="overview-table"><caption>Current routing · local account</caption><thead><tr><th>Agent</th>${columns.map((id) => { const p = setup.providers.find((x) => x.id === id); return `<th title="${esc(id)}">${esc(id === 'native' || !p ? id : displayName(p))}</th>`; }).join('')}</tr></thead><tbody>${setup.bindings.map((b) => `<tr><th>${esc(b.agent)}</th>${columns.map((id) => `<td>${b.provider === id ? `<strong>Current · ${esc(b.model || 'app default')}</strong>` : b.fallback.includes(id) ? `Fallback · ${esc(S.strategy.agents.find((a) => a.id === b.agent)?.providerModels?.[id] || 'unknown')}` : '—'}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  if (PROVIDER_SELECTED) showProviderDetail(PROVIDER_SELECTED);
}
// Provider action tooltips (data-tip) appear on hover and keyboard focus.
// Escape drops focus so a focus tooltip dismisses without activating anything.
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  const tipped = e.target && e.target.closest ? e.target.closest('#tab-providers [data-tip]') : null;
  if (tipped) tipped.blur();
});
// Keep provider tooltips inside the viewport: nudge the centered bubble back
// when its estimated half-width would cross a viewport edge, and flip it
// above the control when there is no room below (bottom card row, List view
// bottom row inside .catalog-scroll). The CSS clamps the width; this only
// shifts the anchor offset via --tip-shift and toggles data-tip-above.
function clampProviderTip(el) {
  try {
    const tip = el.getAttribute('data-tip') || '';
    const half = Math.min(125, tip.length * 3.4 + 12);
    const rect = el.getBoundingClientRect();
    const center = rect.left + rect.width / 2;
    const lo = half + 8;
    const hi = window.innerWidth - half - 8;
    const clamped = Math.max(lo, Math.min(hi === lo ? lo : hi, center));
    const shift = `${Math.round(clamped - center)}px`;
    if (el.style.getPropertyValue('--tip-shift') !== shift) el.style.setProperty('--tip-shift', shift);
    // Rough bubble height: ~45 chars per 250px line at 10.5px mono, ~15px
    // per line plus padding/border. Flips only when the below position
    // would cross the viewport bottom edge.
    const lines = Math.max(1, Math.ceil(tip.length / 45));
    const estH = lines * 15 + 14;
    const fitsBelow = (rect.bottom + 8 + estH) <= ((window.innerHeight || 0) - 8);
    if (fitsBelow) el.removeAttribute('data-tip-above');
    else if (!el.hasAttribute('data-tip-above')) el.setAttribute('data-tip-above', '');
  } catch { /* tooltips stay centered; never break rendering */ }
}
document.addEventListener('focusin', (e) => {
  const tipped = e.target && e.target.closest ? e.target.closest('#tab-providers [data-tip]') : null;
  if (tipped) clampProviderTip(tipped);
});
document.addEventListener('mouseover', (e) => {
  const tipped = e.target && e.target.closest ? e.target.closest('#tab-providers [data-tip]') : null;
  if (tipped) clampProviderTip(tipped);
});
function closeProviderPlanModal() {
  const el = $('#provider-plan-modal');
  if (el) el.hidden = true;
}

function providerPlanModalHtml(operation, result, ok) {
  const targets = Array.isArray(result?.targets) ? result.targets : [];
  const findings = Array.isArray(result?.findings) ? result.findings : [];
  const changes = targets.flatMap((t) => (t.changes || []).map((c) => ({ target: t.target, ...c })));
  const summary = operation === 'plan'
    ? (ok ? `${changes.length} pending file change(s) · ${findings.length} finding(s)` : (result?.error || 'Plan failed'))
    : (ok ? `${operation} completed` : (result?.error || `${operation} failed`));
  const canApply = operation === 'plan' && ok && !findings.length;
  const rows = changes.length
    ? `<table class="bind-table"><thead><tr><th>Target</th><th>Agent</th><th>File</th></tr></thead><tbody>${changes.map((c) => `<tr><td>${esc(c.target || 'default')}</td><td><b>${esc(c.agent || '—')}</b></td><td><code>${esc(c.file || '—')}</code></td></tr>`).join('')}</tbody></table>`
    : `<div class="provider-note">${operation === 'plan' ? 'No pending file changes.' : ''}</div>`;
  const findingList = findings.length
    ? `<div class="provider-error">${findings.map((f) => esc(typeof f === 'string' ? f : (f.detail || f.reason || JSON.stringify(f)))).join('<br>')}</div>`
    : '';
  return `<div class="modal-bg" data-close-provider-plan></div>
    <div class="modal-panel verify-panel" role="dialog" aria-modal="true" aria-labelledby="provider-plan-title">
      <div class="modal-head"><b id="provider-plan-title">Provider ${esc(operation)}</b><span class="src">${esc(summary)}</span><button class="x" data-close-provider-plan title="close">×</button></div>
      <div class="docs-body">
        ${findingList}
        ${rows}
        <details class="provider-advanced"><summary>Raw ${esc(operation)} response</summary><pre class="service-setup">${esc(JSON.stringify(result, null, 2))}</pre></details>
      </div>
      <div class="docs-foot">
        <span class="src">Apply writes local agent configs with backups; never includes secrets.</span>
        ${canApply ? '<button class="btn mini" id="provider-apply-current" type="button" data-provider-operation="apply">Apply current plan</button>' : ''}
        <button class="btn ghost mini" type="button" data-close-provider-plan>Close</button>
      </div>
    </div>`;
}

function openProviderPlanModal(operation, result, ok) {
  const el = $('#provider-plan-modal');
  if (!el) return;
  el.innerHTML = providerPlanModalHtml(operation, result, ok);
  el.hidden = false;
}

function showProviderDetail(id) {
  const provider = (PROVIDER_SETUP?.providers || []).find((p) => p.id === id);
  const drawer = $('#provider-detail');
  if (!provider) { drawer.hidden = true; PROVIDER_SELECTED = null; return; }
  PROVIDER_SELECTED = id;
  drawer.hidden = false;
  drawer.innerHTML = window.CATALOG.detail(provider.label || provider.id,
    `<h4>Models</h4><ul>${providerCatalogModels(provider).map((m) => `<li>${esc(typeof m === 'string' ? m : m.id)}${m.deployment ? ' · ' + esc(m.deployment) : ''}</li>`).join('') || '<li>No models registered</li>'}</ul><div class="actions"><button class="btn" data-provider-operation="test">Test key</button><button class="btn" data-provider-operation="discover">Discover models</button><button class="btn" data-provider-operation="plan">Plan</button>${provider.agents.map((agent) => `<button class="btn" data-provider-operation="verify" data-verify-agent="${esc(agent)}">Verify ${esc(agent)}</button>`).join('')}</div>`);
}
document.addEventListener('click', async (event) => {
  const view = event.target.closest('[data-provider-view]');
  if (view) {
    if (view.dataset.providerView === 'routing') {
      const routing = $('#providers-routing');
      routing.hidden = !routing.hidden;
      view.setAttribute('aria-pressed', String(!routing.hidden));
      return;
    }
    $('#providers-catalog').hidden = view.dataset.providerView !== 'cards';
    $('#providers-list').hidden = view.dataset.providerView !== 'list';
    document.querySelectorAll('[data-provider-view="cards"], [data-provider-view="list"]').forEach((button) => button.setAttribute('aria-pressed', String(button === view)));
    return;
  }
  const register = event.target.closest('[data-register-kind]');
  const edit = event.target.closest('[data-edit-provider]');
  if (register || edit) {
    await openProvidersModal();
    const form = $('#provider-form');
    if (edit) {
      const p = (S.providers?.providers || []).find((p) => p.id === edit.dataset.editProvider);
      if (!p) return;
      restoreProviderForm({ __editId: p.id, kind: p.kind, id: p.id, label: p.label, endpoint: p.endpoint || '', apiVersion: p.apiVersion || '', models: (p.models || []).map((m) => m.id).join(', '), wireApi: p.wireApi || '', envKey: p.auth?.envKey || '', registrationMethod: p.registrationMethod || (p.auth?.mode === 'azure-cli' ? 'cli' : 'api-key'), authMode: p.auth?.mode || 'api-key', location: providerLocationText(p) });
      form.elements.namedItem('id').readOnly = true;
      form.querySelector('button[type="submit"]').textContent = 'Save provider';
    } else {
      form.elements.namedItem('kind').value = register.dataset.registerKind;
      applyProviderKindHints();
      form.elements.namedItem('id').value = uniqueProviderId(register.dataset.registerKind);
      updateProviderRegistrationHints();
    }
    return;
  }
  if (event.target.closest('#providers-manage')) return openProvidersModal();
  if (event.target.closest('#providers-assign')) return openProviderBindModal();
  if (event.target.closest('[data-close-provider-plan]')) return closeProviderPlanModal();
  const selected = event.target.closest('[data-catalog-detail]');
  if (selected) return showProviderDetail(selected.dataset.catalogDetail);
  if (event.target.closest('[data-catalog-close]')) { $('#provider-detail').hidden = true; PROVIDER_SELECTED = null; return; }
  const button = event.target.closest('[data-provider-operation]');
  if (!button) return;
  const operation = button.dataset.providerOperation;
  if (operation === 'apply' && !confirm('Apply the current server plan to local agent configs?')) return;
  button.disabled = true;
  try {
    const endpoint = ['test', 'discover'].includes(operation)
      ? `/api/providers/${encodeURIComponent(PROVIDER_SELECTED)}/${operation}` : `/api/providers/${operation}`;
    const response = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(operation === 'apply' ? { confirm: true } : operation === 'verify' ? { agent: button.dataset.verifyAgent } : {}) });
    const result = await response.json();
    $('#providers-status').textContent = response.ok ? `${operation} completed` : result.error || `${operation} failed`;
    if (['plan', 'apply'].includes(operation)) {
      openProviderPlanModal(operation, result, response.ok);
    } else {
      $('#providers-result').textContent = JSON.stringify(result, null, 2);
    }
    if (response.ok && ['apply', 'discover'].includes(operation)) { await load(true); }
  } catch (error) { $('#providers-status').textContent = error.message; }
  finally { button.disabled = false; }
});


document.addEventListener('change', (event) => {
  if (event.target.matches('input[name="selected-provider"]')) {
    SELECTED_PROVIDER_ID = event.target.value;
    renderProviderCatalog();
  }
  if (event.target.id === 'bind-provider-select') {
    openProviderBindModal(event.target.value);
  }
  if (event.target.id === 'bind-show-assigned') {
    BIND_SHOW_EXISTING = event.target.checked;
    // Toggle visibility without discarding current models or selections.
    const selected = [...document.querySelectorAll('[data-batch-agent]')].map((input) => ({
      agent: input.dataset.batchAgent, checked: input.checked,
      model: input.closest('tr').querySelector('[data-batch-model]').value,
      fallback: input.closest('tr').querySelector('[data-batch-fallback]').value
    }));
    const applyNow = $('#bind-apply-now').checked;
    $('#provider-bind-modal').innerHTML = providerBindModalHtml(SELECTED_PROVIDER_ID);
    $('#bind-apply-now').checked = applyNow;
    for (const input of document.querySelectorAll('[data-batch-agent]')) {
      const saved = selected.find((r) => r.agent === input.dataset.batchAgent);
      if (!saved) continue;
      input.checked = saved.checked;
      input.closest('tr').querySelector('[data-batch-model]').value = saved.model;
      input.closest('tr').querySelector('[data-batch-fallback]').value = saved.fallback;
    }
  }
});

document.addEventListener('input', (event) => {
  if (event.target.id !== 'bind-model-filter') return;
  BIND_MODEL_FILTER = event.target.value;
  const provider = providerStateOrEmpty().providers.find((p) => p.id === SELECTED_PROVIDER_ID);
  const allModels = bindProviderModels(provider);
  const filtered = bindFilterModels(allModels, BIND_MODEL_FILTER);
  const countEl = $('#bind-model-count');
  if (countEl) {
    countEl.textContent = allModels.length
      ? (BIND_MODEL_FILTER.trim() ? `${filtered.length} / ${allModels.length} models` : `${allModels.length} models`)
      : '0 models';
  }
  for (const select of document.querySelectorAll('select[data-batch-model]')) {
    const prev = select.value;
    select.innerHTML = bindModelOptionsHtml(allModels, BIND_MODEL_FILTER, prev);
    if (prev && [...select.options].some((o) => o.value === prev)) select.value = prev;
  }
});

document.addEventListener('click', async (event) => {
  const assignProvider = event.target.closest('[data-assign-provider]');
  if (assignProvider) {
    SELECTED_PROVIDER_ID = assignProvider.dataset.assignProvider;
    return openProviderBindModal(SELECTED_PROVIDER_ID);
  }
  if (event.target.closest('#bind-fetch-models-btn')) return openProviderBindModal(SELECTED_PROVIDER_ID, { fetchModels: true });
  if (event.target.closest('#bind-research-btn')) return openProviderBindModal(SELECTED_PROVIDER_ID, { research: true });
  if (event.target.closest('#bind-jev-btn')) return openProviderBindModal(SELECTED_PROVIDER_ID, { jev: true });
  const button = event.target.closest('#bind-batch-save');
  if (!button) return;
  const assignments = [...document.querySelectorAll('[data-batch-agent]:checked')].map((input) => {
    const row = input.closest('tr');
    const fallback = row.querySelector('[data-batch-fallback]').value;
    return { agent: input.dataset.batchAgent, model: row.querySelector('[data-batch-model]').value, fallback: fallback ? [fallback] : [] };
  });
  if (!assignments.length) { $('#bind-apply-result').textContent = 'Select at least one agent.'; return; }
  button.disabled = true;
  const providerId = SELECTED_PROVIDER_ID;
  try {
    const out = await providerPost('/api/providers/assign-batch', { providerId, assignments, applyNow: $('#bind-apply-now').checked });
    if (out.error) throw new Error(out.error);
    await load(true);
    await openProviderBindModal(providerId);
    const applied = out.applied;
    const lines = [applied ? applied.applied ? 'Saved and applied.' : 'Saved; apply needs attention.' : 'Saved without applying.'];
    for (const w of applied?.written || []) lines.push(w.file);
    for (const e of [...(applied?.errors || []), ...(applied?.refused || []), ...(applied?.pending || [])]) lines.push(typeof e === 'string' ? e : JSON.stringify(e));
    $('#bind-apply-result').textContent = lines.join('\n');
  } catch (error) {
    $('#bind-apply-result').textContent = error.message;
    button.disabled = false;
  }
});
