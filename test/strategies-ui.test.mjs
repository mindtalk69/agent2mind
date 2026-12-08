// Strategies UI wiring: the bar mounts on the roles panel, talks only to
// the strategies + roles + state endpoints, and snapshots the SAVED global
// roles (never unsaved card edits). Source-text contract, same pattern as
// the assign-validation UI test; no browser on this host.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const js = fs.readFileSync(new URL('../public/strategies.js', import.meta.url), 'utf8');
const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');

test('strategies.js loads in node (DOM-guarded) and index.html includes it', async () => {
  await import('../public/strategies.js');
  assert.match(html, /<script src="\/strategies\.js" defer><\/script>/);
});

test('mounts on the roles center panel', () => {
  assert.match(js, /querySelector\('\.roles-center'\)/);
});

test('talks only to the documented endpoints', () => {
  for (const p of ['/api/strategies', '/api/strategies/assign', '/api/roles/document', '/api/state']) {
    assert.ok(js.includes(p), `missing endpoint ${p}`);
  }
  assert.doesNotMatch(js, /\/api\/roles\/save/);
  assert.doesNotMatch(js, /\/api\/roles\/apply/);
});

test('snapshot posts the saved roles document shape, compare renders stored diff', () => {
  assert.match(js, /rolesDoc/);
  assert.match(js, /orchestratorProfiles/);
  assert.match(js, /\/diff\?from=/);
  assert.match(js, /c\.path/);
});

test('assign and clear flow with per-project picker', () => {
  assert.match(js, /strat-proj/);
  assert.match(js, /strategy: null/);
  assert.match(js, /back on the global roles/);
});

test('info-rich section: icons, meta line, role/policy detail, warnings', () => {
  assert.match(js, /ICONS/);
  assert.match(js, /aria-hidden="true"/);
  assert.match(js, /strat-count/);
  assert.match(js, /ROLE_LABELS/);
  assert.match(js, /policyChips/);
  assert.match(js, /provenance/);
  assert.match(js, /strat-warn/);
});

test('compare uses explicit from/to revision pickers', () => {
  assert.match(js, /strat-rev-a/);
  assert.match(js, /strat-rev-b/);
});

