import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

await import('../public/section-icons.js');
await import('../public/palette.js');

const ICONS = globalThis.A2M_ICONS;
const PAL = globalThis.A2M_PALETTE;
const { ENTRIES, openKey, filter, statusFor, pushRecent, readRecents } = PAL;

const readPublic = (file) => readFileSync(new URL('../public/' + file, import.meta.url), 'utf8');
const ids = (list) => list.map((e) => e.id);

// ---------- ENTRIES: the exact section table from the T5a brief ----------

test('ENTRIES lists every section and sub-section in order', () => {
  assert.deepEqual(
    ENTRIES.map((e) => [e.id, e.tab, e.target]),
    [
      ['dashboard', 'dashboard', ''],
      ['needs-op', 'dashboard', 'needs-op'],
      ['fleet-map', 'dashboard', 'dash-map'],
      ['live-activity', 'dashboard', 'dash-live'],
      ['agents', 'dashboard', 'dash-agents'],
      ['why-breaks', 'dashboard', 'dash-why'],
      ['spend', 'dashboard', 'dash-spend'],
      ['fleet', 'fleet', ''],
      ['providers', 'providers', ''],
      ['projects', 'projects', ''],
      ['apply', 'projects', 'projects-apply'],
      ['tooling', 'tooling', ''],
      ['architecture', 'architecture', ''],
      ['settings', 'settings', ''],
      ['roles', 'settings', 'settings-roles']
    ]
  );
  for (const e of ENTRIES) {
    assert.ok(e.label && typeof e.label === 'string', e.id + ' needs a label');
    assert.ok(Array.isArray(e.keywords) && e.keywords.length > 0, e.id + ' needs keywords');
  }
});

// ---------- openKey: Ctrl+K, Cmd+K on macOS, same rules as tab-shortcuts ----------

const ctrlK = (over = {}) => ({ key: 'k', ctrlKey: true, ...over });
const cmdK = (over = {}) => ({ key: 'k', metaKey: true, ...over });

test('openKey accepts the platform modifier only', () => {
  assert.equal(openKey(ctrlK(), 'windows'), true);
  assert.equal(openKey(ctrlK(), 'linux'), true);
  assert.equal(openKey(ctrlK(), 'other'), true);
  assert.equal(openKey({ key: 'K', ctrlKey: true }, 'windows'), true);
  assert.equal(openKey(cmdK(), 'macos'), true);
  assert.equal(openKey({ key: 'K', metaKey: true }, 'macos'), true);
  assert.equal(openKey(ctrlK(), 'macos'), false);
  assert.equal(openKey(cmdK(), 'windows'), false);
  assert.equal(openKey({ key: 'k', ctrlKey: true, metaKey: true }, 'windows'), false);
});

test('openKey ignores other keys and handled events', () => {
  for (const event of [
    ctrlK({ shiftKey: true }),
    ctrlK({ altKey: true }),
    ctrlK({ key: 'j' }),
    ctrlK({ key: 'k', defaultPrevented: true }),
    ctrlK({ key: 'k', isComposing: true }),
    { key: 'k' },
    {},
    undefined
  ]) {
    assert.equal(openKey(event, 'windows'), false, JSON.stringify(event));
  }
  assert.equal(openKey(cmdK({ shiftKey: true }), 'macos'), false);
  assert.equal(openKey(cmdK({ key: 'k', defaultPrevented: true }), 'macos'), false);
});

// ---------- filter: recents first, prefix before substring, stable ----------

test('empty query keeps entry order; recents move first without duplicates', () => {
  assert.deepEqual(ids(filter(ENTRIES, '')), ids(ENTRIES));
  assert.deepEqual(ids(filter(ENTRIES, '', [])), ids(ENTRIES));
  assert.deepEqual(
    ids(filter(ENTRIES, '', ['spend', 'fleet'])),
    ['spend', 'fleet', ...ids(ENTRIES).filter((id) => id !== 'spend' && id !== 'fleet')]
  );
  assert.deepEqual(
    ids(filter(ENTRIES, '', ['nope', 'spend', 'spend'])),
    ['spend', ...ids(ENTRIES).filter((id) => id !== 'spend')]
  );
});

