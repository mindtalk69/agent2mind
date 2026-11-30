/*
 * Acceptance test for operator notices in the dashboard (lead-written,
 * before the change). public/notices-view.js is a classic script that publishes
 * globalThis.A2M_NOTICES = { bellLabel, panelHtml, agentBadges, archAlerts,
 * kindLabel }; app.js wires it. Data: GET /api/notices (src/notices.mjs).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

await import('../public/notices-view.js');
const N = globalThis.A2M_NOTICES;
const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const NOW = Date.parse('2026-11-28T12:00:00.000Z');
const iso = (minsAgo) => new Date(NOW - minsAgo * 60 * 1000).toISOString();
const mk = (over = {}) => ({
  id: 'a1b2c3d4e5f6', at: iso(5), kind: 'failure', severity: 'medium',
  title: 'Codex could not finish the task', agent: 'codex',
  project: 'agent2mind', branch: 'agent/codex/x', moved: null, source: 'run',
  ...over
});

test('bellLabel counts 0, small numbers and caps at 99+', () => {
  assert.equal(N.bellLabel(0), '');
  assert.equal(N.bellLabel(undefined), '');
  assert.equal(N.bellLabel(5), '5');
  assert.equal(N.bellLabel(99), '99');
  assert.equal(N.bellLabel(120), '99+');
});

test('panelHtml escapes the title, orders newest first and carries dismiss ids', () => {
  const evil = mk({ id: 'eeeeeeeeeeee', title: '<script>alert(1)</script>', at: iso(60) });
  const fresh = mk({ id: 'ffffffffffff', title: 'Fresh failure', at: iso(5) });
  const out = N.panelHtml([evil, fresh], { esc, now: NOW });
  assert.ok(!out.includes('<script>alert(1)'));
  assert.ok(out.includes(esc('<script>alert(1)</script>')));
  assert.ok(out.indexOf('Fresh failure') < out.indexOf(esc('<script>alert(1)</script>')), 'newest first');
  assert.match(out, /data-dismiss="eeeeeeeeeeee"/);
  assert.match(out, /data-dismiss="ffffffffffff"/);
  assert.match(out, /data-dismiss-all/);
  assert.match(out, /agent2mind · agent\/codex\/x/);
  assert.match(out, /5m ago/);
  assert.match(out, /1h ago/);
});

test('panelHtml groups audits in a collapsed details block and is honest when empty', () => {
  const audit = mk({ id: 'aaaaaaaaaaaa', kind: 'audit', severity: 'info', title: 'audit · ok', agent: null, project: null, branch: null });
  const out = N.panelHtml([mk(), audit], { esc, now: NOW });
  assert.match(out, /<details[^>]*>.*Weekly audits/s);
  const detailsAt = out.indexOf('<details');
  assert.ok(out.indexOf('audit · ok') > detailsAt, 'audits live inside the details block');
  assert.match(N.panelHtml([], { esc, now: NOW }), /Nothing needs you/);
});

test('agentBadges ignores info and agent-less notices and keeps the newest title with a count', () => {
  const old = mk({ id: '111111111111', title: 'Old title', at: iso(120), agent: 'codex' });
  const fresh = mk({ id: '222222222222', title: 'New title', at: iso(5), agent: 'codex' });
  const info = mk({ id: '333333333333', severity: 'info', agent: 'codex' });
  const agentless = mk({ id: '444444444444', severity: 'high', agent: null });
  const badges = N.agentBadges([old, fresh, info, agentless]);
  assert.deepEqual(Object.keys(badges), ['codex']);
  assert.equal(badges.codex.title, 'New title', 'newest wins');
  assert.equal(badges.codex.count, 2, 'only the two actionable codex notices count');
});

test('archAlerts collects alerted agents and dedupes recovery moves', () => {
  const a = mk({ agent: 'codex', moved: { from: 'codex', to: 'dsh' } });
  const b = mk({ id: 'bbbbbbbbbbbb', agent: 'codex', moved: { from: 'codex', to: 'dsh' } });
  const c = mk({ id: 'cccccccccccc', kind: 'recovered', severity: 'info', agent: 'pi', moved: { from: 'pi', to: 'codex' } });
  const { alerts, moves } = N.archAlerts([a, b, c, mk({ id: 'dddddddddddd', severity: 'info', agent: 'pi' })]);
  assert.ok(alerts instanceof Set);
  assert.ok(alerts.has('codex'), 'high/medium notices alert');
  assert.ok(!alerts.has('pi'), 'info-only agent does not alert');
  assert.deepEqual(moves, [{ from: 'codex', to: 'dsh' }, { from: 'pi', to: 'codex' }]);
});

test('panelHtml files dismissed notices in a Dismissed group with no dismiss buttons', () => {
  const gone = mk({ id: 'dddddddddddd', title: 'Old failure', dismissed: true });
  const live = mk({ id: 'eeeeeeeeeeee', title: 'Live failure' });
  const out = N.panelHtml([gone, live], { esc, now: NOW });
  assert.ok(out.indexOf('Live failure') < out.indexOf('Dismissed'), 'undismissed stays in the main list');
  assert.ok(out.indexOf('Old failure') > out.indexOf('Dismissed'), 'dismissed lives inside the Dismissed group');
  assert.match(out, /<details[^>]*>.*Dismissed/s);
  assert.match(out, /data-dismiss="eeeeeeeeeeee"/);
  assert.ok(!out.includes('data-dismiss="dddddddddddd"'), 'dismissed notices carry no dismiss button');
});

test('panelHtml hides Dismiss all unless an undismissed non-audit notice exists', () => {
  const dismissedOnly = N.panelHtml([mk({ id: 'dddddddddddd', dismissed: true })], { esc, now: NOW });
  assert.ok(!dismissedOnly.includes('data-dismiss-all'), 'all dismissed: no Dismiss all');
  assert.match(dismissedOnly, /Nothing needs you/);
  const auditsOnly = N.panelHtml(
    [mk({ id: 'aaaaaaaaaaaa', kind: 'audit', severity: 'info', title: 'audit · ok', agent: null, project: null, branch: null })],
    { esc, now: NOW }
  );
  assert.ok(!auditsOnly.includes('data-dismiss-all'), 'audits only: no Dismiss all');
  const withLive = N.panelHtml([mk({ dismissed: true }), mk({ id: 'ffffffffffff' })], { esc, now: NOW });
  assert.match(withLive, /data-dismiss-all/);
});

test('agentBadges and archAlerts skip dismissed notices', () => {
  const live = mk({ id: '222222222222', title: 'Live title', at: iso(5), agent: 'codex' });
  const gone = mk({ id: '111111111111', title: 'Gone title', at: iso(1), agent: 'codex', dismissed: true });
  const badges = N.agentBadges([live, gone]);
  assert.deepEqual(Object.keys(badges), ['codex']);
  assert.equal(badges.codex.title, 'Live title');
  assert.equal(badges.codex.count, 1);
  assert.deepEqual(Object.keys(N.agentBadges([gone])), []);
  const { alerts, moves } = N.archAlerts([
    mk({ id: '333333333333', agent: 'dsh', dismissed: true, moved: { from: 'dsh', to: 'pi' } }),
    live
  ]);
  assert.ok(!alerts.has('dsh'), 'dismissed agent does not alert');
  assert.ok(alerts.has('codex'));
  assert.deepEqual(moves, [], 'dismissed moves are ignored');
});

test('shouldApply drops a stale poll response so a pre-dismiss fetch never wins', () => {
  assert.equal(typeof N.shouldApply, 'function');
  assert.ok(N.shouldApply(2, 1), 'newer sequence applies');
  assert.ok(!N.shouldApply(1, 2), 'older poll response is dropped');
  assert.ok(!N.shouldApply(2, 2), 'same sequence never re-applies');
  assert.ok(N.shouldApply(1, 0), 'first fetch applies');
  assert.ok(!N.shouldApply(NaN, 1), 'non-numeric sequence never applies');
});

test('shouldApply enforces the dismiss floor even when the forced refresh fails', () => {
  assert.ok(!N.shouldApply(1, 0, 2), 'pre-dismiss poll drops once the floor rises');
  assert.ok(!N.shouldApply(2, 1, 2), 'a poll at the floor still drops');
  assert.ok(N.shouldApply(3, 1, 2), 'the forced refresh past the floor applies');
  assert.ok(N.shouldApply(4, 1, 3), 'a later poll applies');
  assert.ok(N.shouldApply(2, 1), 'a missing floor keeps the old rule');
  assert.ok(N.shouldApply(2, 1, undefined), 'an undefined floor keeps the old rule');
  assert.ok(!N.shouldApply(NaN, 0, 2), 'non-numeric sequence never applies');
});

test('agentBadges gives prototype-named agents their own entry', () => {
  const ctor = mk({ id: 'cccccccccccc', title: 'Ctor failure', at: iso(5), agent: 'constructor' });
  const proto = mk({ id: 'dddddddddddd', title: 'Proto failure', at: iso(4), agent: '__proto__' });
  const badges = N.agentBadges([ctor, proto, mk()]);
  assert.deepEqual(Object.keys(badges).sort(), ['__proto__', 'codex', 'constructor']);
  assert.equal(badges.constructor.title, 'Ctor failure');
  assert.equal(badges['__proto__'].title, 'Proto failure');
  assert.equal(badges.constructor.count, 1);
  assert.equal(Object.getPrototypeOf(badges), null, 'null-prototype map cannot collide');
});

/* Wiring tests: app.js is a classic browser script (top-level DOM access), so
 * it cannot be imported. These tests extract the real fetchNotices,
 * dismissNoticesRequest, paintNoticeRings and paintNoticesPop functions from
 * its source and run them against stubbed fetch/DOM. A reverted fix fails
 * here — the shouldApply unit tests above only cover the rule, not the wiring.
 * The extractor skips comments and quoted strings (no nested template or
 * regex braces inside these four functions); behaviour is asserted on the
 * extracted functions' state and DOM effects, never on their source text. */
