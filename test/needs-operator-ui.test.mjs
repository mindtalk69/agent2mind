import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const APP_SRC = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');
const HTML_SRC = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');

// needsOperatorModel / needsOperatorHtml are pure, so the tests evaluate them
// from the app.js source text instead of booting the dashboard, as
// test/projects-roles-cell.test.mjs does with projectRolesCell.
function loadNeedsOperator() {
  const start = APP_SRC.indexOf('function needsOperatorModel');
  assert.ok(start !== -1, 'needsOperatorModel found in app.js');
  const end = APP_SRC.indexOf('\nfunction renderNeedsOperator', start);
  assert.ok(end !== -1, 'needs-operator helper body bounded');
  const src = APP_SRC.slice(start, end);
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
  return new Function('esc', `${src}; return { needsOperatorModel, needsOperatorHtml };`)(esc);
}
const { needsOperatorModel, needsOperatorHtml } = loadNeedsOperator();

test('needsOperatorModel sums decisions from orchestrator + human', () => {
  const review = { awaitingReview: 2, awaitingOrchestrator: 3, awaitingHuman: 1, items: [] };
  const counts = { fleet: { failed: 4 } };
  const m = needsOperatorModel(review, counts, true);
  assert.equal(m.decisions, 4);
  assert.equal(m.review, 2);
  assert.equal(m.failed, 4);
  assert.equal(m.state, 'ready');
});

test('needsOperatorModel all-zero gives the empty state', () => {
  const m = needsOperatorModel(
    { awaitingReview: 0, awaitingOrchestrator: 0, awaitingHuman: 0, items: [] },
    { fleet: { failed: 0 } },
    true,
  );
  assert.equal(m.state, 'empty');
  assert.deepEqual([m.decisions, m.review, m.failed], [0, 0, 0]);
  const html = needsOperatorHtml(m);
  assert.match(html, /Nothing needs you right now\./);
});

test('needsOperatorModel unavailable gives no numbers', () => {
  const m = needsOperatorModel(
    { awaitingReview: 5, awaitingOrchestrator: 5, awaitingHuman: 5, items: [] },
    { fleet: { failed: 5 } },
    false,
  );
  assert.equal(m.state, 'unavailable');
  const html = needsOperatorHtml(m);
  assert.match(html, /Live state unavailable — counts unknown\./);
  assert.doesNotMatch(html, /data-needs-op/);
  assert.doesNotMatch(html, /<b>\d+<\/b>/);
});

test('rendered HTML has three buttons with tone classes and escaped labels', () => {
  const m = needsOperatorModel(
    {
      awaitingReview: 0,
      awaitingOrchestrator: 1,
      awaitingHuman: 0,
      items: [{ taskId: 't1', state: 'awaiting_orchestrator', label: '<b>ship & go</b>' }],
    },
    { fleet: { failed: 2 } },
    true,
  );
  const html = needsOperatorHtml(m);
  for (const key of ['decisions', 'review', 'failed']) {
    assert.match(html, new RegExp(`data-needs-op="${key}"`), `button ${key} present`);
  }
  // decisions > 0 amber, review 0 muted, failed > 0 coral.
  assert.match(html, /data-needs-op="decisions" class="needs-op-btn amber"/);
  assert.match(html, /data-needs-op="review" class="needs-op-btn muted"/);
  assert.match(html, /data-needs-op="failed" class="needs-op-btn coral"/);
  // Labels are escaped in the title, never raw HTML.
  assert.doesNotMatch(html, /<b>ship & go<\/b>/);
  assert.match(html, /&lt;b&gt;ship &amp; go&lt;\/b&gt;/);
});

test('all-zero HTML renders three muted buttons plus the empty line', () => {
  const m = needsOperatorModel(
    { awaitingReview: 0, awaitingOrchestrator: 0, awaitingHuman: 0, items: [] },
    { fleet: { failed: 0 } },
    true,
  );
  const html = needsOperatorHtml(m);
  assert.equal((html.match(/class="needs-op-btn muted"/g) || []).length, 3);
  assert.match(html, /Nothing needs you right now\./);
});

test('dashboard markup: needs-op panel sits above the KPIs', () => {
  const needsOp = HTML_SRC.indexOf('id="needs-op"');
  const kpis = HTML_SRC.indexOf('id="dash-kpis"');
  assert.ok(needsOp !== -1, '#needs-op present');
  assert.ok(kpis !== -1, '#dash-kpis present');
  assert.ok(needsOp < kpis, '#needs-op is above #dash-kpis');
  assert.match(HTML_SRC, /<section id="needs-op" class="panel needs-op" aria-label="Needs operator">/);
});

