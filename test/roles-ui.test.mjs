import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { DEFAULT_ROLES, MAX_FALLBACK } from '../src/role-config.mjs';
import { roleCapabilities } from '../src/role-capabilities.mjs';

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
  const buttons = new Map();
  const focusCalls = [];
  const consoleCalls = [];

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

  function findBalancedDiv(html, openIdx) {
    const tagRe = /<\/?div\b/g;
    tagRe.lastIndex = openIdx;
    let depth = 0;
    let m;
    while ((m = tagRe.exec(html))) {
      if (m[0] === '<div') depth++;
      else {
        depth--;
        if (depth === 0) return { start: openIdx, end: m.index + '</div>'.length };
      }
    }
    return null;
  }

  function containerEl(roleId, attrName) {
    const find = () => {
      const { html, start, chunk } = cardChunk(roleId);
      const m = chunk.match(new RegExp(`<div\\b[^>]*${attrName}[^>]*>`));
      if (!m) return null;
      const absOpen = start + m.index;
      const span = findBalancedDiv(html, absOpen);
      assert.ok(span, `balanced ${attrName} container`);
      return { html, openStart: absOpen, openTag: m[0], openEnd: absOpen + m[0].length, closeStart: span.end - '</div>'.length };
    };
    return {
      roleId,
      get hidden() {
        const f = find();
        return f ? /\bhidden\b/.test(f.openTag) : true;
      },
      set hidden(v) {
        const f = find();
        assert.ok(f, `${attrName} container present for ${roleId}`);
        const cleaned = f.openTag.replace(/\s+hidden(?=[ >])/, '');
        const nextTag = v ? cleaned.replace(/>$/, ' hidden>') : cleaned;
        els['roles-panels'].innerHTML = f.html.slice(0, f.openStart) + nextTag + f.html.slice(f.openEnd);
      },
      get innerHTML() {
        const f = find();
        return f ? f.html.slice(f.openEnd, f.closeStart) : '';
      },
      set innerHTML(next) {
        const f = find();
        assert.ok(f, `${attrName} container present for ${roleId}`);
        els['roles-panels'].innerHTML = f.html.slice(0, f.openEnd) + next + f.html.slice(f.closeStart);
      },
      querySelector(sel) {
        if (/data-apply-override-reason/.test(String(sel))) {
          return { value: '', focus() { focusCalls.push(roleId); } };
        }
        if (/data-stale-host/.test(String(sel))) {
          const hostRe = /<span\b[^>]*data-stale-host[^>]*>((?:<span\b[^>]*>stale<\/span>)?)<\/span>/;
          return {
            get innerHTML() {
              const f = find();
              if (!f) return '';
              const m = f.html.slice(f.openEnd, f.closeStart).match(hostRe);
              return m ? m[1] : '';
            },
            set innerHTML(next) {
              const f = find();
              assert.ok(f, `stale host container present for ${roleId}`);
              const inner = f.html.slice(f.openEnd, f.closeStart);
              const m = inner.match(hostRe);
              assert.ok(m, `stale host present for ${roleId}`);
              const tagEnd = m[0].indexOf('>') + 1;
              const absStart = f.openEnd + m.index + tagEnd;
              const absEnd = f.openEnd + m.index + m[0].length - '</span>'.length;
              els['roles-panels'].innerHTML = f.html.slice(0, absStart) + next + f.html.slice(absEnd);
            },
          };
        }
        return null;
      },
    };
  }

  function parseSelectValue(selectHtml) {
    const opts = [...selectHtml.matchAll(/<option\b[^>]*>([^<]*)<\/option>/g)];
    const sel = opts.find((o) => /\bselected\b/.test(o[0])) || opts[0];
    return sel ? (attr(sel[0], 'value') ?? '') : '';
  }

  function readFallbackRows(roleId) {
    const { chunk } = cardChunk(roleId);
    const rows = [];
    const re = /<div\b[^>]*data-fb-row="\d+"[^>]*>/g;
    let m;
    while ((m = re.exec(chunk))) {
      const span = findBalancedDiv(chunk, m.index);
      if (!span) continue;
      const rowHtml = chunk.slice(span.start, span.end);
      const pm = rowHtml.match(/<select\b[^>]*data-fb-provider="\d+"[^>]*>[\s\S]*?<\/select>/);
      const mm = rowHtml.match(/<select\b[^>]*data-fb-model="\d+"[^>]*>[\s\S]*?<\/select>/);
      rows.push({
        provider: pm ? parseSelectValue(pm[0]) : '',
        model: mm ? parseSelectValue(mm[0]) : '',
      });
    }
    return rows;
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
        querySelectorAll(sel) {
          if (String(sel) === '[data-fb-row]') {
            return readFallbackRows(roleId).map((r) => ({
              querySelector(sub) {
                if (String(sub) === '[data-fb-provider]') return { value: r.provider };
                if (String(sub) === '[data-fb-model]') return { value: r.model };
                return null;
              },
            }));
          }
          return [];
        },
        querySelector(sel) {
          const flat = String(sel).replace(/"/g, '');
          const m = flat.match(/\[data-f=([^\]]+)\]/);
          if (m) return hasField(roleId, m[1]) ? fieldEl(roleId, m[1]) : null;
          if (/\[data-model-field\]/.test(flat)) {
            const { chunk } = cardChunk(roleId);
            return /<div data-model-field>/.test(chunk) ? containerEl(roleId, 'data-model-field') : null;
          }
          if (/\[data-reasoning-field\]/.test(flat)) {
            const { chunk } = cardChunk(roleId);
            return /data-reasoning-field/.test(chunk) ? containerEl(roleId, 'data-reasoning-field') : null;
          }
          if (/\[data-fallback-field\]/.test(flat)) {
            const { chunk } = cardChunk(roleId);
            return /data-fallback-field/.test(chunk) ? containerEl(roleId, 'data-fallback-field') : null;
          }
          if (/\[data-fallback-fixed\]/.test(flat)) {
            const { chunk } = cardChunk(roleId);
            return /data-fallback-fixed/.test(chunk) ? {} : null;
          }
          if (/\[data-apply-override\]/.test(flat)) {
            const { chunk } = cardChunk(roleId);
            return /data-apply-override/.test(chunk) ? containerEl(roleId, 'data-apply-override') : null;
          }
          if (/\[data-act=apply\]/.test(flat)) {
            if (!buttons.has(`${roleId}:apply`)) buttons.set(`${roleId}:apply`, { disabled: false });
            return buttons.get(`${roleId}:apply`);
          }
          if (/\[data-apply-override-submit\]/.test(flat)) {
            const { chunk } = cardChunk(roleId);
            if (!/data-apply-override-submit/.test(chunk)) return null;
            if (!buttons.has(`${roleId}:overrideSubmit`)) buttons.set(`${roleId}:overrideSubmit`, { disabled: false });
            return buttons.get(`${roleId}:overrideSubmit`);
          }
          if (/\[data-status\]/.test(flat)) {
            if (!statuses.has(roleId)) {
              const st = { textContent: '', className: '', innerHTML: '', attrs: {},
                setAttribute(k, v) { st.attrs[k] = v; } };
              statuses.set(roleId, st);
            }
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

  function setSelected(roleId, field, value) {
    const { html, start, chunk } = cardChunk(roleId);
    const m = chunk.match(new RegExp(`<select\\b[^>]*data-f="${field}"[^>]*>`));
    assert.ok(m, `${field} select rendered for ${roleId}`);
    const selStart = m.index;
    const selEnd = chunk.indexOf('</select>', selStart);
    let sel = chunk.slice(selStart, selEnd).replace(/ selected(?=[ >])/g, '');
    const needle = `value="${value}"`;
    const oi = sel.indexOf(needle);
    assert.ok(oi !== -1, `option ${value} present in ${field} for ${roleId}`);
    sel = sel.slice(0, oi + needle.length) + ' selected' + sel.slice(oi + needle.length);
    els['roles-panels'].innerHTML = html.slice(0, start + selStart) + sel + html.slice(start + selEnd);
  }

  function setSelectedModel(roleId, modelId) {
    setSelected(roleId, 'model', modelId);
  }

  function setFallbackSelect(roleId, index, kind, value) {
    const { html, start, chunk } = cardChunk(roleId);
    const attrName = `data-fb-${kind}="${index}"`;
    const m = chunk.match(new RegExp(`<select\\b[^>]*${attrName}[^>]*>`));
    assert.ok(m, `fallback ${kind} select ${index} rendered for ${roleId}`);
    const selStart = m.index;
    const selEnd = chunk.indexOf('</select>', selStart);
    let sel = chunk.slice(selStart, selEnd).replace(/ selected(?=[ >])/g, '');
    const needle = `value="${value}"`;
    const oi = sel.indexOf(needle);
    assert.ok(oi !== -1, `option ${value} present in fallback ${kind} ${index} for ${roleId}`);
    sel = sel.slice(0, oi + needle.length) + ' selected' + sel.slice(oi + needle.length);
    els['roles-panels'].innerHTML = html.slice(0, start + selStart) + sel + html.slice(start + selEnd);
  }

  // Row stub for a fallback row: querySelector('[data-stale-host]') edits only
  // that row's host span; querySelector('[data-fb-provider]') reads the live
  // provider select so the handler refreshes the right chip.
  function fbRowEl(roleId, index) {
    const rowHtml = () => {
      const { chunk } = cardChunk(roleId);
      const re = new RegExp(`<div\\b[^>]*data-fb-row="${index}"[^>]*>`);
      const m = chunk.match(re);
      assert.ok(m, `fallback row ${index} rendered for ${roleId}`);
      const span = findBalancedDiv(chunk, m.index);
      assert.ok(span, `balanced fallback row ${index}`);
      return chunk.slice(span.start, span.end);
    };
    return {
      querySelector(sel) {
        const s = String(sel);
        if (/data-stale-host/.test(s)) {
          const hostRe = /<span\b[^>]*data-stale-host[^>]*>((?:<span\b[^>]*>stale<\/span>)?)<\/span>/;
          return {
            get innerHTML() {
              const m = rowHtml().match(hostRe);
              return m ? m[1] : '';
            },
            set innerHTML(next) {
              const { html, start, chunk } = cardChunk(roleId);
              const re = new RegExp(`<div\\b[^>]*data-fb-row="${index}"[^>]*>`);
              const m = chunk.match(re);
              assert.ok(m, `fallback row ${index} rendered for ${roleId}`);
              const span = findBalancedDiv(chunk, m.index);
              const absRowStart = start + span.start;
              const rel = chunk.slice(span.start, span.end);
              const hm = rel.match(hostRe);
              assert.ok(hm, `stale host present in row ${index} for ${roleId}`);
              const tagEnd = hm[0].indexOf('>') + 1;
              const absStart = absRowStart + hm.index + tagEnd;
              const absEnd = absRowStart + hm.index + hm[0].length - '</span>'.length;
              els['roles-panels'].innerHTML = html.slice(0, absStart) + next + html.slice(absEnd);
            },
          };
        }
        if (/data-fb-provider/.test(s)) {
          const rows = readFallbackRows(roleId);
          return { value: rows[index] ? rows[index].provider : '' };
        }
        return null;
      },
    };
  }

  const mk = (id, text = '') => {
    const e = { id, innerHTML: '', textContent: text, hidden: true, attrs: {}, clicks: [],
      setAttribute(k, v) { e.attrs[k] = v; e[k] = v; },
      addEventListener(ev, fn) { if (ev === 'click') e.clicks.push(fn); } };
    els[id] = e;
    return e;
  };
  mk('roles-gate'); mk('roles-overview'); mk('roles-panels'); mk('roles-providers');
  const gateSiblings = [];
  els['roles-gate'].after = (node) => {
    if (node && node.id) els[node.id] = node;
    gateSiblings.push(node);
  };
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
        if (!statuses.has(two[1])) {
          const st = { textContent: '', className: '', innerHTML: '', attrs: {},
            setAttribute(k, v) { st.attrs[k] = v; } };
          statuses.set(two[1], st);
        }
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
    if (url.startsWith('/api/roles/capabilities?')) {
      const q = new URL(url, 'http://localhost').searchParams;
      const roleId = q.get('role') || '';
      return ok({ ok: true, roleId, maxFallback: MAX_FALLBACK,
        ...roleCapabilities(roleId, { provider: q.get('provider') || '', model: q.get('model') || '' }) });
    }
    if (url === '/api/roles/save') return ok({ ok: true });
    if (url === '/api/roles/test') return ok({ ok: true, modelFound: true, latencyMs: 7, count: 2 });
    if (url === '/api/roles/apply') return ok({ ok: true, before: 'old' });
    if (url === '/api/roles/backups') return ok({ backups });
    if (url === '/api/roles/restore') return ok({ ok: true });
    throw new Error('unexpected fetch ' + url);
  };
  const fakeConsole = {
    log: (...a) => consoleCalls.push(['log', ...a]),
    info: (...a) => consoleCalls.push(['info', ...a]),
    warn: (...a) => consoleCalls.push(['warn', ...a]),
    error: (...a) => consoleCalls.push(['error', ...a]),
  };
  const sandbox = { document, fetch, setTimeout: () => 0, clearTimeout: () => {}, console: fakeConsole };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(SRC, sandbox, { filename: 'roles.js' });
  return { els, calls, docListeners, document, panels, cardChunk, cardEl, fieldEl, readField, readFallbackRows, hosts, focusCalls, gateSiblings, consoleCalls, buttonState: (id, kind) => buttons.get(`${id}:${kind}`), setInputValue, setSelected, setSelectedModel, setFallbackSelect, fbRowEl, statusOf: (id) => statuses.get(id), fire: async (ev, arg = {}) => { for (const h of (docListeners[ev] || [])) await h(arg); } };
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
  assert.doesNotMatch(html, />(?:JEV Decision|MS Decision)</, 'no separate Jev-titled decision cards');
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
  t.setInputValue('jev-decision', 'timeout', '5000');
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
  t.setInputValue('orchestrator', 'timeout', '5000');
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
  t.setInputValue('orchestrator', 'timeout', '5000');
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
  const payload = {
    ...PAYLOAD,
    reviewerPolicies: ['strict'],
    providers: [{ id: 'anthropic', kind: 'anthropic', label: 'Anthropic', models: ['sonnet', 'opus'] }, ...PAYLOAD.providers],
    roles: { ...PAYLOAD.roles, orchestrator: { provider: 'anthropic', model: 'sonnet', fallback: [{ provider: 'p1', model: 'm1' }] } },
  };
  const t = await boot(payload);
  await t.fire('DOMContentLoaded');
  await flush();
  const html = t.panels();
  for (const f of ['reasoning', 'temperature', 'maxTokens', 'timeout', 'retries']) {
    assert.ok(html.includes(`for="adv-${f}-orchestrator"`), `label for adv-${f}`);
    assert.ok(html.includes(`id="adv-${f}-orchestrator"`), `id on adv-${f}`);
  }
  assert.ok(html.includes('id="lbl-fallback-orchestrator"'), 'fallback group label present');
  assert.ok(html.includes('aria-labelledby="lbl-fallback-orchestrator"'), 'fallback group labelled');
  assert.ok(html.includes('aria-label="Fallback 1 provider"'), 'fallback provider select labelled');
  assert.ok(html.includes('aria-label="Fallback 1 model"'), 'fallback model select labelled');
  assert.ok(html.includes('aria-label="Move fallback 1 up"'), 'fallback move up button labelled');
  assert.ok(html.includes('aria-label="Move fallback 1 down"'), 'fallback move down button labelled');
  assert.ok(html.includes('aria-label="Remove fallback 1"'), 'fallback remove button labelled');
  assert.ok(html.includes('aria-label="Add fallback model"'), 'add fallback button labelled');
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

test('fallback round-trip keeps each entry provider', async () => {
  const payload = { ...PAYLOAD, roles: { ...PAYLOAD.roles,
    hermes: { provider: 'p2', model: 'custom-x', fallback: [{ provider: 'p1', model: 'm1' }, { provider: 'p2', model: 'z:batch' }] } } };
  const t = await boot(payload);
  await t.fire('DOMContentLoaded');
  await flush();
  t.els['tab-settings'].hidden = false;
  assert.deepEqual(t.readFallbackRows('hermes'), [
    { provider: 'p1', model: 'm1' },
    { provider: 'p2', model: 'z:batch' },
  ], 'saved fallback rows rendered with their providers');
  assert.doesNotMatch(t.panels(), /data-f="fallback"/, 'no free-text fallback input');

  // Add a 3rd fallback row, change its provider and model, then reorder and remove.
  const clickBtn = (roleId, key, val) => {
    const btn = { dataset: { [key]: val }, closest: (sel) => (sel === '[data-role]' ? t.cardEl(roleId) : null) };
    const attrName = key === 'fbAdd' ? '[data-fb-add]' : key === 'fbUp' ? '[data-fb-up]' : key === 'fbDown' ? '[data-fb-down]' : '[data-fb-remove]';
    return t.fire('click', { target: { closest: (sel) => (sel === attrName ? btn : null) } });
  };
  await clickBtn('hermes', 'fbAdd', '');
  assert.equal(t.readFallbackRows('hermes').length, 3, '3rd row added');
  assert.doesNotMatch(t.cardChunk('hermes').chunk, /data-fb-add/, 'Add fallback hidden at max 3 rows');

  // Change row 2 (index 2) provider to p1 and pick m2.
  const fbProv = { value: 'p1', dataset: { fbProvider: '2' }, closest: (sel) => (sel === '[data-role]' ? t.cardEl('hermes') : null) };
  await t.fire('change', { target: { closest: (sel) => (sel === '[data-fb-provider]' ? fbProv : null) } });
  t.setFallbackSelect('hermes', 2, 'model', 'm2');
  const fbModel = { value: 'm2', dataset: { fbModel: '2' }, closest: (sel) => (sel === '[data-role]' ? t.cardEl('hermes') : null) };
  await t.fire('change', { target: { closest: (sel) => (sel === '[data-fb-model]' ? fbModel : null) } });

  // Move row 2 up to index 1, then remove index 0.
  await clickBtn('hermes', 'fbUp', '2');
  assert.deepEqual(t.readFallbackRows('hermes'), [
    { provider: 'p1', model: 'm1' },
    { provider: 'p1', model: 'm2' },
    { provider: 'p2', model: 'z:batch' },
  ], 'move up reorders rows');
  await clickBtn('hermes', 'fbDown', '0');
  assert.deepEqual(t.readFallbackRows('hermes'), [
    { provider: 'p1', model: 'm2' },
    { provider: 'p1', model: 'm1' },
    { provider: 'p2', model: 'z:batch' },
  ], 'move down reorders rows');
  await clickBtn('hermes', 'fbRemove', '1');
  assert.deepEqual(t.readFallbackRows('hermes'), [
    { provider: 'p1', model: 'm2' },
    { provider: 'p2', model: 'z:batch' },
  ], 'remove deletes row');
  assert.ok(t.cardChunk('hermes').chunk.includes('data-fb-add'), 'Add fallback returns below max');

  await t.els['roles-save'].clicks[0]();
  await flush();
  const body = JSON.parse(t.calls.find((c) => c.url === '/api/roles/save').body);
  assert.deepEqual(body.roles.hermes.fallback, [
    { provider: 'p1', model: 'm2' },
    { provider: 'p2', model: 'z:batch' },
  ]);
});

test('effort select uses server capabilities, preserves valid saved value, and shows reason when null', async () => {
  const payload = {
    ...PAYLOAD,
    providers: [
      { id: 'anthropic', kind: 'anthropic', label: 'Anthropic', models: ['sonnet', 'opus'] },
      { id: 'deepseek', kind: 'deepseek', label: 'DeepSeek', models: ['deepseek-chat', 'deepseek-v4'] },
      ...PAYLOAD.providers,
    ],
    roles: {
      orchestrator: { provider: 'anthropic', model: 'sonnet', reasoningEffort: 'high' },
      hermes: { provider: 'deepseek', model: 'deepseek-chat', reasoningEffort: 'high' },
      reviewer: { provider: 'p1', model: 'm1', reasoningEffort: 'bogus' },
    },
  };
  const t = await boot(payload);
  await t.fire('DOMContentLoaded');
  await flush();
  assert.doesNotMatch(t.panels(), /<input\b[^>]*data-f="reasoning"/, 'no free-text reasoning input');

  // Orchestrator on anthropic gets effort select with (not set) + server values and saved 'high' selected.
  const orchReason = t.readField('orchestrator', 'reasoning');
  assert.equal(orchReason.tag, 'select');
  assert.deepEqual(orchReason.options, ['', 'low', 'medium', 'high', 'xhigh']);
  assert.equal(orchReason.value, 'high', 'saved value selected when in list');
  assert.ok(t.cardChunk('orchestrator').chunk.includes('>(not set)</option>'), 'first option labelled (not set)');

  // Hermes on deepseek-chat has effort: null -> no select, plain text effortReason shown.
  const hermesChunk = t.cardChunk('hermes').chunk;
  assert.doesNotMatch(hermesChunk, /<select\b[^>]*data-f="reasoning"/, 'no select when effort is null');
  assert.ok(hermesChunk.includes('Hermes ignores effort for deepseek-chat'), 'effortReason rendered as plain text');

  // Initial load with capabilities does not falsely mark cards dirty.
  assert.equal(t.els['roles-save'].disabled, true, 'clean after initial capability load');

  // Changing orchestrator effort marks dirty and emits reasoningEffort on save.
  t.setSelected('orchestrator', 'reasoning', 'xhigh');
  const reasonEl = { value: 'xhigh', closest: (sel) => (sel === '[data-role]' ? t.cardEl('orchestrator') : null) };
  await t.fire('change', { target: { closest: (sel) => (sel === '[data-f="reasoning"]' ? reasonEl : null) } });
  assert.equal(t.cardEl('orchestrator').classList.contains('is-dirty'), true, 'effort change marks card dirty');

  // Selecting (not set) omits reasoningEffort from cfg/save.
  t.setSelected('orchestrator', 'reasoning', '');
  const clearEl = { value: '', closest: (sel) => (sel === '[data-role]' ? t.cardEl('orchestrator') : null) };
  await t.fire('change', { target: { closest: (sel) => (sel === '[data-f="reasoning"]' ? clearEl : null) } });
  await t.els['roles-save'].clicks[0]();
  await flush();
  const body = JSON.parse(t.calls.find((c) => c.url === '/api/roles/save').body);
  assert.equal('reasoningEffort' in body.roles.orchestrator, false, '(not set) omits reasoningEffort');
  assert.equal('reasoningEffort' in body.roles.hermes, false, 'null-effort role omits reasoningEffort');
});

test('changing provider or model refetches capabilities for that card only', async () => {
  const payload = {
    ...PAYLOAD,
    providers: [
      { id: 'anthropic', kind: 'anthropic', label: 'Anthropic', models: ['sonnet', 'opus'] },
      { id: 'deepseek', kind: 'deepseek', label: 'DeepSeek', models: ['deepseek-chat', 'deepseek-v4'] },
      ...PAYLOAD.providers,
    ],
    roles: {
      orchestrator: { provider: 'anthropic', model: 'sonnet', reasoningEffort: 'medium' },
      hermes: { provider: 'deepseek', model: 'deepseek-chat' },
    },
  };
  const t = await boot(payload);
  await t.fire('DOMContentLoaded');
  await flush();
  const initialCapCalls = t.calls.filter((c) => c.url.startsWith('/api/roles/capabilities')).length;
  assert.equal(initialCapCalls, 5, 'fetches capabilities once per card on first render');

  t.calls.length = 0;
  // Change hermes model from deepseek-chat to deepseek-v4 -> refetches only hermes.
  t.setSelected('hermes', 'model', 'deepseek-v4');
  const modelEv = { value: 'deepseek-v4', closest: (sel) => (sel === '[data-role]' ? t.cardEl('hermes') : null) };
  await t.fire('change', { target: { closest: (sel) => (sel === '[data-f="model"]' ? modelEv : null) } });
  await flush();

  const capCalls = t.calls.filter((c) => c.url.startsWith('/api/roles/capabilities'));
  assert.equal(capCalls.length, 1, 'refetches only one card');
  assert.ok(capCalls[0].url.includes('role=hermes'), 'refetched for hermes');
  assert.ok(capCalls[0].url.includes('model=deepseek-v4'), 'includes updated model');
  assert.equal(t.readField('hermes', 'reasoning').tag, 'select', 'hermes effort select appears for deepseek-v4');
  assert.deepEqual(t.readField('hermes', 'reasoning').options, ['', 'none', 'low', 'medium', 'high', 'max']);

  // Change orchestrator provider from anthropic to p1 -> refetches only orchestrator, effort becomes null reason.
  t.calls.length = 0;
  const provEv = { value: 'p1', closest: (sel) => (sel === '[data-role]' ? t.cardEl('orchestrator') : null) };
  await t.fire('change', { target: { closest: (sel) => (sel === '[data-f="provider"]' ? provEv : null) } });
  await flush();

  const provCapCalls = t.calls.filter((c) => c.url.startsWith('/api/roles/capabilities'));
  assert.equal(provCapCalls.length, 1, 'provider change refetches only one card');
  assert.ok(provCapCalls[0].url.includes('role=orchestrator') && provCapCalls[0].url.includes('provider=p1'));
  const orchChunk = t.cardChunk('orchestrator').chunk;
  assert.doesNotMatch(orchChunk, /<select\b[^>]*data-f="reasoning"/, 'select removed when new provider has effort: null');
  assert.ok(orchChunk.includes('Claude Code runs Anthropic models only'), 'effortReason shown after provider switch');
});

test('JEV fixed fallback renders read-only text and omits fallback on save', async () => {
  const payload = {
    ...PAYLOAD,
    roles: {
      ...PAYLOAD.roles,
      'jev-decision': { provider: 'p1', model: 'm1', fallback: [{ provider: 'p1', model: 'm2' }] },
    },
  };
  const t = await boot(payload);
  await t.fire('DOMContentLoaded');
  await flush();
  const jevChunk = t.cardChunk('jev-decision').chunk;
  assert.ok(jevChunk.includes('Falls back to MS Decision'), 'JEV shows fixed fallback message');
  assert.doesNotMatch(jevChunk, /data-fb-row|data-fb-add/, 'JEV renders no fallback picker');

  // Trigger a save via another role edit and verify JEV emits no fallback.
  t.setSelected('orchestrator', 'model', 'm1');
  await t.els['roles-save'].clicks[0]();
  await flush();
  const body = JSON.parse(t.calls.find((c) => c.url === '/api/roles/save').body);
  assert.equal('fallback' in body.roles['jev-decision'], false, 'cfg() emits no fallback for fixed role');
});

test('fallback picker omits rows with no model and marks card dirty when edited', async () => {
  const t = await boot(PAYLOAD);
  await t.fire('DOMContentLoaded');
  await flush();
  t.els['tab-settings'].hidden = false;

  // Add a fallback row (model starts empty "") and a 2nd row with model m1.
  const clickAdd = () => {
    const btn = { dataset: { fbAdd: '' }, closest: (sel) => (sel === '[data-role]' ? t.cardEl('orchestrator') : null) };
    return t.fire('click', { target: { closest: (sel) => (sel === '[data-fb-add]' ? btn : null) } });
  };
  await clickAdd();
  await clickAdd();
  t.setFallbackSelect('orchestrator', 1, 'model', 'm1');
  const fbModel = { value: 'm1', dataset: { fbModel: '1' }, closest: (sel) => (sel === '[data-role]' ? t.cardEl('orchestrator') : null) };
  await t.fire('change', { target: { closest: (sel) => (sel === '[data-fb-model]' ? fbModel : null) } });

  assert.equal(t.cardEl('orchestrator').classList.contains('is-dirty'), true, 'editing fallback marks card dirty');
  await t.els['roles-save'].clicks[0]();
  await flush();
  const body = JSON.parse(t.calls.find((c) => c.url === '/api/roles/save').body);
  assert.deepEqual(body.roles.orchestrator.fallback, [{ provider: 'p1', model: 'm1' }], 'empty-model row omitted on save');
});

test('capabilities fetch never resolves; Save posts stored fallback list and effort unchanged (R6)', async () => {
  const storedFallback = [{ provider: 'p1', model: 'm1' }, { provider: 'p2', model: 'z:batch' }];
  const payload = {
    ...PAYLOAD,
    providers: [
      { id: 'anthropic', kind: 'anthropic', label: 'Anthropic', models: ['sonnet', 'opus'] },
      ...PAYLOAD.providers,
    ],
    roles: {
      ...PAYLOAD.roles,
      orchestrator: { provider: 'anthropic', model: 'sonnet', reasoningEffort: 'high', fallback: storedFallback },
      hermes: { provider: 'p2', model: 'custom-x', reasoningEffort: 'medium', fallback: ['m2'] },
    },
  };
  const t = await boot(payload, {
    fetch: async (url) => {
      const ok = (body) => ({ ok: true, status: 200, json: async () => body });
      if (url === '/api/roles') return ok(payload);
      if (url.startsWith('/api/roles/capabilities?')) return new Promise(() => {});
      if (url === '/api/roles/save') return ok({ ok: true });
      throw new Error('unexpected fetch ' + url);
    },
  });
  await t.fire('DOMContentLoaded');
  await flush();
  const orchChunk = t.cardChunk('orchestrator').chunk;
  assert.ok(orchChunk.includes('Checking capabilities\u2026'), 'card still waiting on capabilities');
  assert.doesNotMatch(orchChunk, /<select\b[^>]*data-f="reasoning"/, 'no effort select before capabilities load');
  assert.doesNotMatch(orchChunk, /data-fb-row/, 'no fallback rows before capabilities load');

  // Even after editing another field and saving while capabilities hang, stored effort and fallback stay intact.
  t.setInputValue('orchestrator', 'timeout', '15000');
  await t.els['roles-save'].clicks[0]();
  await flush();
  const body = JSON.parse(t.calls.find((c) => c.url === '/api/roles/save').body);
  assert.equal(body.roles.orchestrator.reasoningEffort, 'high', 'stored reasoningEffort preserved before capabilities load');
  assert.deepEqual(body.roles.orchestrator.fallback, storedFallback, 'stored fallback preserved unchanged before capabilities load');
  assert.equal(body.roles.hermes.reasoningEffort, 'medium', 'hermes reasoningEffort preserved');
  assert.deepEqual(body.roles.hermes.fallback, ['m2'], 'legacy string fallback entry preserved as stored');
});

test('capabilities loaded with effort null; Save posts no reasoningEffort (R6)', async () => {
  const payload = {
    ...PAYLOAD,
    roles: {
      ...PAYLOAD.roles,
      orchestrator: { provider: 'p1', model: 'm2', reasoningEffort: 'high' },
    },
  };
  const t = await boot(payload);
  await t.fire('DOMContentLoaded');
  await flush();
  const orchChunk = t.cardChunk('orchestrator').chunk;
  assert.doesNotMatch(orchChunk, /<select\b[^>]*data-f="reasoning"/, 'no effort select when effort is null');
  assert.ok(orchChunk.includes('Claude Code runs Anthropic models only'), 'effortReason shown');

  await t.els['roles-save'].clicks[0]();
  await flush();
  const body = JSON.parse(t.calls.find((c) => c.url === '/api/roles/save').body);
  assert.equal('reasoningEffort' in body.roles.orchestrator, false, 'null effort omits stored reasoningEffort on save');
});

test('picker rendered and all rows removed; Save posts no fallback (R6)', async () => {
  const payload = {
    ...PAYLOAD,
    roles: {
      ...PAYLOAD.roles,
      orchestrator: { provider: 'p1', model: 'm2', fallback: [{ provider: 'p1', model: 'm1' }, { provider: 'p2', model: 'z:batch' }] },
    },
  };
  const t = await boot(payload);
  await t.fire('DOMContentLoaded');
  await flush();
  t.els['tab-settings'].hidden = false;
  assert.equal(t.readFallbackRows('orchestrator').length, 2, 'saved fallback rows rendered');

  const removeRow = (idx) => {
    const btn = { dataset: { fbRemove: String(idx) }, closest: (sel) => (sel === '[data-role]' ? t.cardEl('orchestrator') : null) };
    return t.fire('click', { target: { closest: (sel) => (sel === '[data-fb-remove]' ? btn : null) } });
  };
  await removeRow(0);
  await removeRow(0);
  assert.deepEqual(t.readFallbackRows('orchestrator'), [], 'all fallback rows removed');
  assert.equal(t.cardEl('orchestrator').classList.contains('is-dirty'), true, 'removing all fallback rows marks card dirty');

  await t.els['roles-save'].clicks[0]();
  await flush();
  const body = JSON.parse(t.calls.find((c) => c.url === '/api/roles/save').body);
  assert.equal('fallback' in body.roles.orchestrator, false, 'removing all rows clears fallback on save');
});

test('native reviewer result renders "native · <agent> ready" (testRole and testAll)', async () => {
  const payload = { ...PAYLOAD, roles: { ...PAYLOAD.roles, reviewer: { provider: 'native', model: 'hy3' } } };
  const t = await boot(payload, { fetch: async (url) => {
    const ok = (body) => ({ ok: true, status: 200, json: async () => body });
    if (url === '/api/roles') return ok(payload);
    if (url.startsWith('/api/roles/capabilities?')) {
      const q = new URL(url, 'http://localhost').searchParams;
      const roleId = q.get('role') || '';
      return ok({ ok: true, roleId, maxFallback: MAX_FALLBACK,
        ...roleCapabilities(roleId, { provider: q.get('provider') || '', model: q.get('model') || '' }) });
    }
    if (url === '/api/roles/test') return ok({ ok: true, native: true, agent: 'codebuddy', modelFound: true, latencyMs: null, count: null, models: [] });
    if (url === '/api/roles/save') return ok({ ok: true });
    if (url === '/api/roles/apply') return ok({ ok: true, before: 'old' });
    if (url === '/api/roles/backups') return ok({ backups: [] });
    throw new Error('unexpected fetch ' + url);
  } });
  await t.fire('DOMContentLoaded');
  await flush();
  t.els['tab-settings'].hidden = false;
  // An unknown stored provider like "native" stays selectable without a registry row.
  assert.ok(t.panels().includes('value="native"'), 'native provider option rendered from the stored value');
  const btn = { dataset: { act: 'test' }, closest: (sel) => (sel === '[data-role]' ? t.cardEl('reviewer') : null) };
  await t.fire('click', { target: { closest: (sel) => (sel === '[data-act]' ? btn : null) } });
  await flush();
  const st = t.statusOf('reviewer');
  assert.ok(st.className.includes('st-ok'), 'native test result is ok');
  assert.ok(st.innerHTML.includes('native \u00b7 codebuddy ready'), st.innerHTML);
  assert.doesNotMatch(st.innerHTML, /Verified/, 'no fake latency/count for a native pass');
  // testAll takes the same branch.
  await t.els['roles-test-all'].clicks[0]();
  await flush();
  assert.ok(t.statusOf('reviewer').innerHTML.includes('native \u00b7 codebuddy ready'), 'test all keeps the native label');
});

test('blocked apply with all four checks failing shows four failed lines and no override form (T20c)', async () => {
  const t = await boot(PAYLOAD, { fetch: async (url) => {
    const ok = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
    if (url === '/api/roles') return ok(PAYLOAD);
    if (url === '/api/roles/apply') {
      return ok({
        ok: false,
        blocked: true,
        error: 'apply blocked',
        errors: ['bad assignment', 'below class', 'no live test', 'jev required'],
        checks: { assignment: false, minClass: false, liveTest: false, jev: false },
      }, 400);
    }
    throw new Error('unexpected fetch ' + url);
  } });
  await t.fire('DOMContentLoaded');
  await flush();
  t.els['tab-settings'].hidden = false;
  t.els['roles-view-table'].clicks[0]();
  const btn = { dataset: { act: 'apply' }, closest: (sel) => (sel === '[data-role]' ? t.cardEl('orchestrator') : null) };
  await t.fire('click', { target: { closest: (sel) => (sel === '[data-act]' ? btn : null) } });
  await flush();

  const st = t.statusOf('orchestrator');
  assert.ok(st.className.includes('st-bad'), 'status uses st-bad');
  assert.equal(st.attrs['aria-live'], 'polite', 'status area is aria-live=polite');
  assert.equal((st.innerHTML.match(/apply-check is-fail/g) || []).length, 4, 'four failed lines rendered');
  assert.equal((st.innerHTML.match(/apply-check is-pass/g) || []).length, 0, 'no passed lines rendered');
  assert.ok(st.innerHTML.includes('runtime fit, provider and model valid'));
  assert.ok(st.innerHTML.includes('orchestrator needs a top-tier Claude model'));
  assert.ok(st.innerHTML.includes('a successful Test of this exact role, provider and model in the last 10 minutes'));
  assert.ok(st.innerHTML.includes('JEV confirmation'));
  const chunk = t.cardChunk('orchestrator').chunk;
  assert.doesNotMatch(chunk, /data-apply-override-form/, 'no override form when all checks fail');
  const table = t.els['roles-table-wrap'].innerHTML;
  assert.doesNotMatch(table, /is-testing/, 'table view clears spinner after blocked apply');
});

test('blocked apply with only jev failed shows override form, skips empty submit, and applies under override (T20c)', async () => {
  let applyCount = 0;
  let releaseSecond = null;
  const secondGate = new Promise((resolve) => { releaseSecond = resolve; });
  const t = await boot(PAYLOAD, { fetch: async (url, opts = {}) => {
    const ok = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
    if (url === '/api/roles') return ok(PAYLOAD);
    if (url === '/api/roles/apply') {
      applyCount += 1;
      const body = JSON.parse(opts.body || '{}');
      if (applyCount === 1) {
        return ok({
          ok: false,
          blocked: true,
          error: 'JEV confirmation required',
          errors: ['JEV must accept'],
          checks: { assignment: true, minClass: true, liveTest: true, jev: false },
        }, 400);
      }
      await secondGate;
      return ok({
        ok: true,
        roleId: body.roleId,
        provider: body.provider,
        model: body.model,
        before: 'sonnet-old',
        checks: { assignment: true, minClass: true, liveTest: true, jev: true },
        override: { by: 'operator', reason: body.override.reason, at: '2026-12-15T00:00:00.000Z' },
      });
    }
    throw new Error('unexpected fetch ' + url);
  } });
  await t.fire('DOMContentLoaded');
  await flush();
  t.els['tab-settings'].hidden = false;

  const btn = { dataset: { act: 'apply' }, closest: (sel) => (sel === '[data-role]' ? t.cardEl('orchestrator') : null) };
  await t.fire('click', { target: { closest: (sel) => (sel === '[data-act]' ? btn : null) } });
  await flush();

  const st = t.statusOf('orchestrator');
  assert.equal((st.innerHTML.match(/apply-check is-pass/g) || []).length, 3, 'three checks passed');
  assert.equal((st.innerHTML.match(/apply-check is-fail/g) || []).length, 1, 'one check failed (jev)');

  const chunk = t.cardChunk('orchestrator').chunk;
  assert.ok(chunk.includes('data-apply-override-form="orchestrator"'), 'override form shown');
  assert.ok(chunk.includes('for="apply-override-reason-orchestrator"'), 'label tied to input via for=');
  assert.ok(chunk.includes('id="apply-override-reason-orchestrator"'), 'input has matching id');
  assert.ok(chunk.includes('Reason for applying without JEV confirmation'), 'labelled input copy present');
  assert.ok(chunk.includes('required') && chunk.includes('maxlength="500"'), 'input enforces required and maxlength 500');
  assert.ok(chunk.includes('placeholder="Why apply without JEV? Type a reason, then press Enter"'), 'input hints what to type');
  assert.ok(chunk.includes('aria-describedby="apply-override-hint-orchestrator"'), 'input points at the hint');
  assert.ok(chunk.includes('<p class="role-override-hint" id="apply-override-hint-orchestrator">'), 'hint paragraph rendered with matching id');
  assert.ok(chunk.includes('JEV did not confirm this change. Your reason is recorded with the role. Tab to the field, type, press Enter to apply.'), 'hint explains the keyboard path');
  assert.deepEqual(t.focusCalls, ['orchestrator'], 'focus moves to the input when the form appears');
  assert.ok(chunk.includes('Apply with override'), 'submit button labelled');
  assert.doesNotMatch(chunk, /\son(?:click|submit|error|load)=/i, 'no inline event handlers');

  const submitForm = (reasonVal) => {
    const form = {
      dataset: { applyOverrideForm: 'orchestrator' },
      closest: (sel) => (sel === '[data-apply-override-form]' ? form : null),
      querySelector: (sel) => (sel === '[data-apply-override-reason]' ? { value: reasonVal } : null),
    };
    return t.fire('submit', { target: form, preventDefault() {} });
  };

  // Empty or whitespace-only reason does nothing.
  await submitForm('   ');
  await flush();
  assert.equal(t.calls.filter((c) => c.url === '/api/roles/apply').length, 1, 'empty reason sends no request');

  // Submitting with a real reason disables buttons while in flight and sends override: { reason }.
  const reason = 'JEV endpoint unreachable during incident';
  const pending = submitForm(reason);
  assert.equal(t.buttonState('orchestrator', 'apply').disabled, true, 'apply button disabled while running');
  assert.equal(t.buttonState('orchestrator', 'overrideSubmit').disabled, true, 'override button disabled while running');
  releaseSecond();
  await pending;
  await flush();

  assert.equal(t.buttonState('orchestrator', 'apply').disabled, false, 'apply button re-enabled after response');
  const applyCalls = t.calls.filter((c) => c.url === '/api/roles/apply');
  assert.equal(applyCalls.length, 2, 'second request sent');
  assert.deepEqual(JSON.parse(applyCalls[1].body), {
    roleId: 'orchestrator',
    provider: 'p1',
    model: 'm2',
    override: { reason },
  });
  assert.ok(st.className.includes('st-ok'), 'status becomes st-ok');
  assert.ok(st.innerHTML.includes('Applied under override'), 'success text says Applied under override');
  assert.ok(st.innerHTML.includes(reason), 'success text includes reason');
  assert.ok(st.innerHTML.includes('(was sonnet-old)'), 'success text includes (was <before>)');
  assert.doesNotMatch(t.cardChunk('orchestrator').chunk, /data-apply-override-form/, 'override form cleared after success');
  assert.deepEqual(t.focusCalls, ['orchestrator'], 'hiding the form steals no focus');
  assert.equal(t.consoleCalls.some((args) => args.join(' ').includes(reason)), false, 'reason is never logged to console');
});

test('override form ids are escaped and hiding clears the form without focus', async () => {
  assert.ok(SRC.includes('esc(inputId)'), 'override input id escaped');
  assert.ok(SRC.includes('esc(hintId)'), 'override hint id and aria-describedby escaped');
  const t = await boot(PAYLOAD, { fetch: async (url) => {
    const ok = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
    if (url === '/api/roles') return ok(PAYLOAD);
    if (url === '/api/roles/apply') {
      return ok({
        ok: false,
        blocked: true,
        error: 'JEV confirmation required',
        errors: ['JEV must accept'],
        checks: { assignment: true, minClass: true, liveTest: true, jev: false },
      }, 400);
    }
    throw new Error('unexpected fetch ' + url);
  } });
  await t.fire('DOMContentLoaded');
  await flush();
  t.els['tab-settings'].hidden = false;
  const btn = { dataset: { act: 'apply' }, closest: (sel) => (sel === '[data-role]' ? t.cardEl('hermes') : null) };
  await t.fire('click', { target: { closest: (sel) => (sel === '[data-act]' ? btn : null) } });
  await flush();
  assert.ok(t.cardChunk('hermes').chunk.includes('data-apply-override-form="hermes"'), 'override form shown');
  assert.deepEqual(t.focusCalls, ['hermes'], 'focus moves to the input when the form appears');
  // Typing in the model field hides the form; the hide path clears without focus.
  t.setInputValue('hermes', 'model', 'custom-y');
  const modelInput = {
    value: 'custom-y',
    matches: (sel) => sel === '[data-f="model"]',
    closest: (sel) => (sel === '[data-f="model"]' ? modelInput : sel === '[data-role]' ? t.cardEl('hermes') : null),
  };
  await t.fire('input', { target: modelInput });
  assert.doesNotMatch(t.cardChunk('hermes').chunk, /data-apply-override-form/, 'hiding clears the form');
  assert.deepEqual(t.focusCalls, ['hermes'], 'hiding the form steals no focus');
});

test('blocked apply with liveTest failed and jev failed shows no override form (T20c)', async () => {
  const t = await boot(PAYLOAD, { fetch: async (url) => {
    const ok = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
    if (url === '/api/roles') return ok(PAYLOAD);
    if (url === '/api/roles/apply') {
      return ok({
        ok: false,
        blocked: true,
        error: 'liveTest and jev failed',
        errors: ['a current matching successful live test is required', 'JEV must accept'],
        checks: { assignment: true, minClass: true, liveTest: false, jev: false },
      }, 400);
    }
    throw new Error('unexpected fetch ' + url);
  } });
  await t.fire('DOMContentLoaded');
  await flush();
  t.els['tab-settings'].hidden = false;
  const btn = { dataset: { act: 'apply' }, closest: (sel) => (sel === '[data-role]' ? t.cardEl('orchestrator') : null) };
  await t.fire('click', { target: { closest: (sel) => (sel === '[data-act]' ? btn : null) } });
  await flush();
  const st = t.statusOf('orchestrator');
  assert.equal((st.innerHTML.match(/apply-check is-pass/g) || []).length, 2, 'two passed lines');
  assert.equal((st.innerHTML.match(/apply-check is-fail/g) || []).length, 2, 'two failed lines');
  assert.doesNotMatch(t.cardChunk('orchestrator').chunk, /data-apply-override-form/, 'no override form when liveTest also fails');
});

test('apply warnings response is rendered as a visible note (T20c)', async () => {
  const t = await boot(PAYLOAD, { fetch: async (url) => {
    const ok = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
    if (url === '/api/roles') return ok(PAYLOAD);
    if (url === '/api/roles/apply') {
      return ok({
        ok: true,
        roleId: 'orchestrator',
        provider: 'p1',
        model: 'm2',
        before: 'old',
        checks: { assignment: true, minClass: true, liveTest: true, jev: true },
        override: { by: 'operator', reason: 'emergency', at: '2026-12-15T00:00:00.000Z' },
        warnings: ['override not recorded'],
      });
    }
    throw new Error('unexpected fetch ' + url);
  } });
  await t.fire('DOMContentLoaded');
  await flush();
  t.els['tab-settings'].hidden = false;
  const btn = { dataset: { act: 'apply' }, closest: (sel) => (sel === '[data-role]' ? t.cardEl('orchestrator') : null) };
  await t.fire('click', { target: { closest: (sel) => (sel === '[data-act]' ? btn : null) } });
  await flush();
  const st = t.statusOf('orchestrator');
  assert.ok(st.className.includes('st-ok'));
  assert.ok(st.innerHTML.includes('apply-warning'), 'warning element rendered');
  assert.ok(st.innerHTML.includes('override not recorded'), 'warning text rendered');
});

test('blocked response without checks keeps the old one-line error text (T20c)', async () => {
  const t = await boot(PAYLOAD, { fetch: async (url) => {
    const ok = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
    if (url === '/api/roles') return ok(PAYLOAD);
    if (url === '/api/roles/apply') return ok({ ok: false, error: 'disk read-only' }, 500);
    throw new Error('unexpected fetch ' + url);
  } });
  await t.fire('DOMContentLoaded');
  await flush();
  t.els['tab-settings'].hidden = false;
  const btn = { dataset: { act: 'apply' }, closest: (sel) => (sel === '[data-role]' ? t.cardEl('orchestrator') : null) };
  await t.fire('click', { target: { closest: (sel) => (sel === '[data-act]' ? btn : null) } });
  await flush();
  const st = t.statusOf('orchestrator');
  assert.equal(st.className, 'role-status st-bad', 'keeps single-line st-bad class');
  assert.equal(st.innerHTML, '<i aria-hidden="true"></i><span>disk read-only</span>', 'keeps one-line error text');
});

test('text from the server containing <img onerror> is escaped in apply status (T20c)', async () => {
  let step = 0;
  const xss = '<img onerror=alert(1)>';
  const t = await boot(PAYLOAD, { fetch: async (url) => {
    const ok = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
    if (url === '/api/roles') return ok(PAYLOAD);
    if (url === '/api/roles/apply') {
      step += 1;
      if (step === 1) {
        return ok({
          ok: false,
          blocked: true,
          error: xss,
          errors: [xss],
          checks: { assignment: false, minClass: true, liveTest: true, jev: true },
        }, 400);
      }
      return ok({
        ok: true,
        roleId: 'orchestrator',
        provider: 'p1',
        model: 'm2',
        before: xss,
        checks: { assignment: true, minClass: true, liveTest: true, jev: true },
        override: { by: 'operator', reason: xss, at: '2026-12-15T00:00:00.000Z' },
        warnings: [xss],
      });
    }
    throw new Error('unexpected fetch ' + url);
  } });
  await t.fire('DOMContentLoaded');
  await flush();
  t.els['tab-settings'].hidden = false;
  const btn = { dataset: { act: 'apply' }, closest: (sel) => (sel === '[data-role]' ? t.cardEl('orchestrator') : null) };

  await t.fire('click', { target: { closest: (sel) => (sel === '[data-act]' ? btn : null) } });
  await flush();
  const st1 = t.statusOf('orchestrator').innerHTML;
  assert.ok(st1.includes('&lt;img onerror=alert(1)&gt;'), 'blocked error text escaped');
  assert.doesNotMatch(st1, /<img\b/, 'no raw <img> tag in blocked status');

  await t.fire('click', { target: { closest: (sel) => (sel === '[data-act]' ? btn : null) } });
  await flush();
  const st2 = t.statusOf('orchestrator').innerHTML;
  assert.ok(st2.includes('&lt;img onerror=alert(1)&gt;'), 'override/warning/before text escaped');
  assert.doesNotMatch(st2, /<img\b/, 'no raw <img> tag in allowed status');
});

test('the Apply caveat card is present once near the gate (T20c)', async () => {
  const t = await boot(PAYLOAD);
  await t.fire('DOMContentLoaded');
  await flush();
  await t.els['roles-discard'].clicks[0]();
  await flush();
  assert.equal(t.gateSiblings.length, 1, 'caveat card inserted exactly once across re-renders');
  const caveat = t.els['roles-apply-caveat'];
  assert.ok(caveat, 'caveat card element created');
  assert.equal(caveat.className, 'roles-caveat');
  assert.ok(caveat.textContent.includes('Apply runs four checks: runtime fit, minimum class, a live Test in the last 10 minutes, and JEV confirmation.'));
  assert.ok(caveat.textContent.includes('JEV unavailable or escalating can be overridden with a reason, which is recorded.'));
  assert.ok(caveat.textContent.includes('Other role changes (Save, Restore, strategy assignment, project owners) are not checked yet.'));
  assert.equal(t.els['roles-gate'].hidden, true, 'roles-gate itself stays hidden when configured');
});

test('blocked response arrives after the model was changed: form stays hidden (T20c)', async () => {
  let releaseApply = null;
  const applyGate = new Promise((resolve) => { releaseApply = resolve; });
  const t = await boot(PAYLOAD, { fetch: async (url) => {
    const ok = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
    if (url === '/api/roles') return ok(PAYLOAD);
    if (url.startsWith('/api/roles/capabilities?')) {
      const q = new URL(url, 'http://localhost').searchParams;
      const roleId = q.get('role') || '';
      return ok({ ok: true, roleId, maxFallback: MAX_FALLBACK,
        ...roleCapabilities(roleId, { provider: q.get('provider') || '', model: q.get('model') || '' }) });
    }
    if (url === '/api/roles/apply') {
      await applyGate;
      return ok({
        ok: false,
        blocked: true,
        error: 'JEV confirmation required',
        errors: ['JEV must accept'],
        checks: { assignment: true, minClass: true, liveTest: true, jev: false },
      }, 400);
    }
    throw new Error('unexpected fetch ' + url);
  } });
  await t.fire('DOMContentLoaded');
  await flush();
  t.els['tab-settings'].hidden = false;

  const btn = { dataset: { act: 'apply' }, closest: (sel) => (sel === '[data-role]' ? t.cardEl('orchestrator') : null) };
  const pendingApply = t.fire('click', { target: { closest: (sel) => (sel === '[data-act]' ? btn : null) } });

  t.setSelectedModel('orchestrator', 'm1');
  const modelSel = {
    value: 'm1',
    closest: (sel) => (sel === '[data-f="model"]' ? modelSel : sel === '[data-role]' ? t.cardEl('orchestrator') : null),
  };
  await t.fire('change', { target: modelSel });

  releaseApply();
  await pendingApply;
  await flush();

  assert.doesNotMatch(t.cardChunk('orchestrator').chunk, /data-apply-override-form/, 'stale blocked response keeps override form hidden');
  assert.doesNotMatch(t.statusOf('orchestrator').innerHTML, /apply-checks/, 'stale blocked checks not painted over changed model');
  assert.equal(t.buttonState('orchestrator', 'apply').disabled, false, 'apply button enabled for new model');
});

test('blocked response arrives after a newer apply started for the same role: older response ignored (T20c)', async () => {
  let applyCount = 0;
  let releaseFirst = null;
  let releaseSecond = null;
  const firstGate = new Promise((resolve) => { releaseFirst = resolve; });
  const secondGate = new Promise((resolve) => { releaseSecond = resolve; });
  const t = await boot(PAYLOAD, { fetch: async (url) => {
    const ok = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
    if (url === '/api/roles') return ok(PAYLOAD);
    if (url.startsWith('/api/roles/capabilities?')) {
      const q = new URL(url, 'http://localhost').searchParams;
      const roleId = q.get('role') || '';
      return ok({ ok: true, roleId, maxFallback: MAX_FALLBACK,
        ...roleCapabilities(roleId, { provider: q.get('provider') || '', model: q.get('model') || '' }) });
    }
    if (url === '/api/roles/apply') {
      applyCount += 1;
      if (applyCount === 1) {
        await firstGate;
        return ok({
          ok: false,
          blocked: true,
          error: 'stale JEV block',
          errors: ['stale JEV block'],
          checks: { assignment: true, minClass: true, liveTest: true, jev: false },
        }, 400);
      }
      await secondGate;
      return ok({
        ok: true,
        roleId: 'orchestrator',
        provider: 'p1',
        model: 'm2',
        before: 'old',
        checks: { assignment: true, minClass: true, liveTest: true, jev: true },
      });
    }
    throw new Error('unexpected fetch ' + url);
  } });
  await t.fire('DOMContentLoaded');
  await flush();
  t.els['tab-settings'].hidden = false;

  const btn = { dataset: { act: 'apply' }, closest: (sel) => (sel === '[data-role]' ? t.cardEl('orchestrator') : null) };
  const fireModelChange = (val) => {
    t.setSelectedModel('orchestrator', val);
    const modelSel = {
      value: val,
      closest: (sel) => (sel === '[data-f="model"]' ? modelSel : sel === '[data-role]' ? t.cardEl('orchestrator') : null),
    };
    return t.fire('change', { target: modelSel });
  };

  const firstApply = t.fire('click', { target: { closest: (sel) => (sel === '[data-act]' ? btn : null) } });
  // Change away and back to m2 so the card config matches the first request again,
  // isolating the per-role request counter check.
  await fireModelChange('m1');
  await fireModelChange('m2');
  const secondApply = t.fire('click', { target: { closest: (sel) => (sel === '[data-act]' ? btn : null) } });

  releaseFirst();
  await firstApply;
  await flush();

  assert.doesNotMatch(t.cardChunk('orchestrator').chunk, /data-apply-override-form/, 'older blocked response does not show override form');
  assert.ok(t.statusOf('orchestrator').className.includes('st-testing'), 'newer in-flight apply status preserved');
  assert.doesNotMatch(t.statusOf('orchestrator').innerHTML, /stale JEV block/, 'older blocked checks ignored');
  assert.equal(t.buttonState('orchestrator', 'apply').disabled, true, 'apply button stays disabled while newer apply is in flight');

  releaseSecond();
  await secondApply;
  await flush();

  assert.ok(t.statusOf('orchestrator').className.includes('st-ok'), 'newer apply succeeds');
  assert.equal(t.buttonState('orchestrator', 'apply').disabled, false, 'apply button re-enabled after newer apply finishes');
});

test('two submits of the override form before the first resolves: fetch called once (T20c)', async () => {
  let applyCount = 0;
  let releaseOverride = null;
  const overrideGate = new Promise((resolve) => { releaseOverride = resolve; });
  const t = await boot(PAYLOAD, { fetch: async (url, opts = {}) => {
    const ok = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
    if (url === '/api/roles') return ok(PAYLOAD);
    if (url === '/api/roles/apply') {
      applyCount += 1;
      if (applyCount === 1) {
        return ok({
          ok: false,
          blocked: true,
          error: 'JEV confirmation required',
          errors: ['JEV must accept'],
          checks: { assignment: true, minClass: true, liveTest: true, jev: false },
        }, 400);
      }
      if (applyCount === 2) await overrideGate;
      const body = JSON.parse(opts.body || '{}');
      return ok({
        ok: true,
        roleId: body.roleId,
        provider: body.provider,
        model: body.model,
        before: 'old',
        checks: { assignment: true, minClass: true, liveTest: true, jev: true },
        override: body.override ? { by: 'operator', reason: body.override.reason, at: '2026-12-15T00:00:00.000Z' } : undefined,
      });
    }
    throw new Error('unexpected fetch ' + url);
  } });
  await t.fire('DOMContentLoaded');
  await flush();
  t.els['tab-settings'].hidden = false;

  const btn = { dataset: { act: 'apply' }, closest: (sel) => (sel === '[data-role]' ? t.cardEl('orchestrator') : null) };
  await t.fire('click', { target: { closest: (sel) => (sel === '[data-act]' ? btn : null) } });
  await flush();

  const submitForm = (reasonVal) => {
    const form = {
      dataset: { applyOverrideForm: 'orchestrator' },
      closest: (sel) => (sel === '[data-apply-override-form]' ? form : null),
      querySelector: (sel) => (sel === '[data-apply-override-reason]' ? { value: reasonVal } : null),
    };
    return t.fire('submit', { target: form, preventDefault() {} });
  };

  const first = submitForm('emergency');
  const second = submitForm('emergency');
  assert.equal(t.calls.filter((c) => c.url === '/api/roles/apply').length, 2, 'duplicate submit sends only one override request');

  releaseOverride();
  await Promise.all([first, second]);
  await flush();

  assert.equal(t.calls.filter((c) => c.url === '/api/roles/apply').length, 2, 'still only one override request after completion');
  assert.ok(t.statusOf('orchestrator').className.includes('st-ok'), 'override applied');
  assert.equal(t.buttonState('orchestrator', 'apply').disabled, false, 'apply button re-enabled after completion');

  // Guard was released in finally: a subsequent Apply runs normally.
  await t.fire('click', { target: { closest: (sel) => (sel === '[data-act]' ? btn : null) } });
  await flush();
  assert.equal(t.calls.filter((c) => c.url === '/api/roles/apply').length, 3, 'in-flight guard released in finally');
});

test('typing in the model input (input event only) hides an open override form (T20c)', async () => {
  const t = await boot(PAYLOAD, { fetch: async (url) => {
    const ok = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
    if (url === '/api/roles') return ok(PAYLOAD);
    if (url === '/api/roles/apply') {
      return ok({
        ok: false,
        blocked: true,
        error: 'JEV confirmation required',
        errors: ['JEV must accept'],
        checks: { assignment: true, minClass: true, liveTest: true, jev: false },
      }, 400);
    }
    throw new Error('unexpected fetch ' + url);
  } });
  await t.fire('DOMContentLoaded');
  await flush();
  t.els['tab-settings'].hidden = false;

  const btn = { dataset: { act: 'apply' }, closest: (sel) => (sel === '[data-role]' ? t.cardEl('hermes') : null) };
  await t.fire('click', { target: { closest: (sel) => (sel === '[data-act]' ? btn : null) } });
  await flush();
  assert.ok(t.cardChunk('hermes').chunk.includes('data-apply-override-form="hermes"'), 'override form shown for free-text role');

  // Typing into the override reason input must not close the form.
  await t.fire('input', { target: { matches: () => false, closest: (sel) => (sel === '[data-role]' ? t.cardEl('hermes') : null) } });
  assert.ok(t.cardChunk('hermes').chunk.includes('data-apply-override-form="hermes"'), 'typing reason keeps override form open');

  // Typing in the free-text model input hides the override form immediately (without change).
  t.setInputValue('hermes', 'model', 'custom-y');
  const modelInput = {
    value: 'custom-y',
    matches: (sel) => sel === '[data-f="model"]',
    closest: (sel) => (sel === '[data-f="model"]' ? modelInput : sel === '[data-role]' ? t.cardEl('hermes') : null),
  };
  await t.fire('input', { target: modelInput });
  assert.doesNotMatch(t.cardChunk('hermes').chunk, /data-apply-override-form/, 'input on model field hides override form');
});

test('apply A pending, change model, test B ok, apply B: guard stays held until A settles with one POST in flight (T20c B3)', async () => {
  let applyCount = 0;
  let inFlight = 0;
  let maxInFlight = 0;
  let activeModel = null;
  let releaseA = null;
  let releaseB = null;
  const gateA = new Promise((resolve) => { releaseA = resolve; });
  const gateB = new Promise((resolve) => { releaseB = resolve; });
  const t = await boot(PAYLOAD, { fetch: async (url, opts = {}) => {
    const ok = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
    if (url === '/api/roles') return ok(PAYLOAD);
    if (url.startsWith('/api/roles/capabilities?')) {
      const q = new URL(url, 'http://localhost').searchParams;
      const roleId = q.get('role') || '';
      return ok({ ok: true, roleId, maxFallback: MAX_FALLBACK,
        ...roleCapabilities(roleId, { provider: q.get('provider') || '', model: q.get('model') || '' }) });
    }
    if (url === '/api/roles/test') return ok({ ok: true, modelFound: true, latencyMs: 11, count: 2 });
    if (url === '/api/roles/apply') {
      applyCount += 1;
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      const body = JSON.parse(opts.body || '{}');
      try {
        if (applyCount === 1) await gateA;
        else await gateB;
        activeModel = body.model;
        return ok({
          ok: true,
          roleId: body.roleId,
          provider: body.provider,
          model: body.model,
          before: 'old',
          checks: { assignment: true, minClass: true, liveTest: true, jev: true },
        });
      } finally {
        inFlight -= 1;
      }
    }
    throw new Error('unexpected fetch ' + url);
  } });
  await t.fire('DOMContentLoaded');
  await flush();
  t.els['tab-settings'].hidden = false;

  const clickApply = (respectDisabled) => {
    const btn = {
      dataset: { act: 'apply' },
      disabled: respectDisabled ? Boolean(t.buttonState('orchestrator', 'apply')?.disabled) : false,
      closest: (sel) => (sel === '[data-role]' ? t.cardEl('orchestrator') : null),
    };
    return t.fire('click', { target: { closest: (sel) => (sel === '[data-act]' ? btn : null) } });
  };
  const clickTest = () => {
    const btn = { dataset: { act: 'test' }, closest: (sel) => (sel === '[data-role]' ? t.cardEl('orchestrator') : null) };
    return t.fire('click', { target: { closest: (sel) => (sel === '[data-act]' ? btn : null) } });
  };

  const applyA = clickApply(true);
  assert.equal(applyCount, 1, 'Apply A sent');
  assert.equal(t.buttonState('orchestrator', 'apply').disabled, true, 'Apply disabled while A pending');

  t.setSelectedModel('orchestrator', 'm1');
  const modelSel = {
    value: 'm1',
    closest: (sel) => (sel === '[data-f="model"]' ? modelSel : sel === '[data-role]' ? t.cardEl('orchestrator') : null),
  };
  await t.fire('change', { target: modelSel });
  assert.equal(t.buttonState('orchestrator', 'apply').disabled, true, 'editing model keeps Apply disabled while A is in flight');

  await clickTest();
  await flush();
  assert.ok(t.statusOf('orchestrator').className.includes('st-ok'), 'Test for model B succeeds');
  assert.equal(t.buttonState('orchestrator', 'apply').disabled, true, 'Apply stays disabled after Test B while A is still in flight');

  // Clicking the disabled button does not send a second POST.
  await clickApply(true);
  assert.equal(applyCount, 1, 'disabled Apply button blocks second POST while A is pending');

  // Even a synthetic invocation defers POST B until A settles.
  const applyB = clickApply(false);
  await flush();
  assert.equal(applyCount, 1, 'second POST not sent until A settles');
  assert.equal(maxInFlight, 1, 'only one Apply POST in flight at any time');

  releaseA();
  await applyA;
  await flush();
  assert.equal(applyCount, 2, 'POST B sent only after A settled');
  assert.equal(maxInFlight, 1, 'still only one Apply POST in flight at any time');
  assert.equal(t.buttonState('orchestrator', 'apply').disabled, true, 'Apply stays disabled while B is in flight');

  releaseB();
  await applyB;
  await flush();
  assert.equal(activeModel, 'm1', 'final active model is B (m1), not overwritten by A (m2)');
  assert.ok(t.statusOf('orchestrator').className.includes('st-ok'), 'card shows B success');
  assert.equal(t.buttonState('orchestrator', 'apply').disabled, false, 'Apply re-enabled after B settles');
});

test('after stale apply A settles, Apply is enabled again and card shows B state, not A (T20c B3)', async () => {
  let applyCount = 0;
  let releaseA = null;
  const gateA = new Promise((resolve) => { releaseA = resolve; });
  const t = await boot(PAYLOAD, { fetch: async (url, opts = {}) => {
    const ok = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
    if (url === '/api/roles') return ok(PAYLOAD);
    if (url.startsWith('/api/roles/capabilities?')) {
      const q = new URL(url, 'http://localhost').searchParams;
      const roleId = q.get('role') || '';
      return ok({ ok: true, roleId, maxFallback: MAX_FALLBACK,
        ...roleCapabilities(roleId, { provider: q.get('provider') || '', model: q.get('model') || '' }) });
    }
    if (url === '/api/roles/test') return ok({ ok: true, modelFound: true, latencyMs: 15, count: 2 });
    if (url === '/api/roles/apply') {
      applyCount += 1;
      const body = JSON.parse(opts.body || '{}');
      if (applyCount === 1) {
        await gateA;
        return ok({
          ok: false,
          blocked: true,
          error: 'stale A blocked',
          errors: ['stale A error'],
          checks: { assignment: true, minClass: true, liveTest: true, jev: false },
        }, 400);
      }
      return ok({
        ok: true,
        roleId: body.roleId,
        provider: body.provider,
        model: body.model,
        before: 'm2',
        checks: { assignment: true, minClass: true, liveTest: true, jev: true },
      });
    }
    throw new Error('unexpected fetch ' + url);
  } });
  await t.fire('DOMContentLoaded');
  await flush();
  t.els['tab-settings'].hidden = false;

  const clickApply = () => {
    const btn = {
      dataset: { act: 'apply' },
      disabled: Boolean(t.buttonState('orchestrator', 'apply')?.disabled),
      closest: (sel) => (sel === '[data-role]' ? t.cardEl('orchestrator') : null),
    };
    return t.fire('click', { target: { closest: (sel) => (sel === '[data-act]' ? btn : null) } });
  };
  const clickTest = () => {
    const btn = { dataset: { act: 'test' }, closest: (sel) => (sel === '[data-role]' ? t.cardEl('orchestrator') : null) };
    return t.fire('click', { target: { closest: (sel) => (sel === '[data-act]' ? btn : null) } });
  };

  const applyA = clickApply();
  t.setSelectedModel('orchestrator', 'm1');
  const modelSel = {
    value: 'm1',
    closest: (sel) => (sel === '[data-f="model"]' ? modelSel : sel === '[data-role]' ? t.cardEl('orchestrator') : null),
  };
  await t.fire('change', { target: modelSel });
  await clickTest();
  await flush();

  assert.equal(t.buttonState('orchestrator', 'apply').disabled, true, 'Apply stays disabled before A settles');
  await clickApply();
  assert.equal(applyCount, 1, 'no second POST while Apply is disabled for pending A');

  releaseA();
  await applyA;
  await flush();

  assert.equal(t.buttonState('orchestrator', 'apply').disabled, false, 'Apply enabled again after stale A settles');
  const st = t.statusOf('orchestrator');
  assert.ok(st.className.includes('st-ok'), 'card preserves B test ok state');
  assert.ok(st.innerHTML.includes('Verified \u00b7 15ms \u00b7 2 models'), 'card displays B state');
  assert.doesNotMatch(st.innerHTML, /stale A blocked/, 'stale A blocked message discarded');
  assert.doesNotMatch(t.cardChunk('orchestrator').chunk, /data-apply-override-form/, 'stale A override form not shown');

  await clickApply();
  await flush();
  assert.equal(applyCount, 2, 'Apply B succeeds once Apply is re-enabled');
  assert.equal(JSON.parse(t.calls.filter((c) => c.url === '/api/roles/apply')[1].body).model, 'm1');
});

test('Save of another role during Apply clears Apply spinner while preserving running Test on another role (T20c S2)', async () => {
  const payload = { ...PAYLOAD, roles: { ...PAYLOAD.roles, reviewer: { provider: 'p1', model: 'm1' } } };
  let savedPayload = payload;
  let releaseOrchApply = null;
  let releaseReviewerTest = null;
  const orchApplyGate = new Promise((resolve) => { releaseOrchApply = resolve; });
  const reviewerTestGate = new Promise((resolve) => { releaseReviewerTest = resolve; });

  const t = await boot(payload, { fetch: async (url, opts = {}) => {
    const ok = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
    if (url === '/api/roles') return ok(savedPayload);
    if (url.startsWith('/api/roles/capabilities?')) {
      const q = new URL(url, 'http://localhost').searchParams;
      const roleId = q.get('role') || '';
      return ok({ ok: true, roleId, maxFallback: MAX_FALLBACK,
        ...roleCapabilities(roleId, { provider: q.get('provider') || '', model: q.get('model') || '' }) });
    }
    if (url === '/api/roles/save') {
      const body = JSON.parse(opts.body || '{}');
      savedPayload = { ...payload, roles: body.roles };
      return ok({ ok: true });
    }
    if (url === '/api/roles/test') {
      await reviewerTestGate;
      return ok({ ok: true, modelFound: true, latencyMs: 9, count: 2 });
    }
    if (url === '/api/roles/apply') {
      await orchApplyGate;
      return ok({
        ok: false,
        blocked: true,
        error: 'JEV confirmation required',
        errors: ['JEV must accept'],
        checks: { assignment: true, minClass: true, liveTest: true, jev: false },
      }, 400);
    }
    throw new Error('unexpected fetch ' + url);
  } });
  await t.fire('DOMContentLoaded');
  await flush();
  t.els['tab-settings'].hidden = false;

  // Start a genuine Test on reviewer and a pending Apply on orchestrator.
  const revTestBtn = { dataset: { act: 'test' }, closest: (sel) => (sel === '[data-role]' ? t.cardEl('reviewer') : null) };
  const pendingRevTest = t.fire('click', { target: { closest: (sel) => (sel === '[data-act]' ? revTestBtn : null) } });
  const orchApplyBtn = { dataset: { act: 'apply' }, closest: (sel) => (sel === '[data-role]' ? t.cardEl('orchestrator') : null) };
  const pendingOrchApply = t.fire('click', { target: { closest: (sel) => (sel === '[data-act]' ? orchApplyBtn : null) } });

  assert.ok(t.statusOf('reviewer').className.includes('st-testing'), 'reviewer Test is running');
  assert.ok(t.statusOf('orchestrator').className.includes('st-testing'), 'orchestrator Apply is running');

  // Edit Hermes model and click Save (triggers load() -> renderPanels()).
  t.setInputValue('hermes', 'model', 'custom-y');
  const hermesInput = {
    value: 'custom-y',
    matches: (sel) => sel === '[data-f="model"]',
    closest: (sel) => (sel === '[data-f="model"]' ? hermesInput : sel === '[data-role]' ? t.cardEl('hermes') : null),
  };
  await t.fire('input', { target: hermesInput });
  await t.els['roles-save'].clicks[0]();
  await flush();

  // After re-render: retired Apply spinner is cleared, running Test spinner on reviewer stays,
  // and orchestrator Apply button remains disabled until its in-flight POST finishes.
  assert.equal(t.statusOf('orchestrator').className.includes('st-testing'), false, 'retired Apply spinner cleared on re-render');
  assert.ok(t.statusOf('reviewer').className.includes('st-testing'), 'genuinely running Test on reviewer keeps its spinner');
  assert.equal(t.buttonState('orchestrator', 'apply').disabled, true, 'orchestrator Apply stays disabled until in-flight request settles');

  // Late blocked response arrives for the retired orchestrator Apply.
  releaseOrchApply();
  await pendingOrchApply;
  await flush();

  for (const id of ['orchestrator', 'hermes', 'jev-decision', 'ms-decision']) {
    assert.equal(t.statusOf(id).className.includes('st-testing'), false, `${id} is not left in st-testing`);
  }
  assert.ok(t.statusOf('reviewer').className.includes('st-testing'), 'reviewer Test still spinning until its own fetch finishes');
  assert.equal(t.buttonState('orchestrator', 'apply').disabled, false, 'orchestrator Apply re-enabled after late response settles');
  assert.doesNotMatch(t.cardChunk('orchestrator').chunk, /data-apply-override-form/, 'late blocked response does not open override form');

  releaseReviewerTest();
  await pendingRevTest;
  await flush();
  assert.ok(t.statusOf('reviewer').className.includes('st-ok'), 'reviewer Test finishes cleanly');
});

test('stale hermes fallback shows a stale chip on that entry only', async () => {
  const payload = {
    ...PAYLOAD,
    providers: [
      { id: 'openrouter', kind: 'openrouter', label: 'OpenRouter', models: [{ id: 'google/gemini-2.0-flash' }] },
      ...PAYLOAD.providers,
    ],
    roles: {
      ...PAYLOAD.roles,
      hermes: { provider: 'openrouter', model: 'google/gemini-2.0-flash',
        fallback: [
          { provider: 'p1', model: 'm1' },
          { provider: 'openrouter', model: 'google/gemini-2.5-flash' },
        ] },
    },
    stale: {
      hermes: [{ kind: 'fallback', index: 1, provider: 'openrouter', model: 'google/gemini-2.5-flash', reason: 'model-not-registered' }],
    },
  };
  const t = await boot(payload);
  await t.fire('DOMContentLoaded');
  await flush();
  assert.deepEqual(t.readFallbackRows('hermes').length, 2, 'both fallback rows rendered');
  const chunk = t.cardChunk('hermes').chunk;
  assert.equal((chunk.match(/>stale</g) || []).length, 1, 'exactly one stale chip on hermes');
  assert.ok(chunk.includes('model is not registered'), 'chip title states the reason');
  assert.ok(chunk.includes('no longer in the provider registry'), 'chip title names the registry');
  assert.ok(chunk.includes('google/gemini-2.5-flash'), 'chip title names the stale entry');
  // The chip sits in the second fallback row: nothing stale before it.
  const row0 = chunk.indexOf('data-fb-row="0"');
  const row1 = chunk.indexOf('data-fb-row="1"');
  const chipAt = chunk.indexOf('>stale<');
  assert.ok(row0 !== -1 && row1 !== -1 && chipAt !== -1, 'rows and chip located');
  assert.doesNotMatch(chunk.slice(0, row1), />stale</, 'no chip on the primary or the first fallback row');
  assert.ok(chipAt > row1, 'chip sits in the stale fallback row');
  for (const id of ['orchestrator', 'jev-decision', 'ms-decision', 'reviewer']) {
    assert.doesNotMatch(t.cardChunk(id).chunk, />stale</, `no stale chip on ${id}`);
  }
  assert.ok(t.calls.every((c) => !c.url.includes('stale')), 'no network call added for stale flags');
});

test('no stale key renders exactly as before', async () => {
  const t1 = await boot(PAYLOAD);
  await t1.fire('DOMContentLoaded');
  await flush();
  const t2 = await boot({ ...PAYLOAD, stale: {} });
  await t2.fire('DOMContentLoaded');
  await flush();
  assert.doesNotMatch(t1.panels(), />stale</, 'no stale chip without the key');
  assert.equal(t2.panels(), t1.panels(), 'empty stale renders exactly as before');
});

test('stale primary chip escapes interpolated values', async () => {
  // The stale entry carries the saved provider/model (what the server flags),
  // so the saved role matches it here; the chip then renders and escaping applies.
  const payload = {
    ...PAYLOAD,
    roles: { ...PAYLOAD.roles, hermes: { provider: '<prov>&', model: '<mod>&' } },
    stale: {
      hermes: [{ kind: 'primary', provider: '<prov>&', model: '<mod>&', reason: 'provider-not-registered' }],
    },
  };
  const t = await boot(payload);
  await t.fire('DOMContentLoaded');
  await flush();
  const chunk = t.cardChunk('hermes').chunk;
  assert.equal((chunk.match(/>stale</g) || []).length, 1, 'one stale chip next to the primary model');
  assert.ok(chunk.includes('provider is not registered'), 'chip title states the reason');
  assert.ok(chunk.includes('no longer in the provider registry'), 'chip title names the registry');
  assert.ok(chunk.includes('&lt;prov&gt;&amp;:&lt;mod&gt;&amp;'), 'provider and model escaped in the title');
  assert.doesNotMatch(chunk, /<prov>/, 'no raw provider markup in the chip');
  assert.doesNotMatch(chunk, /<mod>/, 'no raw model markup in the chip');
  for (const id of ['orchestrator', 'jev-decision', 'ms-decision', 'reviewer']) {
    assert.doesNotMatch(t.cardChunk(id).chunk, />stale</, `no stale chip on ${id}`);
  }
});

test('stale primary chip follows the provider selection', async () => {
  const payload = {
    ...PAYLOAD,
    roles: { ...PAYLOAD.roles, orchestrator: { provider: 'p1', model: 'm2' } },
    stale: {
      orchestrator: [{ kind: 'primary', provider: 'p1', model: 'm2', reason: 'model-not-registered' }],
    },
  };
  const t = await boot(payload);
  await t.fire('DOMContentLoaded');
  await flush();
  t.els['tab-settings'].hidden = false;
  assert.equal((t.cardChunk('orchestrator').chunk.match(/>stale</g) || []).length, 1, 'chip shown for the saved stale entry');
  const onChange = t.docListeners.change[0];
  const asProviderEvent = (roleId, providerId) => {
    const prov = { value: providerId, closest: (sel) => (sel === '[data-role]' ? t.cardEl(roleId) : null) };
    return { target: { closest: (sel) => (sel === '[data-f="provider"]' ? prov : null) } };
  };
  // Switching to a registered provider clears the chip; switching back restores it.
  onChange(asProviderEvent('orchestrator', 'p2'));
  assert.doesNotMatch(t.cardChunk('orchestrator').chunk, />stale</, 'chip gone after switching providers');
  onChange(asProviderEvent('orchestrator', 'p1'));
  assert.equal((t.cardChunk('orchestrator').chunk.match(/>stale</g) || []).length, 1, 'chip back after restoring the stale provider');
  // Switching the model away from the stale entry clears the chip too.
  // The control itself is not rebuilt: only the stable host changes.
  assert.ok(t.cardChunk('orchestrator').chunk.includes('data-stale-host'), 'primary chip has a stable host');
  // setSelectedModel moves the `selected` marker like the browser would; strip
  // it (and the host contents) so the comparison proves the handler rebuilt nothing.
  const stripNoise = (html) => html
    .replace(/<span\b[^>]*data-stale-host[^>]*>(?:<span\b[^>]*>stale<\/span>)?<\/span>/, '<span data-stale-host>')
    .replace(/ selected(?=[ >])/g, '');
  const fieldBefore = t.cardEl('orchestrator').querySelector('[data-model-field]').innerHTML;
  const selectBefore = t.fieldEl('orchestrator').outerHTML;
  t.setSelectedModel('orchestrator', 'm1');
  const modelSel = {
    value: 'm1',
    closest: (sel) => (sel === '[data-f="model"]' ? modelSel : sel === '[data-role]' ? t.cardEl('orchestrator') : null),
  };
  await t.fire('change', { target: modelSel });
  assert.doesNotMatch(t.cardChunk('orchestrator').chunk, />stale</, 'chip gone after switching to a registered model');
  assert.equal(stripNoise(t.fieldEl('orchestrator').outerHTML), stripNoise(selectBefore), 'primary model control not replaced');
  assert.equal(
    stripNoise(t.cardEl('orchestrator').querySelector('[data-model-field]').innerHTML),
    stripNoise(fieldBefore),
    'only the chip host changes on primary model change',
  );
  t.setSelectedModel('orchestrator', 'm2');
  const modelSelBack = {
    value: 'm2',
    closest: (sel) => (sel === '[data-f="model"]' ? modelSelBack : sel === '[data-role]' ? t.cardEl('orchestrator') : null),
  };
  await t.fire('change', { target: modelSelBack });
  assert.equal((t.cardChunk('orchestrator').chunk.match(/>stale</g) || []).length, 1, 'chip back after restoring the stale model');
  assert.equal(stripNoise(t.fieldEl('orchestrator').outerHTML), stripNoise(selectBefore), 'primary model control still not replaced');
  assert.ok(t.calls.every((c) => !c.url.includes('stale')), 'no network call added for stale flags');
});

test('stale primary model change keeps the filter text and control', async () => {
  const bigModels = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7'].map((id) => ({ id }));
  const payload = {
    ...PAYLOAD,
    providers: [
      { id: 'p1', kind: 'openai', label: 'P1', models: bigModels },
      ...PAYLOAD.providers.slice(1),
    ],
    roles: { ...PAYLOAD.roles, orchestrator: { provider: 'p1', model: 'm2' } },
    stale: {
      orchestrator: [{ kind: 'primary', provider: 'p1', model: 'm2', reason: 'model-not-registered' }],
    },
  };
  const t = await boot(payload);
  await t.fire('DOMContentLoaded');
  await flush();
  t.els['tab-settings'].hidden = false;
  assert.ok(t.cardChunk('orchestrator').chunk.includes('data-model-filter'), 'filter rendered for a long model list');
  // Type into the filter, then change the model: the filter text must survive.
  const { html, start, chunk } = t.cardChunk('orchestrator');
  const filterTag = chunk.match(/<input\b[^>]*data-model-filter[^>]*>/);
  assert.ok(filterTag, 'filter input present');
  const typedTag = filterTag[0].replace(/\/>$/, ' value="m">').replace(/>$/, ' value="m">');
  t.els['roles-panels'].innerHTML = html.slice(0, start + filterTag.index) + typedTag + html.slice(start + filterTag.index + filterTag[0].length);
  const selectBefore = t.fieldEl('orchestrator').outerHTML;
  const filterBefore = t.cardChunk('orchestrator').chunk.match(/<input\b[^>]*data-model-filter[^>]*>/)[0];
  t.setSelectedModel('orchestrator', 'm1');
  const modelSel = {
    value: 'm1',
    closest: (sel) => (sel === '[data-f="model"]' ? modelSel : sel === '[data-role]' ? t.cardEl('orchestrator') : null),
  };
  await t.fire('change', { target: modelSel });
  assert.doesNotMatch(t.cardChunk('orchestrator').chunk, />stale</, 'chip gone after switching to a registered model');
  assert.equal(
    t.fieldEl('orchestrator').outerHTML.replace(/ selected(?=[ >])/g, ''),
    selectBefore.replace(/ selected(?=[ >])/g, ''),
    'model control not replaced',
  );
  assert.equal(
    t.cardChunk('orchestrator').chunk.match(/<input\b[^>]*data-model-filter[^>]*>/)[0],
    filterBefore,
    'filter text intact after model change',
  );
  assert.ok(filterBefore.includes('value="m"'), 'filter held typed text');
});

test('stale fallback chip follows the row selection', async () => {
  const payload = {
    ...PAYLOAD,
    roles: {
      ...PAYLOAD.roles,
      hermes: { provider: 'p2', model: 'custom-x',
        fallback: [
          { provider: 'p1', model: 'm1' },
          { provider: 'p1', model: 'm2' },
        ] },
    },
    stale: {
      hermes: [{ kind: 'fallback', index: 1, provider: 'p1', model: 'm2', reason: 'model-not-registered' }],
    },
  };
  const t = await boot(payload);
  await t.fire('DOMContentLoaded');
  await flush();
  t.els['tab-settings'].hidden = false;
  assert.equal((t.cardChunk('hermes').chunk.match(/>stale</g) || []).length, 1, 'chip shown on the stale fallback row');
  // The rows keep their elements: only the stale row's host changes.
  assert.ok(t.cardChunk('hermes').chunk.includes('data-stale-host'), 'fallback chips have a stable host');
  const rowSelects = (idx) => {
    const rows = t.readFallbackRows('hermes');
    return JSON.stringify(rows[idx]);
  };
  const stripRowHost = (html) => html
    .replace(/<span\b[^>]*data-stale-host[^>]*>(?:<span\b[^>]*>stale<\/span>)?<\/span>/g, '<span data-stale-host>')
    .replace(/ selected(?=[ >])/g, '');
  const rowHtmlOf = (idx) => {
    const { chunk } = t.cardChunk('hermes');
    const re = new RegExp(`<div\\b[^>]*data-fb-row="${idx}"[^>]*>`);
    const m = chunk.match(re);
    assert.ok(m, `fallback row ${idx} rendered`);
    return chunk.slice(m.index, chunk.indexOf('</div></div>', m.index) + '</div></div>'.length);
  };
  const rowBefore = stripRowHost(rowHtmlOf(1));
  const otherBefore = stripRowHost(rowHtmlOf(0));
  // Switching the stale row to a registered model clears the chip; switching back restores it.
  t.setFallbackSelect('hermes', 1, 'model', 'm1');
  const fbModel = { value: 'm1', dataset: { fbModel: '1' },
    closest: (sel) => (sel === '[data-fb-row]' ? t.fbRowEl('hermes', 1) : sel === '[data-role]' ? t.cardEl('hermes') : null) };
  await t.fire('change', { target: { closest: (sel) => (sel === '[data-fb-model]' ? fbModel : null) } });
  assert.doesNotMatch(t.cardChunk('hermes').chunk, />stale</, 'chip gone after switching to a registered model');
  assert.equal(rowSelects(1), JSON.stringify({ provider: 'p1', model: 'm1' }), 'stale row keeps its values');
  assert.equal(stripRowHost(rowHtmlOf(1)), rowBefore, 'stale row elements not replaced');
  assert.equal(stripRowHost(rowHtmlOf(0)), otherBefore, 'other row untouched');
  t.setFallbackSelect('hermes', 1, 'model', 'm2');
  const fbModelBack = { value: 'm2', dataset: { fbModel: '1' },
    closest: (sel) => (sel === '[data-fb-row]' ? t.fbRowEl('hermes', 1) : sel === '[data-role]' ? t.cardEl('hermes') : null) };
  await t.fire('change', { target: { closest: (sel) => (sel === '[data-fb-model]' ? fbModelBack : null) } });
  assert.equal((t.cardChunk('hermes').chunk.match(/>stale</g) || []).length, 1, 'chip back after restoring the stale model');
  assert.equal(stripRowHost(rowHtmlOf(1)), rowBefore, 'stale row elements still not replaced');
});

test('a /api/roles response without stale clears old flags', async () => {
  const stalePayload = {
    ...PAYLOAD,
    roles: { ...PAYLOAD.roles, orchestrator: { provider: 'p1', model: 'm2' } },
    stale: {
      orchestrator: [{ kind: 'primary', provider: 'p1', model: 'm2', reason: 'model-not-registered' }],
    },
  };
  let saved = stalePayload;
  const t = await boot(stalePayload, { fetch: async (url, opts = {}) => {
    const ok = (body) => ({ ok: true, status: 200, json: async () => body });
    if (url === '/api/roles') return ok(saved);
    if (url === '/api/roles/save') {
      saved = { ...PAYLOAD, roles: { ...PAYLOAD.roles, orchestrator: { provider: 'p1', model: 'm2' } } };
      return ok({ ok: true });
    }
    if (url === '/api/roles/backups') return ok({ backups: [] });
    throw new Error('unexpected fetch ' + url);
  } });
  await t.fire('DOMContentLoaded');
  await flush();
  assert.equal((t.cardChunk('orchestrator').chunk.match(/>stale</g) || []).length, 1, 'chip shown before reload');
  await t.els['roles-save'].clicks[0]();
  await flush();
  assert.doesNotMatch(t.cardChunk('orchestrator').chunk, />stale</, 'old flags cleared after a load without stale');
});

test('save warnings render in the save status; no warnings shows nothing extra', async () => {
  const capsFetch = async (url) => {
    const ok = (body) => ({ ok: true, status: 200, json: async () => body });
    if (url === '/api/roles') return ok(PAYLOAD);
    if (url.startsWith('/api/roles/capabilities?')) {
      const q = new URL(url, 'http://localhost').searchParams;
      const roleId = q.get('role') || '';
      return ok({ ok: true, roleId, maxFallback: MAX_FALLBACK,
        ...roleCapabilities(roleId, { provider: q.get('provider') || '', model: q.get('model') || '' }) });
    }
    if (url === '/api/roles/save') return ok({ ok: true, warnings: ['hermes fallback openrouter:google/gemini-2.5-flash is stale <now>'] });
    if (url === '/api/roles/backups') return ok({ backups: [] });
    throw new Error('unexpected fetch ' + url);
  };
  const t = await boot(PAYLOAD, { fetch: capsFetch });
  await t.fire('DOMContentLoaded');
  await flush();
  await t.els['roles-save'].clicks[0]();
  await flush();
  assert.equal(t.els['roles-gate'].hidden, false, 'gate visible for save warnings');
  assert.ok(t.els['roles-gate'].innerHTML.includes('Saved with warnings'), 'warnings headed in the save status');
  assert.ok(t.els['roles-gate'].innerHTML.includes('hermes fallback openrouter:google/gemini-2.5-flash is stale &lt;now&gt;'), 'warning text rendered escaped');
  assert.doesNotMatch(t.els['roles-gate'].innerHTML, /<now>/, 'no raw warning markup in the save status');

  const clean = await boot(PAYLOAD);
  await clean.fire('DOMContentLoaded');
  await flush();
  await clean.els['roles-save'].clicks[0]();
  await flush();
  assert.equal(clean.els['roles-gate'].hidden, true, 'no warnings shows nothing extra');
});
