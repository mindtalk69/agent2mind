import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

await import('../public/titlebar.js');
const TB = globalThis.A2M_TITLEBAR;

const ALLOWED = new Set([
  'oa2m_window_minimize',
  'oa2m_window_toggle_maximize',
  'oa2m_window_close',
  'oa2m_window_start_drag',
  'oa2m_window_state',
  'oa2m_change_server',
  'oa2m_forget_saved',
  'oa2m_chrome_ready'
]);
const seenNames = [];

// Guard: an implementation bug must fail an assertion, never crash the file.
const unhandled = [];
process.on('unhandledRejection', (err) => { unhandled.push(err); });

/* ---------- minimal selector engine ----------
 * Supports tag, #id, .class, [attr], [attr="value"], comma lists and
 * descendant combinators: everything the script uses in matches(),
 * querySelector() and querySelectorAll(). */
function parseToken(token) {
  const out = { tag: null, id: null, classes: [], attrs: [] };
  let i = 0;
  const tagM = /^[a-zA-Z][\w-]*/.exec(token);
  if (tagM) { out.tag = tagM[0].toLowerCase(); i = tagM[0].length; }
  while (i < token.length) {
    const c = token[i];
    if (c === '#') {
      const m = /^#([\w-]+)/.exec(token.slice(i));
      if (!m) throw new Error('bad selector: ' + token);
      out.id = m[1]; i += m[0].length;
    } else if (c === '.') {
      const m = /^\.([\w-]+)/.exec(token.slice(i));
      if (!m) throw new Error('bad selector: ' + token);
      out.classes.push(m[1]); i += m[0].length;
    } else if (c === '[') {
      const m = /^\[([\w-]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]/.exec(token.slice(i));
      if (!m) throw new Error('bad selector: ' + token);
      const value = m[2] !== undefined ? m[2] : (m[3] !== undefined ? m[3] : m[4]);
      out.attrs.push({ name: m[1], value }); i += m[0].length;
    } else {
      throw new Error('bad selector: ' + token);
    }
  }
  return out;
}

function matchesToken(node, t) {
  if (!node || node.nodeType !== 1) return false;
  if (t.tag && (!node.tagName || node.tagName.toLowerCase() !== t.tag)) return false;
  if (t.id && node.id !== t.id) return false;
  if (t.classes.length) {
    const got = String(node.className || '').split(/\s+/).filter(Boolean);
    for (const c of t.classes) if (!got.includes(c)) return false;
  }
  for (const a of t.attrs) {
    const v = node.getAttribute(a.name);
    if (v === null) return false;
    if (a.value !== undefined && v !== a.value) return false;
  }
  return true;
}

function matchesChain(node, parts) {
  if (!matchesToken(node, parts[parts.length - 1])) return false;
  let current = node.parentNode;
  for (let i = parts.length - 2; i >= 0; i--) {
    let found = false;
    while (current) {
      if (matchesToken(current, parts[i])) { found = true; current = current.parentNode; break; }
      current = current.parentNode;
    }
    if (!found) return false;
  }
  return true;
}

function matchesSelector(node, selector) {
  return String(selector).split(',').map((s) => s.trim()).filter(Boolean)
    .some((chain) => matchesChain(node, chain.split(/\s+/).map(parseToken)));
}

function descendants(root) {
  const out = [];
  const walk = (node) => {
    for (const kid of node.children) {
      if (kid.nodeType === 1) out.push(kid);
      walk(kid);
    }
  };
  walk(root);
  return out;
}

function queryAllFrom(root, selector) {
  return descendants(root).filter((n) => matchesSelector(n, selector));
}

/* ---------- fake DOM ---------- */
function makeEmitter(obj) {
  obj._listeners = new Map();
  obj.addEventListener = (type, fn) => {
    if (!obj._listeners.has(type)) obj._listeners.set(type, []);
    obj._listeners.get(type).push(fn);
  };
  obj.removeEventListener = (type, fn) => {
    const list = obj._listeners.get(type) || [];
    obj._listeners.set(type, list.filter((f) => f !== fn));
  };
  obj.listenerCount = (type) => {
    if (type) return (obj._listeners.get(type) || []).length;
    let n = 0;
    for (const list of obj._listeners.values()) n += list.length;
    return n;
  };
  obj.dispatch = (type, event) => {
    const ev = Object.assign({ target: obj, preventDefault() {} }, event);
    for (const fn of [...(obj._listeners.get(type) || [])]) fn(ev);
    return ev;
  };
  return obj;
}

function makeNode(doc, tagName, isText) {
  const node = {
    nodeType: isText ? 3 : 1,
    tagName: isText ? undefined : String(tagName).toUpperCase(),
    children: [],
    parentNode: null,
    id: '',
    className: '',
    textContent: '',
    hidden: false,
    disabled: false,
    type: '',
    _attrs: new Map(),
    _doc: doc,
    get firstChild() { return this.children[0] || null; },
    get nextSibling() {
      if (!this.parentNode) return null;
      const sibs = this.parentNode.children;
      const i = sibs.indexOf(this);
      return i >= 0 && i + 1 < sibs.length ? sibs[i + 1] : null;
    }
  };
  makeEmitter(node);
  node.setAttribute = (k, v) => {
    node._attrs.set(k, String(v));
    if (k === 'id') node.id = String(v);
    if (k === 'class') node.className = String(v);
  };
  node.getAttribute = (k) => {
    if (k === 'id') return node.id || null;
    if (k === 'class') return node.className || null;
    return node._attrs.has(k) ? node._attrs.get(k) : null;
  };
  node.appendChild = (kid) => {
    if (kid.parentNode) kid.parentNode.removeChild(kid);
    kid.parentNode = node;
    node.children.push(kid);
    return kid;
  };
  node.insertBefore = (kid, ref) => {
    if (ref === null || ref === undefined) return node.appendChild(kid);
    if (ref.parentNode !== node) throw new Error('NotFoundError: reference node is not a child');
    if (kid.parentNode) kid.parentNode.removeChild(kid);
    kid.parentNode = node;
    node.children.splice(node.children.indexOf(ref), 0, kid);
    return kid;
  };
  node.removeChild = (kid) => {
    const i = node.children.indexOf(kid);
    if (i < 0) throw new Error('NotFoundError: node is not a child');
    node.children.splice(i, 1);
    if (kid.parentNode === node) kid.parentNode = null;
    return kid;
  };
  node.matches = (selector) => matchesSelector(node, selector);
  node.querySelectorAll = (selector) => queryAllFrom(node, selector);
  node.querySelector = (selector) => queryAllFrom(node, selector)[0] || null;
  node.focus = () => { doc.activeElement = node; };
  return node;
}

function makeDoc() {
  const doc = { activeElement: null };
  makeEmitter(doc);
  const html = makeNode(doc, 'html');
  const body = makeNode(doc, 'body');
  html.appendChild(body);
  doc.documentElement = html;
  doc.body = body;
  doc.createElement = (tag) => makeNode(doc, tag);
  doc.createElementNS = (ns, tag) => makeNode(doc, tag);
  doc.createTextNode = (text) => {
    const t = makeNode(doc, '', true);
    t.textContent = String(text);
    return t;
  };
  const findById = (root, id) => {
    if (root.nodeType === 1 && root.id === id) return root;
    for (const kid of root.children) {
      const hit = findById(kid, id);
      if (hit) return hit;
    }
    return null;
  };
  doc.getElementById = (id) => findById(html, id);
  doc.querySelectorAll = (selector) => queryAllFrom(html, selector);
  doc.querySelector = (selector) => queryAllFrom(html, selector)[0] || null;
  return doc;
}

function makeWin(platform) {
  const win = {};
  makeEmitter(win);
  if (platform) win.__OA2M__ = { shell: true, platform };
  win.location = {};
  return win;
}

function makeStorage(initial) {
  const m = new Map(Object.entries(initial || {}));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); }
  };
}

