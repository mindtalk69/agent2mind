// Settings → AI Models & Agent Roles. Self-contained; uses the dashboard design tokens.
(function () {
  'use strict';
  const ROLE_LABELS = {
    orchestrator: 'Orchestrator',
    hermes: 'Assistant (Hermes)',
    'jev-decision': 'JEV',
    'ms-decision': 'Microsoft Decision',
    reviewer: 'Reviewer'
  };
  const ROLE_SUBS = {
    orchestrator: 'Planning, task routing, reasoning, coordination',
    hermes: 'Assistant interaction, tool execution, task assistance',
    'jev-decision': 'Decision intelligence, decision-specific reasoning',
    'ms-decision': 'Independent decision engine',
    reviewer: 'Verification, validation, quality assessment, approval'
  };
  const ORDER = ['orchestrator', 'hermes', 'jev-decision', 'ms-decision', 'reviewer'];

  const CSS = `
  .roles-gate{display:flex;gap:10px;align-items:center;padding:12px 14px;border:1px solid var(--amber);border-radius:8px;background:color-mix(in srgb,var(--amber) 12%,transparent);margin-bottom:14px}
  .roles-gate b{color:var(--amber)}
  .roles-overview{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:6px 0 16px;font:12px var(--font-mono);color:var(--text-muted)}
  .roles-overview .ro-node{border:1px solid var(--border);border-radius:6px;padding:5px 10px;background:var(--control-bg);color:var(--text-secondary)}
  .roles-overview .ro-node.jev{border-color:var(--jev-fg,var(--selection))}
  .roles-overview .ro-arrow{color:var(--dim)}
  .roles-panels{display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:12px}
  .role-card{border:1px solid var(--border);border-radius:8px;background:var(--panel);overflow:hidden}
  .role-head{display:flex;align-items:baseline;gap:8px;padding:10px 12px;border-bottom:1px solid var(--border)}
  .role-head .rn{font-weight:600;font-size:13px}
  .role-head .rs{font-size:11px;color:var(--text-muted)}
  .role-body{padding:10px 12px;display:grid;gap:8px}
  .role-field{display:grid;gap:3px}
  .role-field label{font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.4px}
  .role-body select,.role-body input{background:var(--input-bg,var(--control-bg));color:var(--input-color,var(--text-primary));border:1px solid var(--border);border-radius:6px;padding:6px 8px;font:13px var(--font-sans);width:100%}
  .role-adv summary{cursor:pointer;font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.4px}
  .role-adv[open] summary{margin-bottom:8px}
  .role-foot{display:flex;gap:8px;align-items:center;padding:10px 12px;border-top:1px solid var(--border)}
  .role-status{font:11px var(--font-mono);color:var(--text-muted)}
  .role-status.ok{color:var(--good,#3fb950)}
  .role-status.bad{color:var(--bad,var(--error))}
  .roles-providers{display:grid;gap:6px;margin-bottom:14px}
  .prov-row{display:flex;gap:10px;align-items:center;padding:8px 10px;border:1px solid var(--border);border-radius:6px;font-size:12px}
  .prov-row .pid{font-family:var(--font-mono);color:var(--text-secondary)}
  .prov-row .pkind{color:var(--text-muted)}
  .roles-actions{display:flex;justify-content:flex-end;gap:10px;margin-top:4px}
  .role-sub{display:grid;gap:8px}
  .role-sub+.role-sub{margin-top:10px;padding-top:10px;border-top:1px solid var(--border)}
  .role-subhead{font-size:11px;font-weight:600;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.4px}
  `;

  let state = { roles: {}, defaults: {}, providers: [], rolesConfigured: false, reviewerPolicies: [] };

  const $ = (s) => document.querySelector(s);
  const api = async (url, opts) => { const r = await fetch(url, opts); return r.json(); };

  async function load() {
    try {
      const d = await api('/api/roles');
      state = { ...state, ...d };
      render();
    } catch (e) {
      $('#roles-panels').innerHTML = '<p class="role-status bad">Failed to load roles: ' + (e.message || e) + '</p>';
    }
  }

  function render() {
    renderGate();
    renderOverview();
    renderPanels();
    renderProviders();
  }

  function renderGate() {
    const el = $('#roles-gate');
    if (state.rolesConfigured) { el.hidden = true; return; }
    el.hidden = false;
    el.innerHTML = '<b>Define roles to begin.</b> Each role needs a provider + model before dispatch. Workers stay separate (Providers tab).';
  }

  function renderOverview() {
    const nodes = ['Orchestrator', 'Hermes', 'Decisions', 'Reviewer'];
    $('#roles-overview').innerHTML = nodes.map((n, i) =>
      `<span class="ro-node${n === 'Decisions' ? ' jev' : ''}">${n}</span>` +
      (i < nodes.length - 1 ? '<span class="ro-arrow">→</span>' : '')
    ).join('');
  }

  function renderProviders() {
    const el = $('#roles-providers');
    if (!state.providers.length) { el.innerHTML = '<p class="role-status">No providers registered — add them on the Providers tab first.</p>'; return; }
    el.innerHTML = state.providers.map((p) =>
      `<div class="prov-row"><span class="pid">${p.id}</span><span class="pkind">${p.kind}${p.label ? ' · ' + p.label : ''}</span></div>`
    ).join('');
  }

  function cfg(id) {
    const root = document.querySelector(`[data-role="${id}"]`);
    if (!root) return {};
    const val = (sel) => root.querySelector(sel)?.value ?? '';
    const c = { provider: val('[data-f=provider]'), model: val('[data-f=model]') };
    if (val('[data-f=fallback]')) c.fallback = val('[data-f=fallback]').split(',').map((s) => s.trim()).filter(Boolean);
    if (val('[data-f=reasoning]')) c.reasoningEffort = val('[data-f=reasoning]');
    if (val('[data-f=temperature]') !== '') c.temperature = Number(val('[data-f=temperature]'));
    if (val('[data-f=maxTokens]') !== '') c.maxTokens = Number(val('[data-f=maxTokens]'));
    if (val('[data-f=timeout]') !== '') c.timeoutMs = Number(val('[data-f=timeout]'));
    if (val('[data-f=retries]') !== '') c.retries = Number(val('[data-f=retries]'));
    if (id === 'reviewer' && val('[data-f=policy]')) c.reviewerPolicy = val('[data-f=policy]');
    return c;
  }

  // One decisions panel for both decision roles. Each half keeps its own
  // data-role block, so cfg/test/apply and the provider-change re-scope keep
  // working per role unchanged.
  function roleInner(id) {
    // Empty stored values fall back per field: a fresh roles.json keeps every
    // role as an empty object, which must not shadow the defaults (otherwise
    // no provider is ever preselected and the first list entry just shows).
    const s = (state.roles && state.roles[id]) || {};
    const b = (state.defaults && state.defaults[id]) || {};
    const filled = (v, d) => (v === '' || v == null ? d : v);
    const r = { ...s, provider: filled(s.provider, b.provider), model: filled(s.model, b.model) };
    const policyOpts = id === 'reviewer'
      ? state.reviewerPolicies.map((p) => `<option value="${p}" ${r.reviewerPolicy === p ? 'selected' : ''}>${p}</option>`).join('')
      : '';
    return `
      <div class="role-body">
        <div class="role-field"><label>Provider</label>
          <select data-f="provider">${providerOptions(r.provider)}</select></div>
        <div class="role-field"><label>Model</label>
          ${modelFieldHTML(r.provider, r.model || '')}</div>
        <details class="role-adv"><summary>Advanced</summary>
          <div class="role-field"><label>Fallback models (comma-separated)</label>
            <input data-f="fallback" value="${(r.fallback || []).join(', ')}" /></div>
          <div class="role-field"><label>Reasoning effort</label>
            <input data-f="reasoning" value="${r.reasoningEffort || ''}" placeholder="low / medium / high" /></div>
          <div class="role-field"><label>Temperature</label>
            <input data-f="temperature" type="number" step="0.1" min="0" max="2" value="${r.temperature ?? ''}" /></div>
          <div class="role-field"><label>Max tokens</label>
            <input data-f="maxTokens" type="number" min="1" value="${r.maxTokens ?? ''}" /></div>
          <div class="role-field"><label>Timeout (ms)</label>
            <input data-f="timeout" type="number" min="1000" value="${r.timeoutMs ?? ''}" /></div>
          <div class="role-field"><label>Retries</label>
            <input data-f="retries" type="number" min="0" max="10" value="${r.retries ?? ''}" /></div>
          ${policyOpts ? `<div class="role-field"><label>Reviewer policy</label><select data-f="policy">${policyOpts}</select></div>` : ''}
        </details>
      </div>
      <div class="role-foot">
        <button class="btn ghost" data-act="test">Test</button>
        <button class="btn" data-act="apply">Apply</button>
        <span class="role-status" data-status></span>
      </div>`;
  }

  function roleCard(id) {
    return `
      <div class="role-card" data-role="${id}">
        <div class="role-head"><span class="rn">${ROLE_LABELS[id]}</span><span class="rs">${ROLE_SUBS[id]}</span></div>
        ${roleInner(id)}
      </div>`;
  }

  function decisionsCard() {
    const half = (id) => `
      <div class="role-sub" data-role="${id}">
        <div class="role-subhead">${ROLE_LABELS[id]} · ${ROLE_SUBS[id]}</div>
        ${roleInner(id)}
      </div>`;
    return `
      <div class="role-card">
        <div class="role-head"><span class="rn">Decisions</span><span class="rs">JEV &amp; Microsoft Decision · Azure OpenAI</span></div>
        <div class="role-body">
          ${half('jev-decision')}
          ${half('ms-decision')}
        </div>
      </div>`;
  }

  function renderPanels() {
    $('#roles-panels').innerHTML =
      roleCard('orchestrator') + roleCard('hermes') + decisionsCard() + roleCard('reviewer');
  }

  function providerOptions(sel) {
    const cur = state.providers.some((p) => p.id === sel) ? '' : (sel ? `<option value="${sel}">${sel}</option>` : '');
    return cur + state.providers.map((p) => `<option value="${p.id}" ${p.id === sel ? 'selected' : ''}>${p.id}</option>`).join('');
  }

  function esc(s) {
    return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }

  // Model ids for a provider row. Entries may be strings or { id } objects;
  // a missing/empty `models` array means "free text" (never invent ids here).
  function modelsFor(providerId) {
    const p = state.providers.find((x) => x.id === providerId);
    const ms = p && Array.isArray(p.models) ? p.models : [];
    return ms.map((m) => (typeof m === 'string' ? m : m && m.id)).filter(Boolean);
  }

  // Select scoped to the provider's models; falls back to the free-text
  // input when the provider lists no models. Keeps `data-f="model"` so the
  // cfg() contract (strings for provider/model) is unchanged.
  function modelFieldHTML(providerId, current) {
    const cur = current || '';
    // Sorted so long provider lists scan the same way in every panel.
    const models = modelsFor(providerId).slice().sort((a, b) =>
      String(a).localeCompare(String(b), undefined, { numeric: true }));
    if (!models.length) {
      return `<input data-f="model" value="${esc(cur)}" placeholder="e.g. sonnet, deepseek-chat" />`;
    }
    const extra = cur && !models.includes(cur)
      ? `<option value="${esc(cur)}" selected>${esc(cur)}</option>` : '';
    return `<select data-f="model">` +
      `<option value=""${cur ? '' : ' selected'}>— none —</option>` + extra +
      models.map((m) => `<option value="${esc(m)}"${m === cur ? ' selected' : ''}>${esc(m)}</option>`).join('') +
      `</select>`;
  }

  async function save() {
    const roles = {};
    for (const id of ORDER) roles[id] = cfg(id);
    const r = await api('/api/roles/save', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ roles }) });
    if (r.ok) { await load(); flash('roles-save', 'Saved'); } else flash('roles-save', 'Save failed');
  }

  async function testRole(id) {
    const status = document.querySelector(`[data-role="${id}"] [data-status]`);
    status.textContent = 'testing…'; status.className = 'role-status';
    const r = await api('/api/roles/test', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ roleId: id, config: cfg(id) }) });
    if (r.ok) { status.textContent = `✓ ${r.latencyMs}ms · ${r.count} models${r.modelFound ? '' : ' · model NOT listed'}`; status.className = 'role-status ' + (r.modelFound ? 'ok' : 'bad'); }
    else { status.textContent = '✗ ' + (r.error || 'failed') + (r.errors ? ' · ' + r.errors.join('; ') : ''); status.className = 'role-status bad'; }
  }

  async function applyRole(id) {
    const status = document.querySelector(`[data-role="${id}"] [data-status]`);
    status.textContent = 'applying…'; status.className = 'role-status';
    const c = cfg(id);
    const r = await api('/api/roles/apply', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ roleId: id, provider: c.provider, model: c.model }) });
    if (r.ok) { status.textContent = '✓ applied' + (r.before != null ? ` (was ${r.before})` : ''); status.className = 'role-status ok'; }
    else { status.textContent = '✗ ' + (r.error || 'apply failed'); status.className = 'role-status bad'; }
  }

  async function restore() {
    const backups = await api('/api/roles/backups');
    const list = backups.backups || [];
    if (!list.length) { flash('roles-restore', 'No previous versions'); return; }
    const latest = list[0];
    const r = await api('/api/roles/restore', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ backup: latest }) });
    if (r.ok) { await load(); flash('roles-restore', 'Restored'); } else flash('roles-restore', 'Restore failed');
  }

  let flashTimer = null;
  function flash(id, msg) {
    const btn = document.getElementById(id);
    if (!btn) return;
    const old = btn.textContent; btn.textContent = msg;
    clearTimeout(flashTimer); flashTimer = setTimeout(() => { btn.textContent = old; }, 1500);
  }

  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn || !document.getElementById('tab-settings') || document.getElementById('tab-settings').hidden) return;
    const card = btn.closest('[data-role]');
    const act = btn.dataset.act;
    if (act === 'test') testRole(card.dataset.role);
    else if (act === 'apply') applyRole(card.dataset.role);
  });

  // Re-scope the Model field when the card's Provider select changes. The
  // previous model carries over only when the new provider actually lists
  // it; otherwise the field resets so the model always relates to the
  // selected provider. A provider with no model list keeps free text.
  document.addEventListener('change', (e) => {
    const t = e.target;
    if (!t || typeof t.closest !== 'function') return;
    const prov = t.closest('[data-f="provider"]');
    if (!prov) return;
    const card = prov.closest('[data-role]');
    if (!card) return;
    const cur = card.querySelector('[data-f="model"]');
    if (!cur) return;
    const typed = 'value' in cur ? cur.value : '';
    const listed = modelsFor(prov.value);
    const related = !listed.length || listed.includes(typed) ? typed : '';
    cur.outerHTML = modelFieldHTML(prov.value, related);
  });

  document.addEventListener('DOMContentLoaded', () => {
    const style = document.createElement('style'); style.textContent = CSS; document.head.appendChild(style);
    const saveBtn = document.getElementById('roles-save');
    const restoreBtn = document.getElementById('roles-restore');
    if (saveBtn) saveBtn.addEventListener('click', save);
    if (restoreBtn) restoreBtn.addEventListener('click', restore);
    load();
  });
})();
