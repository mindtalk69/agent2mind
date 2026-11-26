import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { DEFAULT_ROLES } from '../src/role-config.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const SRC = fs.readFileSync(path.join(ROOT, 'public', 'roles.js'), 'utf8');
const ORDER = ['orchestrator', 'hermes', 'jev-decision', 'ms-decision', 'reviewer'];

const PAYLOAD = {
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

// Minimal DOM: string-backed panels plus button/section stubs. The model
// field reader/writer re-parses the rendered HTML so cfg() and the provider
// change handler run against what renderPanels actually emitted.
function boot(payload, { backups = [] } = {}) {
  const calls = [];
  const docListeners = {};
  const els = {};
  const statuses = new Map();

  const panels = () => els['roles-panels'].innerHTML;

  function cardChunk(roleId) {
    const html = panels();
    const start = html.indexOf(`data-role="${roleId}"`);
    assert.notEqual(start, -1, `card ${roleId} rendered`);
    let end = html.length;
    for (const other of ORDER) {
      if (other === roleId) continue;
      const i = html.indexOf(`data-role="${other}"`, start + 1);
      if (i !== -1 && i < end) end = i;
    }
    return { html, start, chunk: html.slice(start, end) };
  }

  const attr = (tag, name) => {
    const m = tag.match(new RegExp(`${name}="([^"]*)"`)) || tag.match(new RegExp(`${name}='([^']*)'`));
    return m ? m[1] : undefined;
  };
  function readField(roleId, f) {
    const { chunk } = cardChunk(roleId);
    const re = new RegExp(`<(input|select)\\b[^>]*data-f="${f}"[^>]*>(?:[\\s\\S]*?</select>)?`);
    const m = chunk.match(re);
    assert.ok(m, `${f} field rendered for ${roleId}`);
    const full = m[0];
    if (m[1] === 'input') return { tag: 'input', full, value: attr(m[0].split('>')[0] + '>', 'value') ?? '' };
    const opts = [...full.matchAll(/<option\b[^>]*>([^<]*)<\/option>/g)];
    const sel = opts.find((o) => /\bselected\b/.test(o[0])) || opts[0];
    return { tag: 'select', full, value: sel ? (attr(sel[0], 'value') ?? '') : '', options: opts.map((o) => attr(o[0], 'value') ?? '') };
  }
  function hasField(roleId, f) {
    const { chunk } = cardChunk(roleId);
    return new RegExp(`<(input|select)\\b[^>]*data-f="${f}"`).test(chunk);
  }
  function fieldEl(roleId, f = 'model') {
    return {
      roleId,
      get tagName() { return readField(roleId, f).tag.toUpperCase(); },
      get value() { return readField(roleId, f).value; },
      get outerHTML() { return readField(roleId, f).full; },
      set outerHTML(next) {
        const { html, start, chunk } = cardChunk(roleId);
        const re = new RegExp(`<(input|select)\\b[^>]*data-f="${f}"[^>]*>(?:[\\s\\S]*?</select>)?`);
        const m = chunk.match(re);
        assert.ok(m, `${f} field present for ${roleId}`);
        const abs = start + m.index;
        els['roles-panels'].innerHTML = html.slice(0, abs) + next + html.slice(abs + m[0].length);
      },
    };
  }
  function cardEl(roleId) {
    return {
      dataset: { role: roleId },
      querySelector(sel) {
        const flat = String(sel).replace(/"/g, '');
        const m = flat.match(/\[data-f=([^\]]+)\]/);
        if (m) return hasField(roleId, m[1]) ? fieldEl(roleId, m[1]) : null;
        if (/\[data-status\]/.test(flat)) {
          if (!statuses.has(roleId)) statuses.set(roleId, { textContent: '', className: '' });
          return statuses.get(roleId);
        }
        return null;
      },
    };
  }

  const mk = (id, text = '') => {
    const e = { id, innerHTML: '', textContent: text, hidden: true, clicks: [], addEventListener(ev, fn) { if (ev === 'click') e.clicks.push(fn); } };
    els[id] = e;
    return e;
  };
  mk('roles-gate'); mk('roles-overview'); mk('roles-panels'); mk('roles-providers');
  mk('roles-save', 'Save configuration'); mk('roles-restore', 'Restore previous'); mk('tab-settings');

  const document = {
    head: { appendChild() {} },
    createElement() { return { textContent: '' }; },
    getElementById: (id) => els[id] || null,
    querySelector(sel) {
      if (sel.startsWith('#')) return els[sel.slice(1)] || null;
      const two = sel.match(/\[data-role="([^"]+)"\] \[data-status\]/);
      if (two) {
        if (!statuses.has(two[1])) statuses.set(two[1], { textContent: '', className: '' });
        return statuses.get(two[1]);
      }
      const one = sel.match(/\[data-role="([^"]+)"\]/);
      if (one) return cardEl(one[1]);
      return null;
    },
    addEventListener(ev, fn) { (docListeners[ev] ??= []).push(fn); },
  };
  const fetch = async (url, opts = {}) => {
    calls.push({ url, method: opts.method || 'GET', body: opts.body });
    return {
      json: async () => {
        if (url === '/api/roles') return payload;
        if (url === '/api/roles/save') return { ok: true };
        if (url === '/api/roles/backups') return { backups };
        if (url === '/api/roles/restore') return { ok: true };
        throw new Error('unexpected fetch ' + url);
      },
    };
  };
  const sandbox = { document, fetch, setTimeout: () => 0, clearTimeout: () => {}, console };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(SRC, sandbox, { filename: 'roles.js' });
  return { els, calls, docListeners, panels, cardEl, fieldEl, readField, fire: async (ev, arg = {}) => { for (const h of (docListeners[ev] || [])) await h(arg); } };
}

const flush = () => new Promise((r) => setTimeout(r, 25));

test('save and restore buttons bind the module functions, not the button elements', async () => {
  const t = await boot(PAYLOAD);
  await t.fire('DOMContentLoaded');
  await flush();
  const saveBtn = t.els['roles-save'];
  const restoreBtn = t.els['roles-restore'];
  assert.equal(saveBtn.clicks.length, 1, 'one save click listener');
  assert.equal(restoreBtn.clicks.length, 1, 'one restore click listener');
  for (const [el, fn] of [[saveBtn, saveBtn.clicks[0]], [restoreBtn, restoreBtn.clicks[0]]]) {
    assert.equal(typeof fn, 'function', 'bound listener is a function');
    assert.notEqual(fn, el, 'bound listener is not the button element');
  }
  // Clicking save POSTs the cfg()-built roles (strings for provider/model).
  await saveBtn.clicks[0]();
  await flush();
  const saveCall = t.calls.find((c) => c.url === '/api/roles/save');
  assert.ok(saveCall, 'save POSTs /api/roles/save');
  assert.equal(saveCall.method, 'POST');
  const body = JSON.parse(saveCall.body);
  assert.deepEqual(body.roles.orchestrator, { provider: 'p1', model: 'm2' });
  assert.deepEqual(body.roles.hermes, { provider: 'p2', model: 'custom-x' });
  assert.deepEqual(body.roles.reviewer, { provider: 'p1', model: '' });
});

test('restore with no backups never POSTs a restore', async () => {
  const t = await boot(PAYLOAD, { backups: [] });
  await t.fire('DOMContentLoaded');
  await flush();
  await t.els['roles-restore'].clicks[0]();
  await flush();
  assert.equal(t.calls.filter((c) => c.url === '/api/roles/restore').length, 0);
});

test('provider with models renders a select; provider without models keeps free text', async () => {
  const t = await boot(PAYLOAD);
  await t.fire('DOMContentLoaded');
  await flush();
  const orch = t.fieldEl('orchestrator');
  assert.equal(orch.tagName, 'SELECT');
  assert.equal(orch.value, 'm2', 'selected value follows cfg');
  assert.deepEqual(t.readField('orchestrator', 'model').options.filter((v) => v !== ''), ['m1', 'm2'], 'lists exactly the provider models');
  const hermes = t.fieldEl('hermes');
  assert.equal(hermes.tagName, 'INPUT', 'provider without models stays a text input');
  assert.equal(hermes.value, 'custom-x');
  const reviewer = t.fieldEl('reviewer');
  assert.equal(reviewer.tagName, 'SELECT');
  assert.equal(reviewer.value, '', 'empty model string stays possible');
});

test('decisions share one panel pointed at Azure OpenAI', async () => {
  // Empty stored objects (what a fresh roles.json normalizes to) must not
  // shadow the defaults.
  const t = await boot({ ...PAYLOAD,
    roles: { ...PAYLOAD.roles, 'jev-decision': {}, 'ms-decision': {} },
    defaults: DEFAULT_ROLES });
  await t.fire('DOMContentLoaded');
  await flush();
  const html = t.panels();
  const cards = html.match(/<div class="role-card"/g) || [];
  assert.equal(cards.length, 4, 'orchestrator, hermes, one decisions panel, reviewer');
  assert.ok(html.includes('>Decisions<'), 'single Decisions panel title');
  assert.doesNotMatch(html, /JEV Decision|MS Decision/, 'no separate Jev-titled decision cards');
  for (const id of ['jev-decision', 'ms-decision']) {
    assert.equal(t.fieldEl(id, 'provider').value, 'azure-openai', `${id} defaults to Azure OpenAI`);
  }
  assert.ok(html.includes('JEV &amp; Microsoft Decision'), 'panel names both decision engines');
});

test('changing the provider select keeps only related models', async () => {
  // p3 lists its models unsorted to lock dropdown sorting as well.
  const t = await boot({ ...PAYLOAD, providers: [...PAYLOAD.providers, { id: 'p3', kind: 'other', label: 'P3', models: ['m3', 'm2'] }] });
  await t.fire('DOMContentLoaded');
  await flush();
  assert.equal(t.docListeners.change.length, 1);
  const onChange = t.docListeners.change[0];
  const asProviderEvent = (roleId, providerId) => {
    const prov = { value: providerId, closest: (sel) => (sel === '[data-role]' ? t.cardEl(roleId) : null) };
    return { target: { closest: (sel) => (sel === '[data-f="provider"]' ? prov : null) } };
  };
  // A model the new provider lists carries over; the options are its list.
  onChange(asProviderEvent('orchestrator', 'p3'));
  assert.equal(t.fieldEl('orchestrator').tagName, 'SELECT', 'provider with models -> select');
  assert.equal(t.fieldEl('orchestrator').value, 'm2', 'shared model id carries over');
  assert.deepEqual(t.readField('orchestrator', 'model').options, ['', 'm2', 'm3'], 'options are the new provider models');
  // A provider without a model list keeps free text: nothing to check against.
  onChange(asProviderEvent('orchestrator', 'p2'));
  assert.equal(t.fieldEl('orchestrator').tagName, 'INPUT', 'provider without models -> text input');
  assert.equal(t.fieldEl('orchestrator').value, 'm2', 'free text has no list to contradict it');
  // A model the new provider does not list is dropped so the model always
  // relates to the selected provider.
  onChange(asProviderEvent('hermes', 'p1'));
  assert.equal(t.fieldEl('hermes').tagName, 'SELECT', 'provider with models -> select');
  assert.equal(t.fieldEl('hermes').value, '', 'unrelated model resets instead of lingering');
  // cfg() still reads the swapped fields: save payload follows the new markup
  // (the stub event leaves the rendered provider selects untouched; a real
  // change event carries the user's new provider value in the select itself).
  await t.els['roles-save'].clicks[0]();
  await flush();
  const last = t.calls.filter((c) => c.url === '/api/roles/save').pop();
  const body = JSON.parse(last.body);
  assert.deepEqual(body.roles.orchestrator, { provider: 'p1', model: 'm2' });
  assert.deepEqual(body.roles.hermes, { provider: 'p2', model: '' });
});