/* ---------- fake timers + clock ---------- */
function stubTimers() {
  const prevSet = globalThis.setTimeout;
  const prevClear = globalThis.clearTimeout;
  let nextId = 1;
  const pending = new Map();
  globalThis.setTimeout = (fn) => { const id = nextId++; pending.set(id, fn); return id; };
  globalThis.clearTimeout = (id) => { pending.delete(id); };
  return {
    pending,
    get scheduled() { return nextId - 1; },
    runAll() {
      const fns = [...pending.values()];
      pending.clear();
      for (const fn of fns) fn();
    },
    restore() { globalThis.setTimeout = prevSet; globalThis.clearTimeout = prevClear; }
  };
}

function stubMutationObserver() {
  const prev = globalThis.MutationObserver;
  const instances = [];
  class FakeObserver {
    constructor(cb) { this.cb = cb; this.targets = []; this.disconnected = false; instances.push(this); }
    observe(target) { this.targets.push(target); }
    disconnect() { this.disconnected = true; }
  }
  globalThis.MutationObserver = FakeObserver;
  return {
    instances,
    restore() {
      if (prev === undefined) delete globalThis.MutationObserver;
      else globalThis.MutationObserver = prev;
    }
  };
}

const flush = async (rounds) => {
  for (let i = 0; i < (rounds || 6); i++) await new Promise((r) => setImmediate(r));
};

/* A manually settled promise, for holding the handshake or a state call open. */
function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

/* Build a dashboard body: workspace labels, the three movable status nodes
 * (each in its own wrapper so restore-to-parent is checkable), and the
 * dashboard overflow popover used by the native-titlebar fallback. */
function buildBody(doc, opts) {
  opts = opts || {};
  const body = doc.body;
  const machine = doc.createElement('div');
  machine.id = 'machine'; machine.textContent = opts.machine || 'myhost';
  const orca = doc.createElement('div');
  orca.id = 'orca'; orca.textContent = opts.orca || '/repo';
  body.appendChild(machine);
  body.appendChild(orca);
  const wrappers = [];
  const mk = (tag, id, cls) => {
    const w = doc.createElement('div');
    const n = doc.createElement(tag);
    if (id) n.id = id;
    if (cls) n.className = cls;
    w.appendChild(n);
    body.appendChild(w);
    wrappers.push(w);
    return n;
  };
  const overall = mk('div', 'overall-status');
  const notices = mk('div', null, 'notices-wrap');
  const drift = mk('div', 'drift-chip');
  let pop = null;
  if (opts.headerMenu) {
    const header = doc.createElement('div');
    header.id = 'header-menu';
    pop = doc.createElement('div');
    pop.className = 'overflow-pop';
    const existing = doc.createElement('button');
    existing.textContent = 'Existing entry';
    pop.appendChild(existing);
    header.appendChild(pop);
    body.appendChild(header);
  }
  return { machine, orca, overall, notices, drift, wrappers, pop, body };
}

/* One init() run with everything injected and recorded. */
function setup(platform, opts) {
  opts = opts || {};
  const timers = stubTimers();
  const mo = stubMutationObserver();
  const doc = makeDoc();
  const refs = buildBody(doc, opts);
  // Defect 2 variants: the three moved nodes as siblings in one parent,
  // either adjacent or separated by whitespace text nodes.
  if (opts.adjacent) {
    const p = doc.createElement('div');
    p.id = 'shared-status-parent';
    doc.body.appendChild(p);
    p.appendChild(refs.overall);
    if (opts.adjacent === 'spaced') p.appendChild(doc.createTextNode(' '));
    p.appendChild(refs.notices);
    if (opts.adjacent === 'spaced') p.appendChild(doc.createTextNode('\n  '));
    p.appendChild(refs.drift);
    refs.shared = p;
    refs.before = p.children.slice();
  }
  const win = makeWin(platform);
  const storage = makeStorage(opts.storage);
  const calls = [];
  const stateResponses = opts.stateResponses ? [...opts.stateResponses] : null;
  const invoke = (name) => {
    calls.push(name);
    seenNames.push(name);
    if (name === 'oa2m_chrome_ready' && typeof opts.onChromeReady === 'function') {
      return opts.onChromeReady(calls);
    }
    if (name === 'oa2m_window_state' && typeof opts.onState === 'function') {
      return opts.onState(calls);
    }
    if (opts.failNames && opts.failNames.includes(name)) {
      return Promise.reject(new Error(opts.failMessage || 'https://old.example/rejected'));
    }
    if (name === 'oa2m_window_state' && stateResponses) {
      return Promise.resolve(stateResponses.length ? stateResponses.shift() : { maximized: false, focused: true });
    }
    if (name === 'oa2m_window_state') return Promise.resolve({ maximized: false, focused: true });
    return Promise.resolve('ok');
  };
  let t = opts.t0 || 1000000;
  const clock = { now: () => t, advance: (ms) => { t += ms; } };
  let reloaded = 0;
  const result = TB.init({
    win, doc, storage, invoke,
    reload: () => { reloaded++; },
    now: clock.now
  });
  const api = {
    timers, mo, doc, win, storage, calls, clock, refs, result,
    reloaded: () => reloaded,
    restore() { timers.restore(); mo.restore(); }
  };
  return api;
}

