(function (root) {
  'use strict';

  var RECENT_KEY = 'a2m-palette-recent';
  var DEFAULT_MAX_RECENT = 5;

  // Section and sub-section entries in display order. `target` is an element
  // id to scroll to, or '' for the tab itself.
  var ENTRIES = [
    { id: 'dashboard', label: 'Dashboard', tab: 'dashboard', target: '', keywords: ['home', 'start'] },
    { id: 'needs-op', label: 'Needs operator', tab: 'dashboard', target: 'needs-op', keywords: ['needs', 'operator', 'decisions', 'review', 'approval'] },
    { id: 'fleet-map', label: 'Fleet map', tab: 'dashboard', target: 'dash-map', keywords: ['map', 'geography', 'globe', 'hosts'] },
    { id: 'live-activity', label: 'Live activity', tab: 'dashboard', target: 'dash-live', keywords: ['live', 'feed', 'activity', 'events', 'coordination'] },
    { id: 'agents', label: 'Agents', tab: 'dashboard', target: 'dash-agents', keywords: ['agents', 'workers', 'table'] },
    { id: 'why-breaks', label: 'Why it breaks', tab: 'dashboard', target: 'dash-why', keywords: ['why', 'breaks', 'failures', 'reasons'] },
    { id: 'spend', label: 'Spend over time', tab: 'dashboard', target: 'dash-spend', keywords: ['spend', 'tokens', 'usage'] },
    { id: 'fleet', label: 'Fleet', tab: 'fleet', target: '', keywords: ['fleet', 'workers', 'agents', 'ready', 'health'] },
    { id: 'providers', label: 'Providers', tab: 'providers', target: '', keywords: ['providers', 'models', 'bindings', 'catalog'] },
    { id: 'projects', label: 'Projects', tab: 'projects', target: '', keywords: ['projects', 'strategy', 'workspace'] },
    { id: 'apply', label: 'Apply', tab: 'projects', target: 'projects-apply', keywords: ['apply', 'preview', 'save', 'strategy'] },
    { id: 'tooling', label: 'Tooling', tab: 'tooling', target: '', keywords: ['tooling', 'tools', 'rtk', 'jcodemunch'] },
    { id: 'architecture', label: 'Architecture', tab: 'architecture', target: '', keywords: ['architecture', 'orchestration', 'canvas', 'simulator', 'map'] },
    { id: 'settings', label: 'Settings', tab: 'settings', target: '', keywords: ['settings', 'config', 'configuration'] },
    { id: 'roles', label: 'AI Models & Agent Roles', tab: 'settings', target: 'settings-roles', keywords: ['roles', 'models', 'orchestrator', 'reviewer', 'hermes', 'jev', 'profiles'] }
  ];

  // Ctrl+K, or Cmd+K on macOS. Same modifier rules as tab-shortcuts.js:
  // platform modifier only, no shift/alt, not while composing or after
  // another handler already consumed the event.
  function openKey(event, platform) {
    if (!event || event.defaultPrevented || event.isComposing) return false;
    if (event.shiftKey || event.altKey) return false;
    var isK;
    if (typeof event.key === 'string' && event.key !== '') {
      isK = event.key.length === 1 && event.key.toLowerCase() === 'k';
    } else {
      isK = event.code === 'KeyK';
    }
    if (!isK) return false;
    if (platform === 'macos') return !!(event.metaKey && !event.ctrlKey);
    return !!(event.ctrlKey && !event.metaKey);
  }

  function norm(value) {
    return String(value == null ? '' : value).toLowerCase();
  }

  function entryById(list, id) {
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].id === id) return list[i];
    }
    return null;
  }

  function startsQuery(entry, q) {
    if (norm(entry.label).indexOf(q) === 0) return true;
    var kws = entry.keywords || [];
    for (var i = 0; i < kws.length; i++) {
      if (norm(kws[i]).indexOf(q) === 0) return true;
    }
    return false;
  }

  function containsQuery(entry, q) {
    if (norm(entry.label).indexOf(q) !== -1) return true;
    var kws = entry.keywords || [];
    for (var i = 0; i < kws.length; i++) {
      if (norm(kws[i]).indexOf(q) !== -1) return true;
    }
    return false;
  }

  // Case-insensitive match on label and keywords. An empty query keeps the
  // entry order with recents first; otherwise prefix matches come before
  // substring matches, stable within each group.
  function filter(entries, query, recents) {
    var list = Array.isArray(entries) ? entries.slice() : [];
    var q = norm(query).trim();
    if (!q) {
      var rec = Array.isArray(recents) ? recents : readRecents();
      var seen = {};
      var first = [];
      var rest = [];
      var i;
      for (i = 0; i < rec.length; i++) seen[rec[i]] = true;
      var pushed = {};
      for (i = 0; i < rec.length; i++) {
        if (pushed[rec[i]]) continue;
        pushed[rec[i]] = true;
        var hit = entryById(list, rec[i]);
        if (hit) first.push(hit);
      }
      for (i = 0; i < list.length; i++) {
        if (!seen[list[i].id]) rest.push(list[i]);
      }
      return first.concat(rest);
    }
    var prefix = [];
    var sub = [];
    for (var j = 0; j < list.length; j++) {
      if (startsQuery(list[j], q)) prefix.push(list[j]);
      else if (containsQuery(list[j], q)) sub.push(list[j]);
    }
    return prefix.concat(sub);
  }

  // Which fact feeds each section that has a signal. No other id gets a dot.
  var STATUS_SOURCE = {
    dashboard: 'decisions',
    'needs-op': 'decisions',
    projects: 'pendingProjects',
    fleet: 'attentionAgents'
  };

  function statusFor(id, facts) {
    var key = Object.prototype.hasOwnProperty.call(STATUS_SOURCE, id) ? STATUS_SOURCE[id] : null;
    if (!key) return { level: '', count: 0 };
    var raw = facts ? facts[key] : undefined;
    var n = (typeof raw === 'number' && isFinite(raw)) ? Math.floor(raw) : NaN;
    if (!isFinite(n)) return { level: '', count: 0 };
    return { level: n > 0 ? 'attention' : '', count: n };
  }

  function readRecents() {
    try {
      if (typeof localStorage === 'undefined') return [];
      var raw = localStorage.getItem(RECENT_KEY);
      if (!raw) return [];
      var arr = JSON.parse(raw);
      if (!Array.isArray(arr)) return [];
      return arr.filter(function (v) { return typeof v === 'string'; });
    } catch (err) {
      return [];
    }
  }

  // Most recent first, no duplicates, capped at max. Persists the result;
  // storage failures never break the palette.
  function pushRecent(list, id, max) {
    var cap = (typeof max === 'number' && isFinite(max)) ? Math.floor(max) : DEFAULT_MAX_RECENT;
    if (!(cap > 0)) {
      try {
        if (typeof localStorage !== 'undefined') localStorage.setItem(RECENT_KEY, JSON.stringify([]));
      } catch (err) { /* recents are a nicety */ }
      return [];
    }
    var out = [];
    if (typeof id === 'string' && id !== '') out.push(id);
    var src = Array.isArray(list) ? list : [];
    for (var i = 0; i < src.length && out.length < cap; i++) {
      if (src[i] !== id && out.indexOf(src[i]) === -1) out.push(src[i]);
    }
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(RECENT_KEY, JSON.stringify(out));
    } catch (err) { /* recents are a nicety */ }
    return out;
  }

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function iconSvg(id) {
    try {
      var icons = root && root.A2M_ICONS;
      if (icons && typeof icons.svg === 'function') return icons.svg(id);
    } catch (err) { /* fall through to no icon */ }
    return '';
  }

  function capTab(tab) {
    var t = String(tab || '');
    return t ? t.charAt(0).toUpperCase() + t.slice(1) : t;
  }

  // Builds the dialog on first open. facts() and go(entry) are provided by
  // the page wiring; the dialog itself never fetches or mutates data.
  function mount(opts) {
    var o = opts || {};
    var getFacts = typeof o.facts === 'function' ? o.facts : function () { return {}; };
    var go = typeof o.go === 'function' ? o.go : function () {};
    var state = {
      backdrop: null, dialog: null, input: null, list: null,
      items: [], active: 0, opener: null, facts: {}
    };

    function hasDom() {
      return !!(root && root.document && typeof root.document.createElement === 'function');
    }

    function optionHtml(entry, selected, facts) {
      var st = statusFor(entry.id, facts);
      var status = st.level
        ? '<span class="a2m-palette-status"><span class="dot attention" aria-hidden="true"></span>' +
          '<span class="a2m-palette-count">' + esc(st.count) + '</span></span>'
        : '<span class="a2m-palette-status"></span>';
      return '<div class="a2m-palette-opt" role="option" id="a2m-palette-opt-' + esc(entry.id) + '"' +
        ' data-entry="' + esc(entry.id) + '" aria-selected="' + (selected ? 'true' : 'false') + '">' +
        '<span class="a2m-palette-icon" aria-hidden="true">' + iconSvg(entry.id) + '</span>' +
        '<span class="a2m-palette-label">' + esc(entry.label) + '</span>' +
        '<span class="a2m-palette-tab">' + esc(capTab(entry.tab)) + '</span>' +
        status + '</div>';
    }

    function render(query) {
      var recents = readRecents();
      state.items = filter(ENTRIES, query, recents);
      if (state.active >= state.items.length) state.active = 0;
      if (!state.items.length) {
        state.list.innerHTML = '<div class="a2m-palette-empty">No matching section</div>';
        state.input.removeAttribute('aria-activedescendant');
        return;
      }
      var html = '';
      for (var i = 0; i < state.items.length; i++) {
        html += optionHtml(state.items[i], i === state.active, state.facts);
      }
      state.list.innerHTML = html;
      state.input.setAttribute('aria-activedescendant', 'a2m-palette-opt-' + state.items[state.active].id);
      var selected = state.list.children[state.active];
      if (selected && typeof selected.scrollIntoView === 'function') {
        try { selected.scrollIntoView({ block: 'nearest' }); } catch (err) { /* keep selection visible is a nicety */ }
      }
    }

    function build() {
      var doc = root.document;
      var backdrop = doc.createElement('div');
      backdrop.className = 'a2m-palette-backdrop';
      backdrop.hidden = true;
      var dialog = doc.createElement('div');
      dialog.className = 'a2m-palette';
      dialog.setAttribute('role', 'dialog');
      dialog.setAttribute('aria-modal', 'true');
      dialog.setAttribute('aria-label', 'Go to');
      var input = doc.createElement('input');
      input.className = 'a2m-palette-input';
      input.setAttribute('type', 'text');
      input.setAttribute('role', 'combobox');
      input.setAttribute('aria-expanded', 'true');
      input.setAttribute('aria-controls', 'a2m-palette-list');
      input.setAttribute('aria-autocomplete', 'list');
      input.setAttribute('placeholder', 'Go to…');
      input.setAttribute('aria-label', 'Go to a section');
      var list = doc.createElement('div');
      list.className = 'a2m-palette-list';
      list.setAttribute('role', 'listbox');
      list.setAttribute('id', 'a2m-palette-list');
      list.setAttribute('aria-label', 'Sections');
      dialog.appendChild(input);
      dialog.appendChild(list);
      backdrop.appendChild(dialog);
      doc.body.appendChild(backdrop);

      input.addEventListener('input', function () {
        state.active = 0;
        render(input.value);
      });
      input.addEventListener('keydown', function (e) {
        if (!e) return;
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          if (!state.items.length) return;
          var n = state.items.length;
          state.active = e.key === 'ArrowDown'
            ? (state.active + 1) % n
            : (state.active - 1 + n) % n;
          render(input.value);
        } else if (e.key === 'Home') {
          e.preventDefault();
          state.active = 0;
          render(input.value);
        } else if (e.key === 'End') {
          e.preventDefault();
          state.active = Math.max(0, state.items.length - 1);
          render(input.value);
        } else if (e.key === 'Enter') {
          e.preventDefault();
          pickActive();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          close();
        }
      });
      list.addEventListener('click', function (e) {
        var t = e && e.target && e.target.closest ? e.target.closest('[data-entry]') : null;
        if (!t) return;
        pick(t.getAttribute('data-entry'));
      });
      list.addEventListener('mousemove', function (e) {
        var t = e && e.target && e.target.closest ? e.target.closest('[data-entry]') : null;
        if (!t) return;
        for (var i = 0; i < state.items.length; i++) {
          if (state.items[i].id === t.getAttribute('data-entry') && i !== state.active) {
            state.active = i;
            render(input.value);
            break;
          }
        }
      });
      backdrop.addEventListener('mousedown', function (e) {
        if (e && e.target === backdrop) close();
      });

      state.backdrop = backdrop;
      state.dialog = dialog;
      state.input = input;
      state.list = list;
    }

    function pick(id) {
      var entry = entryById(ENTRIES, id);
      if (!entry) return;
      close();
      pushRecent(readRecents(), entry.id);
      go(entry);
    }

    function pickActive() {
      if (!state.items.length) return;
      pick(state.items[state.active].id);
    }

    function open() {
      if (!hasDom()) return false;
      if (!state.backdrop) build();
      try {
        state.facts = getFacts() || {};
      } catch (err) {
        state.facts = {};
      }
      try {
        state.opener = root.document.activeElement || null;
      } catch (err) {
        state.opener = null;
      }
      state.active = 0;
      state.input.value = '';
      render('');
      state.backdrop.hidden = false;
      try { state.input.focus(); } catch (err) { /* focus is a nicety */ }
      return true;
    }

    function close() {
      if (!state.backdrop || state.backdrop.hidden) return;
      state.backdrop.hidden = true;
      var opener = state.opener;
      state.opener = null;
      if (opener && typeof opener.focus === 'function') {
        try { opener.focus(); } catch (err) { /* focus restore is a nicety */ }
      }
    }

    function isOpen() {
      return !!(state.backdrop && !state.backdrop.hidden);
    }

    return { open: open, close: close, isOpen: isOpen };
  }

  var api = {
    ENTRIES: ENTRIES,
    RECENT_KEY: RECENT_KEY,
    DEFAULT_MAX_RECENT: DEFAULT_MAX_RECENT,
    openKey: openKey,
    filter: filter,
    statusFor: statusFor,
    pushRecent: pushRecent,
    readRecents: readRecents,
    mount: mount
  };
  if (root) root.A2M_PALETTE = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
