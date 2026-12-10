import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(import.meta.dirname, '..');
const ROLES_SRC = fs.readFileSync(path.join(ROOT, 'public', 'roles.js'), 'utf8');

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

const ORCHESTRATOR_GET = {
  ok: true,
  profiles: { default: { agent: 'claude', provider: 'p1', model: 'm2' } },
  default: 'default',
};

const DECISION_GET = {
  ok: true,
  profiles: { default: { provider: 'jev', fallback: ['mai-decision'] } },
  default: 'default',
  providers: ['jev', 'mai-decision'],
  maxFallback: 3,
};

const REVIEWER_GET = {
  ok: true,
  profiles: {
    default: { mode: 'lanes' },
    strict: { mode: 'dedicated', agent: 'codex', model: 'm1', fallback: 'hold' },
    lenient: { mode: 'dedicated', agent: 'agy', model: 'gem-x', fallback: 'lanes' },
  },
  default: 'default',
  modes: ['lanes', 'dedicated'],
  invalid: { 'old-strict': 'dedicated agent must be a non-empty string other than hermes or jev' },
};

// Minimal DOM mirroring the decision test harness: auto-vivifying elements
// plus captured document listeners. Only the reviewer section is asserted,
// so role cards stay unmounted (null).
function boot({ reviewerGet = REVIEWER_GET, failReviewerGet = false, postImpl = null, confirmImpl = null } = {}) {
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
    if (url === '/api/roles/orchestrator-profiles' && (!opts.method || opts.method === 'GET')) return ok(ORCHESTRATOR_GET);
    if (url === '/api/roles/decision-profiles' && (!opts.method || opts.method === 'GET')) return ok(DECISION_GET);
    if (url === '/api/roles/reviewer-profiles' && (!opts.method || opts.method === 'GET')) {
      if (failReviewerGet) throw new Error('network down');
      return ok(reviewerGet);
    }
    if (url === '/api/roles/reviewer-profiles' && opts.method === 'POST') {
      if (postImpl) return postImpl(JSON.parse(opts.body));
      return ok({ ok: true, profiles: REVIEWER_GET.profiles, default: 'default', invalid: {} });
    }
    throw new Error('unexpected fetch ' + url);
  };
  const sandbox = {
    document,
    fetch,
    URL,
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
    section: () => (els['reviewer-profiles'] ? els['reviewer-profiles'].innerHTML : ''),
    status: () => (els['reviewer-profiles-status'] ? els['reviewer-profiles-status'].textContent : ''),
    fire: async (ev, arg = {}) => { for (const h of (listeners[ev] || [])) await h(arg); },
  };
}

const flush = () => new Promise((r) => setTimeout(r, 25));