// S3+S4 interaction test: with at least one pre-existing strategy, choosing
// "new", typing a name and saving must POST the revision under the typed name
// (not the existing strategy), carrying the whole loaded roles document —
// roles map plus every stored profile family and default. Runs the exact
// shipped script in a fake DOM with stubbed endpoints.
test('new-strategy mode saves into the typed name with the whole document', async () => {
  const vm = await import('node:vm');
  const posts = [];
  const fullDoc = {
    version: 1,
    roles: {
      orchestrator: { provider: 'anthropic', model: 'm' },
      hermes: { provider: 'openrouter', model: 'm' },
      'jev-decision': { provider: 'jev', model: 'm' },
      reviewer: { provider: 'openrouter', model: 'm' }
    },
    orchestratorProfiles: { lead: { agent: 'codex', provider: 'openai', model: 'x' } },
    defaultOrchestratorProfile: 'lead',
    decisionProfiles: { main: { provider: 'jev', fallback: [] } },
    defaultDecisionProfile: 'main',
    reviewerProfiles: { strict: { mode: 'dedicated', agent: 'pi', model: 'y', fallback: 'hold' } },
    defaultReviewerProfile: 'strict'
  };
  const ok = (body) => ({ ok: true, status: 200, json: async () => body });
  const fetchStub = async (url, opts) => {
    const u = String(url);
    if (opts && opts.method === 'POST') {
      let body = null;
      try { body = JSON.parse(opts.body); } catch {}
      posts.push({ url: u, body });
      if (u === '/api/strategies') return ok({ ok: true, name: body && body.name });
      const m = u.match(/^\/api\/strategies\/(.+)\/revisions$/);
      if (m) return ok({ ok: true, name: decodeURIComponent(m[1]), revision: 2 });
      throw new Error('unexpected POST ' + u);
    }
    if (u === '/api/strategies') {
      return ok({ ok: true, strategies: { balanced: { description: 'b', revisions: [1], latest: 1, updated: '2026-12-08' } }, assignments: {} });
    }
    if (u === '/api/state') return ok({ scan: { projects: [{ name: 'agent2mind' }] } });
    if (u === '/api/roles/document') return ok({ ok: true, document: fullDoc });
    if (u.startsWith('/api/strategies/')) return ok({ ok: true, name: 'balanced', revisions: [1], latest: 1, revision: { revision: 1, roles: {}, policy: {}, provenance: {} } });
    throw new Error('unexpected GET ' + u);
  };
  const els = new Map();
  const el = (id) => {
    if (!els.has(id)) {
      els.set(id, { value: '', innerHTML: '', className: '', handlers: {}, addEventListener(t, f) { this.handlers[t] = f; } });
    }
    return els.get(id);
  };
  let domReady = null;
  const sandbox = {
    document: {
      addEventListener: (t, f) => { if (t === 'DOMContentLoaded') domReady = f; },
      getElementById: (id) => el(id),
      createElement: () => ({}),
      head: { appendChild() {} },
      querySelector: () => ({ insertBefore() {}, firstChild: null })
    },
    fetch: fetchStub,
    console
  };
  vm.createContext(sandbox);
  vm.runInContext(js, sandbox, { filename: 'strategies.js' });
  assert.ok(domReady, 'registers a DOMContentLoaded handler');
  domReady();
  const flush = async (n = 40) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
  await flush();
  // With a pre-existing strategy loaded, choose "new" and save a typed name.
  assert.ok(el('strat-sel').handlers.change, 'strategy picker has a change handler');
  el('strat-sel').handlers.change({ target: { value: '' } });
  await flush();
  el('strat-name').value = 'fresh-name';
  el('strat-primary').value = 'jev-decision';
  el('strat-revpol').value = 'mandatory';
  el('strat-mins').value = '30';
  el('strat-cost').value = '5';
  el('strat-reverify').value = '14';
  el('strat-desc').value = 'd';
  await el('strat-save').handlers.click();
  await flush();
  const revPosts = posts.filter((p) => /\/revisions$/.test(p.url));
  assert.equal(revPosts.length, 1);
  // S3: the save went to the typed name, not the pre-existing strategy.
  assert.equal(revPosts[0].url, '/api/strategies/fresh-name/revisions');
  // S4: the posted roles carry the whole document, profiles included.
  assert.deepEqual(revPosts[0].body.roles.orchestratorProfiles, fullDoc.orchestratorProfiles);
  assert.equal(revPosts[0].body.roles.defaultOrchestratorProfile, 'lead');
  assert.deepEqual(revPosts[0].body.roles.decisionProfiles, fullDoc.decisionProfiles);
  assert.equal(revPosts[0].body.roles.defaultDecisionProfile, 'main');
  assert.deepEqual(revPosts[0].body.roles.reviewerProfiles, fullDoc.reviewerProfiles);
  assert.equal(revPosts[0].body.roles.defaultReviewerProfile, 'strict');
  // Saving while the existing strategy is selected still saves into it.
  el('strat-sel').handlers.change({ target: { value: 'balanced' } });
  await flush();
  await el('strat-save').handlers.click();
  await flush();
  const revPosts2 = posts.filter((p) => /\/revisions$/.test(p.url));
  assert.equal(revPosts2.length, 2);
  assert.equal(revPosts2[1].url, '/api/strategies/balanced/revisions');
});

