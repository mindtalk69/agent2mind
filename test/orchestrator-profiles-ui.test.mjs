import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(import.meta.dirname, '..');
const ROLES_SRC = fs.readFileSync(path.join(ROOT, 'public', 'roles.js'), 'utf8');
const APP_SRC = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');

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

// Minimal DOM: auto-vivifying elements plus captured document listeners. Only
// the profiles section is asserted, so role cards stay unmounted (null).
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
    if (url === '/api/roles/orchestrator-profiles' && opts.method === 'POST') {
      if (postImpl) return postImpl(JSON.parse(opts.body));
      return ok({ ok: true, profiles: DEFAULT_PROFILES_GET.profiles, default: 'default' });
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
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(ROLES_SRC, sandbox, { filename: 'roles.js' });
  return {
    els, calls, listeners, confirmCalls,
    section: () => (els['orchestrator-profiles'] ? els['orchestrator-profiles'].innerHTML : ''),
    status: () => (els['profiles-status'] ? els['profiles-status'].textContent : ''),
    fire: async (ev, arg = {}) => { for (const h of (listeners[ev] || [])) await h(arg); },
  };
}

const flush = () => new Promise((r) => setTimeout(r, 25));

function fakeForm(values) {
  const el = {
    closest: (sel) => (sel === '#profile-form' ? el : null),
    querySelector: (sel) => (sel in values ? { value: values[sel] } : null),
  };
  return { target: el, preventDefault() {} };
}

function fakeClick(matchedSel, { dataset = {}, attrs = {} } = {}) {
  const el = {
    dataset,
    getAttribute: (k) => attrs[k] ?? null,
    closest: (sel) => (sel === matchedSel ? el : null),
  };
  return { target: el };
}

test('profiles table renders default with no Delete and a named profile with Delete', async () => {
  const t = await boot();
  await t.fire('DOMContentLoaded');
  await flush();
  const html = t.section();
  assert.ok(html.includes('Orchestrator profiles'), 'section heading rendered');
  assert.ok(html.includes('>default<'), 'default row rendered');
  assert.ok(html.includes('gpt-lead'), 'named profile row rendered');
  assert.ok(html.includes('>default</span>') || html.includes('rp-tag'), 'default tag on the default profile');
  assert.equal((html.match(/data-profile-delete="default"/g) || []).length, 0, 'default has no Delete button');
  assert.ok(html.includes('data-profile-delete="gpt-lead"'), 'named profile has a Delete button');
  assert.ok(html.includes('data-profile-edit="default"'), 'default row is still editable');
});

