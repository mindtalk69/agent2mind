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
  assert.match(HTML_SRC, /<summary>Fleet map<\/summary>/);
  assert.match(HTML_SRC, /<h3 class="feed-sub">Coordination<\/h3>/);
  assert.match(HTML_SRC, /<h3 class="feed-sub">Task events<\/h3>/);
});

test('renderFeed covers empty and unavailable states', () => {
  assert.match(APP_SRC, /All idle — no events yet\./);
  assert.match(APP_SRC, /Live feed unavailable — reload to retry\./);
  assert.match(APP_SRC, /localStorage\.getItem\('a2m-dash-map-open'\)/);
});