function names(calls, name) {
  return calls.filter((n) => n === name);
}

function childClasses(el) {
  return el.children.filter((k) => k.nodeType === 1).map((k) => k.className);
}

/* 1. Browser tab: no __OA2M__, nothing happens. */
test('browser tab without __OA2M__: init returns null and changes nothing', async () => {
  const s = setup(null);
  try {
    assert.equal(s.result, null);
    assert.equal(s.calls.length, 0);
    assert.equal(s.win.listenerCount(), 0);
    assert.equal(s.doc.listenerCount(), 0);
    assert.equal(s.mo.instances.length, 0);
    assert.equal(s.doc.body.children.length, 5, 'machine, orca + three wrappers unchanged');
    assert.equal(s.doc.getElementById('oa2m-titlebar'), null);
    assert.equal(s.doc.documentElement.getAttribute('data-oa2m-chrome'), null);
  } finally { s.restore(); }
});

/* 2. Windows DOM contract. */
test('windows: root, order, attributes, controls and moved status nodes', async () => {
  const s = setup('windows');
  try {
    await flush();
    const bar = s.result.bar;
    assert.ok(bar, 'bar is drawn');
    assert.equal(s.doc.body.firstChild, bar, 'root is the first child of body');
    assert.equal(bar.id, 'oa2m-titlebar');
    assert.equal(bar.className, 'oa2m-titlebar');
    assert.equal(bar.getAttribute('data-platform'), 'windows');
    assert.equal(bar.getAttribute('data-maximized'), 'false');
    assert.equal(bar.getAttribute('data-focused'), 'true');
    assert.equal(bar.getAttribute('aria-label'), 'Window title bar');
    assert.ok(bar.matches('[data-oa2m-drag]'), 'root is a drag region');
    assert.equal(s.doc.documentElement.getAttribute('data-oa2m-chrome'), 'on');
    assert.deepEqual(childClasses(bar), [
      'oa2m-tb-brand', 'oa2m-tb-ws', 'oa2m-tb-center',
      'oa2m-tb-status', 'oa2m-tb-more-wrap', 'oa2m-tb-controls', 'oa2m-tb-msg'
    ]);

    const brand = bar.querySelector('.oa2m-tb-brand');
    assert.ok(brand.matches('[data-oa2m-drag]'));
    const logo = brand.querySelector('.oa2m-tb-logo');
    assert.equal(logo.src, '/logo.svg');
    assert.equal(logo.alt, '');
    assert.equal(logo.width, 20);
    assert.equal(logo.height, 20);
    assert.equal(brand.querySelector('.oa2m-tb-name').textContent, 'agent2mind');

    const pill = bar.querySelector('.oa2m-tb-pill');
    assert.equal(pill.type, 'button');
    assert.equal(pill.getAttribute('aria-haspopup'), 'menu');
    assert.equal(pill.getAttribute('aria-expanded'), 'false');
    assert.equal(bar.querySelector('.oa2m-tb-ws-host').textContent, 'myhost');
    assert.equal(bar.querySelector('.oa2m-tb-ws-path').textContent, '/repo');
    const wsMenu = bar.querySelector('.oa2m-tb-ws').querySelector('.oa2m-tb-menu');
    assert.equal(wsMenu.getAttribute('role'), 'menu');
    assert.equal(wsMenu.hidden, true);
    const wsItems = wsMenu.querySelectorAll('[role="menuitem"]');
    assert.equal(wsItems.length, 2);
    assert.equal(wsItems[0].getAttribute('data-action'), 'current');
    assert.equal(wsItems[0].disabled, true);
    assert.equal(wsItems[0].getAttribute('aria-disabled'), 'true');
    assert.equal(wsItems[1].getAttribute('data-action'), 'change-server');
    assert.equal(wsItems[1].textContent, 'Change server…');

    const center = bar.querySelector('.oa2m-tb-center');
    assert.ok(center.matches('[data-oa2m-drag]'));
    assert.equal(center.getAttribute('data-slot'), 'palette');
    assert.equal(center.children.length, 0, 'center stays empty for T5');

    const status = bar.querySelector('.oa2m-tb-status');
    assert.ok(status.children.includes(s.refs.overall), 'same #overall-status node');
    assert.ok(status.children.includes(s.refs.notices), 'same .notices-wrap node');
    assert.ok(status.children.includes(s.refs.drift), 'same #drift-chip node');

    const more = bar.querySelector('.oa2m-tb-more');
    assert.equal(more.type, 'button');
    assert.equal(more.getAttribute('aria-label'), 'Window and server menu');
    assert.equal(more.textContent, '⋯');
    const moreMenu = bar.querySelector('.oa2m-tb-more-wrap').querySelector('.oa2m-tb-menu');
    const actions = moreMenu.querySelectorAll('[role="menuitem"]').map((n) => n.getAttribute('data-action'));
    assert.deepEqual(actions, ['reload', 'forget-saved', 'native-titlebar']);
    const nativeItem = moreMenu.querySelector('[data-action="native-titlebar"]');
    assert.equal(nativeItem.getAttribute('role'), 'menuitem', 'defect 3: plain menuitem');
    assert.equal(nativeItem.getAttribute('aria-checked'), null, 'defect 3: no aria-checked');

    const controls = bar.querySelector('.oa2m-tb-controls');
    const btns = controls.querySelectorAll('button');
    assert.deepEqual(btns.map((b) => b.getAttribute('data-action')), ['minimize', 'maximize', 'close']);
    for (const b of btns) {
      assert.equal(b.type, 'button');
      assert.ok(b.getAttribute('aria-label'), 'every control has a label');
      const svg = b.querySelector('svg');
      assert.ok(svg, 'every control has a glyph');
      assert.equal(svg.getAttribute('aria-hidden'), 'true');
    }

    const msg = bar.querySelector('.oa2m-tb-msg');
    assert.equal(msg.getAttribute('role'), 'status');
    assert.equal(msg.getAttribute('aria-live'), 'polite');
    assert.equal(msg.hidden, true);
    assert.equal(bar.children[bar.children.length - 1], msg, 'message is the last child');

    // In-bar native item stores the key and reloads.
    bar.dispatch('click', { target: nativeItem });
    assert.equal(s.storage.getItem('a2m-native-titlebar'), '1');
    assert.equal(s.reloaded(), 1);
  } finally { s.restore(); }
});

