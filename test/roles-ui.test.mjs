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
function boot(payload, { backups = [], fetch: fetchImpl = null } = {}) {
  const calls = [];
  const docListeners = {};
  const els = {};
  const statuses = new Map();
  const cards = new Map();
  const hosts = new Map();
  const focusCalls = [];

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
  function hostEl(key) {
    if (!hosts.has(key)) {
      const dot = { hidden: true };
      const set = new Set();
      hosts.set(key, {
        dot,
        classList: {
          toggle(c, v) { if (v) set.add(c); else set.delete(c); },
          contains(c) { return set.has(c); },
        },
        querySelector(sel) { return /\[data-dirty\]/.test(String(sel)) ? dot : null; },
      });
    }
    return hosts.get(key);
  }

  // Replaces the inner HTML of the <div data-model-field> model group.
  function modelFieldEl(roleId) {
    return {
      roleId,
      get innerHTML() {
        const { chunk } = cardChunk(roleId);
        const m = chunk.match(/<div data-model-field>([\s\S]*?)<\/div>/);
        return m ? m[1] : '';
      },
      set innerHTML(next) {
        const { html, start, chunk } = cardChunk(roleId);
        const m = chunk.match(/<div data-model-field>([\s\S]*?)<\/div>/);
        assert.ok(m, 'model field container present');
        const abs = start + m.index;
        els['roles-panels'].innerHTML = html.slice(0, abs) + '<div data-model-field>' + next + '</div>' + html.slice(abs + m[0].length);
      },
    };
  }

  function cardEl(roleId) {
    if (!cards.has(roleId)) {
      const decision = roleId === 'jev-decision' || roleId === 'ms-decision';
      const dot = { hidden: true };
      const set = new Set();
      const card = {
        dataset: { role: roleId },
        dot,
        classList: {
          toggle(c, v) { if (v) set.add(c); else set.delete(c); },
          contains(c) { return set.has(c); },
        },
        closest(sel) {
          if (String(sel) === '.role-card') return decision ? hostEl('decisions') : card;
          return null;
        },
        querySelector(sel) {
          const flat = String(sel).replace(/"/g, '');
          const m = flat.match(/\[data-f=([^\]]+)\]/);
          if (m) return hasField(roleId, m[1]) ? fieldEl(roleId, m[1]) : null;
          if (/\[data-model-field\]/.test(flat)) {
            const { chunk } = cardChunk(roleId);
            return /<div data-model-field>/.test(chunk) ? modelFieldEl(roleId) : null;
          }
          if (/\[data-status\]/.test(flat)) {
            if (!statuses.has(roleId)) statuses.set(roleId, { textContent: '', className: '', innerHTML: '' });
            return statuses.get(roleId);
          }
          if (/\[data-dirty\]/.test(flat)) return decision ? null : dot;
          return null;
        },
      };
      cards.set(roleId, card);
    }
    return cards.get(roleId);
  }

  // String-level edits of the rendered panels, standing in for user input
  // the stub DOM cannot produce (selected options, input values).
  function setInputValue(roleId, f, value) {
    const { html, start, chunk } = cardChunk(roleId);
    const needle = `data-f="${f}"`;
    const i = chunk.indexOf(needle);
    assert.ok(i !== -1, `${f} field rendered for ${roleId}`);
    const vKey = 'value="';
    const vi = chunk.indexOf(vKey, i);
    const tagEnd = chunk.indexOf('>', i);
    assert.ok(vi !== -1 && vi < tagEnd, `value follows ${f} for ${roleId}`);
    const ve = chunk.indexOf('"', vi + vKey.length);
    const abs = start + vi + vKey.length;
    els['roles-panels'].innerHTML = html.slice(0, abs) + value + html.slice(abs + (ve - (vi + vKey.length)));
  }

  function setSelectedModel(roleId, modelId) {
    const { html, start, chunk } = cardChunk(roleId);
    const selStart = chunk.indexOf('<select data-f="model"');
    assert.ok(selStart !== -1, `model select rendered for ${roleId}`);
    const selEnd = chunk.indexOf('</select>', selStart);
    let sel = chunk.slice(selStart, selEnd).replace(/ selected(?=[ >])/g, '');
    const needle = `value="${modelId}"`;
    const oi = sel.indexOf(needle);
    assert.ok(oi !== -1, `option ${modelId} present for ${roleId}`);
    sel = sel.slice(0, oi + needle.length) + ' selected' + sel.slice(oi + needle.length);
    els['roles-panels'].innerHTML = html.slice(0, start + selStart) + sel + html.slice(start + selEnd);
  }

  const mk = (id, text = '') => {
    const e = { id, innerHTML: '', textContent: text, hidden: true, attrs: {}, clicks: [],
      setAttribute(k, v) { e.attrs[k] = v; e[k] = v; },
      addEventListener(ev, fn) { if (ev === 'click') e.clicks.push(fn); } };
    els[id] = e;
    return e;
  };
  mk('roles-gate'); mk('roles-overview'); mk('roles-panels'); mk('roles-providers');
  mk('roles-table-wrap'); mk('roles-test-all'); mk('roles-discard');
  mk('roles-view-cards'); mk('roles-view-table'); mk('roles-unsaved');
  mk('roles-save', 'Save configuration'); mk('roles-restore', 'Restore previous'); mk('tab-settings');

  const document = {
    head: { appendChild() {} },
    activeElement: null,
    createElement() { return { textContent: '' }; },
    getElementById: (id) => els[id] || null,
    querySelector(sel) {
      const s = String(sel);
      const forM = s.match(/\[data-for="([^"]+)"\]/);
      if (forM) {
        const id = forM[1];
        return { dataset: { for: id }, focus() { focusCalls.push(id); } };
      }
      if (s.startsWith('#') && !s.includes(' ')) return els[s.slice(1)] || null;
      const two = s.match(/\[data-role="([^"]+)"\] \[data-status\]/);
      if (two) {
        if (!statuses.has(two[1])) statuses.set(two[1], { textContent: '', className: '', innerHTML: '' });
        return statuses.get(two[1]);
      }
      const one = s.match(/\[data-role="([^"]+)"\]/);
      if (one) return cardEl(one[1]);
      return null;
    },
    addEventListener(ev, fn) { (docListeners[ev] ??= []).push(fn); },
  };
  const fetch = async (url, opts = {}) => {
    calls.push({ url, method: opts.method || 'GET', body: opts.body });
    if (fetchImpl) return fetchImpl(url, opts);
    const ok = (body) => ({ ok: true, status: 200, json: async () => body });
    if (url === '/api/roles') return ok(payload);
    if (url === '/api/roles/save') return ok({ ok: true });
    if (url === '/api/roles/test') return ok({ ok: true, modelFound: true, latencyMs: 7, count: 2 });
    if (url === '/api/roles/apply') return ok({ ok: true, before: 'old' });
    if (url === '/api/roles/backups') return ok({ backups });
    if (url === '/api/roles/restore') return ok({ ok: true });
    throw new Error('unexpected fetch ' + url);
  };
  const sandbox = { document, fetch, setTimeout: () => 0, clearTimeout: () => {}, console };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(SRC, sandbox, { filename: 'roles.js' });
  return { els, calls, docListeners, document, panels, cardEl, fieldEl, readField, hosts, focusCalls, setInputValue, setSelectedModel, statusOf: (id) => statuses.get(id), fire: async (ev, arg = {}) => { for (const h of (docListeners[ev] || [])) await h(arg); } };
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

test('table view shows live unsaved edits, not saved values (B1)', async () => {
  const t = await boot(PAYLOAD);
  await t.fire('DOMContentLoaded');
  await flush();
  // Unsaved card edit: orchestrator m2 -> m1, without saving.
  t.setSelectedModel('orchestrator', 'm1');
  assert.equal(t.readField('orchestrator', 'model').value, 'm1');
  t.els['roles-view-table'].clicks[0]();
  const table = t.els['roles-table-wrap'].innerHTML;
  assert.ok(table.includes('P1'), 'table shows the live provider display name');
  assert.ok(table.includes('>m1<'), 'table shows the live edited model');
  assert.doesNotMatch(table, />m2</, 'saved value no longer shown for the edited role');
});

test('switching providers three times leaves one filter input and one model control (B2)', async () => {
  const big = (id, prefix) => ({ id, kind: 'other', label: id, models: Array.from({ length: 8 }, (_, i) => `${prefix}${i}`) });
  const t = await boot({ ...PAYLOAD, providers: [...PAYLOAD.providers, big('big1', 'b'), big('big2', 'c')] });
  await t.fire('DOMContentLoaded');
  await flush();
  t.els['tab-settings'].hidden = false;
  assert.equal(t.docListeners.change.length, 1);
  const onChange = t.docListeners.change[0];
  const asProviderEvent = (roleId, providerId) => {
    const prov = { value: providerId, closest: (sel) => (sel === '[data-role]' ? t.cardEl(roleId) : null) };
    return { target: { closest: (sel) => (sel === '[data-f="provider"]' ? prov : null) } };
  };
  const orchChunk = () => {
    const html = t.panels();
    const start = html.indexOf('data-role="orchestrator"');
    let end = html.length;
    for (const other of ['hermes', 'jev-decision', 'ms-decision', 'reviewer']) {
      const i = html.indexOf(`data-role="${other}"`, start + 1);
      if (i !== -1 && i < end) end = i;
    }
    return html.slice(start, end);
  };
  const counts = () => ({
    filters: (t.panels().match(/data-model-filter/g) || []).length,
    controls: (orchChunk().match(/data-f="model"/g) || []).length,
  });
  assert.deepEqual(counts(), { filters: 0, controls: 1 });
  onChange(asProviderEvent('orchestrator', 'big1'));
  assert.deepEqual(counts(), { filters: 1, controls: 1 });
  onChange(asProviderEvent('orchestrator', 'big2'));
  assert.deepEqual(counts(), { filters: 1, controls: 1 });
  onChange(asProviderEvent('orchestrator', 'big1'));
  assert.deepEqual(counts(), { filters: 1, controls: 1 });
  onChange(asProviderEvent('orchestrator', 'p2'));
  assert.deepEqual(counts(), { filters: 0, controls: 1 }, 'no filter stranded above free text');
});

test('editing a decision role marks the shared Decisions card dirty (S1)', async () => {
  const t = await boot(PAYLOAD);
  await t.fire('DOMContentLoaded');
  await flush();
  t.els['tab-settings'].hidden = false;
  const input = (roleId) => ({
    matches: () => false,
    closest: (sel) => (sel === '[data-role]' ? t.cardEl(roleId) : null),
  });
  // Edit jev-decision: the dot lives on the shared outer card, not the inner sub.
  t.setInputValue('jev-decision', 'fallback', 'm-x');
  await t.fire('input', { target: input('jev-decision') });
  const host = t.hosts.get('decisions');
  assert.ok(host, 'decisions host tracked');
  assert.equal(host.classList.contains('is-dirty'), true, 'shared Decisions card shows dirty');
  assert.equal(host.dot.hidden, false, 'shared dirty dot visible');
  assert.equal(t.cardEl('orchestrator').classList.contains('is-dirty'), false, 'unedited card stays clean');
});

test('info affordances are non-interactive text; Decisions header has no JEV-only info (S2)', async () => {
  const t = await boot(PAYLOAD);
  await t.fire('DOMContentLoaded');
  await flush();
  const html = t.panels();
  assert.doesNotMatch(html, /data-info=/, 'no inert data-info buttons');
  assert.doesNotMatch(html, /<button[^>]*role-info/, 'info affordance is not a button');
  assert.ok(html.includes('class="role-info"'), 'info text still rendered');
  assert.ok(html.includes('aria-hidden="true">&#9432;'), 'glyph marked decorative');
  assert.ok(html.includes('<span class="sr-only">'), 'info text exposed to screen readers');
});

test('save surfaces a transport failure and re-enables the button (S3)', async () => {
  const t = await boot(PAYLOAD, { fetch: async (url, opts) => {
    if (url === '/api/roles/save') throw new Error('net down');
    if (url === '/api/roles') return { ok: true, status: 200, json: async () => PAYLOAD };
    throw new Error('unexpected fetch ' + url);
  } });
  await t.fire('DOMContentLoaded');
  await flush();
  t.setInputValue('orchestrator', 'fallback', 'm-x');
  await t.fire('input', { target: { matches: () => false, closest: (sel) => (sel === '[data-role]' ? t.cardEl('orchestrator') : null) } });
  await t.els['roles-save'].clicks[0]();
  await flush();
  assert.ok(t.els['roles-gate'].innerHTML.includes('net down'), 'transport error shown');
  assert.equal(t.els['roles-gate'].hidden, false, 'gate visible on error');
  assert.equal(t.els['roles-save'].disabled, false, 'save re-enabled after failure');
});

test('save surfaces the server error text on non-ok responses (S3)', async () => {
  const t = await boot(PAYLOAD, { fetch: async (url) => {
    if (url === '/api/roles/save') return { ok: false, status: 500, json: async () => ({ ok: false, error: 'boom' }) };
    if (url === '/api/roles') return { ok: true, status: 200, json: async () => PAYLOAD };
    throw new Error('unexpected fetch ' + url);
  } });
  await t.fire('DOMContentLoaded');
  await flush();
  t.setInputValue('orchestrator', 'fallback', 'm-x');
  await t.els['roles-save'].clicks[0]();
  await flush();
  assert.ok(t.els['roles-gate'].innerHTML.includes('boom'), 'server error text shown');
  assert.equal(t.els['roles-save'].disabled, false, 'save re-enabled after server error');
});

test('test role clears Testing and shows the error when the request fails (S3)', async () => {
  const t = await boot(PAYLOAD, { fetch: async (url) => {
    if (url === '/api/roles/test') throw new Error('conn refused');
    if (url === '/api/roles') return { ok: true, status: 200, json: async () => PAYLOAD };
    throw new Error('unexpected fetch ' + url);
  } });
  await t.fire('DOMContentLoaded');
  await flush();
  t.els['tab-settings'].hidden = false;
  const btn = { dataset: { act: 'test' }, closest: (sel) => (sel === '[data-role]' ? t.cardEl('orchestrator') : null) };
  await t.fire('click', { target: { closest: (sel) => {
    if (sel === '[data-act]') return btn;
    return null;
  } } });
  await flush();
  assert.equal(t.calls.filter((c) => c.url === '/api/roles/test').length, 1);
  const st = t.statusOf('orchestrator');
  assert.ok(st, 'status rendered');
  assert.ok(st.className.includes('st-bad'), 'Testing cleared to failed');
  assert.ok(st.innerHTML.includes('conn refused'), 'error shown, not stuck on Testing');
});

test('test all re-enables its button after a failure (S3)', async () => {
  const t = await boot(PAYLOAD, { fetch: async (url) => {
    if (url === '/api/roles/test') throw new Error('conn refused');
    if (url === '/api/roles') return { ok: true, status: 200, json: async () => PAYLOAD };
    throw new Error('unexpected fetch ' + url);
  } });
  await t.fire('DOMContentLoaded');
  await flush();
  assert.equal(t.els['roles-test-all'].disabled || false, false, 'starts enabled');
  await t.els['roles-test-all'].clicks[0]();
  await flush();
  assert.equal(t.els['roles-test-all'].disabled, false, 'test all re-enabled after failure');
});

test('Test and Test all never save or apply (safety rule)', async () => {
  const t = await boot(PAYLOAD);
  await t.fire('DOMContentLoaded');
  await flush();
  t.els['tab-settings'].hidden = false;
  const btn = { dataset: { act: 'test' }, closest: (sel) => (sel === '[data-role]' ? t.cardEl('orchestrator') : null) };
  const target = { closest: (sel) => (sel === '[data-act]' ? btn : null) };
  await t.fire('click', { target });
  await flush();
  await t.els['roles-test-all'].clicks[0]();
  await flush();
  const urls = t.calls.map((c) => c.url);
  assert.ok(urls.includes('/api/roles/test'), 'test endpoint used');
  assert.equal(urls.filter((u) => u === '/api/roles/save').length, 0, 'never saves');
  assert.equal(urls.filter((u) => u === '/api/roles/apply').length, 0, 'never applies');
});

test('discard keeps the unconfigured-roles banner (N1)', async () => {
  const t = await boot({ ...PAYLOAD, rolesConfigured: false });
  await t.fire('DOMContentLoaded');
  await flush();
  assert.ok(t.els['roles-gate'].innerHTML.includes('Define roles to begin.'), 'gate warns before discard');
  await t.els['roles-discard'].clicks[0]();
  await flush();
  assert.equal(t.els['roles-gate'].hidden, false, 'gate still visible after discard');
  assert.ok(t.els['roles-gate'].innerHTML.includes('Define roles to begin.'), 'banner kept after discard');
});

test('advanced settings controls are labelled (S4)', async () => {
  const t = await boot({ ...PAYLOAD, reviewerPolicies: ['strict'] });
  await t.fire('DOMContentLoaded');
  await flush();
  const html = t.panels();
  for (const f of ['fallback', 'reasoning', 'temperature', 'maxTokens', 'timeout', 'retries']) {
    assert.ok(html.includes(`for="adv-${f}-orchestrator"`), `label for adv-${f}`);
    assert.ok(html.includes(`id="adv-${f}-orchestrator"`), `id on adv-${f}`);
  }
  assert.ok(html.includes('for="adv-policy-reviewer"'), 'reviewer policy labelled');
});

test('table Test restores focus to the same button (S4)', async () => {
  const t = await boot(PAYLOAD);
  await t.fire('DOMContentLoaded');
  await flush();
  t.els['tab-settings'].hidden = false;
  t.els['roles-view-table'].clicks[0]();
  t.document.activeElement = { dataset: { for: 'orchestrator', act: 'test' } };
  const btn = { dataset: { act: 'test' }, closest: (sel) => (sel === '[data-role]' ? t.cardEl('orchestrator') : null) };
  await t.fire('click', { target: { closest: (sel) => (sel === '[data-act]' ? btn : null) } });
  await flush();
  assert.ok(t.focusCalls.includes('orchestrator'), 'focus restored to the same Test button');
});

test('provider icons in role rows are sized 20-24px (N2)', async () => {
  assert.ok(SRC.includes('.role-provider-row .catalog-icon'), 'role rows override catalog icon size');
  assert.ok(SRC.includes('.prov-row .catalog-icon'), 'provider rows override catalog icon size');
  assert.ok(SRC.includes('width:22px;height:22px'), 'icons pinned to 22px');
});

test('table has exactly the 3 headers Role, Provider / Model, Action (round 2)', async () => {
  const t = await boot(PAYLOAD);
  await t.fire('DOMContentLoaded');
  await flush();
  t.els['roles-view-table'].clicks[0]();
  const table = t.els['roles-table-wrap'].innerHTML;
  const head = (table.match(/<thead>[\s\S]*?<\/thead>/) || [''])[0];
  assert.equal((head.match(/<th\b/g) || []).length, 3, 'exactly 3 header cells');
  assert.ok(head.includes('>Role<'), 'Role header');
  assert.ok(head.includes('>Provider / Model<'), 'Provider / Model header');
  assert.ok(head.includes('>Action<'), 'Action header');
  assert.doesNotMatch(head, /Status/, 'no Status column');
});

test('each table row has role name, live provider+model lines and two icon buttons (round 2)', async () => {
  const t = await boot(PAYLOAD);
  await t.fire('DOMContentLoaded');
  await flush();
  t.els['roles-view-table'].clicks[0]();
  const table = t.els['roles-table-wrap'].innerHTML;
  const body = (table.match(/<tbody>[\s\S]*?<\/tbody>/) || [''])[0];
  assert.equal((body.match(/<tr\b/g) || []).length, 5, 'one row per role');
  const names = { orchestrator: 'Orchestrator', hermes: 'Hermes', 'jev-decision': 'JEV', 'ms-decision': 'MS Decision', reviewer: 'Reviewer' };
  for (const id of ORDER) {
    assert.ok(table.includes(`data-for="${id}"`), `${id} test button targets the role`);
    assert.ok(table.includes(`data-configure="${id}"`), `${id} configure button present`);
    assert.ok(table.includes(`aria-label="Test ${names[id]} \u2014 `), `${id} test aria-label carries the status`);
    assert.ok(table.includes(`aria-label="Configure ${names[id]}"`), `${id} configure aria-label`);
    assert.ok(table.includes(`<b>${names[id]}</b>`), `${id} bold role name, no sub-label`);
  }
  // Live cfg values: provider display name plus dimmed model line.
  assert.ok(table.includes('P1'), 'orchestrator provider display name');
  assert.ok(table.includes('>m2<'), 'orchestrator live model line');
  assert.ok(table.includes('P2'), 'hermes provider display name');
  assert.ok(table.includes('>custom-x<'), 'hermes live model line');
  assert.ok(table.includes('data-for="jev-decision"'), 'JEV is its own row');
  assert.ok(table.includes('data-for="ms-decision"'), 'MS Decision is its own row');
  assert.doesNotMatch(table, /rt-sub/, 'no sub-label in table rows');
});

test('table footer reports the none-tested state (round 2)', async () => {
  const t = await boot(PAYLOAD);
  await t.fire('DOMContentLoaded');
  await flush();
  t.els['roles-view-table'].clicks[0]();
  const table = t.els['roles-table-wrap'].innerHTML;
  assert.ok(table.includes('Connection status has not been verified'), 'none-tested footer');
  assert.ok(table.includes('to test a role'), 'footer points at the test action');
});

test('table footer reports tested and failed counts from real tests (round 2)', async () => {
  const t = await boot(PAYLOAD, { fetch: async (url, opts = {}) => {
    const ok = (body) => ({ ok: true, status: 200, json: async () => body });
    if (url === '/api/roles') return ok(PAYLOAD);
    if (url === '/api/roles/test') {
      const b = JSON.parse(opts.body || '{}');
      if (b.roleId === 'hermes') return ok({ ok: false, error: 'bad creds' });
      return ok({ ok: true, modelFound: true, latencyMs: 7, count: 2 });
    }
    if (url === '/api/roles/save') return ok({ ok: true });
    if (url === '/api/roles/apply') return ok({ ok: true, before: 'old' });
    if (url === '/api/roles/backups') return ok({ backups: [] });
    if (url === '/api/roles/restore') return ok({ ok: true });
    throw new Error('unexpected fetch ' + url);
  } });
  await t.fire('DOMContentLoaded');
  await flush();
  t.els['tab-settings'].hidden = false;
  t.els['roles-view-table'].clicks[0]();
  const clickTest = (roleId) => {
    const btn = { dataset: { act: 'test' }, closest: (sel) => (sel === '[data-role]' ? t.cardEl(roleId) : null) };
    return t.fire('click', { target: { closest: (sel) => (sel === '[data-act]' ? btn : null) } });
  };
  await clickTest('orchestrator');
  await flush();
  await clickTest('hermes');
  await flush();
  const table = t.els['roles-table-wrap'].innerHTML;
  assert.ok(table.includes('2 of 5 roles tested \u00b7 1 failed'), 'tested/failed counts from real results');
});

test('cards/table toggle buttons carry aria-pressed (round 2)', async () => {
  const t = await boot(PAYLOAD);
  await t.fire('DOMContentLoaded');
  await flush();
  assert.equal(t.els['roles-view-cards'].attrs['aria-pressed'], 'true', 'cards active initially');
  assert.equal(t.els['roles-view-table'].attrs['aria-pressed'], 'false', 'table inactive initially');
  t.els['roles-view-table'].clicks[0]();
  assert.equal(t.els['roles-view-cards'].attrs['aria-pressed'], 'false', 'cards pressed off in table view');
  assert.equal(t.els['roles-view-table'].attrs['aria-pressed'], 'true', 'table pressed on in table view');
});

test('table escapes provider and model strings (round 2)', async () => {
  // The p2 label carries markup-like content straight from the payload (never
  // through an HTML attribute); the hermes model goes through the free-text
  // input round-trip, which cannot carry angle brackets in this stub.
  const t = await boot({ ...PAYLOAD,
    providers: PAYLOAD.providers.map((p) => (p.id === 'p2' ? { ...p, label: '<P&X>' } : p)) });
  await t.fire('DOMContentLoaded');
  await flush();
  t.setInputValue('hermes', 'model', 'a&b');
  t.els['roles-view-table'].clicks[0]();
  const table = t.els['roles-table-wrap'].innerHTML;
  assert.ok(table.includes('&lt;P&amp;X&gt;'), 'provider display name escaped');
  assert.ok(table.includes('>a&amp;b<'), 'model value escaped');
  assert.doesNotMatch(table, /<P&X>/, 'no raw markup in table');
});

test('table shows \u2014 for a cleared model, not the saved model (round 3 B1)', async () => {
  const t = await boot(PAYLOAD);
  await t.fire('DOMContentLoaded');
  await flush();
  t.setSelectedModel('orchestrator', '');
  assert.equal(t.readField('orchestrator', 'model').value, '', 'model cleared to none');
  t.els['roles-view-table'].clicks[0]();
  const table = t.els['roles-table-wrap'].innerHTML;
  assert.doesNotMatch(table, />m2</, 'stale saved model not shown after clear');
  assert.ok(table.includes('>\u2014<'), 'cleared model renders as \u2014');
});

test('table shows \u2014 after a provider switch resets the model (round 3 B1)', async () => {
  const t = await boot(PAYLOAD);
  await t.fire('DOMContentLoaded');
  await flush();
  const onChange = t.docListeners.change[0];
  onChange({ target: { closest: (sel) => (sel === '[data-f="provider"]'
    ? { value: 'p1', closest: (s) => (s === '[data-role]' ? t.cardEl('hermes') : null) }
    : null) } });
  assert.equal(t.fieldEl('hermes').value, '', 'unrelated model resets');
  t.els['roles-view-table'].clicks[0]();
  const table = t.els['roles-table-wrap'].innerHTML;
  assert.doesNotMatch(table, />custom-x</, 'stale saved model not shown after reset');
  assert.ok(table.includes('>\u2014<'), 'reset model renders as \u2014');
});

test('apply returning non-ok clears the testing state (round 3 S1)', async () => {
  const t = await boot(PAYLOAD, { fetch: async (url, opts = {}) => {
    const ok = (body) => ({ ok: true, status: 200, json: async () => body });
    if (url === '/api/roles') return ok(PAYLOAD);
    if (url === '/api/roles/apply') return ok({ ok: false, error: 'denied' });
    if (url === '/api/roles/save') return ok({ ok: true });
    if (url === '/api/roles/test') return ok({ ok: true, modelFound: true, latencyMs: 7, count: 2 });
    if (url === '/api/roles/backups') return ok({ backups: [] });
    if (url === '/api/roles/restore') return ok({ ok: true });
    throw new Error('unexpected fetch ' + url);
  } });
  await t.fire('DOMContentLoaded');
  await flush();
  t.els['tab-settings'].hidden = false;
  t.els['roles-view-table'].clicks[0]();
  const btn = { dataset: { act: 'apply' }, closest: (sel) => (sel === '[data-role]' ? t.cardEl('orchestrator') : null) };
  await t.fire('click', { target: { closest: (sel) => (sel === '[data-act]' ? btn : null) } });
  await flush();
  const table = t.els['roles-table-wrap'].innerHTML;
  assert.doesNotMatch(table, /is-testing/, 'no stuck spinner after non-ok apply');
  assert.ok(table.includes('denied'), 'apply error recorded in table status');
});

test('apply throwing clears the testing state (round 3 S1)', async () => {
  const t = await boot(PAYLOAD, { fetch: async (url) => {
    const ok = (body) => ({ ok: true, status: 200, json: async () => body });
    if (url === '/api/roles') return ok(PAYLOAD);
    if (url === '/api/roles/apply') throw new Error('apply blew up');
    throw new Error('unexpected fetch ' + url);
  } });
  await t.fire('DOMContentLoaded');
  await flush();
  t.els['tab-settings'].hidden = false;
  t.els['roles-view-table'].clicks[0]();
  const btn = { dataset: { act: 'apply' }, closest: (sel) => (sel === '[data-role]' ? t.cardEl('reviewer') : null) };
  await t.fire('click', { target: { closest: (sel) => (sel === '[data-act]' ? btn : null) } });
  await flush();
  const table = t.els['roles-table-wrap'].innerHTML;
  assert.doesNotMatch(table, /is-testing/, 'no stuck spinner after apply throw');
  assert.ok(table.includes('apply blew up'), 'thrown error recorded in table status');
});

test('restore failure shows the error and re-enables the button (round 3 S2)', async () => {
  const t = await boot(PAYLOAD, { fetch: async (url) => {
    const ok = (body) => ({ ok: true, status: 200, json: async () => body });
    if (url === '/api/roles') return ok(PAYLOAD);
    if (url === '/api/roles/backups') return ok({ backups: ['b1'] });
    if (url === '/api/roles/restore') throw new Error('disk gone');
    throw new Error('unexpected fetch ' + url);
  } });
  await t.fire('DOMContentLoaded');
  await flush();
  await t.els['roles-restore'].clicks[0]();
  await flush();
  assert.ok(t.els['roles-gate'].innerHTML.includes('disk gone'), 'restore error shown in gate');
  assert.equal(t.els['roles-gate'].hidden, false, 'gate visible on restore failure');
  assert.equal(t.els['roles-restore'].disabled, false, 'restore re-enabled after failure');
});

test('table uses the five short design names (round 3 N1)', async () => {
  const t = await boot(PAYLOAD);
  await t.fire('DOMContentLoaded');
  await flush();
  t.els['roles-view-table'].clicks[0]();
  const table = t.els['roles-table-wrap'].innerHTML;
  for (const n of ['Orchestrator', 'Hermes', 'JEV', 'MS Decision', 'Reviewer']) {
    assert.ok(table.includes(`<b>${n}</b>`), `${n} row present`);
  }
  assert.doesNotMatch(table, /Assistant \u00b7 Hermes/, 'no long card label in table');
  assert.doesNotMatch(table, /Microsoft Decision/, 'no long card label in table');
});

test('table Test button aria-label carries the test result (round 3 N1)', async () => {
  const t = await boot(PAYLOAD, { fetch: async (url, opts = {}) => {
    const ok = (body) => ({ ok: true, status: 200, json: async () => body });
    if (url === '/api/roles') return ok(PAYLOAD);
    if (url === '/api/roles/test') {
      const b = JSON.parse(opts.body || '{}');
      if (b.roleId === 'hermes') return ok({ ok: false, error: 'bad creds' });
      return ok({ ok: true, modelFound: true, latencyMs: 7, count: 2 });
    }
    if (url === '/api/roles/save') return ok({ ok: true });
    if (url === '/api/roles/apply') return ok({ ok: true, before: 'old' });
    if (url === '/api/roles/backups') return ok({ backups: [] });
    if (url === '/api/roles/restore') return ok({ ok: true });
    throw new Error('unexpected fetch ' + url);
  } });
  await t.fire('DOMContentLoaded');
  await flush();
  t.els['tab-settings'].hidden = false;
  const btn = { dataset: { act: 'test' }, closest: (sel) => (sel === '[data-role]' ? t.cardEl('hermes') : null) };
  await t.fire('click', { target: { closest: (sel) => (sel === '[data-act]' ? btn : null) } });
  await flush();
  t.els['roles-view-table'].clicks[0]();
  const table = t.els['roles-table-wrap'].innerHTML;
  assert.ok(table.includes('aria-label="Test Hermes \u2014 bad creds"'), 'failed result in Test aria-label');
});

test('pressed view toggle stays visible in the light theme (round 3 S3)', async () => {
  const m = SRC.match(/\.roles-view button\[aria-pressed="true"\]\{([^}]*)\}/);
  assert.ok(m, 'pressed rule present');
  assert.ok(m[1].includes('box-shadow') || m[1].includes('border'), 'pressed state has more than a flat background');
  assert.ok(m[1].includes('--selection') || m[1].includes('--border'), 'pressed ring uses a design token');
});

test('fallback round-trip keeps each entry provider (R1a bridge until the picker lands)', async () => {
  const payload = { ...PAYLOAD, roles: { ...PAYLOAD.roles,
    hermes: { provider: 'p2', model: 'custom-x', fallback: [{ provider: 'p1', model: 'm1' }, { provider: 'p2', model: 'z:batch' }] } } };
  const t = await boot(payload);
  await t.fire('DOMContentLoaded');
  await flush();
  assert.equal(t.readField('hermes', 'fallback').value, 'p1:m1, p2:z:batch', 'shown as provider:model');
  // Unknown prefix stays a plain model id (model ids may contain ':').
  t.setInputValue('hermes', 'fallback', 'p1:m1, vendor:model:batch, m2');
  await t.els['roles-save'].clicks[0]();
  await flush();
  const body = JSON.parse(t.calls.find((c) => c.url === '/api/roles/save').body);
  assert.deepEqual(body.roles.hermes.fallback, [{ provider: 'p1', model: 'm1' }, 'vendor:model:batch', 'm2']);
});