test('prefix matches come before substring matches, stable within groups', () => {
  // providers/projects/roles match 'pro' by label or keyword prefix;
  // needs-op only contains it inside the 'approval' keyword, so it sorts last
  // even though it is the earliest entry of the four.
  assert.deepEqual(ids(filter(ENTRIES, 'pro')), ['providers', 'projects', 'roles', 'needs-op']);
  assert.deepEqual(ids(filter(ENTRIES, 'fleet')), ['fleet-map', 'fleet']);
  assert.deepEqual(ids(filter(ENTRIES, 'FLEET')), ids(filter(ENTRIES, 'fleet')));
  assert.deepEqual(ids(filter(ENTRIES, 'tokens')), ['spend']);
  assert.deepEqual(ids(filter(ENTRIES, 'zzz-no-match')), []);
  assert.deepEqual(ids(filter(ENTRIES, 'AGENTS')), ['agents', 'fleet']);
});

test('filter does not mutate the entry list', () => {
  const before = JSON.stringify(ENTRIES);
  filter(ENTRIES, 'pro', ['needs-op']);
  filter(ENTRIES, '', ['spend']);
  assert.equal(JSON.stringify(ENTRIES), before);
});

// ---------- statusFor: only the three sections with a signal ----------

test('statusFor maps each fact to exactly one rule', () => {
  const full = { decisions: 2, pendingProjects: 1, attentionAgents: 4 };
  assert.deepEqual(statusFor('dashboard', full), { level: 'attention', count: 2 });
  assert.deepEqual(statusFor('needs-op', full), { level: 'attention', count: 2 });
  assert.deepEqual(statusFor('projects', full), { level: 'attention', count: 1 });
  assert.deepEqual(statusFor('fleet', full), { level: 'attention', count: 4 });
  // Decisions never light up projects or fleet, and vice versa.
  assert.deepEqual(statusFor('projects', { decisions: 9 }), { level: '', count: 0 });
  assert.deepEqual(statusFor('fleet', { decisions: 9 }), { level: '', count: 0 });
  assert.deepEqual(statusFor('dashboard', { pendingProjects: 9, attentionAgents: 9 }), { level: '', count: 0 });
  for (const id of ['fleet-map', 'live-activity', 'agents', 'why-breaks', 'spend', 'providers', 'apply', 'tooling', 'architecture', 'settings', 'roles']) {
    assert.deepEqual(statusFor(id, full), { level: '', count: 0 }, id + ' must show no dot');
  }
});

test('statusFor treats zero and unknown facts as no dot', () => {
  assert.deepEqual(statusFor('dashboard', { decisions: 0 }), { level: '', count: 0 });
  assert.deepEqual(statusFor('projects', { pendingProjects: 0 }), { level: '', count: 0 });
  assert.deepEqual(statusFor('fleet', { attentionAgents: 0 }), { level: '', count: 0 });
  for (const facts of [{}, undefined, null, { decisions: '3' }, { decisions: NaN }, {}]) {
    assert.deepEqual(statusFor('dashboard', facts), { level: '', count: 0 });
    assert.deepEqual(statusFor('projects', facts), { level: '', count: 0 });
    assert.deepEqual(statusFor('fleet', facts), { level: '', count: 0 });
  }
  assert.deepEqual(statusFor('unknown-id', { decisions: 5 }), { level: '', count: 0 });
});

// ---------- pushRecent: dedupe, cap, persistence guarded ----------