test('linux: platform attribute and window controls are drawn', async () => {
  const s = setup('linux');
  try {
    await flush();
    assert.ok(s.result.bar);
    assert.equal(s.result.bar.getAttribute('data-platform'), 'linux');
    assert.ok(s.result.bar.querySelector('.oa2m-tb-controls'));
    assert.ok(s.result.bar.querySelector('.oa2m-tb-more-wrap'));
    assert.equal(s.doc.body.firstChild, s.result.bar);
  } finally { s.restore(); }
});

/* 3. macOS: inset, no controls, no more menu. */
test('macos: inset present, no controls and no more menu', async () => {
  const s = setup('macos');
  try {
    await flush();
    const bar = s.result.bar;
    assert.ok(bar, 'bar is drawn on macos');
    assert.equal(bar.getAttribute('data-platform'), 'macos');
    assert.deepEqual(childClasses(bar), [
      'oa2m-tb-inset', 'oa2m-tb-brand', 'oa2m-tb-ws',
      'oa2m-tb-center', 'oa2m-tb-status', 'oa2m-tb-msg'
    ]);
    const inset = bar.querySelector('.oa2m-tb-inset');
    assert.ok(inset.matches('[data-oa2m-drag]'));
    assert.equal(bar.querySelector('.oa2m-tb-controls'), null);
    assert.equal(bar.querySelector('.oa2m-tb-more-wrap'), null);
    assert.equal(bar.querySelector('[data-action="native-titlebar"]'), null);
    assert.equal(names(s.calls, 'oa2m_chrome_ready').length, 1);
  } finally { s.restore(); }
});

/* 4. chrome_ready handshake cadence. */
test('chrome_ready fires once after drawing and again only on persisted pageshow', async () => {
  const s = setup('windows');
  try {
    await flush();
    assert.equal(names(s.calls, 'oa2m_chrome_ready').length, 1);
    s.win.dispatch('pageshow', { persisted: true });
    await flush();
    assert.equal(names(s.calls, 'oa2m_chrome_ready').length, 2);
    s.win.dispatch('pageshow', { persisted: false });
    await flush();
    assert.equal(names(s.calls, 'oa2m_chrome_ready').length, 2);
  } finally { s.restore(); }
});

/* 5. Handshake failure: full teardown, reverse restore, no retry. */
for (const adjacent of ['tight', 'spaced']) {
  test(`handshake failure (${adjacent} nodes): bar removed, nodes restored, listeners gone, no retry`, async () => {
    const s = setup('windows', { adjacent, failNames: ['oa2m_chrome_ready'] });
    try {
      const bar = s.result.bar;
      await flush();
      assert.equal(bar.parentNode, null, 'bar is removed');
      assert.equal(s.doc.getElementById('oa2m-titlebar'), null);
      assert.equal(s.refs.shared.children.length, s.refs.before.length, 'same child count');
      s.refs.before.forEach((kid, i) => {
        assert.equal(s.refs.shared.children[i], kid, `child ${i} back in its original position`);
      });
      assert.equal(s.refs.overall.parentNode, s.refs.shared);
      assert.equal(s.refs.notices.parentNode, s.refs.shared);
      assert.equal(s.refs.drift.parentNode, s.refs.shared);
      assert.equal(s.doc.documentElement.getAttribute('data-oa2m-chrome'), 'off');
      assert.equal(s.win.listenerCount(), 0, 'defect 1: no win listeners left');
      assert.equal(s.doc.listenerCount(), 0, 'defect 1: no doc listeners left');
      assert.ok(s.mo.instances.length > 0, 'observers were created');
      assert.ok(s.mo.instances.every((o) => o.disconnected), 'defect 1: observers disconnected');

      const count = s.calls.length;
      s.win.dispatch('pageshow', { persisted: true });
      s.win.dispatch('resize');
      s.win.dispatch('focus');
      await flush();
      s.timers.runAll();
      await flush();
      assert.equal(s.calls.length, count, 'defect 1: no further invoke calls after failure');
    } finally { s.restore(); }
  });
}

/* B1/S1: the handshake owns exactly one in-flight call, a failure before
 * acknowledgement tears down terminally, and continuations are inert after death. */