function extractAppFn(name) {
  const key = 'function ' + name + '(';
  const at = app.indexOf(key);
  assert.ok(at !== -1, name + ' is defined in app.js');
  const start = app.slice(Math.max(0, at - 6), at) === 'async ' ? at - 6 : at;
  let i = app.indexOf('{', at);
  let depth = 0;
  let quote = null;
  let interp = 0;
  let esc = false;
  for (; i < app.length; i++) {
    const c = app[i];
    const nx = app[i + 1];
    if (quote) {
      if (esc) { esc = false; continue; }
      if (c === '\\') { esc = true; continue; }
      if (quote === '`' && c === '$' && nx === '{') { interp++; depth++; i++; continue; }
      if (c === quote && !(quote === '`' && interp > 0)) { quote = null; continue; }
      if (quote === '`' && interp > 0 && c === '{') { depth++; continue; }
      if (quote === '`' && interp > 0 && c === '}') {
        depth--; interp--;
        if (depth === 0) break;
        continue;
      }
      continue;
    }
    if (c === '/' && nx === '/') { const nl = app.indexOf('\n', i); i = nl === -1 ? app.length - 1 : nl; continue; }
    if (c === '/' && nx === '*') { const end = app.indexOf('*/', i + 2); i = end === -1 ? app.length - 1 : end + 1; continue; }
    if (c === "'" || c === '"' || c === '`') { quote = c; continue; }
    if (c === '{') { depth++; continue; }
    if (c === '}') {
      depth--;
      if (depth === 0) break;
    }
  }
  const src = app.slice(start, i + 1);
  assert.ok(src.length > key.length, name + ' extraction is empty');
  return src;
}

