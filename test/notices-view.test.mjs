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
