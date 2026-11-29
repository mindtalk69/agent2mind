/*
 * Acceptance test for the Fleet "Live test" button (T32 UI).
 * app.js is a classic browser script (top-level DOM access), so it cannot be
 * imported. These tests read its source as text for the wiring contract and
 * extract the real verify helpers (verifyCheckRow, canLiveTest,
 * hasRunTemplate, isLiveVerifyResult, verifyModal, verifyLoading, openVerify)
 * to assert behaviour against stubbed fetch/DOM. A reverted change fails here.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

function extractAppFn(name) {
  const key = 'function ' + name + '(';
  const at = app.indexOf(key);
  assert.ok(at !== -1, name + ' is defined in app.js');
  const start = app.slice(Math.max(0, at - 6), at) === 'async ' ? at - 6 : at;
  // Skip the parameter list first: a default like { live = false } = {} holds
  // braces that are not the function body (openVerify has one).
  let parens = 0;
  let j = app.indexOf('(', at);
  for (; j < app.length; j++) {
    if (app[j] === '(') parens++;
    else if (app[j] === ')') { parens--; if (parens === 0) break; }
  }
  let i = app.indexOf('{', j);
  let depth = 0;
  let quote = null;
  let interp = 0;
  let escaped = false;
  for (; i < app.length; i++) {
    const c = app[i];
    const nx = app[i + 1];
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (c === '\\') { escaped = true; continue; }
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

function makeVerifyHarness({ agents = [], fetchFn, confirmFn } = {}) {
  const fns = [
    extractAppFn('verifyCheckRow'),
    extractAppFn('canLiveTest'),
    extractAppFn('hasRunTemplate'),
    extractAppFn('isLiveVerifyResult'),
    extractAppFn('verifyModal'),
    extractAppFn('verifyLoading'),
    extractAppFn('openVerify')
  ].join('\n');
  const loadCalls = [];
  const modalEl = { innerHTML: '', hidden: true };
  const fetchCalls = [];
  const factory = new Function('deps', `
    const esc = deps.escFn;
    const fetch = (...a) => { deps.fetchCalls.push(a); return deps.fetchFn(...a); };
    const confirm = deps.confirmFn;
    const load = (...a) => { deps.loadCalls.push(a); return Promise.resolve(); };
    const $ = (sel) => deps.modalEl;
    let S = { scan: { agents: deps.agents } };
    let VERIFY_STEPS = [];
    let VERIFY_AGENT = '';
    let VERIFY_GEN = 0;
    ${fns}
    return {
      verifyCheckRow, canLiveTest, hasRunTemplate, isLiveVerifyResult,
      verifyModal, verifyLoading, openVerify,
      getGen: () => VERIFY_GEN, getAgent: () => VERIFY_AGENT
    };
  `);
  const api = factory({ escFn: esc, fetchFn, confirmFn, loadCalls, modalEl, agents, fetchCalls });
  return { ...api, loadCalls, modalEl, fetchCalls };
}

const okVerify = (over = {}) => ({
  ok: true, status: 'ready', agent: 'demo', model: 'model-a',
  summary: 'all static checks passed', note: 'Static checks only.',
  checkedAt: new Date('2026-11-28T12:00:00.000Z').toISOString(),
  checks: [{ id: 'binary', label: 'binary', status: 'pass', detail: '/opt/demo' }],
  manual: [], context7: [],
  ...over
});
const fetchJson = (obj, ok = true, status = 200) => async () => ({
  ok, status, text: async () => JSON.stringify(obj)
});

test('canLiveTest is true only for a non-empty runTemplate array', () => {
  const h = makeVerifyHarness();
  assert.equal(h.canLiveTest({ id: 'a', runTemplate: ['run', 'x'] }), true);
  assert.equal(h.canLiveTest({ id: 'a', runTemplate: [] }), false, 'empty array: dispatcher-branch agent');
  assert.equal(h.canLiveTest({ id: 'a' }), false, 'missing template');
  assert.equal(h.canLiveTest({ id: 'a', runTemplate: null }), false);
  assert.equal(h.canLiveTest({ id: 'a', runTemplate: 'run x' }), false, 'a string is not a template');
  assert.equal(h.canLiveTest(null), false);
});

test('hasRunTemplate reads the scanned agent for the id', () => {
  const h = makeVerifyHarness({ agents: [{ id: 'demo', runTemplate: ['run'] }, { id: 'old' }] });
  assert.equal(h.hasRunTemplate('demo'), true);
  assert.equal(h.hasRunTemplate('old'), false);
  assert.equal(h.hasRunTemplate('missing'), false);
});

test('the live check row shows the output snippet, escaped', () => {
  const h = makeVerifyHarness();
  const evil = '<script>alert(1)</script>';
  const row = h.verifyCheckRow({ id: 'live', label: 'live headless test', status: 'fail', detail: 'Azure resource name or endpoint is missing', output: evil });
  assert.ok(!row.includes(evil), 'raw output never reaches innerHTML');
  assert.ok(row.includes(esc(evil)), 'the escaped snippet is shown under the detail');
  assert.ok(row.indexOf(esc('Azure resource name or endpoint is missing')) < row.indexOf(esc(evil)), 'output sits under the detail');
  const bare = h.verifyCheckRow({ id: 'binary', label: 'binary', status: 'pass', detail: '/opt/demo' });
  assert.ok(!bare.includes('<pre'), 'checks without output render no snippet block');
});

test('the static modal footer promises no writes; the live footer records the prompt', () => {
  const h = makeVerifyHarness({ agents: [{ id: 'demo', runTemplate: ['run'] }] });
  const staticHtml = h.verifyModal(okVerify({ agent: 'demo' }));
  assert.match(staticHtml, /no files were written/);
  assert.ok(!staticHtml.includes('one prompt was sent'), 'static runs never claim a prompt');
  const live = okVerify({
    agent: 'demo',
    checks: [{ id: 'live', label: 'live headless test', status: 'pass', detail: 'the CLI exited successfully and returned OK', output: 'OK' }]
  });
  const liveHtml = h.verifyModal(live);
  assert.match(liveHtml, /one prompt was sent; the result is recorded for dispatch/);
  assert.ok(!liveHtml.includes('no files were written'), 'a live run never claims read-only');
});

test('the modal offers Live test only to agents with a run template', () => {
  const h = makeVerifyHarness({ agents: [{ id: 'demo', runTemplate: ['run'] }, { id: 'old' }] });
  const withTemplate = h.verifyModal(okVerify({ agent: 'demo' }));
  assert.match(withTemplate, /data-verify-live="demo"/, 'run-template agent gets the button');
  assert.match(withTemplate, />Live test</);
  const withoutTemplate = h.verifyModal(okVerify({ agent: 'old' }));
  assert.ok(!withoutTemplate.includes('data-verify-live'), 'dispatcher-branch agent gets no button');
  assert.match(withoutTemplate, /data-verify-retry="old"/, 'Re-run checks stays for everyone');
  const evil = h.verifyModal(okVerify({ agent: '"><script>alert(1)</script>' }));
  assert.ok(!evil.includes('<script>alert(1)'), 'the agent id in the button is escaped');
});

test('verifyLoading names the live send and its two-minute bound', () => {
  const h = makeVerifyHarness();
  assert.match(h.verifyLoading(true), /Sending one prompt\.\.\. \(up to 2 minutes\)/);
  assert.match(h.verifyLoading(false), /Running static checks/);
  assert.match(h.verifyLoading(undefined), /Running static checks/, 'the default stays static');
});

test('a live run POSTs exactly {"live":true} after one confirm and refreshes fleet on pass', async () => {
  const confirms = [];
  const live = okVerify({
    agent: 'demo',
    checks: [{ id: 'live', label: 'live headless test', status: 'pass', detail: 'the CLI exited successfully and returned OK', output: 'OK' }]
  });
  const h = makeVerifyHarness({
    agents: [{ id: 'demo', runTemplate: ['run'] }],
    fetchFn: fetchJson(live),
    confirmFn: (msg) => { confirms.push(msg); return true; }
  });
  await h.openVerify('demo', { live: true });
  assert.equal(confirms.length, 1, 'exactly one confirm');
  assert.match(confirms[0], /Reply with exactly: OK/);
  assert.match(confirms[0], /demo/);
  assert.match(confirms[0], /quota/);
  assert.equal(h.fetchCalls.length, 1);
  assert.equal(h.fetchCalls[0][0], '/api/agents/demo/verify');
  assert.equal(h.fetchCalls[0][1].method, 'POST');
  assert.equal(h.fetchCalls[0][1].headers['content-type'], 'application/json');
  assert.equal(h.fetchCalls[0][1].body, '{"live":true}', 'the live request body is exactly {"live":true}');
  assert.match(h.modalEl.innerHTML, /one prompt was sent; the result is recorded for dispatch/);
  assert.deepEqual(h.loadCalls, [[true]], 'a pass refreshes the fleet data');
});

test('a live run that fails renders the failure and does not refresh fleet', async () => {
  const live = { ...okVerify({ agent: 'demo', ok: false, status: 'blocked' }), checks: [{ id: 'live', label: 'live headless test', status: 'fail', detail: 'stdout did not contain OK', output: 'Azure resource name or endpoint is missing' }] };
  const h = makeVerifyHarness({
    agents: [{ id: 'demo', runTemplate: ['run'] }],
    fetchFn: fetchJson(live),
    confirmFn: () => true
  });
  await h.openVerify('demo', { live: true });
  assert.match(h.modalEl.innerHTML, /Azure resource name or endpoint is missing/);
  assert.deepEqual(h.loadCalls, [], 'a failure leaves the fleet data alone');
});

test('cancelling the confirm sends nothing and leaves the modal alone', async () => {
  const h = makeVerifyHarness({
    agents: [{ id: 'demo', runTemplate: ['run'] }],
    fetchFn: fetchJson(okVerify()),
    confirmFn: () => false
  });
  h.modalEl.innerHTML = 'untouched';
  await h.openVerify('demo', { live: true });
  assert.equal(h.fetchCalls.length, 0, 'cancel sends no prompt');
  assert.equal(h.modalEl.innerHTML, 'untouched');
});

test('a static run keeps the old contract: {} body, no confirm, no refresh', async () => {
  const h = makeVerifyHarness({
    agents: [{ id: 'demo', runTemplate: ['run'] }],
    fetchFn: fetchJson(okVerify({ agent: 'demo' })),
    confirmFn: () => { throw new Error('static runs must not confirm'); }
  });
  await h.openVerify('demo');
  assert.equal(h.fetchCalls[0][1].body, '{}');
  assert.match(h.modalEl.innerHTML, /no files were written/);
  assert.deepEqual(h.loadCalls, []);
});

test('openVerify keeps the stale-response guard: the first of two overlapping runs never wins', async () => {
  let releaseFirst;
  const firstGate = new Promise((res) => { releaseFirst = res; });
  const second = okVerify({ summary: 'second' });
  let calls = 0;
  const h = makeVerifyHarness({
    agents: [{ id: 'demo', runTemplate: ['run'] }],
    fetchFn: () => {
      calls++;
      if (calls === 1) return firstGate.then(() => ({ ok: true, status: 200, text: async () => JSON.stringify(okVerify({ summary: 'first' })) }));
      return Promise.resolve({ ok: true, status: 200, text: async () => JSON.stringify(second) });
    },
    confirmFn: () => true
  });
  const first = h.openVerify('demo', { live: true });
  const secondRun = h.openVerify('demo');
  await secondRun;
  assert.match(h.modalEl.innerHTML, /second/, 'the newer run renders');
  releaseFirst();
  await first;
  assert.match(h.modalEl.innerHTML, /second/, 'the stale first response is dropped');
  assert.ok(!h.modalEl.innerHTML.includes('>first<') && h.modalEl.innerHTML.includes('second'), 'no stale content');
});

test('the stale-response guard is in the source twice: before render and in the catch', () => {
  const src = extractAppFn('openVerify');
  const guards = src.match(/if \(gen !== VERIFY_GEN\) return;/g) || [];
  assert.ok(guards.length >= 2, `expected at least 2 stale guards, found ${guards.length}`);
});

test('the Fleet card renders a Test button only for run-template agents', () => {
  const at = app.indexOf('<div class="card-actions">');
  assert.ok(at !== -1, 'the Fleet card has a card-actions block');
  const line = app.slice(at, app.indexOf('\n', at));
  assert.match(line, /data-verify="/, 'Verify stays');
  assert.match(line, /canLiveTest\(a\) \?/, 'the Test button is conditional on the scanned runTemplate');
  assert.match(line, /data-verify-live="/, 'the button carries the live hook');
  assert.match(line, /title="Run the live headless test \(sends one short prompt\)"/);
  assert.match(line, />Test</);
  assert.match(line, /btn ghost mini/, 'the button reuses existing classes');
});

test('a click on Test opens the modal through the same live flow', () => {
  const at = app.indexOf("e.target.closest('[data-verify-live]')");
  assert.ok(at !== -1, 'clicks on data-verify-live are handled');
  const line = app.slice(at, app.indexOf('\n', at + 60) + 120);
  assert.match(line, /openVerify\(liveVerifyBtn\.dataset\.verifyLive, \{ live: true \}\)/);
});