function makeNoticesHarness(deps) {
  deps = deps || {};
  const fns = [
    extractAppFn('fetchNotices'),
    extractAppFn('dismissNoticesRequest'),
    extractAppFn('paintNoticeRings'),
    extractAppFn('paintNoticesPop')
  ].join('\n');
  const factory = new Function('deps', `
    const fetch = deps.fetchFn;
    const AbortSignal = deps.AbortSignalImpl;
    const document = deps.documentImpl;
    const CSS = deps.CSSImpl;
    const toast = deps.toastFn;
    const $ = deps.dollarFn;
    const esc = deps.escFn;
    function noticeView() { return deps.viewImpl; }
    function paintNotices() { deps.paintFn(); }
    let NOTICES = { notices: [], unread: 0, at: null };
    let NOTICES_INFLIGHT = null;
    let NOTICE_ALERTS = new Set();
    let NOTICES_SEQ = 0;
    let NOTICES_APPLIED = 0;
    let NOTICES_FLOOR = 0;
    ${fns}
    return {
      fetchNotices, dismissNoticesRequest, paintNoticeRings, paintNoticesPop,
      snapshot: () => ({ NOTICES, NOTICES_INFLIGHT, NOTICES_SEQ, NOTICES_APPLIED, NOTICES_FLOOR, NOTICE_ALERTS })
    };
  `);
  return factory({
    fetchFn: deps.fetchFn,
    AbortSignalImpl: deps.AbortSignalImpl || { timeout: () => ({}) },
    documentImpl: deps.documentImpl || { querySelector: () => null, querySelectorAll: () => [] },
    CSSImpl: deps.CSSImpl || { escape: (s) => String(s) },
    toastFn: deps.toastFn || (() => {}),
    viewImpl: deps.viewImpl || N,
    paintFn: deps.paintFn || (() => {}),
    dollarFn: (sel) => (deps.documentImpl || { querySelector: () => null }).querySelector(sel),
    escFn: esc
  });
}

