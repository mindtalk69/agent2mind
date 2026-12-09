import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(import.meta.dirname, '..');
const ROLES_SRC = fs.readFileSync(path.join(ROOT, 'public', 'roles.js'), 'utf8');
const FIXTURE = fs.readFileSync(
  path.join(ROOT, 'test', 'fixtures', 'orchestrator-profiles-section.html'), 'utf8',
);

const ROLES_PAYLOAD = {
  rolesConfigured: true,
  reviewerPolicies: [],
  defaults: {},
  providers: [
    { id: 'p1', kind: 'openai', label: 'P1', models: [{ id: 'm1' }, 'm2'] },
    { id: 'p2', kind: 'custom', label: 'P2' },
  ],
  roles: {
    orchestrator: { provider: 'p1', model: 'm2' },
    hermes: { provider: 'p2', model: 'custom-x' },
    reviewer: { provider: 'p1', model: '' },
  },
};

const DEFAULT_PROFILES_GET = {
  ok: true,
  profiles: {
    default: { agent: 'claude', provider: 'p1', model: 'm2' },
    'gpt-lead': { agent: 'codex', provider: 'p1', model: 'm1', reasoningEffort: 'high' },
  },
  default: 'default',
};

const MARKER = '\n<!-- editing gpt-lead -->\n';

function fixtureParts() {
  const idx = FIXTURE.indexOf(MARKER);
  assert.ok(idx !== -1, 'fixture separates the two modes with the marker line');
  let editing = FIXTURE.slice(idx + MARKER.length);
  if (editing.endsWith('\n')) editing = editing.slice(0, -1);
  return { plain: FIXTURE.slice(0, idx), editing };
}

