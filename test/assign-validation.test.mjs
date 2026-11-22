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

test('progress: says what is being checked, flags the JEV review, escapes, and keeps the counter out of screen readers', () => {
  const out = V.progress({ projects: ['<p1>'], agent: 'dsh', jev: true, elapsedS: 7.6 }, esc);
  assert.match(out, /role="status"/);
  assert.match(out, /data-assign-progress="jev"/);
  assert.match(out, /Checking <b>dsh<\/b> for &lt;p1&gt;: readiness checks and JEV review/);
  assert.match(out, /<span aria-hidden="true">7s<\/span>/);
  assert.match(out, /agent-progress indeterminate/);
  const quick = V.progress({ projects: ['a', 'b'], agent: 'pi', jev: false, elapsedS: 0 }, esc);
  assert.match(quick, /for 2 projects: readiness checks…<\/span>/);
  assert.doesNotMatch(quick, /JEV/);
  assert.doesNotMatch(out + quick, /verified/i);
});

test('app.js shows the progress line only for slow checks and clears it when the check ends', () => {
  assert.match(app, /setTimeout\(\(\) => \{ showProgress\(\); assignValTick = setInterval\(showProgress, 1000\); \}, 300\)/);
  assert.match(app, /finally \{\s*clearTimeout\(delay\);/);
});

test('Projects table shows a wait line on first load and while /api/state reloads', () => {
  assert.match(html, /<div id="projects-progress" role="status">[\s\S]*Loading projects…[\s\S]*<\/div>\s*<table class="tbl" id="projects">/);
  assert.match(app, /projectsLoadStart\(refresh \? 'Rescanning projects' : 'Loading projects'\);\s*try \{/);
  assert.match(app, /finally \{\s*projectsLoadEnd\(\);/);
  assert.match(app, /if \(--PROJ_LOAD\.pending > 0\) return;/, 'overlapping loads share one indicator');
});

test('Assign/Remove open a blocking wait pop-up through save and rescan, then close it', () => {
  assert.match(html, /<div id="wait-modal" class="modal" hidden><\/div>/);
  assert.match(app, /function openWaitModal\(title, returnFocus\)/);
  assert.match(app, /role="alertdialog" aria-modal="true"/);
  assert.match(app, /agent-progress indeterminate/);
  const handler = app.slice(app.indexOf("e.target.id === 'assign-selected' || e.target.id === 'remove-selected'"));
  const body = handler.slice(0, handler.indexOf('const gen = e.target.closest'));
  assert.match(body, /await runWithWait\(title, e\.target, async \(wait\) => \{/);
  assert.ok(body.indexOf("wait.step('Saving the lane") < body.indexOf("fetch('/api/projects/agents'"), 'save step shown before the POST');
  assert.ok(body.indexOf("wait.step('Rescanning projects')") < body.indexOf('await load(true)'), 'rescan step shown before reload');
  assert.match(app, /async function runWithWait\(title, trigger, work\) \{\s*const wait = openWaitModal\(title, trigger\);\s*try \{ return await work\(wait\); \}\s*finally \{ wait\.close\(\); \}/, 'pop-up closes on success, error or early return');
  assert.match(app, /document\.addEventListener\('focusin', keep\)/, 'focus stays inside the pop-up');
  assert.match(app, /document\.removeEventListener\('focusin', keep\)/);
});

test('Save, Preview plan and Apply each run behind the wait pop-up', () => {
  for (const [id, title] of [['save-strategy', 'Saving strategy'], ['preview', 'Previewing plan'], ['apply', 'Applying plan']]) {
    const start = app.indexOf(`$('#${id}').onclick`);
    assert.ok(start > 0, id);
    const body = app.slice(start, app.indexOf('};', start));
    assert.match(body, new RegExp(`runWithWait\\('${title}', ev\\.currentTarget`), `${id} uses the wait pop-up`);
  }
  const apply = app.slice(app.indexOf("$('#apply').onclick"));
  assert.ok(apply.indexOf('if (applied) openEnvModal();') > apply.indexOf('await runWithWait('), 'source-command dialog opens after the pop-up closes');
});