const okJson = (obj) => ({ ok: true, json: async () => obj });

function fakeRingEl(dataset) {
  const on = new Set();
  const attrs = {};
  return {
    dataset,
    title: '',
    classList: {
      toggle: (c, f) => { if (f) on.add(c); else on.delete(c); },
      contains: (c) => on.has(c)
    },
    has: (c) => on.has(c),
    setAttribute: (k, v) => { attrs[k] = String(v); },
    getAttribute: (k) => (k in attrs ? attrs[k] : null)
  };
}

test('a pre-dismiss poll cannot apply after POST success even if the forced GET fails', async () => {
  let forced = false;
  const gate = {};
  gate.promise = new Promise((res) => { gate.release = res; });
  const calls = [];
  let gets = 0;
  const fetchFn = (url) => {
    calls.push(url);
    if (url === '/api/notices/dismiss') { forced = true; return Promise.resolve(okJson({ ok: true })); }
    gets++;
    if (gets === 1) return Promise.resolve(okJson({ ok: true, notices: [], unread: 0, at: null }));
    if (!forced) {
      return gate.promise.then(() => okJson({
        ok: true,
        notices: [mk({ id: 'b2b2b2b2b2b2', title: 'Stale', agent: 'codex', at: iso(4) })],
        unread: 2,
        at: iso(4)
      }));
    }
    return Promise.resolve({ ok: false, json: async () => null });
  };
  let paints = 0;
  const toasts = [];
  const h = makeNoticesHarness({ fetchFn, paintFn: () => { paints++; }, toastFn: (m) => toasts.push(m) });
  await h.fetchNotices();
  assert.equal(h.snapshot().NOTICES.unread, 0, 'seed fetch applies (no actionable notices)');
  assert.equal(h.snapshot().NOTICES_APPLIED, 1);
  const poll = h.fetchNotices();
  await h.dismissNoticesRequest({ all: true });
  assert.match(toasts.join(' '), /notice dismissed/);
  assert.equal(h.snapshot().NOTICES_FLOOR, 3, 'POST success raises the floor past the poll');
  gate.release();
  await poll;
  const s = h.snapshot();
  assert.equal(s.NOTICES.unread, 0, 'the stale poll did not overwrite the feed');
  assert.equal(s.NOTICES_APPLIED, 1, 'no newer state was applied in between');
  assert.equal(paints, 1, 'only the seed fetch painted');
  assert.deepEqual(calls.filter((u) => u === '/api/notices'), ['/api/notices', '/api/notices', '/api/notices']);
});