test('B1(a): failed first handshake tears down and never retries', async () => {
  const handshake = deferred();
  const s = setup('windows', {
    adjacent: 'tight',
    onChromeReady: () => handshake.promise
  });
  try {
    await flush();
    assert.equal(names(s.calls, 'oa2m_chrome_ready').length, 1, 'the first handshake is pending');
    const bar = s.result.bar;
    const pill = bar.querySelector('.oa2m-tb-pill');
    const more = bar.querySelector('.oa2m-tb-more');
    const wsMenu = bar.querySelector('.oa2m-tb-ws').querySelector('.oa2m-tb-menu');
    const moreMenu = bar.querySelector('.oa2m-tb-more-wrap').querySelector('.oa2m-tb-menu');
    s.win.dispatch('pageshow', { persisted: true });
    await flush();
    assert.equal(names(s.calls, 'oa2m_chrome_ready').length, 1, 'the persisted pageshow waits for the first handshake');
    handshake.reject(new Error('https://old.example/denied'));
    await flush();
    assert.ok(bar.parentNode === null, 'bar is removed');
    assert.ok(s.doc.getElementById('oa2m-titlebar') === null);
    assert.equal(s.doc.documentElement.getAttribute('data-oa2m-chrome'), 'off');
    assert.equal(s.refs.shared.children.length, s.refs.before.length, 'same child count');
    s.refs.before.forEach((kid, i) => {
      assert.ok(s.refs.shared.children[i] === kid, `child ${i} restored in order`);
    });
    assert.equal(s.win.listenerCount(), 0, 'no window listeners left');
    assert.equal(s.doc.listenerCount(), 0, 'no document listeners left');
    assert.equal(bar.listenerCount(), 0, 'no bar listeners left');
    for (const [label, node] of [['pill', pill], ['more', more], ['wsMenu', wsMenu], ['moreMenu', moreMenu]]) {
      assert.equal(node.listenerCount(), 0, `no ${label} listeners left`);
    }
    assert.ok(s.mo.instances.length > 0, 'observers were created');
    assert.ok(s.mo.instances.every((o) => o.disconnected), 'observers disconnected');
    assert.equal(s.timers.pending.size, 0, 'timers cleared');
    const count = s.calls.length;
    s.win.dispatch('pageshow', { persisted: true });
    s.win.dispatch('resize');
    s.win.dispatch('focus');
    await flush();
    s.timers.runAll();
    await flush();
    assert.equal(names(s.calls, 'oa2m_chrome_ready').length, 1, 'no queued or later handshake after failure');
    assert.equal(s.calls.length, count, 'no further invoke calls after terminal failure');
  } finally { s.restore(); }
});

test('B1(b): a persisted pageshow during a pending handshake serializes exactly one follow-up', async () => {
  const gates = [];
  const s = setup('windows', {
    onChromeReady: () => {
      const gate = deferred();
      gates.push(gate);
      return gate.promise;
    }
  });
  try {
    await flush();
    assert.equal(gates.length, 1, 'initial handshake is in flight');
    s.win.dispatch('pageshow', { persisted: true });
    s.win.dispatch('pageshow', { persisted: true });
    await flush();
    assert.equal(gates.length, 1, 'no concurrent handshake while one is pending');
    gates[0].resolve(true);
    await flush();
    assert.equal(gates.length, 2, 'exactly one follow-up handshake after success');
    assert.ok(s.result.bar.parentNode, 'bar survives the successful handshakes');
    assert.equal(s.doc.documentElement.getAttribute('data-oa2m-chrome'), 'on');
    gates[1].resolve(true);
    await flush();
    assert.equal(gates.length, 2, 'the follow-up consumes the queued pageshows');
    s.win.dispatch('pageshow', { persisted: true });
    await flush();
    assert.equal(gates.length, 3, 'later pageshows still handshake while alive');
    gates[2].resolve(true);
    await flush();
  } finally { s.restore(); }
});

test('B1(c): a rejected first handshake tears down completely', async () => {
  const handshake = deferred();
  const s = setup('windows', { adjacent: 'tight', onChromeReady: () => handshake.promise });
  try {
    await flush();
    assert.equal(names(s.calls, 'oa2m_chrome_ready').length, 1);
    const bar = s.result.bar;
    // A failure while displaying the IPC error makes chromeReady() reject.
    Object.defineProperty(bar.querySelector('.oa2m-tb-msg'), 'textContent', {
      set() { throw new Error('Could not display the handshake error'); }
    });
    handshake.reject(new Error('https://old.example/denied'));
    await flush();
    assert.ok(bar.parentNode === null, 'bar is removed after a rejected handshake');
    assert.ok(s.doc.getElementById('oa2m-titlebar') === null);
    assert.equal(s.doc.documentElement.getAttribute('data-oa2m-chrome'), 'off');
    assert.equal(s.refs.shared.children.length, s.refs.before.length, 'status nodes restored');
    assert.equal(s.win.listenerCount(), 0, 'no window listeners left');
    assert.equal(s.doc.listenerCount(), 0, 'no document listeners left');
    assert.equal(bar.listenerCount(), 0, 'no bar listeners left');
  } finally { s.restore(); }
});

for (const outcome of ['reject', 'return false']) {
  test(`B1 round 5: a queued handshake can ${outcome} after success without losing the title bar`, async () => {
    const initial = deferred();
    const followUp = deferred();
    let nativeVisible = true;
    let chromeCalls = 0;
    const s = setup('windows', {
      onChromeReady: () => {
        chromeCalls++;
        return initial.promise.then((ack) => {
          nativeVisible = false;
          return ack;
        });
      },
      stateResponses: [{ maximized: false, focused: true }, { maximized: true, focused: false }]
    });
    try {
      const bar = s.result.bar;
      const customBarAttached = () => s.doc.getElementById('oa2m-titlebar') === bar;
      const assertTitleBarVisible = (step) => assert.ok(nativeVisible || customBarAttached(), step);

      await flush();
      assert.equal(chromeCalls, 1, 'initial handshake is pending');
      assertTitleBarVisible('while the initial handshake is pending');
      // Drive both failure shapes at the controller boundary.
      s.result.controller.chromeReady = () => {
        chromeCalls++;
        return followUp.promise;
      };
      s.win.dispatch('pageshow', { persisted: true });
      await flush();
      assert.equal(chromeCalls, 1, 'the persisted pageshow queues a follow-up');
      assertTitleBarVisible('after the first persisted pageshow');

      initial.resolve(true);
      await flush();
      assert.equal(chromeCalls, 2, 'the queued handshake starts after the first succeeds');
      assert.equal(nativeVisible, false, 'the shell has hidden the native bar');
      assertTitleBarVisible('after the initial acknowledgement');

      s.win.dispatch('pageshow', { persisted: true });
      assertTitleBarVisible('while another follow-up is queued');
      if (outcome === 'reject') followUp.reject(new Error('denied'));
      else followUp.resolve(false);
      await flush();
      assertTitleBarVisible('after the queued handshake fails');
      assert.ok(customBarAttached(), 'the custom bar stays attached');
      assert.equal(s.doc.documentElement.getAttribute('data-oa2m-chrome'), 'on');
      for (const type of ['pageshow', 'resize', 'focus', 'blur']) {
        assert.equal(s.win.listenerCount(type), 1, `${type} listener stays registered`);
      }
      assert.equal(chromeCalls, 2, 'the failed handshake drops the queued follow-up');

      s.win.dispatch('pageshow', { persisted: true });
      s.clock.advance(100);
      s.win.dispatch('resize');
      bar.dispatch('click', { target: bar.querySelector('[data-action="minimize"]') });
      await flush();
      assertTitleBarVisible('after a later persisted pageshow');
      assert.equal(chromeCalls, 2, 'later pageshows do not retry the handshake');
      assert.equal(bar.getAttribute('data-maximized'), 'true', 'window state still updates');
      assert.equal(names(s.calls, 'oa2m_window_minimize').length, 1, 'window controls still work');
      assert.deepEqual(unhandled, []);
    } finally { s.restore(); }
  });
}

