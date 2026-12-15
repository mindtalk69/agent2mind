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

const DECISION_PROVIDERS = ['jev', 'mai-decision', 'h2o-lightning', 'laya-local', 'laya-service'];

const DECISION_GET = {
  ok: true,
  profiles: {
    default: { provider: 'jev', fallback: ['mai-decision'] },
    'eu-fast': {
      provider: 'h2o-lightning',
      fallback: ['jev', 'laya-local'],
      options: { endpoint: 'https://eu.example.com/decide' },
    },
    'bare': { provider: 'jev', fallback: [] },
  },
  default: 'default',
  providers: DECISION_PROVIDERS,
  maxFallback: 3,
};

// Minimal DOM mirroring the orchestrator test harness: auto-vivifying
// elements plus captured document listeners. Only the decision section is
// asserted, so role cards stay unmounted (null).
function boot({ decisionGet = DECISION_GET, failDecisionGet = false, postImpl = null, confirmImpl = null, urlImpl = URL, rolesPayload = ROLES_PAYLOAD } = {}) {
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
    if (url === '/api/roles') return ok(rolesPayload);
    if (url === '/api/roles/orchestrator-profiles' && (!opts.method || opts.method === 'GET')) return ok(ORCHESTRATOR_GET);
    if (url === '/api/roles/decision-profiles' && (!opts.method || opts.method === 'GET')) {
      if (failDecisionGet) throw new Error('network down');
      return ok(decisionGet);
    }
    if (url === '/api/roles/decision-profiles' && opts.method === 'POST') {
      if (postImpl) return postImpl(JSON.parse(opts.body));
      return ok({ ok: true, profiles: DECISION_GET.profiles, default: 'default' });
    }
    if (url === '/api/roles/orchestrator-profiles' && opts.method === 'POST') {
      return ok({ ok: true, profiles: ORCHESTRATOR_GET.profiles, default: 'default' });
    }
    throw new Error('unexpected fetch ' + url);
  };
  const sandbox = {
    document,
    fetch,
    URL: urlImpl,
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
    section: () => (els['decision-profiles'] ? els['decision-profiles'].innerHTML : ''),
    status: () => (els['decision-profiles-status'] ? els['decision-profiles-status'].textContent : ''),
    fire: async (ev, arg = {}) => { for (const h of (listeners[ev] || [])) await h(arg); },
  };
}

const flush = () => new Promise((r) => setTimeout(r, 25));