test('the dismiss floor is raised at POST success, before the body resolves', async () => {
  let releaseBody;
  const bodyGate = new Promise((res) => { releaseBody = res; });
  const fetchFn = (url) => {
    if (url === '/api/notices/dismiss') return Promise.resolve({ ok: true, json: () => bodyGate });
    return Promise.resolve(okJson({ ok: true, notices: [], unread: 0, at: null }));
  };
  const h = makeNoticesHarness({ fetchFn });
  await h.fetchNotices();
  assert.equal(h.snapshot().NOTICES_FLOOR, 0, 'no dismiss yet: floor stays down');
  const dismiss = h.dismissNoticesRequest({ all: true });
  await new Promise((res) => setImmediate(res));
  await new Promise((res) => setImmediate(res));
  assert.equal(h.snapshot().NOTICES_FLOOR, 2, 'POST success raises the floor while the body is still pending');
  releaseBody({ ok: true });
  await dismiss;
  assert.equal(h.snapshot().NOTICES_FLOOR, 2, 'the floor is not raised twice');
});

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function overflowRingBody(css, selector) {
  const rule = new RegExp('(?:^|\\n|\\})\\s*' + escapeRegExp(selector) + '\\s*\\{');
  const found = css.match(rule);
  assert.ok(found && found.index !== undefined, selector + ' rule exists');
  const open = found.index + found[0].length - 1;
  const close = css.indexOf('}', open);
  assert.ok(close !== -1, selector + ' rule closes its body');
  return css.slice(open + 1, close);
}

function assertOverflowRing(css) {
  for (const selector of [
    '.atomic-overflow.has-notice-alert',
    'html[data-theme="light"] .atomic-overflow.has-notice-alert'
  ]) {
    const body = overflowRingBody(css, selector);
    assert.match(body, /box-shadow\s*:[^;]*var\(--error\)/, selector + ' rings with var(--error)');
  }
}

test('the idle overflow button has a visible alert ring rule in both themes', () => {
  const css = fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
  assertOverflowRing(css);
});

test('an empty overflow ring rule body fails the ring check', () => {
  const empty = '.atomic-overflow.has-notice-alert{}'
    + 'html[data-theme="light"] .atomic-overflow.has-notice-alert{}';
  assert.throws(() => assertOverflowRing(empty), /rings with var\(--error\)/);
});

test('dismissSucceeded treats an ok POST as success regardless of the body', () => {
  assert.equal(typeof N.dismissSucceeded, 'function');
  assert.equal(N.dismissSucceeded(true), true, 'ok POST dismisses even if the body is unreadable');
  assert.equal(N.dismissSucceeded(false), false, 'failed POST still reports failure');
});

test('a dismiss with an unreadable body still refreshes and toasts dismissed', async () => {
  const calls = [];
  const fetchFn = (url) => {
    calls.push(url);
    if (url === '/api/notices/dismiss') {
      return Promise.resolve({ ok: true, json: async () => { throw new Error('bad json'); } });
    }
    return Promise.resolve(okJson({ ok: true, notices: [], unread: 0, at: null }));
  };
  const toasts = [];
  let paints = 0;
  const h = makeNoticesHarness({ fetchFn, paintFn: () => { paints++; }, toastFn: (m) => toasts.push(m) });
  await h.fetchNotices();
  const getsBefore = calls.filter((u) => u === '/api/notices').length;
  await h.dismissNoticesRequest({ all: true });
  assert.match(toasts.join(' '), /notice dismissed/, 'success toast fires');
  assert.ok(!toasts.join(' ').includes('dismiss failed'), 'no failure toast on an unreadable body');
  assert.equal(calls.filter((u) => u === '/api/notices').length, getsBefore + 1, 'the forced refresh still runs');
  assert.equal(paints, 2, 'seed fetch plus forced refresh both paint');
});

test('a synchronous setup throw cannot stick the shared poll promise', async () => {
  const calls = [];
  let failSync = true;
  const fetchFn = () => {
    calls.push(1);
    if (failSync) throw new Error('AbortSignal.timeout is not a function');
    return Promise.resolve(okJson({ ok: true, notices: [], unread: 0, at: null }));
  };
  const h = makeNoticesHarness({ fetchFn });
  await h.fetchNotices();
  assert.equal(calls.length, 1);
  assert.equal(h.snapshot().NOTICES_INFLIGHT, null, 'the failed request cleared itself');
  failSync = false;
  await h.fetchNotices();
  assert.equal(calls.length, 2, 'the next non-forced poll starts a new request');
});