for (const outcome of ['resolve', 'reject']) {
  test(`S1(d-${outcome}): a state call settling after teardown causes no timer, DOM update or IPC`, async () => {
    const state = deferred();
    const s = setup('windows', {
      onState: () => state.promise,
      failNames: ['oa2m_chrome_ready']
    });
    try {
      const bar = s.result.bar;
      const msg = bar.querySelector('.oa2m-tb-msg');
      const max = bar.querySelector('[data-action="maximize"]');
      s.win.dispatch('resize'); // Request a trailing state update while the first is pending.
      await flush();
      assert.ok(bar.parentNode === null, 'terminal teardown ran');
      assert.equal(names(s.calls, 'oa2m_window_state').length, 1, 'one state call is still pending');
      assert.equal(s.timers.pending.size, 0, 'teardown cleared timers');
      const count = s.calls.length;
      const timersBefore = s.timers.scheduled;
      const hiddenBefore = msg.hidden;
      const textBefore = msg.textContent;
      if (outcome === 'resolve') state.resolve({ maximized: true, focused: false, fullscreen: false });
      else state.reject(new Error('https://old.example/denied'));
      await flush();
      assert.equal(s.timers.scheduled, timersBefore, 'no timer started after teardown');
      assert.equal(msg.hidden, hiddenBefore, 'detached message visibility is unchanged');
      assert.equal(msg.textContent, textBefore, 'no new error shown after teardown');
      assert.equal(bar.getAttribute('data-maximized'), 'false', 'maximized state is unchanged');
      assert.equal(bar.getAttribute('data-focused'), 'true', 'focused state is unchanged');
      assert.equal(max.getAttribute('aria-label'), 'Maximize', 'window control label is unchanged');
      assert.equal(s.calls.length, count, 'no IPC after teardown');
    } finally { s.restore(); }
  });
}

test('S1(e): descendant trigger and menu listener counts are zero after failure', async () => {
  const s = setup('windows', { failNames: ['oa2m_chrome_ready'] });
  try {
    const bar = s.result.bar;
    const pill = bar.querySelector('.oa2m-tb-pill');
    const more = bar.querySelector('.oa2m-tb-more');
    const wsMenu = bar.querySelector('.oa2m-tb-ws').querySelector('.oa2m-tb-menu');
    const moreMenu = bar.querySelector('.oa2m-tb-more-wrap').querySelector('.oa2m-tb-menu');
    assert.ok([pill, more, wsMenu, moreMenu].every((node) => node.listenerCount() > 0), 'listeners were attached');
    await flush();
    assert.ok(bar.parentNode === null, 'terminal teardown ran');
    assert.equal(pill.listenerCount(), 0, 'pill listeners removed');
    assert.equal(more.listenerCount(), 0, 'more trigger listeners removed');
    assert.equal(wsMenu.listenerCount(), 0, 'workspace menu listeners removed');
    assert.equal(moreMenu.listenerCount(), 0, 'overflow menu listeners removed');
    assert.equal(bar.listenerCount(), 0, 'bar listeners removed');
  } finally { s.restore(); }
});

/* 6. Native title bar opt-out. */
test('native key on windows: no bar, no chrome_ready, fallback button restores', async () => {
  const s = setup('windows', { storage: { 'a2m-native-titlebar': '1' }, headerMenu: true });
  try {
    await flush();
    assert.equal(s.result.bar, null, 'nothing is drawn');
    assert.equal(s.doc.getElementById('oa2m-titlebar'), null);
    assert.equal(names(s.calls, 'oa2m_chrome_ready').length, 0, 'handshake is not called');
    assert.equal(s.doc.documentElement.getAttribute('data-oa2m-chrome'), 'off');
    const pop = s.refs.pop;
    const back = pop.children[pop.children.length - 1];
    assert.equal(back.getAttribute('data-action'), 'custom-titlebar');
    assert.equal(back.textContent, 'Use custom title bar');
    back.dispatch('click');
    assert.equal(s.storage.getItem('a2m-native-titlebar'), null, 'key removed');
    assert.equal(s.reloaded(), 1, 'reload called');
  } finally { s.restore(); }
});

test('native key on linux: no bar and no chrome_ready', async () => {
  const s = setup('linux', { storage: { 'a2m-native-titlebar': '1' }, headerMenu: true });
  try {
    await flush();
    assert.equal(s.result.bar, null);
    assert.equal(names(s.calls, 'oa2m_chrome_ready').length, 0);
    const pop = s.refs.pop;
    assert.equal(pop.children[pop.children.length - 1].getAttribute('data-action'), 'custom-titlebar');
  } finally { s.restore(); }
});

test('native key on macos is ignored and the bar is drawn', async () => {
  const s = setup('macos', { storage: { 'a2m-native-titlebar': '1' } });
  try {
    await flush();
    assert.ok(s.result.bar, 'macos still draws');
    assert.equal(names(s.calls, 'oa2m_chrome_ready').length, 1);
  } finally { s.restore(); }
});

