// Settings → AI Strategies bar. Self-contained; mounts above the role cards
// and talks only to the /api/strategies endpoints plus /api/roles (snapshot
// source) and /api/state (project names). Snapshots always come from the
// SAVED global roles, never from unsaved card edits; compare renders the
// stored-JSON diff, never invented content.
(function () {
  'use strict';
  const hasDom = typeof document !== 'undefined' && document && typeof document.addEventListener === 'function';
  const byId = (id) => (hasDom && typeof document.getElementById === 'function' ? document.getElementById(id) : null);
  const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const REVIEWER_POLICIES = ['disabled', 'advisory', 'automatic', 'mandatory'];

  const CSS = `
  .strat-bar{border:1px solid var(--border);border-radius:10px;background:var(--panel);padding:10px 12px;margin-bottom:12px;display:grid;gap:8px}
  .strat-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
  .strat-row label{font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.4px}
  .strat-bar select,.strat-bar input{background:var(--input-bg,var(--control-bg));color:var(--input-color,var(--text-primary));border:1px solid var(--border);border-radius:6px;padding:6px 8px;font-size:13px;min-width:0}
  .strat-bar button{background:transparent;border:1px solid var(--border);border-radius:6px;color:var(--text-primary);font-size:12px;padding:6px 10px;cursor:pointer}
  .strat-bar button:hover{border-color:var(--selection)}
  .strat-bar button:disabled{opacity:.5;cursor:default}
  .strat-status{font-size:12px;color:var(--text-muted)}
  .strat-status.err{color:var(--error)}
  .strat-status.ok{color:var(--success)}
  .strat-diff{width:100%;border-collapse:collapse;font-size:12px}
  .strat-diff th{text-align:left;color:var(--text-muted);font-weight:400;padding:4px 8px;border-bottom:1px solid var(--border)}
  .strat-diff td{padding:4px 8px;border-bottom:1px solid var(--border);font-family:var(--font-mono)}
  .strat-assign{display:flex;flex-wrap:wrap;gap:6px;align-items:center;font-size:12px;color:var(--text-muted)}`;

  let data = { strategies: {}, assignments: {} };
  let projects = [];
  let selected = '';
  let revA = '';
  let revB = '';

  async function api(path, opts) {
    const r = await fetch(path, opts);
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.ok === false) throw new Error((j.errors && j.errors.join('; ')) || j.error || `request failed (${r.status})`);
    return j;
  }
  function setStatus(msg, cls) {
    const el = byId('strat-status');
    if (!el) return;
    el.textContent = msg;
    el.className = 'strat-status' + (cls ? ' ' + cls : '');
  }

  function strategyOptions() {
    return Object.keys(data.strategies).sort().map((n) => `<option value="${esc(n)}"${n === selected ? ' selected' : ''}>${esc(n)}</option>`).join('');
  }
  function revOptions(revs, cur) {
    return (revs || []).map((n) => `<option value="${n}"${String(n) === String(cur) ? ' selected' : ''}>rev-${n}</option>`).join('');
  }

  function renderAssignments() {
    const rows = Object.entries(data.assignments);
    if (!rows.length) return '<span>no project assignments; every project uses the global roles.</span>';
    return rows.map(([p, a]) => `<span><b>${esc(p)}</b> → ${esc(a.strategy)} rev-${esc(a.revision)}</span>`).join(' ');
  }

  function render() {
    const host = byId('strat-bar');
    if (!host) return;
    const revs = selected && data.strategies[selected] ? data.strategies[selected].revisions : [];
    if (selected && !revs.includes(Number(revA))) revA = revs.length ? String(Math.max(...revs)) : '';
    const revsB = revOptions(revs, revB || revA);
    host.innerHTML = `
      <div class="strat-row">
        <label for="strat-sel">Strategy</label>
        <select id="strat-sel">${strategyOptions()}<option value="">— new —</option></select>
        <input id="strat-name" placeholder="name" value="${esc(selected && !data.strategies[selected] ? selected : '')}" size="12">
        <label for="strat-rev">Revision</label>
        <select id="strat-rev">${revOptions(revs, revA)}</select>
        <button id="strat-save" type="button">Save snapshot from global</button>
        <button id="strat-diff-btn" type="button">Compare</button>
      </div>
      <div class="strat-row" id="strat-policy-row">
        <label>Decision</label>
        <select id="strat-primary"><option value="jev-decision">JEV</option><option value="ms-decision">MS Decision</option></select>
        <label>Reviewer</label>
        <select id="strat-revpol">${REVIEWER_POLICIES.map((p) => `<option>${p}</option>`).join('')}</select>
        <label>Minutes</label><input id="strat-mins" size="4" value="30">
        <label>Cost</label><input id="strat-cost" size="4" value="5">
        <label>Reverify d</label><input id="strat-reverify" size="3" value="14">
        <input id="strat-desc" placeholder="description" size="20">
      </div>
      <div class="strat-row">
        <label for="strat-proj">Assign</label>
        <select id="strat-proj">${projects.map((p) => `<option>${esc(p)}</option>`).join('')}</select>
        <button id="strat-assign" type="button">Assign revision</button>
        <button id="strat-clear" type="button">Clear (back to global)</button>
      </div>
      <div class="strat-assign" id="strat-assignments">${renderAssignments()}</div>
      <div id="strat-diff-out"></div>
      <div class="strat-status" id="strat-status"></div>`;
    byId('strat-sel').addEventListener('change', (e) => { selected = e.target.value; revB = ''; load(false); });
    byId('strat-save').addEventListener('click', saveSnapshot);
    byId('strat-diff-btn').addEventListener('click', compare);
    byId('strat-assign').addEventListener('click', () => assign(false));
    byId('strat-clear').addEventListener('click', () => assign(true));
  }

  async function load(renderBar) {
    const [s, st] = await Promise.all([
      api('/api/strategies').catch((e) => { setStatus(String(e.message || e), 'err'); return null; }),
      fetch('/api/state').then((r) => r.json()).catch(() => null)
    ]);
    if (s) data = { strategies: s.strategies || {}, assignments: s.assignments || {} };
    if (st && Array.isArray(st.scan && st.scan.projects)) projects = st.scan.projects.map((p) => p.name);
    if (!selected || !data.strategies[selected]) selected = Object.keys(data.strategies).sort()[0] || '';
    if (renderBar !== false) render();
    else render();
  }

  async function saveSnapshot() {
    const nameInput = byId('strat-name');
    const name = (selected && data.strategies[selected]) ? selected : (nameInput.value || '').trim();
    if (!name) { setStatus('name the new strategy first.', 'err'); return; }
    setStatus('saving…');
    try {
      const [global, prof] = await Promise.all([
        api('/api/roles'),
        api('/api/roles/orchestrator-profiles').catch(() => null)
      ]);
      const rolesDoc = { roles: global.roles || {} };
      if (prof && prof.profiles) {
        rolesDoc.orchestratorProfiles = prof.profiles;
        if (prof.default) rolesDoc.defaultOrchestratorProfile = prof.default;
      }
      const policy = {
        decision: { primary: byId('strat-primary').value, highImpactHoldOnEscalate: true },
        execution: { maxDirectExecutionMinutes: Number(byId('strat-mins').value), maxDirectExecutionCostUsd: Number(byId('strat-cost').value) },
        validation: { reviewerPolicy: byId('strat-revpol').value, reverifyDays: Number(byId('strat-reverify').value) }
      };
      const desc = byId('strat-desc').value || '';
      if (!data.strategies[name]) {
        await api('/api/strategies', { method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name, description: desc }) });
      }
      const saved = await api(`/api/strategies/${encodeURIComponent(name)}/revisions`, { method: 'POST',
        headers: { 'content-type': 'application/json' }, body: JSON.stringify({ roles: rolesDoc, policy, description: desc }) });
      selected = name;
      await load();
      setStatus(`saved ${name} rev-${saved.revision}.`, 'ok');
    } catch (e) { setStatus(String(e.message || e), 'err'); }
  }

  async function compare() {
    const a = byId('strat-rev').value;
    const b = (revB = revB && revB !== a ? revB : prompt('Compare rev-' + a + ' with rev (number):', a) || a);
    if (!selected) return;
    setStatus('comparing…');
    try {
      const d = await api(`/api/strategies/${encodeURIComponent(selected)}/diff?from=${encodeURIComponent(a)}&to=${encodeURIComponent(b)}`);
      revB = String(b);
      const out = byId('strat-diff-out');
      if (!d.changes.length) { out.innerHTML = '<span class="strat-status">no differences.</span>'; }
      else {
        out.innerHTML = `<table class="strat-diff"><tr><th>path</th><th>rev-${esc(a)}</th><th>rev-${esc(b)}</th></tr>` +
          d.changes.map((c) => `<tr><td>${esc(c.path)}</td><td>${esc(JSON.stringify(c.from))}</td><td>${esc(JSON.stringify(c.to))}</td></tr>`).join('') + '</table>';
      }
      setStatus('', '');
    } catch (e) { setStatus(String(e.message || e), 'err'); }
  }

  async function assign(clear) {
    const project = byId('strat-proj').value;
    if (!project) return;
    setStatus('assigning…');
    try {
      const body = clear ? { project, strategy: null } : { project, strategy: selected, revision: Number(byId('strat-rev').value) };
      await api('/api/strategies/assign', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      await load();
      setStatus(clear ? `${project} is back on the global roles.` : `${project} → ${selected} rev-${body.revision}.`, 'ok');
    } catch (e) { setStatus(String(e.message || e), 'err'); }
  }

  if (hasDom) document.addEventListener('DOMContentLoaded', () => {
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);
    const panel = document.querySelector('.roles-center');
    if (!panel) return;
    const bar = document.createElement('div');
    bar.className = 'strat-bar';
    bar.id = 'strat-bar';
    panel.insertBefore(bar, panel.firstChild);
    load();
  });
})();