test('paintNoticeRings rings the idle overflow and syncs the neural cache', async () => {
  const fetchFn = () => Promise.resolve(okJson({
    ok: true,
    notices: [mk({ id: 'c3c3c3c3c3c3', title: 'Live', agent: 'codex', at: iso(1) })],
    unread: 1,
    at: iso(1)
  }));
  const routes = {};
  const doc = { querySelector: () => null, querySelectorAll: (sel) => routes[sel] || [] };
  const h = makeNoticesHarness({ fetchFn, documentImpl: doc });
  await h.fetchNotices();
  assert.ok(h.snapshot().NOTICE_ALERTS.has('codex'), 'seed fetch alerts for codex');
  const neural = { synced: [], syncAlerts(alerts) { this.synced.push(new Set(alerts)); } };
  globalThis.NEURAL_CTRL = neural;
  try {
    const overflow = fakeRingEl({ atomicSelect: '__idle', overflowIds: 'codex pi' });
    const quiet = fakeRingEl({ atomicSelect: 'pi' });
    const neuralEl = fakeRingEl({ neuralSelect: 'codex' });
    routes['#arch-world [data-arch-agent]'] = [];
    routes['#arch-atomic [data-atomic-select]'] = [overflow, quiet];
    routes['#arch-neural [data-neural-select]'] = [neuralEl];
    h.paintNoticeRings();
    assert.ok(overflow.has('has-notice-alert'), 'overflow rings when a hidden id is alerted');
    assert.equal(overflow.title, '2 idle agents grouped — activate to inspect — notice alert for codex', 'live poll refreshes the overflow title with the exact alerted id');
    assert.equal(overflow.getAttribute('aria-label'), overflow.title, 'live poll keeps the accessible label in agreement');
    assert.ok(!quiet.has('has-notice-alert'), 'quiet visible node stays clean');
    assert.ok(neuralEl.has('has-notice-alert'), 'neural node still toggles from the set');
    assert.equal(neural.synced.length, 1, 'the neural cache is refreshed on the same pass');
    assert.ok(neural.synced[0].has('codex'), 'the neural cache sees the same alert set');
  } finally {
    delete globalThis.NEURAL_CTRL;
  }
});

test('a poll keeps focus on the Weekly audits and Dismissed summaries', async () => {
  const list = [
    mk({ id: 'l1l1l1l1l1l1', title: 'Live', at: iso(2) }),
    mk({ id: 'a2a2a2a2a2a2', kind: 'audit', severity: 'info', title: 'Weekly audit', agent: null, project: null, branch: null, at: iso(60) }),
    mk({ id: 'd3d3d3d3d3d3', title: 'Gone', dismissed: true, at: iso(120) })
  ];
  const fetchFn = () => Promise.resolve(okJson({ ok: true, notices: list, unread: 1, at: iso(1) }));
  const focused = [];
  const pop = {
    hidden: false,
    html: '',
    set innerHTML(v) { this.html = v; },
    get innerHTML() { return this.html; },
    details: [
      { className: 'notices-audits', open: true },
      { className: 'notices-dismissed', open: false }
    ],
    querySelectorAll(sel) { return sel === 'details' ? this.details : []; },
    querySelector(sel) {
      return {
        '[data-focus-key="audits"]': { focus: () => focused.push('audits') },
        '[data-focus-key="dismissed"]': { focus: () => focused.push('dismissed') }
      }[sel] || null;
    },
    contains(el) { return el === active; }
  };
  const active = { dataset: { focusKey: 'audits' } };
  const doc = { querySelector: (sel) => (sel === '#notices-pop' ? pop : null), querySelectorAll: () => [], activeElement: active };
  const h = makeNoticesHarness({ fetchFn, documentImpl: doc });
  await h.fetchNotices();
  h.paintNoticesPop();
  assert.ok(pop.html.includes('data-focus-key="audits"'), 'audits summary carries a stable key');
  assert.ok(pop.html.includes('data-focus-key="dismissed"'), 'dismissed summary carries a stable key');
  assert.ok(pop.details[0].open, 'the open group is re-opened');
  assert.deepEqual(focused, ['audits'], 'focus returns to the surviving summary');
});