// B1: saving into an existing strategy keeps the loaded revision's roles —
// the global document never overwrites it. Runs the exact shipped script in a
// fake DOM: the loaded balanced revision carries roles.hermes.model
// 'rev-model' (plus a profile family) while the global document carries
// 'global-model'; the POSTed body must keep 'rev-model'.
test('existing-strategy save keeps the loaded revision roles, not the global document', async () => {
  const vm = await import('node:vm');
  const posts = [];
  const revRoles = {
    version: 1,
    roles: {
      orchestrator: { provider: 'anthropic', model: 'm' },
      hermes: { provider: 'openrouter', model: 'rev-model' },
      'jev-decision': { provider: 'jev', model: 'm' },
      reviewer: { provider: 'openrouter', model: 'm' }
    },
    decisionProfiles: { main: { provider: 'jev', fallback: [] } },
    defaultDecisionProfile: 'main'
  };
  const globalDoc = {
    version: 1,
    roles: {
      orchestrator: { provider: 'anthropic', model: 'm' },
      hermes: { provider: 'openrouter', model: 'global-model' },
      'jev-decision': { provider: 'jev', model: 'm' },
      reviewer: { provider: 'openrouter', model: 'm' }
    }
  };
  const ok = (body) => ({ ok: true, status: 200, json: async () => body });
  const fetchStub = async (url, opts) => {
    const u = String(url);
    if (opts && opts.method === 'POST') {
      let body = null;
      try { body = JSON.parse(opts.body); } catch {}
      posts.push({ url: u, body });
      const m = u.match(/^\/api\/strategies\/(.+)\/revisions$/);
      if (m) return ok({ ok: true, name: decodeURIComponent(m[1]), revision: 2 });
      throw new Error('unexpected POST ' + u);
    }
    if (u === '/api/strategies') {
      return ok({ ok: true, strategies: { balanced: { description: 'b', revisions: [1], latest: 1, updated: '2026-12-08' } }, assignments: {} });
    }
    if (u === '/api/state') return ok({ scan: { projects: [{ name: 'agent2mind' }] } });
    if (u === '/api/roles/document') return ok({ ok: true, document: globalDoc });
    if (u === '/api/strategies/balanced') {
      return ok({ ok: true, name: 'balanced', revisions: [1], latest: 1,
        revision: { name: 'balanced', revision: 1, roles: revRoles, policy: {}, provenance: {} } });
    }
    throw new Error('unexpected GET ' + u);
  };
  const els = new Map();
  const el = (id) => {
    if (!els.has(id)) {
      els.set(id, { value: '', innerHTML: '', className: '', handlers: {}, addEventListener(t, f) { this.handlers[t] = f; } });
    }
    return els.get(id);
  };
  let domReady = null;
  const sandbox = {
    document: {
      addEventListener: (t, f) => { if (t === 'DOMContentLoaded') domReady = f; },
      getElementById: (id) => el(id),
      createElement: () => ({}),
      head: { appendChild() {} },
      querySelector: () => ({ insertBefore() {}, firstChild: null })
    },
    fetch: fetchStub,
    console
  };
  vm.createContext(sandbox);
  vm.runInContext(js, sandbox, { filename: 'strategies.js' });
  assert.ok(domReady, 'registers a DOMContentLoaded handler');
  domReady();
  const flush = async (n = 40) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
  await flush();
  // The existing strategy stays selected: save straight into it.
  assert.equal(el('strat-sel').handlers.change ? 'has-change' : 'no-change', 'has-change');
  el('strat-primary').value = 'jev-decision';
  el('strat-revpol').value = 'mandatory';
  el('strat-mins').value = '30';
  el('strat-cost').value = '5';
  el('strat-reverify').value = '14';
  el('strat-desc').value = 'policy tweak';
  await el('strat-save').handlers.click();
  await flush();
  const revPosts = posts.filter((p) => /\/revisions$/.test(p.url));
  assert.equal(revPosts.length, 1);
  assert.equal(revPosts[0].url, '/api/strategies/balanced/revisions');
  // B1: the posted roles keep the loaded revision, not the global document.
  assert.equal(revPosts[0].body.roles.roles.hermes.model, 'rev-model');
  assert.deepEqual(revPosts[0].body.roles.decisionProfiles, revRoles.decisionProfiles);
  assert.equal(revPosts[0].body.roles.defaultDecisionProfile, 'main');
  // Only the edited policy and description fields change.
  assert.equal(revPosts[0].body.policy.validation.reviewerPolicy, 'mandatory');
  assert.equal(revPosts[0].body.description, 'policy tweak');
});