/* 7. Window buttons, maximize label, coalescing, and the inFlight fix. */
test('window buttons call exactly their command and the maximize label flips', async () => {
  const s = setup('windows', {
    stateResponses: [{ maximized: false, focused: true }, { maximized: true, focused: true }]
  });
  try {
    await flush();
    const bar = s.result.bar;
    const max = bar.querySelector('[data-action="maximize"]');
    assert.equal(max.getAttribute('aria-label'), 'Maximize');
    for (const [action, name] of [
      ['minimize', 'oa2m_window_minimize'],
      ['maximize', 'oa2m_window_toggle_maximize'],
      ['close', 'oa2m_window_close']
    ]) {
      bar.dispatch('click', { target: bar.querySelector(`[data-action="${action}"]`) });
    }
    await flush();
    assert.equal(names(s.calls, 'oa2m_window_minimize').length, 1);
    assert.equal(names(s.calls, 'oa2m_window_toggle_maximize').length, 1);
    assert.equal(names(s.calls, 'oa2m_window_close').length, 1);
    s.win.dispatch('resize');
    s.clock.advance(150);
    s.timers.runAll();
    await flush();
    assert.equal(max.getAttribute('aria-label'), 'Restore', 'label follows maximized state');
    assert.equal(bar.getAttribute('data-maximized'), 'true');
  } finally { s.restore(); }
});

test('a burst of 20 resize events makes at most 2 state calls', async () => {
  const s = setup('windows');
  try {
    await flush();
    assert.equal(names(s.calls, 'oa2m_window_state').length, 1);
    for (let i = 0; i < 20; i++) s.win.dispatch('resize');
    await flush();
    assert.ok(names(s.calls, 'oa2m_window_state').length <= 2, 'coalesced while the burst lands');
    s.clock.advance(150);
    s.timers.runAll();
    await flush();
    assert.ok(names(s.calls, 'oa2m_window_state').length <= 2, 'one trailing call at most');
  } finally { s.restore(); }
});

test('defect 5: a throwing applyState does not stop later updates', async () => {
  let failOnce = true;
  const evil = {};
  Object.defineProperty(evil, 'maximized', {
    get() {
      if (failOnce) { failOnce = false; throw new Error('boom in applyState'); }
      return true;
    }
  });
  evil.focused = true;
  const s = setup('windows', { stateResponses: [evil, { maximized: true, focused: true }] });
  try {
    await flush();
    assert.equal(names(s.calls, 'oa2m_window_state').length, 1);
    s.clock.advance(200);
    s.win.dispatch('resize');
    s.timers.runAll();
    await flush();
    assert.equal(names(s.calls, 'oa2m_window_state').length, 2, 'defect 5: updates resume after a throw');
    assert.equal(s.result.bar.getAttribute('data-maximized'), 'true');
    assert.equal(s.result.bar.querySelector('[data-action="maximize"]').getAttribute('aria-label'), 'Restore');
  } finally { s.restore(); }
});

test('controller resolves true/false and state resolves { ok, value }', async () => {
  const okInvoke = (name) => { seenNames.push(name); return Promise.resolve('v'); };
  const badInvoke = (name) => { seenNames.push(name); return Promise.reject(new Error('nope')); };
  const good = TB.createController({ invoke: okInvoke, onError: () => {} });
  assert.equal(await good.minimize(), true);
  assert.deepEqual(await good.state(), { ok: true, value: 'v' });
  let reported = null;
  const bad = TB.createController({ invoke: badInvoke, onError: (kind) => { reported = kind; } });
  assert.equal(await bad.close(), false);
  assert.equal(reported, 'close');
  assert.deepEqual(await bad.state(), { ok: false, value: null });
  const missing = TB.createController({ onError: () => {} });
  assert.equal(await missing.startDrag(), false);
});

/* 8. Drag rules. */
test('drag: only a primary single mousedown on a draggable non-interactive area', async () => {
  const s = setup('windows');
  try {
    await flush();
    const bar = s.result.bar;
    const center = bar.querySelector('.oa2m-tb-center');
    const btn = bar.querySelector('[data-action="minimize"]');
    const item = bar.querySelector('[data-action="reload"]');
    const drag = async (target, extra) => {
      bar.dispatch('mousedown', Object.assign({ target, button: 0, detail: 1 }, extra));
      await flush();
    };
    await drag(center);
    assert.equal(names(s.calls, 'oa2m_window_start_drag').length, 1);
    await drag(btn);
    await drag(item);
    await drag(center, { button: 2 });
    await drag(center, { detail: 2 });
    assert.equal(names(s.calls, 'oa2m_window_start_drag').length, 1, 'buttons, items, right and double clicks are ignored');
    bar.dispatch('dblclick', { target: center });
    await flush();
    assert.equal(names(s.calls, 'oa2m_window_toggle_maximize').length, 1);
    bar.dispatch('dblclick', { target: btn });
    await flush();
    assert.equal(names(s.calls, 'oa2m_window_toggle_maximize').length, 1, 'no toggle from a button');
  } finally { s.restore(); }
});

/* 9. Menu behaviour. */
function openState(bar) {
  const pill = bar.querySelector('.oa2m-tb-pill');
  const more = bar.querySelector('.oa2m-tb-more');
  const wsMenu = bar.querySelector('.oa2m-tb-ws').querySelector('.oa2m-tb-menu');
  const moreMenu = bar.querySelector('.oa2m-tb-more-wrap').querySelector('.oa2m-tb-menu');
  return { pill, more, wsMenu, moreMenu };
}