function fakeForm(values) {
  const el = {
    closest: (sel) => (sel === '#decision-profile-form' ? el : null),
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

const ADD_VALUES = {
  '#decision-profile-name': 'eu-new',
  '#decision-profile-provider': 'jev',
  '#decision-profile-fallback-1': 'mai-decision',
  '#decision-profile-fallback-2': '',
  '#decision-profile-fallback-3': 'h2o-lightning',
  '#decision-profile-endpoint': '',
  '#decision-profile-keyfile': '',
};

test('decision section renders rows from the GET, fallback as chips, endpoint or "default"', async () => {
  const t = boot();
  await t.fire('DOMContentLoaded');
  await flush();
  const html = t.section();
  assert.ok(html.includes('Decision profiles'), 'section heading rendered');
  assert.ok(html.includes('Which engine answers routing checks'), 'section sub line rendered');
  assert.ok(html.includes('<b>default</b>'), 'default row rendered bold');
  assert.ok(html.includes('jev'), 'default provider rendered');
  assert.ok(html.includes('<span class="rp-chips"><span class="rp-tag">mai-decision</span></span>'), 'fallback rendered as chips');
  assert.ok(html.includes('eu-fast'), 'named profile row rendered');
  assert.ok(html.includes('https://eu.example.com/decide'), 'endpoint rendered');
  assert.ok(html.includes('<span class="rp-tag">jev</span><span class="rp-tag">laya-local</span>'), 'two fallbacks as chips');
  // The bare profile has no fallback and no endpoint: one "—" cell each.
  const bareIdx = html.indexOf('<b>bare</b>');
  assert.ok(bareIdx !== -1, 'bare profile row rendered');
  const bareRow = html.slice(bareIdx, html.indexOf('</tr>', bareIdx));
  assert.ok(bareRow.includes('—'), 'empty fallback/endpoint render as em dash');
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
  assert.equal((html.match(/data-decision-profile-delete="default"/g) || []).length, 0, 'default has no Delete button');
  assert.ok(html.includes('data-decision-profile-delete="eu-fast"'), 'named profile has a Delete button');
  assert.ok(html.includes('data-decision-profile-edit="default"'), 'default row is still editable');
  await t.fire('click', fakeClick('[data-decision-profile-delete]', { dataset: { decisionProfileDelete: 'eu-fast' } }));
  await flush();
  assert.equal(t.confirmCalls.length, 1, 'delete asks confirm() first');
  assert.deepEqual(posted, { name: 'eu-fast', profile: null }, 'delete posts profile null');
  assert.match(t.status(), /proj-a/, 'first blocking project shown');
  assert.match(t.status(), /proj-b/, 'second blocking project shown');
});

test('delete cancelled at confirm() posts nothing', async () => {
  const t = boot({ confirmImpl: () => false });
  await t.fire('DOMContentLoaded');
  await flush();
  await t.fire('click', fakeClick('[data-decision-profile-delete]', { dataset: { decisionProfileDelete: 'eu-fast' } }));
  await flush();
  assert.equal(t.calls.filter((c) => c.method === 'POST').length, 0, 'no POST when confirm is declined');
});

test('Add posts provider and fallback in select order with empty selects dropped', async () => {
  let posted = null;
  const t = boot({
    postImpl: (body) => {
      posted = body;
      return Promise.resolve({
        ok: true, status: 200,
        json: async () => ({ ok: true, profiles: { ...DECISION_GET.profiles, 'eu-new': body.profile }, default: 'default' }),
      });
    },
  });
  await t.fire('DOMContentLoaded');
  await flush();
  await t.fire('submit', fakeForm(ADD_VALUES));
  await flush();
  assert.deepEqual(posted, {
    name: 'eu-new',
    profile: { provider: 'jev', fallback: ['mai-decision', 'h2o-lightning'] },
  }, 'fallback keeps select order, empties dropped, no options key when empty');
  assert.ok(t.section().includes('eu-new'), 'section re-renders from the response profiles');
  assert.match(t.status(), /Saved profile eu-new/, 'success status shown');
});

test('Add includes options only when endpoint or key file is filled', async () => {
  let posted = null;
  const t = boot({
    postImpl: (body) => {
      posted = body;
      return Promise.resolve({
        ok: true, status: 200,
        json: async () => ({ ok: true, profiles: DECISION_GET.profiles, default: 'default' }),
      });
    },
  });
  await t.fire('DOMContentLoaded');
  await flush();
  await t.fire('submit', fakeForm({
    ...ADD_VALUES,
    '#decision-profile-endpoint': 'https://eu.example.com/decide',
    '#decision-profile-keyfile': '/run/keys/eu.key',
  }));
  await flush();
  assert.deepEqual(posted.profile.options, {
    endpoint: 'https://eu.example.com/decide',
    keyFile: '/run/keys/eu.key',
  }, 'both options sent when both filled');
});

test('Add sends only the key file when the endpoint is empty', async () => {
  let posted = null;
  const t = boot({
    postImpl: (body) => {
      posted = body;
      return Promise.resolve({
        ok: true, status: 200,
        json: async () => ({ ok: true, profiles: DECISION_GET.profiles, default: 'default' }),
      });
    },
  });
  await t.fire('DOMContentLoaded');
  await flush();
  await t.fire('submit', fakeForm({ ...ADD_VALUES, '#decision-profile-keyfile': '/run/keys/only.key' }));
  await flush();
  assert.deepEqual(posted.profile, {
    provider: 'jev',
    fallback: ['mai-decision', 'h2o-lightning'],
    options: { keyFile: '/run/keys/only.key' },
  }, 'options carries only the filled key file');
});

test('fallback equal to the provider shows a field error and sends no POST', async () => {
  const t = boot();
  await t.fire('DOMContentLoaded');
  await flush();
  await t.fire('submit', fakeForm({ ...ADD_VALUES, '#decision-profile-fallback-1': 'jev' }));
  await flush();
  assert.ok(t.section().includes('rp-field-error'), 'field error rendered');
  assert.equal(t.calls.filter((c) => c.method === 'POST').length, 0, 'no POST on client failure');
});

test('a provider listed twice in fallback shows a field error and sends no POST', async () => {
  const t = boot();
  await t.fire('DOMContentLoaded');
  await flush();
  await t.fire('submit', fakeForm({
    ...ADD_VALUES,
    '#decision-profile-provider': 'h2o-lightning',
    '#decision-profile-fallback-1': 'jev',
    '#decision-profile-fallback-2': 'jev',
    '#decision-profile-fallback-3': '',
  }));
  await flush();
  assert.ok(t.section().includes('rp-field-error'), 'field error rendered');
  assert.equal(t.calls.filter((c) => c.method === 'POST').length, 0, 'no POST on client failure');
});

test('an endpoint without http(s) shows a field error and sends no POST', async () => {
  const t = boot();
  await t.fire('DOMContentLoaded');
  await flush();
  await t.fire('submit', fakeForm({ ...ADD_VALUES, '#decision-profile-endpoint': 'ftp://eu.example.com/decide' }));
  await flush();
  assert.ok(t.section().includes('rp-field-error'), 'field error rendered');
  assert.equal(t.calls.filter((c) => c.method === 'POST').length, 0, 'no POST on client failure');
});

test('an http URL with an unparseable host is rejected client-side', async () => {
  const t = boot();
  await t.fire('DOMContentLoaded');
  await flush();
  await t.fire('submit', fakeForm({ ...ADD_VALUES, '#decision-profile-endpoint': 'http://exa mple.com/decide' }));
  await flush();
  assert.ok(t.section().includes('rp-field-error'), 'field error rendered for the unparseable host');
  assert.equal(t.calls.filter((c) => c.method === 'POST').length, 0, 'no POST on client failure');
});

test('a client field-check failure clears a stale success status', async () => {
  let posted = null;
  const t = boot({
    postImpl: (body) => {
      posted = body;
      return Promise.resolve({
        ok: true, status: 200,
        json: async () => ({ ok: true, profiles: { ...DECISION_GET.profiles, ok1: body.profile }, default: 'default' }),
      });
    },
  });
  await t.fire('DOMContentLoaded');
  await flush();
  await t.fire('submit', fakeForm(ADD_VALUES));
  await flush();
  assert.match(t.status(), /Saved profile eu-new/, 'success status shown after the save');
  await t.fire('submit', fakeForm({ ...ADD_VALUES, '#decision-profile-endpoint': 'http://exa mple.com/decide' }));
  await flush();
  assert.equal(t.calls.filter((c) => c.method === 'POST').length, 1, 'no second POST on client failure');
  assert.ok(
    t.section().includes('<p class="rp-status" id="decision-profiles-status" role="status"></p>'),
    'status line re-rendered empty (stale success cleared)',
  );
  assert.ok(!t.section().includes('Saved profile eu-new'), 'stale success text gone from the section');
  assert.ok(t.section().includes('rp-field-error'), 'field error rendered');
  assert.ok(posted, 'first POST still recorded');
});

function selectBlock(html, id) {
  const start = html.indexOf(`id="${id}"`);
  assert.ok(start !== -1, `${id} rendered`);
  const end = html.indexOf('</select>', start);
  assert.ok(end !== -1, `${id} select closed`);
  return html.slice(start, end);
}

test('JEV provider and model controls escape registry values and round-trip a saved profile', async () => {
  const t = boot({
    rolesPayload: {
      ...ROLES_PAYLOAD,
      providers: [...ROLES_PAYLOAD.providers,
        { id: 'sumopod', kind: 'sumopod', label: 'SumoPod <AI>' },
        { id: 'jev&quot"<', kind: 'jev', label: '"JEV"' }]
    },
    postImpl: ({ name, profile }) => ({
      ok: true, status: 200,
      json: async () => ({ ok: true, profiles: { ...DECISION_GET.profiles, [name]: profile }, default: 'default' })
    })
  });
  await t.fire('DOMContentLoaded');
  await flush();
  const html = t.section();
  const providerId = 'decision-profile-jev-provider';
  const modelId = 'decision-profile-jev-model';
  const select = selectBlock(html, providerId);
  assert.ok(html.includes(`<label for="${providerId}">JEV provider</label>`));
  assert.ok(html.includes(`<label for="${modelId}">JEV model</label>`));
  assert.match(html, /id="decision-profile-jev-model"[^>]*placeholder="jev-1\.14\.0"/);
  assert.ok(select.includes('<option value="" selected>TypeSafe (direct)</option>'));
  assert.ok(select.includes('<option value="sumopod">SumoPod &lt;AI&gt;</option>'));
  assert.ok(select.includes('<option value="jev&amp;quot&quot;&lt;">&quot;JEV&quot;</option>'));
  assert.ok(!select.includes('value="p1"') && !select.includes('value="p2"'));
  assert.doesNotMatch(html, /\son(?:click|submit|change|input)=/i);
  await t.fire('submit', fakeForm({ ...ADD_VALUES, [`#${providerId}`]: 'sumopod', [`#${modelId}`]: 'jev-1.14.0' }));
  await flush();
  const posted = JSON.parse(t.calls.find((call) => call.method === 'POST').body);
  assert.deepEqual(posted.profile.options, { provider: 'sumopod', model: 'jev-1.14.0' });
  assert.match(t.section(), /<span class="rp-tag">sumopod<\/span>/);
  assert.match(t.section(), /<span class="rp-tag">jev-1\.14\.0<\/span>/);
  await t.fire('click', fakeClick('[data-decision-profile-edit]', { dataset: { decisionProfileEdit: 'eu-new' } }));
  await flush();
  assert.ok(selectBlock(t.section(), providerId).includes('value="sumopod" selected'));
  assert.match(t.section(), /id="decision-profile-jev-model" value="jev-1\.14\.0"/);
});

test('invalid JEV options are escaped in the draft and blocked before POST', async () => {
  const t = boot();
  await t.fire('DOMContentLoaded');
  await flush();
  await t.fire('submit', fakeForm({
    ...ADD_VALUES,
    '#decision-profile-jev-provider': 'bad"<',
    '#decision-profile-jev-model': 'bad"<',
  }));
  assert.equal(t.calls.filter((call) => call.method === 'POST').length, 0);
  const html = t.section();
  assert.match(html, /JEV provider[^<]*must/);
  assert.match(html, /JEV model[^<]*must/);
  assert.ok(selectBlock(html, 'decision-profile-jev-provider').includes('value="bad&quot;&lt;" selected'));
  assert.ok(html.includes('id="decision-profile-jev-model" value="bad&quot;&lt;"'));
});

test('editing a profile preserves the selected JEV provider if it has left the registry', async () => {
  const t = boot({
    decisionGet: { ...DECISION_GET, profiles: {
      ...DECISION_GET.profiles,
      'former-provider': { provider: 'jev', options: { provider: 'former', model: 'jev-1.14.0' } }
    } }
  });
  await t.fire('DOMContentLoaded');
  await flush();
  await t.fire('click', fakeClick('[data-decision-profile-edit]', { dataset: { decisionProfileEdit: 'former-provider' } }));
  assert.ok(selectBlock(t.section(), 'decision-profile-jev-provider').includes('value="former" selected'));
});

test('a validation failure keeps the typed values; fixing them and resubmitting POSTs', async () => {
  let posted = null;
  const t = boot({
    postImpl: (body) => {
      posted = body;
      return Promise.resolve({
        ok: true, status: 200,
        json: async () => ({ ok: true, profiles: { ...DECISION_GET.profiles, lay: body.profile }, default: 'default' }),
      });
    },
  });
  await t.fire('DOMContentLoaded');
  await flush();
  await t.fire('submit', fakeForm({
    '#decision-profile-name': 'lay',
    '#decision-profile-provider': 'jev',
    '#decision-profile-fallback-1': 'jev',
    '#decision-profile-fallback-2': '',
    '#decision-profile-fallback-3': '',
    '#decision-profile-endpoint': 'ftp://x',
    '#decision-profile-keyfile': '',
  }));
  await flush();
  assert.equal(t.calls.filter((c) => c.method === 'POST').length, 0, 'no POST on client failure');
  const html = t.section();
  assert.ok(html.includes('rp-field-error'), 'field errors shown');
  assert.ok(html.includes('value="lay"'), 'typed name kept');
  assert.ok(html.includes('value="ftp://x"'), 'typed endpoint kept');
  assert.ok(selectBlock(html, 'decision-profile-provider').includes('value="jev" selected'), 'typed provider kept');
  assert.ok(selectBlock(html, 'decision-profile-fallback-1').includes('value="jev" selected'), 'typed fallback kept');
  await t.fire('submit', fakeForm({
    '#decision-profile-name': 'lay',
    '#decision-profile-provider': 'jev',
    '#decision-profile-fallback-1': 'mai-decision',
    '#decision-profile-fallback-2': '',
    '#decision-profile-fallback-3': '',
    '#decision-profile-endpoint': 'https://x.example.com/decide',
    '#decision-profile-keyfile': '',
  }));
  await flush();
  assert.deepEqual(posted, {
    name: 'lay',
    profile: { provider: 'jev', fallback: ['mai-decision'], options: { endpoint: 'https://x.example.com/decide' } },
  }, 'corrected profile POSTed');
  assert.match(t.status(), /Saved profile lay/, 'success status shown');
  assert.ok(!t.section().includes('value="lay"'), 'draft cleared from the form after save');
});

test('Cancel appears in add mode after a field error and clears the draft', async () => {
  const t = boot();
  await t.fire('DOMContentLoaded');
  await flush();
  assert.ok(!t.section().includes('data-decision-profile-cancel'), 'no Cancel button in a fresh add form');
  await t.fire('submit', fakeForm({
    '#decision-profile-name': 'lay',
    '#decision-profile-provider': 'jev',
    '#decision-profile-fallback-1': 'jev',
    '#decision-profile-fallback-2': '',
    '#decision-profile-fallback-3': '',
    '#decision-profile-endpoint': 'ftp://x',
    '#decision-profile-keyfile': '',
  }));
  await flush();
  assert.ok(t.section().includes('value="lay"'), 'draft kept after the error');
  assert.ok(t.section().includes('data-decision-profile-cancel'), 'Cancel appears once a draft exists');
  await t.fire('click', fakeClick('[data-decision-profile-cancel]'));
  await flush();
  const html = t.section();
  assert.ok(!html.includes('rp-field-error'), 'field errors cleared');
  assert.ok(!html.includes('value="lay"'), 'draft name cleared');
  assert.ok(!html.includes('value="ftp://x"'), 'draft endpoint cleared');
  assert.ok(!html.includes('data-decision-profile-cancel'), 'Cancel gone once the draft is cleared');
  assert.ok(selectBlock(html, 'decision-profile-provider').includes('<option value="" selected>'), 'provider reset');
});

test('a server 400 shows its errors joined in the status line', async () => {
  const t = boot({
    postImpl: () => Promise.resolve({
      ok: false, status: 400,
      json: async () => ({ ok: false, errors: ['unknown decision provider "bogus"', 'fallback must be an array'] }),
    }),
  });
  await t.fire('DOMContentLoaded');
  await flush();
  await t.fire('submit', fakeForm(ADD_VALUES));
  await flush();
  assert.match(t.status(), /unknown decision provider/, 'first 400 error shown');
  assert.match(t.status(), /fallback must be an array/, 'all 400 errors shown');
  const posts = t.calls.filter((c) => c.method === 'POST');
  assert.equal(posts.length, 1, 'one POST per submit');
});

test('a GET failure still renders the built-in default row', async () => {
  const t = boot({ failDecisionGet: true });
  await t.fire('DOMContentLoaded');
  await flush();
  const html = t.section();
  assert.ok(html.includes('Decision profiles'), 'section renders without the GET');
  assert.ok(html.includes('<b>default</b>'), 'built-in default row rendered');
  assert.ok(html.includes('jev'), 'built-in provider rendered');
  assert.ok(html.includes('mai-decision'), 'built-in fallback rendered');
});

test('user values containing markup are escaped', async () => {
  const t = boot({
    decisionGet: {
      ok: true,
      profiles: { default: { provider: 'jev<script>', fallback: ['<img src=x>'] } },
      default: 'default',
      providers: DECISION_PROVIDERS,
      maxFallback: 3,
    },
  });
  await t.fire('DOMContentLoaded');
  await flush();
  const html = t.section();
  assert.ok(!html.includes('<script>'), 'raw markup never rendered');
  assert.ok(!html.includes('<img src=x>'), 'raw fallback markup never rendered');
  assert.ok(html.includes('jev&lt;script&gt;'), 'provider escaped');
  assert.ok(html.includes('&lt;img src=x&gt;'), 'fallback escaped');
});

test('without URL.canParse, https passes but ftp and an unparseable host fail', async () => {
  const NoParse = class extends URL {};
  NoParse.canParse = undefined;
  let posts = 0;
  const t = boot({
    urlImpl: NoParse,
    postImpl: () => {
      posts++;
      return Promise.resolve({
        ok: true, status: 200,
        json: async () => ({ ok: true, profiles: DECISION_GET.profiles, default: 'default' }),
      });
    },
  });
  await t.fire('DOMContentLoaded');
  await flush();
  await t.fire('submit', fakeForm({ ...ADD_VALUES, '#decision-profile-endpoint': 'https://example.com' }));
  await flush();
  assert.equal(posts, 1, 'https endpoint POSTs without URL.canParse');
  await t.fire('submit', fakeForm({ ...ADD_VALUES, '#decision-profile-endpoint': 'ftp://x' }));
  await flush();
  assert.equal(posts, 1, 'ftp endpoint still rejected without URL.canParse');
  assert.ok(t.section().includes('rp-field-error'), 'field error shown for ftp');
  await t.fire('submit', fakeForm({ ...ADD_VALUES, '#decision-profile-endpoint': 'http://exa mple.com' }));
  await flush();
  assert.equal(posts, 1, 'unparseable host still rejected without URL.canParse');
  assert.ok(t.section().includes('rp-field-error'), 'field error shown for the unparseable host');
});