function fakeForm(values) {
  const el = {
    closest: (sel) => (sel === '#reviewer-profile-form' ? el : null),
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

// A Mode change carries the live form values: the changed select plus every
// other field currently rendered.
function fakeModeChange(fieldValues, modeValue) {
  const form = {
    closest: (sel) => (sel === '#reviewer-profile-form' ? form : null),
    querySelector: (sel) => (sel in fieldValues ? { value: fieldValues[sel] } : null),
  };
  const target = {
    id: 'reviewer-profile-mode',
    value: modeValue,
    getAttribute: (k) => (k === 'id' ? 'reviewer-profile-mode' : null),
    closest: (sel) => (sel === '#reviewer-profile-form' ? form : null),
  };
  return { target };
}

test('reviewer section renders rows from the GET: both modes, agent/model and fallback text', async () => {
  const t = boot();
  await t.fire('DOMContentLoaded');
  await flush();
  const html = t.section();
  assert.ok(html.includes('Reviewer profiles'), 'section heading rendered');
  assert.ok(html.includes("Who reviews a finished task"), 'section sub line rendered');
  assert.ok(html.includes('<b>default</b>'), 'default row rendered bold');
  assert.ok(html.includes('project lanes'), 'lanes mode renders the project-lanes cell');
  assert.ok(html.includes('strict'), 'dedicated profile row rendered');
  assert.ok(html.includes('codex \u00b7 m1'), 'dedicated agent and model rendered with a middot');
  assert.ok(html.includes('hold the task'), 'hold fallback rendered in words');
  assert.ok(html.includes('lenient'), 'second dedicated profile row rendered');
  assert.ok(html.includes('agy \u00b7 gem-x'), 'second agent and model rendered');
  assert.ok(html.includes('use project lanes'), 'lanes fallback rendered in words');
  const defaultIdx = html.indexOf('<b>default</b>');
  const defaultRow = html.slice(defaultIdx, html.indexOf('</tr>', defaultIdx));
  assert.ok(defaultRow.includes('\u2014'), 'lanes mode renders an em dash for If unavailable');
  assert.ok(!defaultRow.includes('hold the task'), 'lanes row has no fallback text');
});

test('switching Mode to dedicated shows the three fields and keeps the typed name; back to lanes hides them', async () => {
  const t = boot();
  await t.fire('DOMContentLoaded');
  await flush();
  assert.ok(!t.section().includes('reviewer-profile-agent'), 'lanes mode hides the agent field');
  await t.fire('change', fakeModeChange({ '#reviewer-profile-name': 'my-rev', '#reviewer-profile-mode': 'dedicated' }, 'dedicated'));
  await flush();
  let html = t.section();
  assert.ok(html.includes('id="reviewer-profile-agent"'), 'agent field appears in dedicated mode');
  assert.ok(html.includes('id="reviewer-profile-model"'), 'model field appears in dedicated mode');
  assert.ok(html.includes('id="reviewer-profile-fallback"'), 'fallback field appears in dedicated mode');
  assert.ok(html.includes('value="my-rev"'), 'typed name kept across the Mode switch');
  await t.fire('change', fakeModeChange({ '#reviewer-profile-name': 'my-rev', '#reviewer-profile-mode': 'lanes' }, 'lanes'));
  await flush();
  html = t.section();
  assert.ok(!html.includes('reviewer-profile-agent'), 'agent field hidden again in lanes mode');
  assert.ok(!html.includes('reviewer-profile-model'), 'model field hidden again in lanes mode');
  assert.ok(!html.includes('reviewer-profile-fallback'), 'fallback field hidden again in lanes mode');
  assert.ok(html.includes('value="my-rev"'), 'typed name still kept after switching back');
});

test('a lanes round-trip restores typed dedicated values', async () => {
  const t = boot();
  await t.fire('DOMContentLoaded');
  await flush();
  await t.fire('change', fakeModeChange({ '#reviewer-profile-name': 'r1', '#reviewer-profile-mode': 'dedicated' }, 'dedicated'));
  await flush();
  // The user types agent/model, then switches back to lanes.
  await t.fire('change', fakeModeChange({
    '#reviewer-profile-name': 'r1',
    '#reviewer-profile-mode': 'lanes',
    '#reviewer-profile-agent': 'codex',
    '#reviewer-profile-model': 'm1',
    '#reviewer-profile-fallback': 'hold',
  }, 'lanes'));
  await flush();
  assert.ok(!t.section().includes('reviewer-profile-agent'), 'dedicated fields hidden in lanes mode');
  // Switching to dedicated again restores the typed values.
  await t.fire('change', fakeModeChange({ '#reviewer-profile-name': 'r1', '#reviewer-profile-mode': 'dedicated' }, 'dedicated'));
  await flush();
  const html = t.section();
  assert.ok(html.includes('value="codex"'), 'typed agent restored');
  assert.ok(html.includes('value="m1"'), 'typed model restored');
});

test('add lanes posts { mode: lanes }', async () => {
  let posted = null;
  const t = boot({
    postImpl: (body) => {
      posted = body;
      return Promise.resolve({
        ok: true, status: 200,
        json: async () => ({ ok: true, profiles: { ...REVIEWER_GET.profiles, plain: body.profile }, default: 'default', invalid: {} }),
      });
    },
  });
  await t.fire('DOMContentLoaded');
  await flush();
  await t.fire('submit', fakeForm({ '#reviewer-profile-name': 'plain', '#reviewer-profile-mode': 'lanes' }));
  await flush();
  assert.deepEqual(posted, { name: 'plain', profile: { mode: 'lanes' } }, 'lanes posts only the mode');
  assert.ok(t.section().includes('plain'), 'section re-renders from the response profiles');
  assert.match(t.status(), /Saved profile plain/, 'success status shown');
});

test('add dedicated posts all four fields with the hold default', async () => {
  let posted = null;
  const t = boot({
    postImpl: (body) => {
      posted = body;
      return Promise.resolve({
        ok: true, status: 200,
        json: async () => ({ ok: true, profiles: REVIEWER_GET.profiles, default: 'default', invalid: {} }),
      });
    },
  });
  await t.fire('DOMContentLoaded');
  await flush();
  await t.fire('submit', fakeForm({
    '#reviewer-profile-name': 'd1',
    '#reviewer-profile-mode': 'dedicated',
    '#reviewer-profile-agent': 'codex',
    '#reviewer-profile-model': 'm1',
    '#reviewer-profile-fallback': '',
  }));
  await flush();
  assert.deepEqual(posted, {
    name: 'd1',
    profile: { mode: 'dedicated', agent: 'codex', model: 'm1', fallback: 'hold' },
  }, 'empty fallback select defaults to hold');
});

test('add dedicated with the lanes fallback posts lanes', async () => {
  let posted = null;
  const t = boot({
    postImpl: (body) => {
      posted = body;
      return Promise.resolve({
        ok: true, status: 200,
        json: async () => ({ ok: true, profiles: REVIEWER_GET.profiles, default: 'default', invalid: {} }),
      });
    },
  });
  await t.fire('DOMContentLoaded');
  await flush();
  await t.fire('submit', fakeForm({
    '#reviewer-profile-name': 'd2',
    '#reviewer-profile-mode': 'dedicated',
    '#reviewer-profile-agent': 'agy',
    '#reviewer-profile-model': 'gem-x',
    '#reviewer-profile-fallback': 'lanes',
  }));
  await flush();
  assert.deepEqual(posted.profile.fallback, 'lanes', 'lanes fallback posted as lanes');
});

test('dedicated without an agent shows a field error and sends no POST', async () => {
  const t = boot();
  await t.fire('DOMContentLoaded');
  await flush();
  await t.fire('submit', fakeForm({
    '#reviewer-profile-name': 'd1',
    '#reviewer-profile-mode': 'dedicated',
    '#reviewer-profile-agent': '',
    '#reviewer-profile-model': 'm1',
    '#reviewer-profile-fallback': 'hold',
  }));
  await flush();
  assert.ok(t.section().includes('rp-field-error'), 'field error rendered');
  assert.equal(t.calls.filter((c) => c.method === 'POST').length, 0, 'no POST on client failure');
});

test('dedicated without a model shows a field error and sends no POST', async () => {
  const t = boot();
  await t.fire('DOMContentLoaded');
  await flush();
  await t.fire('submit', fakeForm({
    '#reviewer-profile-name': 'd1',
    '#reviewer-profile-mode': 'dedicated',
    '#reviewer-profile-agent': 'codex',
    '#reviewer-profile-model': '',
    '#reviewer-profile-fallback': 'hold',
  }));
  await flush();
  assert.ok(t.section().includes('rp-field-error'), 'field error rendered');
  assert.equal(t.calls.filter((c) => c.method === 'POST').length, 0, 'no POST on client failure');
});

for (const agent of ['hermes', 'jev']) {
  test(`dedicated with agent ${agent} shows a field error and sends no POST`, async () => {
    const t = boot();
    await t.fire('DOMContentLoaded');
    await flush();
    await t.fire('submit', fakeForm({
      '#reviewer-profile-name': 'd1',
      '#reviewer-profile-mode': 'dedicated',
      '#reviewer-profile-agent': agent,
      '#reviewer-profile-model': 'm1',
      '#reviewer-profile-fallback': 'hold',
    }));
    await flush();
    assert.ok(t.section().includes('rp-field-error'), 'field error rendered');
    assert.equal(t.calls.filter((c) => c.method === 'POST').length, 0, 'no POST on client failure');
  });
}

test('a client field-check failure clears a stale success status', async () => {
  let posted = null;
  const t = boot({
    postImpl: (body) => {
      posted = body;
      return Promise.resolve({
        ok: true, status: 200,
        json: async () => ({ ok: true, profiles: { ...REVIEWER_GET.profiles, ok1: body.profile }, default: 'default', invalid: {} }),
      });
    },
  });
  await t.fire('DOMContentLoaded');
  await flush();
  await t.fire('submit', fakeForm({ '#reviewer-profile-name': 'ok1', '#reviewer-profile-mode': 'lanes' }));
  await flush();
  assert.match(t.status(), /Saved profile ok1/, 'success status shown after the save');
  await t.fire('submit', fakeForm({
    '#reviewer-profile-name': 'd1',
    '#reviewer-profile-mode': 'dedicated',
    '#reviewer-profile-agent': '',
    '#reviewer-profile-model': 'm1',
    '#reviewer-profile-fallback': 'hold',
  }));
  await flush();
  assert.equal(posted.name, 'ok1', 'no second POST on client failure');
  assert.ok(
    t.section().includes('<p class="rp-status" id="reviewer-profiles-status" role="status"></p>'),
    'status line re-rendered empty (stale success cleared)',
  );
  assert.ok(!t.section().includes('Saved profile ok1'), 'stale success text gone from the section');
  assert.ok(t.section().includes('rp-field-error'), 'field error rendered');
});

test('Cancel appears in add mode after a field error and clears the draft', async () => {
  const t = boot();
  await t.fire('DOMContentLoaded');
  await flush();
  assert.ok(!t.section().includes('data-reviewer-profile-cancel'), 'no Cancel button in a fresh add form');
  await t.fire('submit', fakeForm({
    '#reviewer-profile-name': 'd1',
    '#reviewer-profile-mode': 'dedicated',
    '#reviewer-profile-agent': '',
    '#reviewer-profile-model': 'm1',
    '#reviewer-profile-fallback': 'hold',
  }));
  await flush();
  assert.ok(t.section().includes('data-reviewer-profile-cancel'), 'Cancel appears once a draft exists');
  assert.ok(t.section().includes('value="d1"'), 'draft name kept after the error');
  await t.fire('click', fakeClick('[data-reviewer-profile-cancel]'));
  await flush();
  const html = t.section();
  assert.ok(!html.includes('rp-field-error'), 'field errors cleared');
  assert.ok(!html.includes('value="d1"'), 'draft name cleared');
  assert.ok(!html.includes('data-reviewer-profile-cancel'), 'Cancel gone once the draft is cleared');
});

test('invalid profiles render one warn line under the table', async () => {
  const t = boot();
  await t.fire('DOMContentLoaded');
  await flush();
  const html = t.section();
  const tableEnd = html.indexOf('</table>');
  const formStart = html.indexOf('<form');
  assert.ok(tableEnd !== -1 && formStart !== -1 && tableEnd < formStart, 'table and form rendered');
  const between = html.slice(tableEnd, formStart);
  assert.ok(between.includes('roles-gate warn'), 'warn line sits between the table and the form');
  assert.ok(between.includes('old-strict'), 'invalid profile name listed');
  assert.ok(between.includes('dedicated agent must be a non-empty string'), 'invalid error text listed');
});

test('default has no Delete button; delete posts profile null and a 409 shows projects', async () => {
  let posted = null;
  const t = boot({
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
  const html = t.section();
  assert.equal((html.match(/data-reviewer-profile-delete="default"/g) || []).length, 0, 'default has no Delete button');
  assert.ok(html.includes('data-reviewer-profile-delete="strict"'), 'named profile has a Delete button');
  assert.ok(html.includes('data-reviewer-profile-edit="default"'), 'default row is still editable');
  await t.fire('click', fakeClick('[data-reviewer-profile-delete]', { dataset: { reviewerProfileDelete: 'strict' } }));
  await flush();
  assert.equal(t.confirmCalls.length, 1, 'delete asks confirm() first');
  assert.deepEqual(posted, { name: 'strict', profile: null }, 'delete posts profile null');
  assert.match(t.status(), /proj-a/, 'first blocking project shown');
  assert.match(t.status(), /proj-b/, 'second blocking project shown');
});

test('delete cancelled at confirm() posts nothing', async () => {
  const t = boot({ confirmImpl: () => false });
  await t.fire('DOMContentLoaded');
  await flush();
  await t.fire('click', fakeClick('[data-reviewer-profile-delete]', { dataset: { reviewerProfileDelete: 'strict' } }));
  await flush();
  assert.equal(t.calls.filter((c) => c.method === 'POST').length, 0, 'no POST when confirm is declined');
});

test('a GET failure still renders the built-in default row', async () => {
  const t = boot({ failReviewerGet: true });
  await t.fire('DOMContentLoaded');
  await flush();
  const html = t.section();
  assert.ok(html.includes('Reviewer profiles'), 'section renders without the GET');
  assert.ok(html.includes('<b>default</b>'), 'built-in default row rendered');
  assert.ok(html.includes('project lanes'), 'built-in lanes row rendered');
});

test('user values containing markup are escaped', async () => {
  const t = boot({
    reviewerGet: {
      ok: true,
      profiles: {
        default: { mode: 'lanes' },
        'x<script>': { mode: 'dedicated', agent: 'a<b', model: '<img src=x>', fallback: 'hold' },
      },
      default: 'default',
      modes: ['lanes', 'dedicated'],
      invalid: { 'bad<script>': '<boom>' },
    },
  });
  await t.fire('DOMContentLoaded');
  await flush();
  const html = t.section();
  assert.ok(!html.includes('<script>'), 'raw markup never rendered');
  assert.ok(!html.includes('<img src=x>'), 'raw model markup never rendered');
  assert.ok(!html.includes('<boom>'), 'raw invalid markup never rendered');
  assert.ok(!html.includes('a<b'), 'raw agent markup never rendered');
  assert.ok(html.includes('a&lt;b'), 'agent escaped');
  assert.ok(html.includes('&lt;img src=x&gt;'), 'model escaped');
  assert.ok(html.includes('bad&lt;script&gt;'), 'invalid name escaped');
  assert.ok(html.includes('&lt;boom&gt;'), 'invalid error escaped');
});

test('a successful save keeps the warn line while the response still reports invalid', async () => {
  const t = boot({
    postImpl: () => Promise.resolve({
      ok: true, status: 200,
      json: async () => ({ ok: true, profiles: REVIEWER_GET.profiles, default: 'default', invalid: REVIEWER_GET.invalid }),
    }),
  });
  await t.fire('DOMContentLoaded');
  await flush();
  assert.ok(t.section().includes('Some stored reviewer profiles are invalid'), 'warn line shown from the GET');
  await t.fire('submit', fakeForm({ '#reviewer-profile-name': 'plain', '#reviewer-profile-mode': 'lanes' }));
  await flush();
  assert.ok(t.section().includes('Some stored reviewer profiles are invalid'), 'warn line kept after a save whose response still reports invalid');
  assert.ok(t.section().includes('old-strict'), 'invalid profile still listed');
});

test('a successful save clears the warn line once the response reports no invalid profiles', async () => {
  const t = boot({
    postImpl: () => Promise.resolve({
      ok: true, status: 200,
      json: async () => ({ ok: true, profiles: REVIEWER_GET.profiles, default: 'default', invalid: {} }),
    }),
  });
  await t.fire('DOMContentLoaded');
  await flush();
  assert.ok(t.section().includes('Some stored reviewer profiles are invalid'), 'warn line shown from the GET');
  await t.fire('submit', fakeForm({ '#reviewer-profile-name': 'plain', '#reviewer-profile-mode': 'lanes' }));
  await flush();
  assert.ok(!t.section().includes('Some stored reviewer profiles are invalid'), 'warn line gone after a response with invalid: {}');
});

test('switching Mode clears a stale success status', async () => {
  const t = boot({
    postImpl: (body) => Promise.resolve({
      ok: true, status: 200,
      json: async () => ({ ok: true, profiles: { ...REVIEWER_GET.profiles, ok1: body.profile }, default: 'default', invalid: {} }),
    }),
  });
  await t.fire('DOMContentLoaded');
  await flush();
  await t.fire('submit', fakeForm({ '#reviewer-profile-name': 'ok1', '#reviewer-profile-mode': 'lanes' }));
  await flush();
  assert.match(t.status(), /Saved profile ok1/, 'success status shown after the save');
  await t.fire('change', fakeModeChange({ '#reviewer-profile-name': '', '#reviewer-profile-mode': 'dedicated' }, 'dedicated'));
  await flush();
  assert.ok(
    t.section().includes('<p class="rp-status" id="reviewer-profiles-status" role="status"></p>'),
    'status line re-rendered empty on a Mode switch',
  );
  assert.ok(!t.section().includes('Saved profile ok1'), 'stale success text gone from the section');
});