test('menus: open, focus, arrows with wrap, home/end, escape, outside, one-at-a-time', async () => {
  const s = setup('windows');
  try {
    await flush();
    const bar = s.result.bar;
    const { pill, more, wsMenu, moreMenu } = openState(bar);

    pill.dispatch('click');
    assert.equal(wsMenu.hidden, false, 'click opens the pill menu');
    assert.equal(pill.getAttribute('aria-expanded'), 'true');
    const change = wsMenu.querySelector('[data-action="change-server"]');
    assert.equal(s.doc.activeElement, change, 'first enabled item is focused (current is disabled)');

    pill.dispatch('keydown', { key: 'Enter' });
    assert.equal(wsMenu.hidden, false);
    pill.dispatch('click');
    assert.equal(wsMenu.hidden, true, 'click toggles closed');
    assert.equal(pill.getAttribute('aria-expanded'), 'false');
    pill.dispatch('keydown', { key: ' ' });
    assert.equal(wsMenu.hidden, false, 'space opens');
    assert.equal(pill.getAttribute('aria-expanded'), 'true');

    more.dispatch('click');
    assert.equal(moreMenu.hidden, false, 'second menu opens');
    assert.equal(wsMenu.hidden, true, 'opening the second menu closes the first');
    assert.equal(more.getAttribute('aria-expanded'), 'true');
    assert.equal(pill.getAttribute('aria-expanded'), 'false');

    const items = moreMenu.querySelectorAll('[role="menuitem"]');
    assert.equal(items.length, 3);
    assert.equal(s.doc.activeElement, items[0], 'focus starts on the first item');
    moreMenu.dispatch('keydown', { key: 'ArrowDown' });
    assert.equal(s.doc.activeElement, items[1]);
    moreMenu.dispatch('keydown', { key: 'ArrowDown' });
    assert.equal(s.doc.activeElement, items[2]);
    moreMenu.dispatch('keydown', { key: 'ArrowDown' });
    assert.equal(s.doc.activeElement, items[0], 'arrow down wraps');
    moreMenu.dispatch('keydown', { key: 'ArrowUp' });
    assert.equal(s.doc.activeElement, items[2], 'arrow up wraps');
    moreMenu.dispatch('keydown', { key: 'Home' });
    assert.equal(s.doc.activeElement, items[0]);
    moreMenu.dispatch('keydown', { key: 'End' });
    assert.equal(s.doc.activeElement, items[2]);

    moreMenu.dispatch('keydown', { key: 'Escape' });
    assert.equal(moreMenu.hidden, true, 'escape closes');
    assert.equal(s.doc.activeElement, more, 'escape refocuses the trigger');
    assert.equal(more.getAttribute('aria-expanded'), 'false');

    more.dispatch('click');
    assert.equal(moreMenu.hidden, false);
    s.doc.dispatch('mousedown', { target: s.doc.body });
    assert.equal(moreMenu.hidden, true, 'outside mousedown closes');
  } finally { s.restore(); }
});

/* 10. Forget-token two-step flow (defect 4). */
test('forget token: arm, execute within 4s, disarm after 4s, message follows', async () => {
  const s = setup('windows');
  try {
    await flush();
    const bar = s.result.bar;
    const forget = bar.querySelector('[data-action="forget-saved"]');
    const msg = bar.querySelector('.oa2m-tb-msg');
    assert.equal(s.timers.pending.size, 0, 'no timers pending before arming');

    bar.dispatch('click', { target: forget });
    assert.equal(forget.textContent, 'Click again to forget the saved token');
    assert.equal(msg.hidden, false);
    assert.equal(msg.textContent, 'Click again to forget the saved token.');
    assert.equal(s.timers.pending.size, 1, 'defect 4: one stored disarm timer');

    s.clock.advance(3000);
    bar.dispatch('click', { target: forget });
    await flush();
    assert.equal(names(s.calls, 'oa2m_forget_saved').length, 1, 'second click within 4s executes');
    assert.equal(msg.hidden, true, 'defect 4: message hidden after execution');
    assert.equal(forget.textContent, 'Forget saved token');

    bar.dispatch('click', { target: forget });
    assert.equal(s.timers.pending.size, 1, 'defect 4: rerun leaves no older timer behind');
    s.clock.advance(5000);
    s.timers.runAll();
    assert.equal(msg.hidden, true, 'defect 4: message hidden after disarm');
    assert.equal(forget.textContent, 'Forget saved token');
    bar.dispatch('click', { target: forget });
    await flush();
    assert.equal(names(s.calls, 'oa2m_forget_saved').length, 1, 'disarmed click re-arms instead of executing');
    assert.equal(msg.hidden, false);
  } finally { s.restore(); }
});

/* 11. Secrets never leak into the document or the console. */
test('rejected commands leak no server text into the document or console', async () => {
  const logged = [];
  const prev = {};
  for (const k of ['log', 'warn', 'error', 'info']) {
    prev[k] = console[k];
    console[k] = (...args) => { logged.push(args.map(String).join(' ')); };
  }
  const s = setup('windows', { failNames: ['oa2m_change_server', 'oa2m_window_minimize'], failMessage: 'https://old.example/secret-token-abc' });
  try {
    await flush();
    const bar = s.result.bar;
    const pill = bar.querySelector('.oa2m-tb-pill');
    pill.dispatch('click');
    bar.dispatch('click', { target: bar.querySelector('[data-action="change-server"]') });
    bar.dispatch('click', { target: bar.querySelector('[data-action="minimize"]') });
    await flush();
    const SEC = 'old.example';
    const texts = [];
    const walk = (node) => {
      if (node.textContent) texts.push(node.textContent);
      if (node._attrs) for (const v of node._attrs.values()) texts.push(v);
      for (const kid of node.children || []) walk(kid);
    };
    walk(s.doc.documentElement);
    for (const t of texts) assert.ok(!t.includes(SEC), 'document carries no server text');
    for (const line of logged) assert.ok(!line.includes(SEC), 'console carries no server text');
    const msg = bar.querySelector('.oa2m-tb-msg');
    assert.equal(msg.textContent, 'Could not minimize the window. Try again.');
  } finally {
    s.restore();
    for (const k of ['log', 'warn', 'error', 'info']) console[k] = prev[k];
  }
});

/* 12. Only the eight command names ever reach invoke. */
test('every invoke name across the suite is one of the eight allowed commands', () => {
  assert.ok(seenNames.length > 0, 'the suite exercised invoke');
  for (const name of seenNames) {
    assert.ok(ALLOWED.has(name), `forbidden invoke name: ${name}`);
  }
});

/* 13. Source constraints on the script itself. */
test('titlebar.js carries no drag-region attribute or dynamic-code primitives', () => {
  const src = fs.readFileSync(new URL('../public/titlebar.js', import.meta.url), 'utf8');
  assert.ok(!src.includes('data-tauri-drag-region'), 'no data-tauri-drag-region');
  assert.ok(!src.includes('innerHTML'), 'no innerHTML');
  assert.ok(!/\beval\s*\(/.test(src), 'no eval');
  assert.ok(!src.includes('new Function'), 'no new Function');
  assert.ok(!src.includes('document.write'), 'no document.write');
});

test('no unhandled promise rejections escaped the suite', () => {
  assert.deepEqual(unhandled, [], 'every rejection was handled by the implementation');
});