test('the dashboard loads the module and wires the bell, the cards and the fetch', () => {
  const mod = html.indexOf('notices-view.js');
  assert.ok(mod > -1 && mod < html.indexOf('app.js'), 'notices-view.js loads before app.js');
  assert.match(html, /id="notices-btn"/);
  assert.match(html, /aria-label="Notices"/);
  assert.match(app, /\/api\/notices/);
  assert.match(app, /\/api\/notices\/dismiss/);
  assert.match(app, /content-type.*application\/json/);
  assert.match(app, /A2M_NOTICES/);
  assert.match(app, /\.agentBadges\(/);
  assert.match(app, /\.bellLabel\(/);
  assert.match(app, /\.panelHtml\(/);
  assert.match(app, /notice-badge/);
  assert.match(app, /has-notice-alert/);
  const refresh = app.slice(app.indexOf('async function archRefreshState'), app.indexOf('async function archRefreshState') + 1500);
  assert.match(refresh, /fetchNotices\(\)/, 'Refresh state refreshes the feed');
  assert.match(app, /document\.hidden[^]*fetchNotices|fetchNotices[^]*document\.hidden/, 'the 60 s poll pauses while hidden');
  assert.match(app, /data-dismiss/, 'dismiss buttons are handled');
});

test('the header stays above page content but below full-screen layers', () => {
  const css = fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
  const zIndexOf = (selector, mustContain) => {
    const re = new RegExp('(?:^|\\n|\\})\\s*' + escapeRegExp(selector) + '\\s*\\{', 'g');
    let found;
    let picked = null;
    while ((found = re.exec(css)) !== null) {
      const open = found.index + found[0].length - 1;
      const close = css.indexOf('}', open);
      assert.ok(close !== -1, selector + ' rule closes its body');
      const body = css.slice(open + 1, close);
      if (!mustContain || body.includes(mustContain)) { picked = body; break; }
    }
    assert.ok(picked !== null, selector + ' rule exists');
    const m = picked.match(/z-index\s*:\s*(\d+)/);
    assert.ok(m, selector + ' rule sets a z-index');
    return Number(m[1]);
  };
  const top = zIndexOf('.top', 'backdrop-filter');
  assert.ok(top >= 50, '.top z-index (' + top + ') keeps header menus/notices above page content');
  assert.ok(top < zIndexOf('.modal'), '.top z-index stays below .modal');
  assert.ok(top < zIndexOf('.inspector-scrim'), '.top z-index stays below .inspector-scrim');
});

test('the dashboard wires the dismiss floor, overflow ring, summary focus and neural sync', () => {
  // Floor rule via the exported function: a pre-dismiss response never applies.
  assert.equal(N.shouldApply(1, 1, 2), false, 'a response at or below the floor never applies');
  assert.equal(N.shouldApply(3, 1, 2), true, 'a response past the floor and the last apply applies');
  // Ring inputs via the exported function: an actionable notice alerts its agent.
  const alerts = N.archAlerts([mk({ id: 'e5e5e5e5e5e5', title: 'Live', agent: 'codex', at: iso(1) })]).alerts;
  assert.ok(alerts.has('codex'), 'an actionable notice alerts its agent');
  // Summary keys via the render helper: both groups carry a stable focus key.
  const out = N.panelHtml([
    mk({ id: 'l1l1l1l1l1l1', title: 'Live', at: iso(2) }),
    mk({ id: 'a2a2a2a2a2a2', kind: 'audit', severity: 'info', title: 'Weekly audit', agent: null, project: null, branch: null, at: iso(60) }),
    mk({ id: 'd3d3d3d3d3d3', title: 'Gone', dismissed: true, at: iso(120) })
  ], { esc, now: Date.now() });
  assert.ok(out.includes('data-focus-key="audits"'), 'audits summary carries a stable key');
  assert.ok(out.includes('data-focus-key="dismissed"'), 'dismissed summary carries a stable key');
});