test('empty store shows only the default row', async () => {
  const t = await boot({ profilesGet: { ok: true, profiles: {}, default: 'default' } });
  await t.fire('DOMContentLoaded');
  await flush();
  const html = t.section();
  assert.ok(html.includes('>default<'), 'default row rendered without configured profiles');
  assert.equal((html.match(/data-profile-delete="/g) || []).length, 0, 'no Delete button when only default exists');
  assert.ok(html.includes('default owner') === false, 'no project select leaks into the roles page');
});

test('Add posts the expected body and re-renders from the response profiles', async () => {
  let posted = null;
  const t = await boot({
    postImpl: (body) => {
      posted = body;
      return Promise.resolve({
        ok: true, status: 200,
        json: async () => ({
          ok: true,
          profiles: { ...DEFAULT_PROFILES_GET.profiles, 'x-lead': body.profile },
          default: 'default',
        }),
      });
    },
  });
  await t.fire('DOMContentLoaded');
  await flush();
  await t.fire('submit', fakeForm({
    '#profile-name': 'x-lead',
    '#profile-agent': 'agy',
    '#profile-provider': 'p2',
    '#profile-model': 'gem-x',
    '#profile-effort': '',
  }));
  await flush();
  assert.deepEqual(posted, {
    name: 'x-lead',
    profile: { agent: 'agy', provider: 'p2', model: 'gem-x' },
  });
  assert.ok(t.section().includes('x-lead'), 'section re-renders from the response profiles');
  assert.match(t.status(), /Saved profile x-lead/, 'success status shown');
});

test('effort is sent only when set, and a 400 shows its error text', async () => {
  let posted = null;
  const t = await boot({
    postImpl: (body) => {
      posted = body;
      return Promise.resolve({
        ok: false, status: 400,
        json: async () => ({ ok: false, errors: ['model is required', 'provider is required'] }),
      });
    },
  });
  await t.fire('DOMContentLoaded');
  await flush();
  await t.fire('submit', fakeForm({
    '#profile-name': 'bad-lead',
    '#profile-agent': 'codex',
    '#profile-provider': 'p1',
    '#profile-model': 'm1',
    '#profile-effort': 'high',
  }));
  await flush();
  assert.deepEqual(posted.profile, { agent: 'codex', provider: 'p1', model: 'm1', reasoningEffort: 'high' });
  assert.match(t.status(), /model is required/, 'first 400 error shown');
  assert.match(t.status(), /provider is required/, 'all 400 errors shown');
  const posts = t.calls.filter((c) => c.method === 'POST');
  assert.equal(posts.length, 1, 'one POST per submit');
});

test('a 409 on delete shows the project names', async () => {
  let posted = null;
  const t = await boot({
    confirmImpl: () => true,
    postImpl: (body) => {
      posted = body;
      return Promise.resolve({
        ok: false, status: 409,
        json: async () => ({ ok: false, error: 'profile is selected by projects', projects: ['proj-a', 'proj-b'] }),
      });
    },
  });
  await t.fire('DOMContentLoaded');
  await flush();
  await t.fire('click', fakeClick('[data-profile-delete]', { dataset: { profileDelete: 'gpt-lead' } }));
  await flush();
  assert.equal(t.confirmCalls.length, 1, 'delete asks confirm() first');
  assert.deepEqual(posted, { name: 'gpt-lead', profile: null });
  assert.match(t.status(), /proj-a/, 'first blocking project shown');
  assert.match(t.status(), /proj-b/, 'second blocking project shown');
});

test('delete cancelled at confirm() posts nothing', async () => {
  const t = await boot({ confirmImpl: () => false });
  await t.fire('DOMContentLoaded');
  await flush();
  await t.fire('click', fakeClick('[data-profile-delete]', { dataset: { profileDelete: 'gpt-lead' } }));
  await flush();
  assert.equal(t.calls.filter((c) => c.method === 'POST').length, 0, 'no POST when confirm is declined');
});

test('profile values containing < are escaped', async () => {
  const t = await boot({
    profilesGet: {
      ok: true,
      profiles: { default: { agent: 'claude', provider: 'p<1', model: '<img src=x>' } },
      default: 'default',
    },
  });
  await t.fire('DOMContentLoaded');
  await flush();
  const html = t.section();
  assert.ok(!html.includes('<img src=x>'), 'raw markup never rendered');
  assert.ok(html.includes('&lt;img src=x&gt;'), 'model escaped');
  assert.ok(html.includes('p&lt;1'), 'provider escaped');
});

// projectOwnerCell is pure so the test evaluates it from the app.js source
// text instead of booting the dashboard.
function loadProjectOwnerCell() {
  const start = APP_SRC.indexOf('function projectOwnerCell(');
  assert.ok(start !== -1, 'projectOwnerCell found in app.js');
  const endMark = '\nlet ownerProfilesFlight';
  const end = APP_SRC.indexOf(endMark, start);
  assert.ok(end !== -1, 'projectOwnerCell body bounded');
  return new Function(`${APP_SRC.slice(start, end)}; return projectOwnerCell;`)();
}
const projectOwnerCell = loadProjectOwnerCell();
const OWNER_PROFILES = {
  profiles: {
    default: { agent: 'claude', provider: 'p1', model: 'm1' },
    'gpt-lead': { agent: 'codex', provider: 'p1', model: 'm2' },
  },
  default: 'default',
};

test('owner select marks the strategy value', () => {
  const html = projectOwnerCell({ name: 'proj', fleet: {} }, { policy: { orchestrator: 'gpt-lead' } }, OWNER_PROFILES);
  assert.ok(html.includes('<option value="gpt-lead" selected>'), 'strategy profile selected');
  assert.ok(html.includes('<option value="">default owner</option>'), 'blank default-owner option present');
  assert.ok(!html.includes('<option value="" selected>'), 'blank option not selected when a strategy owner is set');
});

test('owner badge shows the fleet value', () => {
  const html = projectOwnerCell(
    { name: 'proj', fleet: { policy: { orchestrator: 'gpt-lead' } } },
    { policy: { orchestrator: 'gpt-lead' } },
    OWNER_PROFILES,
  );
  assert.ok(html.includes('owner-badge'), 'badge rendered');
  assert.ok(html.includes('>gpt-lead</span>'), 'badge names the saved fleet owner');
});

test('pending marker appears only when strategy and fleet differ', () => {
  const same = projectOwnerCell(
    { name: 'proj', fleet: { policy: { orchestrator: 'gpt-lead' } } },
    { policy: { orchestrator: 'gpt-lead' } },
    OWNER_PROFILES,
  );
  assert.ok(!same.includes('pending'), 'no pending marker when values match');
  const diff = projectOwnerCell(
    { name: 'proj', fleet: { policy: { orchestrator: 'gpt-lead' } } },
    { policy: { orchestrator: null } },
    OWNER_PROFILES,
  );
  assert.ok(diff.includes('pending'), 'pending marker when values differ');
  assert.ok(diff.includes('pending Apply'), 'pending title names Apply');
  for (const [strategy, fleet] of [[undefined, null], [null, ''], ['', undefined], [null, null]]) {
    const html = projectOwnerCell({ name: 'p', fleet: { policy: { orchestrator: fleet } } }, { policy: { orchestrator: strategy } }, OWNER_PROFILES);
    assert.ok(!html.includes('pending'), `null/undefined/'' count as equal (${String(strategy)} vs ${String(fleet)})`);
  }
});

test('owner cell hides when profiles fail to load and escapes names', () => {
  assert.equal(projectOwnerCell({ name: 'p', fleet: {} }, {}, null), '', 'null profiles render nothing');
  assert.equal(projectOwnerCell({ name: 'p', fleet: {} }, {}, undefined), '', 'undefined profiles render nothing');
  const html = projectOwnerCell(
    { name: 'a<b', fleet: { policy: { orchestrator: 'gpt-lead' } } },
    { policy: {} },
    OWNER_PROFILES,
  );
  assert.ok(!html.includes('a<b'), 'project name escaped');
  assert.ok(html.includes('a&lt;b'), 'escaped name present');
});