test('pushRecent moves to front, dedupes, and caps the list', () => {
  assert.deepEqual(pushRecent([], 'a'), ['a']);
  assert.deepEqual(pushRecent(['a', 'b'], 'c'), ['c', 'a', 'b']);
  assert.deepEqual(pushRecent(['a', 'b'], 'a'), ['a', 'b']);
  assert.deepEqual(pushRecent(['a', 'a', 'b'], 'b'), ['b', 'a']);
  assert.deepEqual(pushRecent(['a', 'b', 'c'], 'd', 2), ['d', 'a']);
  assert.deepEqual(pushRecent(null, 'a'), ['a']);
  assert.deepEqual(pushRecent(['a'], 'b', 0), []);
  const six = pushRecent(['a', 'b', 'c', 'd', 'e'], 'f');
  assert.equal(six.length, 5);
  assert.deepEqual(six, ['f', 'a', 'b', 'c', 'd']);
});

test('pushRecent does not mutate its input and uses the recent key', () => {
  const list = ['a', 'b'];
  pushRecent(list, 'c');
  assert.deepEqual(list, ['a', 'b']);
  assert.equal(PAL.RECENT_KEY, 'a2m-palette-recent');
  assert.deepEqual(readRecents(), []);
});

// ---------- icons: one consistent outline set, a dot for unknowns ----------

const REQUIRED_ATTRS = [
  'viewBox="0 0 24 24"',
  'fill="none"',
  'stroke="currentColor"',
  'stroke-width="1.75"',
  'stroke-linecap="round"',
  'stroke-linejoin="round"',
  'aria-hidden="true"'
];

