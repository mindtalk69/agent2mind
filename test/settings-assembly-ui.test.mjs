import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(import.meta.dirname, '..');
const ROLES_SRC = fs.readFileSync(path.join(ROOT, 'public', 'roles.js'), 'utf8');

const PROVIDERS = [
  { id: 'p1', kind: 'openai', label: 'P1', models: [{ id: 'm1' }, 'm2'] },
  { id: 'p2', kind: 'custom', label: 'P2' },
];

const ROLES = {
  orchestrator: { provider: 'p1', model: 'm2' },
  hermes: { provider: 'p2', model: 'custom-x' },
  reviewer: { provider: 'p1', model: '' },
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
  profiles: { default: { mode: 'lanes' } },
  default: 'default',
  modes: ['lanes', 'dedicated'],
  invalid: {},
};

// Minimal DOM: auto-vivifying elements with per-element click capture plus
// captured document listeners. Profile hosts are separate elements from
// #roles-panels, mirroring the static hosts in public/index.html.
function boot({
  rolesConfigured = true,
  orchestratorGet = ORCHESTRATOR_GET,
  decisionGet = DECISION_GET,
  reviewerGet = REVIEWER_GET,
  postImpl = null,
} = {}) {
  const calls = [];
  const listeners = {};
  const els = {};
  const mkEl = (id) => {
    const el = {
      id,
      innerHTML: '',
      textContent: '',
      hidden: false,
      disabled: false,
      value: '',
      dataset: {},
      attrs: {},
      clicks: [],
      classList: { toggle() {}, contains() { return false; } },
      setAttribute(k, v) { el.attrs[k] = v; },
      getAttribute(k) { return el.attrs[k] ?? null; },
      addEventListener(ev, fn) { if (ev === 'click') el.clicks.push(fn); },
      focus() {},
      querySelector() { return null; },
      closest() { return null; },
    };
    return el;
  };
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
    if (url === '/api/roles') return ok({ rolesConfigured, reviewerPolicies: [], defaults: {}, providers: PROVIDERS, roles: ROLES });
    if (url === '/api/roles/orchestrator-profiles') {
      if (opts.method === 'POST') {
        if (postImpl) return postImpl(url, JSON.parse(opts.body));
        return ok({ ok: true, profiles: ORCHESTRATOR_GET.profiles, default: 'default' });
      }
      return ok(orchestratorGet);
    }
    if (url === '/api/roles/decision-profiles') {
      if (opts.method === 'POST') {
        if (postImpl) return postImpl(url, JSON.parse(opts.body));
        return ok({ ok: true, profiles: DECISION_GET.profiles, default: 'default' });
      }
      return ok(decisionGet);
    }
    if (url === '/api/roles/reviewer-profiles') {
      if (opts.method === 'POST') {
        if (postImpl) return postImpl(url, JSON.parse(opts.body));
        return ok({ ok: true, profiles: REVIEWER_GET.profiles, default: 'default', invalid: {} });
      }
      return ok(reviewerGet);
    }
    if (url.startsWith('/api/roles/capabilities?')) return ok({ ok: true, fallback: 'models', maxFallback: 3 });
    throw new Error('unexpected fetch ' + url);
  };
  const sandbox = { document, fetch, URL, setTimeout: () => 0, clearTimeout: () => {}, console };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(ROLES_SRC, sandbox, { filename: 'roles.js' });
  return {
    els, calls, listeners,
    panels: () => (els['roles-panels'] ? els['roles-panels'].innerHTML : ''),
    overview: () => (els['roles-overview'] ? els['roles-overview'].innerHTML : ''),
    gate: () => (els['roles-gate'] ? els['roles-gate'].innerHTML : ''),
    gateHidden: () => (els['roles-gate'] ? els['roles-gate'].hidden : true),
    host: (id) => (els[id] ? els[id].innerHTML : ''),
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

test('sections render into the static hosts, not inside #roles-panels, and survive the table view', async () => {
  const t = boot();
  await t.fire('DOMContentLoaded');
  await flush();
  assert.ok(!t.panels().includes('orchestrator-profiles'), 'no orchestrator host nested in the panels');
  assert.ok(!t.panels().includes('decision-profiles'), 'no decision host nested in the panels');
  assert.ok(!t.panels().includes('reviewer-profiles'), 'no reviewer host nested in the panels');
  assert.ok(t.host('orchestrator-profiles').includes('Orchestrator profiles'), 'orchestrator section in its static host');
  assert.ok(t.host('decision-profiles').includes('Decision profiles'), 'decision section in its static host');
  assert.ok(t.host('reviewer-profiles').includes('Reviewer profiles'), 'reviewer section in its static host');
  // Switch to the table view: the panels hide but the static hosts keep content.
  assert.equal(t.els['roles-view-table'].clicks.length, 1, 'table view button bound');
  await t.els['roles-view-table'].clicks[0]();
  await flush();
  assert.equal(t.els['roles-panels'].hidden, true, 'panels hidden in table view');
  assert.ok(t.host('orchestrator-profiles').includes('Orchestrator profiles'), 'orchestrator profiles stay visible in table view');
  assert.ok(t.host('decision-profiles').includes('Decision profiles'), 'decision profiles stay visible in table view');
  assert.ok(t.host('reviewer-profiles').includes('Reviewer profiles'), 'reviewer profiles stay visible in table view');
});

test('Default line appears for decision and reviewer, never for the orchestrator', async () => {
  const t = boot({
    decisionGet: {
      ...DECISION_GET,
      profiles: { ...DECISION_GET.profiles, 'eu-fast': { provider: 'jev', fallback: [] } },
      default: 'eu-fast',
    },
    reviewerGet: {
      ...REVIEWER_GET,
      profiles: { default: { mode: 'lanes' }, strict: { mode: 'lanes' } },
      default: 'strict',
    },
  });
  await t.fire('DOMContentLoaded');
  await flush();
  const dec = t.host('decision-profiles');
  assert.ok(dec.includes('rp-default-line'), 'decision default line rendered');
  assert.ok(dec.includes('Default:'), 'decision names its default');
  assert.ok(dec.includes('<b>eu-fast</b>'), 'decision default name shown');
  const rev = t.host('reviewer-profiles');
  assert.ok(rev.includes('rp-default-line'), 'reviewer default line rendered');
  assert.ok(rev.includes('Default:'), 'reviewer names its default');
  assert.ok(rev.includes('<b>strict</b>'), 'reviewer default name shown');
  assert.ok(!t.host('orchestrator-profiles').includes('rp-default-line'), 'orchestrator markup unchanged: no default line');
  assert.ok(!t.host('orchestrator-profiles').includes('Default:'), 'orchestrator markup unchanged: no Default copy');
});

test('flow nodes carry a dot only for a non-default profile or reviewer invalid, with a title', async () => {
  const plain = boot();
  await plain.fire('DOMContentLoaded');
  await flush();
  assert.ok(!plain.overview().includes('ro-dot'), 'no dots when every default is `default` and nothing is invalid');

  const custom = boot({
    orchestratorGet: {
      ok: true,
      profiles: { ...ORCHESTRATOR_GET.profiles, 'gpt-lead': { agent: 'codex', provider: 'p1', model: 'm1' } },
      default: 'gpt-lead',
    },
    decisionGet: { ...DECISION_GET, default: 'eu-fast' },
    reviewerGet: {
      ...REVIEWER_GET,
      profiles: { default: { mode: 'lanes' }, strict: { mode: 'dedicated', agent: 'codex', model: 'm1', fallback: 'hold' } },
      default: 'strict',
      invalid: { 'old-strict': 'dedicated agent must be a non-empty string' },
    },
  });
  await custom.fire('DOMContentLoaded');
  await flush();
  const html = custom.overview();
  assert.ok(html.includes('ro-dot'), 'dots rendered for non-default profiles');
  assert.ok(html.includes('data-goto="orchestrator"'), 'orchestrator node still opens the role card');
  assert.ok(html.includes('data-goto="reviewer"'), 'reviewer node still opens the role card');
  assert.ok(html.includes('data-goto="jev-decision"'), 'decision nodes still open the role card');
  const orchIdx = html.indexOf('data-goto="orchestrator"');
  assert.ok(orchIdx !== -1, 'orchestrator node rendered');
  const orchStart = html.lastIndexOf('<button', orchIdx);
  const orchEnd = html.indexOf('</button>', orchIdx);
  assert.ok(orchStart !== -1 && orchEnd !== -1, 'orchestrator button bounded');
  const orchBtn = html.slice(orchStart, orchEnd);
  assert.ok(orchBtn.includes('ro-dot'), 'orchestrator dot sits on its node');
  assert.ok(orchBtn.includes('gpt-lead'), 'orchestrator dot carries the non-default reason');
  assert.ok(html.includes('title='), 'dot or node carries a title reason');
  assert.ok(html.includes('gpt-lead') || html.includes('eu-fast') || html.includes('strict') || html.includes('invalid'), 'title names the reason');
});

test('reviewer invalid alone dots the reviewer node', async () => {
  const t = boot({
    reviewerGet: { ...REVIEWER_GET, invalid: { 'old-strict': 'gone' } },
  });
  await t.fire('DOMContentLoaded');
  await flush();
  const html = t.overview();
  assert.ok(html.includes('ro-dot'), 'reviewer invalid dots the strip');
  const revIdx = html.indexOf('data-goto="reviewer"');
  assert.ok(revIdx !== -1, 'reviewer node rendered');
  const revStart = html.lastIndexOf('<button', revIdx);
  const revEnd = html.indexOf('</button>', revIdx);
  assert.ok(revStart !== -1 && revEnd !== -1, 'reviewer button bounded');
  assert.ok(html.slice(revStart, revEnd).includes('ro-dot'), 'dot sits on the reviewer node');
});

test('the strip re-renders after a successful profiles save', async () => {
  const t = boot({
    postImpl: async () => ({
      ok: true, status: 200,
      json: async () => ({
        ok: true,
        profiles: { default: { provider: 'jev', fallback: [] }, 'eu-new': { provider: 'jev', fallback: [] } },
        default: 'eu-new',
      }),
    }),
  });
  await t.fire('DOMContentLoaded');
  await flush();
  assert.ok(!t.overview().includes('ro-dot'), 'no decision dot before the save');
  await t.fire('submit', fakeForm({
    '#decision-profile-name': 'eu-new',
    '#decision-profile-provider': 'jev',
    '#decision-profile-fallback-1': '',
    '#decision-profile-fallback-2': '',
    '#decision-profile-fallback-3': '',
    '#decision-profile-endpoint': '',
    '#decision-profile-keyfile': '',
  }));
  await flush();
  assert.ok(t.overview().includes('ro-dot'), 'decision dot appears after the save re-renders the strip');
  assert.ok(t.overview().includes('eu-new'), 'saved default named in the strip title');
});

test('the Hermes card shows the single-setting note', async () => {
  const t = boot();
  await t.fire('DOMContentLoaded');
  await flush();
  assert.ok(t.panels().includes('Hermes stays a single global setting; it has no profiles.'), 'Hermes note rendered in the role card');
});

test('the gate keeps the blocking warning and adds an advisory line for reviewer invalid', async () => {
  const blocked = boot({ rolesConfigured: false });
  await blocked.fire('DOMContentLoaded');
  await flush();
  assert.equal(blocked.gateHidden(), false, 'gate visible while roles are unconfigured');
  assert.ok(blocked.gate().includes('Define roles to begin.'), 'blocking warning kept');
  assert.ok(blocked.gate().includes('Blocking:'), 'blocking issues labelled Blocking:');

  const advisory = boot({
    rolesConfigured: true,
    reviewerGet: { ...REVIEWER_GET, invalid: { 'old-strict': 'gone', 'older': 'gone too' } },
  });
  await advisory.fire('DOMContentLoaded');
  await flush();
  assert.equal(advisory.gateHidden(), false, 'gate visible for reviewer invalid even when roles are configured');
  assert.ok(advisory.gate().includes('Advisory:'), 'advisory issues labelled Advisory:');
  assert.ok(advisory.gate().includes('2 stored reviewer profile(s) are invalid and ignored; see Profiles.'), 'advisory copy names the count');

  const clean = boot();
  await clean.fire('DOMContentLoaded');
  await flush();
  assert.equal(clean.gate(), '', 'no gate output when roles are configured and nothing is invalid');
});

test('narrow-screen CSS scrolls tables and stacks forms', () => {
  assert.ok(ROLES_SRC.includes('.rp-table-scroll'), '.rp-table-scroll wrapper styled');
  assert.ok(ROLES_SRC.includes('@media (max-width:700px)'), 'narrow-screen media query present');
  const css = ROLES_SRC.slice(ROLES_SRC.indexOf('@media (max-width:700px)'));
  assert.ok(css.includes('.roles-profiles .rp-table'), 'orchestrator table scrolls via a CSS-only rule');
  assert.ok(css.includes('overflow-x:auto'), 'tables scroll horizontally at narrow widths');
  assert.ok(/\.rp-form\s*\{[^}]*grid-template-columns\s*:\s*1fr/.test(ROLES_SRC), '.rp-form is one column at narrow widths');
});

test('decision and reviewer tables wrap in .rp-table-scroll; the orchestrator table stays bare', async () => {
  const t = boot();
  await t.fire('DOMContentLoaded');
  await flush();
  assert.ok(t.host('decision-profiles').includes('<div class="rp-table-scroll">'), 'decision table wrapped for narrow screens');
  assert.ok(t.host('reviewer-profiles').includes('<div class="rp-table-scroll">'), 'reviewer table wrapped for narrow screens');
  assert.ok(!t.host('orchestrator-profiles').includes('rp-table-scroll'), 'orchestrator markup unchanged: no scroll wrapper');
});