function esc(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

// Same minimal DOM as the orchestrator test, plus the __rolesProfilesTest
// seam the generic renderer publishes itself through.
function boot({ profilesGet = DEFAULT_PROFILES_GET, postImpl = null, confirmImpl = null } = {}) {
  const calls = [];
  const listeners = {};
  const els = {};
  const confirmCalls = [];
  const mkEl = (id) => ({
    id,
    innerHTML: '',
    textContent: '',
    hidden: false,
    disabled: false,
    value: '',
    dataset: {},
    attrs: {},
    classList: { toggle() {}, contains() { return false; } },
    setAttribute(k, v) { this.attrs[k] = v; },
    getAttribute(k) { return this.attrs[k] ?? null; },
    addEventListener() {},
    focus() {},
    querySelector() { return null; },
    closest() { return null; },
  });
  const document = {
    head: { appendChild() {} },
    activeElement: null,
    createElement() { return { textContent: '' }; },
    getElementById: (id) => (els[id] || (els[id] = mkEl(id))),
    querySelector: () => null,
    addEventListener: (ev, fn) => { (listeners[ev] ??= []).push(fn); },
  };
  const ok = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
  const fetch = async (url, opts = {}) => {
    calls.push({ url, method: opts.method || 'GET', body: opts.body });
    if (url === '/api/roles') return ok(ROLES_PAYLOAD);
    if (url === '/api/roles/orchestrator-profiles' && (!opts.method || opts.method === 'GET')) return ok(profilesGet);
    if (opts.method === 'POST') {
      if (postImpl) return postImpl(url, JSON.parse(opts.body));
      return ok({ ok: true, profiles: {}, default: 'default' });
    }
    throw new Error('unexpected fetch ' + url);
  };
  const sandbox = {
    document,
    fetch,
    setTimeout: () => 0,
    clearTimeout: () => {},
    console,
    confirm: (...args) => { confirmCalls.push(args); return confirmImpl ? confirmImpl(...args) : true; },
    __rolesProfilesTest: {},
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(ROLES_SRC, sandbox, { filename: 'roles.js' });
  return {
    els, calls, listeners, confirmCalls,
    hook: sandbox.__rolesProfilesTest,
    section: () => (els['orchestrator-profiles'] ? els['orchestrator-profiles'].innerHTML : ''),
    fire: async (ev, arg = {}) => { for (const h of (listeners[ev] || [])) await h(arg); },
  };
}

const flush = () => new Promise((r) => setTimeout(r, 25));

function fakeClick(matchedSel, { dataset = {}, attrs = {} } = {}) {
  const el = {
    dataset,
    getAttribute: (k) => attrs[k] ?? null,
    closest: (sel) => (sel === matchedSel ? el : null),
  };
  return { target: el };
}

// A second section built with the same renderer: its own key/ids/endpoint,
// two columns and one field. Nothing here may reuse the orchestrator ids.
function buildDemo(renderer) {
  const demo = renderer({
    key: 'demo',
    title: 'Demo profiles',
    sub: 'Demo sub line.',
    columns: [
      { label: 'Name', cell: (name) => `<b>${esc(name)}</b>` },
      { label: 'Value', cell: (name, p) => esc((p && p.value) || '—') },
    ],
    fields: [
      {
        id: 'demo-value', label: 'Value',
        render: (editing) => `<div class="rp-field"><label for="demo-value">Value</label>` +
          `<input id="demo-value" value="${editing ? esc(editing.value || '') : ''}" /></div>`,
      },
    ],
    canDelete: () => true,
    read: (form) => {
      const el = form.querySelector ? form.querySelector('#demo-value') : null;
      return { value: ((el && el.value) ?? '').trim() };
    },
    endpoint: '/api/roles/demo-profiles',
    noun: 'demo profile',
  });
  demo.data = { profiles: { 'demo-one': { value: 'v1' } }, default: 'demo-one' };
  return demo;
}

test('orchestrator section HTML equals the fixture (not editing)', async () => {
  const t = boot();
  assert.equal(typeof t.hook.profilesSection, 'function', 'renderer published through the test seam');
  await t.fire('DOMContentLoaded');
  await flush();
  assert.equal(t.section(), fixtureParts().plain);
});

test('orchestrator section HTML equals the fixture (editing gpt-lead)', async () => {
  const t = boot();
  await t.fire('DOMContentLoaded');
  await flush();
  await t.fire('click', fakeClick('[data-profile-edit]', { dataset: { profileEdit: 'gpt-lead' } }));
  await flush();
  assert.equal(t.section(), fixtureParts().editing);
});

test('a second section renders its own ids and its edit click leaves the orchestrator alone', async () => {
  const t = boot();
  await t.fire('DOMContentLoaded');
  await flush();
  const before = t.section();
  const demo = buildDemo(t.hook.profilesSection);
  demo.render();
  const html = t.els['demo-profiles'].innerHTML;
  assert.ok(html.includes('id="demo-profile-form"'), 'demo form id rendered');
  assert.ok(html.includes('id="demo-value"'), 'demo field id rendered');
  assert.ok(html.includes('id="demo-profiles-status"'), 'demo status id rendered');
  assert.ok(html.includes('data-demo-profile-edit="demo-one"'), 'demo edit attribute rendered');
  assert.ok(!html.includes('id="profile-form"'), 'demo form does not reuse the orchestrator form id');
  assert.ok(!html.includes('id="profiles-status"'), 'demo status does not reuse the orchestrator status id');
  await t.fire('click', fakeClick('[data-demo-profile-edit]', { attrs: { 'data-demo-profile-edit': 'demo-one' } }));
  await flush();
  assert.equal(t.section(), before, 'orchestrator section unchanged by the demo edit click');
  assert.ok(t.els['demo-profiles'].innerHTML.includes('Save profile'), 'demo section entered edit mode');
});

test('submitting the demo form POSTs to the demo endpoint, not the orchestrator one', async () => {
  const t = boot({
    postImpl: async (url, body) => ({
      ok: true, status: 200,
      json: async () => ({ ok: true, profiles: { 'demo-one': body.profile }, default: 'demo-one' }),
    }),
  });
  await t.fire('DOMContentLoaded');
  await flush();
  const demo = buildDemo(t.hook.profilesSection);
  demo.editName = 'demo-one';
  demo.render();
  const fakeForm = {
    closest: (sel) => (sel === '#demo-profile-form' ? fakeForm : null),
    querySelector: (sel) => (sel === '#demo-value' ? { value: 'v9' } : null),
  };
  await t.fire('submit', { target: fakeForm, preventDefault() {} });
  await flush();
  const demoPosts = t.calls.filter((c) => c.url === '/api/roles/demo-profiles' && c.method === 'POST');
  assert.equal(demoPosts.length, 1, 'one POST to the demo endpoint');
  assert.deepEqual(JSON.parse(demoPosts[0].body), { name: 'demo-one', profile: { value: 'v9' } });
  assert.equal(
    t.calls.filter((c) => c.url === '/api/roles/orchestrator-profiles' && c.method === 'POST').length,
    0,
    'no POST to the orchestrator endpoint',
  );
  assert.match(t.els['demo-profiles-status'].textContent, /Saved profile demo-one/, 'demo success status shown');
});

test('the CSS constant contains .rp-chips, .rp-default and .rp-field-error', () => {
  for (const cls of ['.rp-chips', '.rp-default', '.rp-field-error']) {
    assert.ok(ROLES_SRC.includes(cls), `${cls} present in the CSS constant`);
  }
  assert.ok(/\.rp-chips\s*\{[^}]*display\s*:\s*inline-flex/.test(ROLES_SRC), '.rp-chips is inline flex');
  assert.ok(/\.rp-chips\s*\{[^}]*flex-wrap/.test(ROLES_SRC), '.rp-chips wraps');
  assert.ok(/\.rp-default\s*\{[^}]*color\s*:\s*var\(--amber\)/.test(ROLES_SRC), '.rp-default uses --amber');
  assert.ok(/\.rp-field-error\s*\{[^}]*font-size\s*:\s*12px/.test(ROLES_SRC), '.rp-field-error is 12px');
  assert.ok(/\.rp-field-error\s*\{[^}]*color\s*:\s*var\(--error\)/.test(ROLES_SRC), '.rp-field-error uses --error');
});