test('every entry has an icon; the whole set shares the svg contract', () => {
  assert.deepEqual([...ICONS.names].sort(), ids(ENTRIES).slice().sort());
  for (const id of ids(ENTRIES)) {
    const s = ICONS.svg(id);
    assert.ok(s.startsWith('<svg '), id);
    assert.ok(s.endsWith('</svg>'), id);
    assert.equal(s.split('<svg').length - 1, 1, id + ' must be a single svg');
    assert.equal(s.split('</svg>').length - 1, 1, id + ' must be a single svg');
    for (const attr of REQUIRED_ATTRS) assert.ok(s.includes(attr), id + ' misses ' + attr);
    assert.ok(!s.includes('<text'), id + ' must have no text');
    assert.ok(!s.match(/#[0-9a-fA-F]{3,8}\b/), id + ' must have no colour');
    const shapes = s.match(/<(path|circle|rect|line|polyline|polygon|ellipse)\b/g) || [];
    assert.ok(shapes.length >= 1 && shapes.length <= 4, id + ' has ' + shapes.length + ' shapes');
  }
});

test('unknown icons return a neutral dot and never throw', () => {
  for (const name of ['unknown', 'nope', '', null, undefined]) {
    const s = ICONS.svg(name);
    assert.ok(s.startsWith('<svg '));
    assert.ok(s.includes('<circle'), 'unknown icon should be a dot');
  }
});

// ---------- page contract: targets, hooks, wiring, no new fetching ----------

test('every non-empty target exists as an id in index.html', () => {
  const html = readPublic('index.html');
  for (const e of ENTRIES) {
    if (!e.target) continue;
    assert.ok(html.includes('id="' + e.target + '"'), e.id + ' target #' + e.target + ' missing');
  }
});

test('index.html loads the palette styles and scripts before app.js', () => {
  const html = readPublic('index.html');
  const cssLink = html.indexOf('<link rel="stylesheet" href="/palette.css" />');
  const titlebarCss = html.indexOf('<link rel="stylesheet" href="/titlebar.css" />');
  const iconsTag = html.indexOf('<script src="/section-icons.js" defer></script>');
  const paletteTag = html.indexOf('<script src="/palette.js" defer></script>');
  const tabkeysTag = html.indexOf('<script src="/tab-shortcuts.js" defer></script>');
  const appTag = html.indexOf('<script src="/app.js" defer></script>');
  assert.ok(cssLink !== -1 && titlebarCss !== -1 && cssLink > titlebarCss);
  for (const tag of [iconsTag, paletteTag]) assert.ok(tag !== -1);
  assert.ok(tabkeysTag < iconsTag && iconsTag < paletteTag && paletteTag < appTag);
});

test('palette.css uses tokens only, glass behind @supports, no motion when reduced', () => {
  const css = readPublic('palette.css');
  assert.ok(!css.match(/#[0-9a-fA-F]{3,8}\b/), 'no hex values allowed');
  assert.ok(!css.includes('backdrop-filter: blur') || css.includes('@supports'), 'glass blur needs @supports');
  assert.match(css, /@supports\s*\(backdrop-filter:/);
  for (const token of ['--surface', '--border', '--input-bg', '--text-primary', '--mono', '--glow-selection', '--dur-base', '--ease-spring']) {
    assert.ok(css.includes('var(' + token + ')'), 'missing token ' + token);
  }
  assert.match(css, /border:\s*var\(--border-w\)\s+solid\s+var\(--border\)/);
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  const reduced = css.slice(css.indexOf('prefers-reduced-motion'));
  assert.ok(reduced.includes('transition: none') && reduced.includes('animation: none'));
  assert.ok(css.includes('.a2m-palette-backdrop[hidden]'));
});

test('app.js wiring opens the palette on Ctrl/Cmd+K with page facts', () => {
  const app = readPublic('app.js');
  assert.ok(app.includes('A2M_PALETTE.openKey'));
  assert.ok(app.includes('A2M_LAST_DECISIONS'));
  assert.ok(app.includes('A2M_LAST_PENDING_PROJECTS'));
  assert.ok(app.includes('dashAttentionIds().length'));
  assert.ok(app.includes("hashTarget('#' + entry.tab)"));
  assert.ok(app.includes('prefers-reduced-motion'));
  assert.ok(app.includes('a2m-palette-recent') === false, 'the storage key lives in palette.js, not app.js');
});

test('the palette adds no server endpoint and no fetching', () => {
  for (const file of ['palette.js', 'section-icons.js']) {
    const src = readPublic(file);
    assert.ok(!src.includes('fetch('), file + ' must not fetch');
  }
  const app = readPublic('app.js');
  const wiringStart = app.indexOf('Command palette (T5a)');
  const wiringEnd = app.indexOf('let ARCH_RESIZE', wiringStart);
  const wiring = app.slice(wiringStart, wiringEnd === -1 ? undefined : wiringEnd);
  assert.ok(wiringStart !== -1 && wiringEnd !== -1, 'palette wiring block missing');
  assert.ok(!wiring.includes('fetch('), 'palette wiring must not fetch');
});

test('mount is exported and stays inert without a DOM', () => {
  assert.equal(typeof PAL.mount, 'function');
  const ctl = PAL.mount({ facts: () => ({}), go: () => {} });
  assert.equal(ctl.open(), false);
  assert.equal(ctl.isOpen(), false);
});

// ---------- T5a fix 1: B1 focus containment, B2 repeated open (stub DOM) ----------

function makeStubDoc() {
  const doc = {
    activeElement: null,
    _listeners: {},
    addEventListener(type, fn) {
      (this._listeners[type] ||= []).push(fn);
    },
    createElement(tag) {
      return makeStubEl(String(tag).toUpperCase(), doc);
    },
    body: null
  };
  doc.body = makeStubEl('BODY', doc);
  return doc;
}

function makeStubEl(tag, doc) {
  const el = {
    tagName: tag,
    children: [],
    parentNode: null,
    hidden: false,
    disabled: false,
    value: '',
    selected: false,
    className: '',
    innerHTML: '',
    _attrs: {},
    _listeners: {},
    _doc: doc,
    addEventListener(type, fn) {
      (this._listeners[type] ||= []).push(fn);
    },
    setAttribute(k, v) { this._attrs[k] = String(v); },
    getAttribute(k) {
      return Object.prototype.hasOwnProperty.call(this._attrs, k) ? this._attrs[k] : null;
    },
    removeAttribute(k) { delete this._attrs[k]; },
    appendChild(child) {
      child.parentNode = this;
      this.children.push(child);
      return child;
    },
    contains(node) {
      let cur = node;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode;
      }
      return false;
    },
    querySelectorAll() {
      const out = [];
      const walk = (n) => {
        for (const c of n.children) {
          const ti = typeof c.getAttribute === 'function' ? c.getAttribute('tabindex') : null;
          const focusableTag = c.tagName === 'INPUT' || c.tagName === 'BUTTON' ||
            c.tagName === 'SELECT' || c.tagName === 'TEXTAREA' || c.tagName === 'A';
          if ((focusableTag || (ti !== null && ti !== '-1')) && !c.disabled && !c.hidden) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    },
    closest() { return null; },
    focus() { this._doc.activeElement = this; },
    select() { this.selected = true; }
  };
  return el;
}

// Fires listeners on the element and bubbles up through its parents,
// like a real keydown bubbling from the input to the dialog.
function fireStub(el, type, over = {}) {
  const e = { target: el, ...over };
  if (typeof e.preventDefault !== 'function') {
    e.preventDefault = () => { e.defaultPrevented = true; };
  }
  let cur = el;
  while (cur) {
    for (const fn of [...((cur._listeners && cur._listeners[type]) || [])]) fn.call(cur, e);
    cur = cur.parentNode;
  }
  return e;
}

function fireDocStub(doc, type, over = {}) {
  const e = { ...over };
  if (typeof e.preventDefault !== 'function') e.preventDefault = () => {};
  for (const fn of [...((doc._listeners && doc._listeners[type]) || [])]) fn.call(doc, e);
  return e;
}

function withStubDoc(fn) {
  const prev = globalThis.document;
  const doc = makeStubDoc();
  globalThis.document = doc;
  try {
    return fn(doc);
  } finally {
    if (prev === undefined) delete globalThis.document;
    else globalThis.document = prev;
  }
}

function openStubPalette(doc) {
  const ctl = PAL.mount({ facts: () => ({}), go: () => {} });
  const outside = doc.createElement('button');
  doc.body.appendChild(outside);
  outside.focus();
  assert.equal(ctl.open(), true);
  const backdrop = doc.body.children[doc.body.children.length - 1];
  const dialog = backdrop.children[0];
  const input = dialog.children[0];
  const list = dialog.children[1];
  assert.equal(doc.activeElement, input);
  return { ctl, outside, backdrop, dialog, input, list };
}

test('B1: Tab and Shift+Tab from the input keep focus inside the dialog', () => {
  withStubDoc((doc) => {
    const { dialog, input } = openStubPalette(doc);
    const tab = fireStub(input, 'keydown', { key: 'Tab', shiftKey: false });
    assert.equal(tab.defaultPrevented, true);
    assert.equal(doc.activeElement, input);
    assert.ok(dialog.contains(doc.activeElement));
    const shiftTab = fireStub(input, 'keydown', { key: 'Tab', shiftKey: true });
    assert.equal(shiftTab.defaultPrevented, true);
    assert.equal(doc.activeElement, input);
    assert.ok(dialog.contains(doc.activeElement));
  });
});

test('B1: Escape on an element inside the dialog closes it', () => {
  withStubDoc((doc) => {
    const { ctl, dialog } = openStubPalette(doc);
    fireStub(dialog.children[1], 'keydown', { key: 'Escape' });
    assert.equal(ctl.isOpen(), false);
    assert.ok(dialog);
  });
});

test('B1: focusin on an outside element returns focus to the input', () => {
  withStubDoc((doc) => {
    const { ctl, outside, input } = openStubPalette(doc);
    outside.focus();
    assert.equal(doc.activeElement, outside);
    fireDocStub(doc, 'focusin', { target: outside });
    assert.equal(doc.activeElement, input);
    assert.equal(ctl.isOpen(), true);
  });
});

// ---------- T5a fix 2: yield to another modal dialog (e.g. #wait-modal) ----------

function addStubModal(doc, { hiddenAncestor = false } = {}) {
  const wrap = doc.createElement('div');
  if (hiddenAncestor) wrap.setAttribute('hidden', '');
  const panel = doc.createElement('div');
  panel.setAttribute('role', 'alertdialog');
  panel.setAttribute('aria-modal', 'true');
  wrap.appendChild(panel);
  doc.body.appendChild(wrap);
  return { wrap, panel };
}

test('fix2: open() does nothing while another modal dialog is showing', () => {
  withStubDoc((doc) => {
    const ctl = PAL.mount({ facts: () => ({}), go: () => {} });
    const outside = doc.createElement('button');
    doc.body.appendChild(outside);
    outside.focus();
    addStubModal(doc);
    assert.equal(ctl.open(), false);
    assert.equal(ctl.isOpen(), false);
    assert.equal(doc.activeElement, outside);
  });
});

test('fix2: a hidden modal (inside a hidden ancestor) does not block open()', () => {
  withStubDoc((doc) => {
    const ctl = PAL.mount({ facts: () => ({}), go: () => {} });
    const outside = doc.createElement('button');
    doc.body.appendChild(outside);
    outside.focus();
    addStubModal(doc, { hiddenAncestor: true });
    assert.equal(ctl.open(), true);
    assert.equal(ctl.isOpen(), true);
    ctl.close();
  });
});

test('fix2: focusin on another modal closes the palette without moving focus', () => {
  withStubDoc((doc) => {
    const { ctl, outside } = openStubPalette(doc);
    const { panel } = addStubModal(doc);
    panel.focus();
    assert.equal(doc.activeElement, panel);
    fireDocStub(doc, 'focusin', { target: panel });
    assert.equal(ctl.isOpen(), false);
    assert.equal(doc.activeElement, panel);
    assert.notEqual(doc.activeElement, outside);
  });
});

// ---------- T5a fix 3: close when another modal appears without focus ----------

test('fix3 B1: a modal appearing without focus closes the palette via MutationObserver', () => {
  withStubDoc((doc) => {
    const prevMO = globalThis.MutationObserver;
    const watches = [];
    function StubMO(cb) { this.cb = cb; this.disconnected = false; watches.push(this); }
    StubMO.prototype.observe = function (target, options) { this.target = target; this.options = options; };
    StubMO.prototype.disconnect = function () { this.disconnected = true; };
    globalThis.MutationObserver = StubMO;
    try {
      const { ctl, outside, input } = openStubPalette(doc);
      assert.equal(watches.length, 1);
      const watch = watches[0];
      assert.equal(watch.target, doc.body);
      assert.deepEqual(watch.options, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['hidden', 'aria-modal']
      });
      // Another modal becomes visible with no focus change at all.
      const modal = addStubModal(doc);
      assert.equal(doc.activeElement, input);
      watch.cb();
      assert.equal(ctl.isOpen(), false);
      assert.equal(doc.activeElement, input);
      assert.equal(watch.disconnected, true);
      // Hiding the modal lets the palette open again, which observes again.
      modal.wrap.hidden = true;
      assert.equal(ctl.open(), true);
      assert.equal(watches.length, 2);
      assert.equal(watches[1].disconnected, false);
      // close() disconnects the observer.
      ctl.close();
      assert.equal(ctl.isOpen(), false);
      assert.equal(watches[1].disconnected, true);
      assert.equal(outside.hidden, false);
    } finally {
      if (prevMO === undefined) delete globalThis.MutationObserver;
      else globalThis.MutationObserver = prevMO;
    }
  });
});

// A stub focus() that behaves like a real one for trap testing: it moves
// activeElement and synchronously dispatches focusin to the document
// listeners with that element as the target, so both traps actually run.
// A fight fails instead of hanging: the 11th focus() call throws.
function installCountingFocus(doc, els) {
  const calls = { total: 0, per: new Map() };
  for (const el of els) {
    const prev = el.focus.bind(el);
    el.focus = () => {
      calls.total++;
      calls.per.set(el, (calls.per.get(el) || 0) + 1);
      if (calls.total > 10) throw new Error('focus fight: more than 10 focus() calls');
      prev();
      fireDocStub(doc, 'focusin', { target: el });
    };
  }
  return calls;
}

// The wait dialog's keep handler, copied verbatim from public/app.js
// openWaitModal (lines 10930-10959): `keep` is lines 10954-10957 and its
// `document.addEventListener('focusin', keep)` is line 10959. `el` stands
// in for $('#wait-modal'); `.wait-panel` resolves to the stub panel.
function installWaitKeep(wrap, waitPanel) {
  const el = wrap;
  el.querySelector = (sel) => (sel === '.wait-panel' ? waitPanel : null);
  const keep = (ev) => {
    const panel = el && el.querySelector('.wait-panel');
    if (panel && !panel.contains(ev.target)) panel.focus();
  };
  document.addEventListener('focusin', keep);
}

// The three tests below replace the removed fix2 test
// 'fix2: the palette and wait traps settle in at most 2 moves', whose stub
// focus() never dispatched focusin, so both traps could never run.

test('fix3 B2 case 1: wait dialog visible first, then the open shortcut: palette stays closed', () => {
  withStubDoc((doc) => {
    const { ctl, outside, input } = openStubPalette(doc);
    ctl.close();
    const modal = addStubModal(doc);
    installWaitKeep(modal.wrap, modal.panel);
    const calls = installCountingFocus(doc, [input, modal.panel, outside]);
    assert.equal(ctl.open(), false);
    assert.equal(ctl.isOpen(), false);
    assert.equal(calls.total, 0);
    assert.equal(doc.activeElement, outside);
  });
});

test('fix3 B2 case 2: palette open first, wait dialog appears and focuses: 1 move, palette closed', () => {
  withStubDoc((doc) => {
    const { ctl, input } = openStubPalette(doc);
    const modal = addStubModal(doc);
    installWaitKeep(modal.wrap, modal.panel);
    const calls = installCountingFocus(doc, [input, modal.panel]);
    // The wait dialog appears and takes focus while the palette is open.
    modal.panel.focus();
    assert.equal(calls.total, 1);
    assert.equal(ctl.isOpen(), false);
    assert.equal(doc.activeElement, modal.panel);
    // A repeated focusin on the wait panel moves nothing further.
    fireDocStub(doc, 'focusin', { target: modal.panel });
    assert.equal(calls.total, 1);
    assert.equal(doc.activeElement, modal.panel);
  });
});

test('fix3 B2 case 3: palette closed, focus moving outside both triggers no palette calls', () => {
  withStubDoc((doc) => {
    const { ctl, outside, input } = openStubPalette(doc);
    ctl.close();
    const modal = addStubModal(doc);
    installWaitKeep(modal.wrap, modal.panel);
    const second = doc.createElement('button');
    doc.body.appendChild(second);
    const calls = installCountingFocus(doc, [input, modal.panel, outside, second]);
    outside.focus();
    second.focus();
    assert.equal(calls.per.get(input) || 0, 0);
    assert.ok(calls.total <= 4);
    assert.equal(ctl.isOpen(), false);
  });
});

test('B2: open(); open(); close() returns focus to the original opener', () => {
  withStubDoc((doc) => {
    const { ctl, outside, input } = openStubPalette(doc);
    input.value = 'need';
    assert.equal(ctl.open(), true);
    assert.equal(doc.activeElement, input);
    assert.equal(input.selected, true);
    assert.equal(input.value, 'need');
    ctl.close();
    assert.equal(doc.activeElement, outside);
  });
});