test('dashboard markup: map is a remembered open details, feed has both labels', () => {
  assert.match(HTML_SRC, /<details class="dash-map-details" open>/);
  assert.match(HTML_SRC, /<summary><h2[^>]*>Fleet map<\/h2><\/summary>/);
  assert.match(HTML_SRC, /<h3 class="feed-sub">Coordination<\/h3>/);
  assert.match(HTML_SRC, /<h3 class="feed-sub">Task events<\/h3>/);
});

test('renderFeed covers empty and unavailable states', () => {
  assert.match(APP_SRC, /All idle — no events yet\./);
  assert.match(APP_SRC, /Live feed unavailable — reload to retry\./);
  assert.match(APP_SRC, /localStorage\.getItem\('a2m-dash-map-open'\)/);
});

test('fleet-map toggle listener uses capture phase and filters to .dash-map-details', () => {
  assert.match(
    APP_SRC,
    /document\.addEventListener\('toggle',[\s\S]*?\.dash-map-details[\s\S]*?,\s*true\)/,
  );
});

test('fleet-map open state round-trips through localStorage (non-bubbling toggle)', () => {
  // Extract the real toggle handler and syncDashMapDetails from the source.
  const toggleAnchor = APP_SRC.lastIndexOf("document.addEventListener('toggle'");
  assert.ok(toggleAnchor !== -1, 'toggle listener found');
  const toggleEnd = APP_SRC.indexOf('}, true);', toggleAnchor);
  assert.ok(toggleEnd !== -1, 'toggle listener is capture-phase');
  const toggleSrc = APP_SRC.slice(toggleAnchor, toggleEnd + '}, true);'.length);
  assert.match(toggleSrc, /\.dash-map-details/);
  const syncStart = APP_SRC.indexOf('function syncDashMapDetails');
  assert.ok(syncStart !== -1, 'syncDashMapDetails found');
  const syncEnd = APP_SRC.indexOf('\n}\n', syncStart);
  assert.ok(syncEnd !== -1, 'syncDashMapDetails body bounded');
  const syncSrc = APP_SRC.slice(syncStart, syncEnd + 3);

  const store = new Map();
  const prevLocalStorage = globalThis.localStorage;
  const prevDocument = globalThis.document;
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
  };
  let captured = null;
  globalThis.document = {
    addEventListener: (type, handler, capture) => { captured = { type, handler, capture }; },
    querySelector: () => null,
  };
  try {
    // Runs the real registration: capture must be true since toggle does not bubble.
    new Function('document', 'localStorage', toggleSrc)(globalThis.document, globalThis.localStorage);
    assert.ok(captured, 'listener registered');
    assert.equal(captured.type, 'toggle');
    assert.equal(captured.capture, true);
    // A non-bubbling toggle dispatched on the details element stores the state.
    const closed = { open: false };
    closed.closest = (sel) => (sel === '.dash-map-details' ? closed : null);
    const opened = { open: true };
    opened.closest = (sel) => (sel === '.dash-map-details' ? opened : null);
    captured.handler({ target: closed });
    assert.equal(store.get('a2m-dash-map-open'), '0');
    captured.handler({ target: opened });
    assert.equal(store.get('a2m-dash-map-open'), '1');

    // A reload with '0' stored renders the details closed; default stays open.
    const $details = { open: true, closest: null };
    globalThis.document.querySelector = () => $details;
    new Function('$', 'localStorage', `${syncSrc}; syncDashMapDetails();`)(
      (s) => (s === '.dash-map-details' ? $details : null),
      globalThis.localStorage,
    );
    assert.equal($details.open, true);

    store.set('a2m-dash-map-open', '0');
    $details.open = true;
    new Function('$', 'localStorage', `${syncSrc}; syncDashMapDetails();`)(
      (s) => (s === '.dash-map-details' ? $details : null),
      globalThis.localStorage,
    );
    assert.equal($details.open, false);

    store.delete('a2m-dash-map-open');
    $details.open = true;
    new Function('$', 'localStorage', `${syncSrc}; syncDashMapDetails();`)(
      (s) => (s === '.dash-map-details' ? $details : null),
      globalThis.localStorage,
    );
    assert.equal($details.open, true);
  } finally {
    if (prevLocalStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = prevLocalStorage;
    if (prevDocument === undefined) delete globalThis.document;
    else globalThis.document = prevDocument;
  }
});

test('all renderNeedsOperator() call sites are guarded', () => {
  const calls = [...APP_SRC.matchAll(/renderNeedsOperator\(\);/g)];
  assert.equal(calls.length, 3, `expected 3 call sites, found ${calls.length}`);
  const guarded = [...APP_SRC.matchAll(/try\s*\{\s*renderNeedsOperator\(\);\s*\}\s*catch/g)];
  assert.equal(guarded.length, 3, `expected 3 guarded call sites, found ${guarded.length}`);
});
