/*
 * Acceptance test for validating a lane assignment in Projects (lead-written, before the change).
 * public/assign-validation.js is a classic script publishing globalThis.A2M_ASSIGN = { url, render };
 * app.js wires it to #assign-agent / #assign-model. Data: GET /api/capabilities/validate-assignment.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

await import('../public/assign-validation.js');
const V = globalThis.A2M_ASSIGN;
const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const body = (results, extra = {}) => ({ ok: true, snapshot: 'abcabcabcabc', agent: 'dsh', model: 'deepseek-flash', note: 'catalog evidence from the current snapshot', results, ...extra });
const r = (project, verdict, over = {}) => ({ project, verdict, blockers: [], hints: [], untested: [], checks: [{ id: 'identity', status: 'pass', detail: 'x' }, { id: 'readiness', status: 'pass', detail: 'y' }], ...over });

test('url: encodes projects, agent, model; jev only on request', () => {
  assert.equal(V.url({ projects: ['a b', 'c'], agent: 'dsh', model: 'x/y' }), '/api/capabilities/validate-assignment?projects=a%20b%2Cc&agent=dsh&model=x%2Fy');
  assert.match(V.url({ projects: ['a'], agent: 'dsh', model: '', jev: true }), /&jev=1$/);
  assert.equal(V.url({ projects: [], agent: 'dsh' }), null);
  assert.equal(V.url({ projects: ['a'], agent: '' }), null);
});

test('render: one row per project with its verdict, blockers and hints, never "verified"', () => {
  const out = V.render(body([r('p1', 'ok'), r('p2', 'block', { blockers: ['agent does not advertise m'] }), r('p3', 'warn', { hints: ['no catalog matches "m"; set catalogModel'], checks: [{ id: 'identity', status: 'unknown', detail: 'z' }] })]), esc);
  assert.equal((out.match(/data-assign-project="/g) || []).length, 3);
  assert.match(out, /data-assign-project="p2"[^>]*data-verdict="block"/);
  assert.match(out, /agent does not advertise m/);
  assert.match(out, /set catalogModel/);
  assert.match(out, /identity[^<]*unknown/);
  assert.match(out, /abcabcabcabc/, 'names the snapshot');
  assert.doesNotMatch(out, /\bverified\b/i);
});

test('render: JEV result shown as its own line, labelled as JEV', () => {
  const out = V.render(body([r('p1', 'warn')], { jev: { ok: true, verdict: 'escalate', probability: 0.57, confidence: 0.47 } }), esc);
  assert.match(out, /data-assign-jev="escalate"/);
  assert.match(out, /JEV/);
  const failed = V.render(body([r('p1', 'warn')], { jev: { ok: false, error: 'no_api_key' } }), esc);
  assert.match(failed, /data-assign-jev="unavailable"/);
});

test('render: summary verdict is the worst row; escaping holds', () => {
  assert.equal(V.worst(body([r('a', 'ok'), r('b', 'warn')])), 'warn');
  assert.equal(V.worst(body([r('a', 'warn'), r('b', 'block')])), 'block');
  const evil = '<img src=x onerror=alert(1)>';
  const out = V.render(body([r(evil, 'block', { blockers: [evil] })]), esc);
  assert.ok(!out.includes(evil));
});

test('dashboard wiring: script loads before app.js; changes trigger validation; Assign confirms on block', () => {
  const i = html.indexOf('assign-validation.js');
  assert.ok(i > -1 && i < html.indexOf('app.js'));
  assert.match(html, /id="assign-validation"/);
  assert.match(html, /data-assign-jev-check/);
  assert.match(app, /A2M_ASSIGN\.url\(/);
  assert.match(app, /A2M_ASSIGN\.render\(/);
  const assign = app.slice(app.indexOf("e.target.id === 'assign-selected' || e.target.id === 'remove-selected'"), app.indexOf("e.target.id === 'assign-selected' || e.target.id === 'remove-selected'") + 1600);
  assert.match(assign, /confirm\(/, 'assigning over a block asks for confirmation');
});

test('an unexpected verdict is shown as warn, never ok (fail closed)', () => {
  assert.match(V.render(body([r('p', 'verified')]), esc), /data-verdict="warn"/);
  assert.equal(V.worst(body([r('a', 'ok'), r('b', 'verified')])), 'warn');
});
