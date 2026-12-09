// Settings → AI Strategies section. Self-contained; mounts above the role
// cards and talks only to the /api/strategies endpoints (list, detail,
// revisions, diff, assign) plus /api/roles/document (snapshot source for new
// strategies) and /api/state (project names). New-strategy snapshots come
// from the SAVED global roles, never from unsaved card edits; saving into an
// existing strategy starts from its loaded revision's stored roles and
// changes only policy and description. Compare and the detail panel render
// stored data, never invented content.
(function () {
  'use strict';
  const hasDom = typeof document !== 'undefined' && document && typeof document.addEventListener === 'function';
  const byId = (id) => (hasDom && typeof document.getElementById === 'function' ? document.getElementById(id) : null);
  const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const REVIEWER_POLICIES = ['disabled', 'advisory', 'automatic', 'mandatory'];
  const ROLE_LABELS = { orchestrator: 'Orchestrator', hermes: 'Hermes', 'jev-decision': 'JEV', 'ms-decision': 'MS Decision', reviewer: 'Reviewer' };

  // Inline icons: stroke = currentColor so they follow every theme.
  const I = (body) => `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
  const ICONS = {
    strategy: I('<path d="M8 1.8l6 3-6 3-6-3z"/><path d="M2 7.8l6 3 6-3"/><path d="M2 10.8l6 3 6-3"/>'),
    revision: I('<circle cx="4.5" cy="4.5" r="2"/><circle cx="4.5" cy="11.5" r="2"/><path d="M4.5 6.5v3M4.5 4.5h5a2 2 0 0 1 0 4H7"/>'),
    snapshot: I('<rect x="1.8" y="4.5" width="12.4" height="8.5" rx="1.5"/><circle cx="8" cy="8.7" r="2.4"/><path d="M5.5 4.5l1-2h3l1 2"/>'),
    compare: I('<rect x="1.8" y="2.5" width="12.4" height="11" rx="1.5"/><path d="M8 2.5v11"/>'),
    assign: I('<path d="M6.5 9.5a3 3 0 0 0 4.2 0l2-2a3 3 0 0 0-4.2-4.2l-1 1"/><path d="M9.5 6.5a3 3 0 0 0-4.2 0l-2 2a3 3 0 0 0 4.2 4.2l1-1"/>'),
    clear: I('<path d="M3 8a5 5 0 1 0 1.5-3.5"/><path d="M3 3v3.5h3.5"/>'),
    project: I('<path d="M1.8 4.5a1 1 0 0 1 1-1h3l1.5 2h5.9a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-10.4a1 1 0 0 1-1-1z"/>'),
    warn: I('<path d="M8 1.8L14.5 13.5h-13z"/><path d="M8 6v3.5"/><circle cx="8" cy="11.5" r="0.2"/>'),
    ok: I('<path d="M2.5 8.5l3.5 3.5 7-8"/>'),
    info: I('<circle cx="8" cy="8" r="6.2"/><path d="M8 7.2V11"/><circle cx="8" cy="5" r="0.2"/>'),
    policy: I('<path d="M8 1.8v2.2M8 12.3v2.2M1.5 8h2.2M12.3 8h2.2"/><circle cx="8" cy="8" r="2.2"/>')
  };

  const CSS = `
  .strat-bar{border:1px solid var(--border);border-radius:10px;background:var(--panel);padding:10px 12px;margin-bottom:12px;display:grid;gap:10px}
  .strat-head{display:flex;gap:8px;align-items:center}
  .strat-head .strat-ic{color:var(--violet);display:inline-flex}
  .strat-head h3{margin:0;font-size:14px;font-weight:700}
  .strat-count{font:11px var(--font-mono);color:var(--text-muted);border:1px solid var(--border);border-radius:99px;padding:1px 8px;background:var(--control-bg)}
  .strat-sub{font-size:12px;color:var(--text-muted);margin:-6px 0 0}
  .strat-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
  .strat-row label{font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.4px;display:inline-flex;align-items:center;gap:4px}
  .strat-row label svg{color:var(--text-muted)}
  .strat-bar select,.strat-bar input{background:var(--input-bg,var(--control-bg));color:var(--input-color,var(--text-primary));border:1px solid var(--border);border-radius:6px;padding:6px 8px;font-size:13px;min-width:0}
  .strat-bar button{background:transparent;border:1px solid var(--border);border-radius:6px;color:var(--text-primary);font-size:12px;padding:6px 10px;cursor:pointer;display:inline-flex;align-items:center;gap:6px}
  .strat-bar button:hover{border-color:var(--selection)}
  .strat-bar button:disabled{opacity:.5;cursor:default}
  .strat-meta{font-size:12px;color:var(--text-muted);display:flex;flex-wrap:wrap;gap:4px 12px;align-items:center}
  .strat-meta b{color:var(--text-secondary);font-weight:600}
  .strat-detail{border:1px solid var(--border);border-radius:8px;padding:8px 10px;display:grid;gap:8px;background:var(--control-bg)}
  .strat-detail h4{margin:0;font-size:12px;font-weight:600;display:flex;align-items:center;gap:6px}
  .strat-chips{display:flex;flex-wrap:wrap;gap:6px}
  .strat-chip{display:inline-flex;align-items:center;gap:6px;font-size:12px;border:1px solid var(--border);border-radius:99px;padding:2px 10px;background:var(--panel)}
  .strat-chip b{font-weight:600}
  .strat-chip small{color:var(--text-muted);font-family:var(--font-mono)}
  .strat-warn{display:flex;gap:8px;align-items:flex-start;font-size:12px;color:var(--amber);border:1px solid var(--amber);border-radius:8px;padding:6px 10px;background:color-mix(in srgb,var(--amber) 10%,transparent)}
  .strat-warn ul{margin:0;padding-left:16px}
  .strat-status{font-size:12px;color:var(--text-muted);display:flex;align-items:center;gap:6px;min-height:18px}
  .strat-status.err{color:var(--error)}
  .strat-status.ok{color:var(--success)}
  .strat-diff{width:100%;border-collapse:collapse;font-size:12px}
  .strat-diff th{text-align:left;color:var(--text-muted);font-weight:400;padding:4px 8px;border-bottom:1px solid var(--border)}
  .strat-diff td{padding:4px 8px;border-bottom:1px solid var(--border);font-family:var(--font-mono)}
  .strat-assign{display:flex;flex-wrap:wrap;gap:6px 12px;align-items:center;font-size:12px;color:var(--text-muted)}
  .strat-assign .as-item{display:inline-flex;align-items:center;gap:6px}
  .strat-assign .as-item svg{color:var(--cyan)}`;

  let data = { strategies: {}, assignments: {} };
  let projects = [];
  let selected = '';
  // S3: choosing "new" is an explicit mode, not an empty selection. load()
  // must not reselect an existing strategy while it is on, and saveSnapshot
  // must not save into one.
  let isNew = false;
  let revA = '';
  let revB = '';
  let detail = null;

  async function api(path, opts) {
    const r = await fetch(path, opts);
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.ok === false) throw new Error((j.errors && j.errors.join('; ')) || j.error || `request failed (${r.status})`);
    return j;
  }
  function setStatus(msg, cls, icon) {
    const el = byId('strat-status');
    if (!el) return;
    el.innerHTML = (icon ? ICONS[icon] || '' : '') + `<span>${esc(msg)}</span>`;
    el.className = 'strat-status' + (cls ? ' ' + cls : '');
  }

  function strategyOptions() {
    return Object.keys(data.strategies).sort().map((n) => `<option value="${esc(n)}"${n === selected ? ' selected' : ''}>${esc(n)}</option>`).join('');
  }
  function revOptions(revs, cur) {
    return (revs || []).map((n) => `<option value="${n}"${String(n) === String(cur) ? ' selected' : ''}>rev-${n}</option>`).join('');
  }

  function roleChips(roles) {
    const r = (roles && roles.roles) || {};
    return Object.keys(ROLE_LABELS).map((id) => {
      const c = r[id] || {};
      const model = c.model || '—';
      const prov = c.provider || '—';
      const fb = Array.isArray(c.fallback) && c.fallback.length ? ` +${c.fallback.length} fallback` : '';
      return `<span class="strat-chip" title="${esc(prov)}"><b>${esc(ROLE_LABELS[id])}</b><small>${esc(model)}${esc(fb)}</small></span>`;
    }).join('');
  }
  function policyChips(policy) {
    const p = policy || {};
    const d = p.decision || {}, e = p.execution || {}, v = p.validation || {};
    const engine = d.primary === 'ms-decision' ? 'MS Decision' : 'JEV';
    return `<span class="strat-chip" title="First decision engine"><b>Decision</b><small>${esc(engine)}${d.highImpactHoldOnEscalate === false ? '' : ' · hold on escalate'}</small></span>` +
      `<span class="strat-chip" title="Direct-implementation budget"><b>Budget</b><small>${esc(e.maxDirectExecutionMinutes)} min · $${esc(e.maxDirectExecutionCostUsd)}</small></span>` +
      `<span class="strat-chip" title="Review strictness"><b>Review</b><small>${esc(v.reviewerPolicy)} · reverify ${esc(v.reverifyDays)}d</small></span>`;
  }

  function renderDetail() {
    if (!detail || !detail.revision) return '<span class="strat-meta">Select a strategy to see its roles, policy and warnings.</span>';
    const rev = detail.revision;
    const warns = (rev.provenance && rev.provenance.warnings) || [];
    return `<div class="strat-detail">
      <h4>${ICONS.info} rev-${esc(rev.revision)}${rev.description ? ` — ${esc(rev.description)}` : ''}</h4>
      <div class="strat-chips">${roleChips(rev.roles)}${policyChips(rev.policy)}</div>
      ${warns.length ? `<div class="strat-warn">${ICONS.warn}<span><b>${warns.length} drift warning${warns.length > 1 ? 's' : ''}</b> (migrated verbatim from global roles)<ul>${warns.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></span></div>` : ''}
    </div>`;
  }

  function renderAssignments() {
    const rows = Object.entries(data.assignments);
    if (!rows.length) return '<span>no project assignments; every project uses the global roles.</span>';
    return rows.map(([p, a]) => `<span class="as-item">${ICONS.assign}<span><b>${esc(p)}</b> → ${esc(a.strategy)} rev-${esc(a.revision)}</span></span>`).join('');
  }

  function strategyMeta() {
    if (!selected || !data.strategies[selected]) return '<span>Create the first snapshot: name it below, set the policy, save.</span>';
    const m = data.strategies[selected];
    return `<span><b>${esc(selected)}</b></span><span>${esc(m.description || 'no description')}</span>` +
      `<span>${(m.revisions || []).length} revision${(m.revisions || []).length === 1 ? '' : 's'} · latest rev-${esc(m.latest)} · updated ${esc((m.updated || '').slice(0, 10))}</span>`;
  }

  function render() {
    const host = byId('strat-bar');
    if (!host) return;
    const revs = selected && data.strategies[selected] ? data.strategies[selected].revisions : [];
    if (selected && !revs.includes(Number(revA))) revA = revs.length ? String(Math.max(...revs)) : '';
    if (!revB || !revs.includes(Number(revB))) revB = revA && revs.length > 1 ? String(Math.max(...revs.filter((n) => String(n) !== String(revA)))) : revA;
    host.innerHTML = `
      <div class="strat-head"><span class="strat-ic">${ICONS.strategy}</span><h3>AI Strategies</h3><span class="strat-count">${Object.keys(data.strategies).length}</span></div>
      <p class="strat-sub">Versioned role configuration per project. Snapshots come from the saved global roles; only the latest revision is assignable.</p>
      <div class="strat-row">
        <label for="strat-sel">${ICONS.strategy} Strategy</label>
        <select id="strat-sel">${strategyOptions()}<option value=""${isNew ? ' selected' : ''}>— new —</option></select>
        <input id="strat-name" placeholder="new strategy name" value="" size="16">
        <label for="strat-rev">${ICONS.revision} Revision</label>
        <select id="strat-rev">${revOptions(revs, revA)}</select>
      </div>
      <div class="strat-meta">${strategyMeta()}</div>
      <div id="strat-detail">${renderDetail()}</div>
      <div class="strat-row" id="strat-policy-row">
        <label>${ICONS.policy} Decision</label>
        <select id="strat-primary"><option value="jev-decision">JEV first</option><option value="ms-decision">MS Decision first</option></select>
        <label>Reviewer</label>
        <select id="strat-revpol">${REVIEWER_POLICIES.map((p) => `<option>${p}</option>`).join('')}</select>
        <label>Minutes</label><input id="strat-mins" size="4" value="30" title="Direct-implementation time budget">
        <label>Cost</label><input id="strat-cost" size="4" value="5" title="Direct-implementation cost budget (USD)">
        <label>Reverify d</label><input id="strat-reverify" size="3" value="14" title="Lane re-verification freshness window">
        <input id="strat-desc" placeholder="revision description" size="22">
        <button id="strat-save" type="button">${ICONS.snapshot} Save snapshot from global</button>
      </div>
      <div class="strat-row">
        <label for="strat-rev-b">${ICONS.compare} Compare</label>
        <select id="strat-rev-a">${revOptions(revs, revA)}</select>
        <span class="strat-meta">with</span>
        <select id="strat-rev-b">${revOptions(revs, revB)}</select>
        <button id="strat-diff-btn" type="button">${ICONS.compare} Compare revisions</button>
      </div>
      <div id="strat-diff-out"></div>
      <div class="strat-row">
        <label for="strat-proj">${ICONS.project} Assign</label>
        <select id="strat-proj">${projects.map((p) => `<option>${esc(p)}</option>`).join('')}</select>
        <button id="strat-assign" type="button">${ICONS.assign} Assign revision</button>
        <button id="strat-clear" type="button">${ICONS.clear} Clear (back to global)</button>
      </div>
      <div class="strat-assign" id="strat-assignments">${renderAssignments()}</div>
      <div class="strat-status" id="strat-status"></div>`;
    // S3: picking "new" enters new-strategy mode and renders locally — it must
    // not reload into the first existing strategy (load() reselects when no
    // strategy is selected), or the typed name would be ignored and the save
    // would land in that existing strategy.
    byId('strat-sel').addEventListener('change', (e) => {
      isNew = (e.target.value === '');
      selected = isNew ? '' : e.target.value;
      revB = ''; detail = null;
      if (isNew) render(); else load();
    });
    byId('strat-rev').addEventListener('change', (e) => { revA = e.target.value; render(); });
    byId('strat-rev-a').addEventListener('change', (e) => { revA = e.target.value; render(); });
    byId('strat-rev-b').addEventListener('change', (e) => { revB = e.target.value; });
    byId('strat-save').addEventListener('click', saveSnapshot);
    byId('strat-diff-btn').addEventListener('click', compare);
    byId('strat-assign').addEventListener('click', () => assign(false));
    byId('strat-clear').addEventListener('click', () => assign(true));
  }

  async function load() {
    try {
      const [s, st] = await Promise.all([
        api('/api/strategies'),
        fetch('/api/state').then((r) => r.json()).catch(() => null)
      ]);
      data = { strategies: s.strategies || {}, assignments: s.assignments || {} };
      if (st && Array.isArray(st.scan && st.scan.projects)) projects = st.scan.projects.map((p) => p.name);
      // S3: never reselect while the user is naming a new strategy.
      if (!isNew && (!selected || !data.strategies[selected])) selected = Object.keys(data.strategies).sort()[0] || '';
      detail = null;
      if (selected) {
        try { detail = await api(`/api/strategies/${encodeURIComponent(selected)}`); } catch { detail = null; }
      }
    } catch (e) { setStatus(String(e.message || e), 'err', 'warn'); }
    render();
  }

  async function saveSnapshot() {
    // S3: only an explicitly selected existing strategy saves into itself;
    // new-strategy mode always uses the typed name.
    const name = (!isNew && selected && data.strategies[selected]) ? selected : (byId('strat-name').value || '').trim();
    if (!name) { setStatus('name the new strategy first.', 'err', 'warn'); return; }
    if (!/^[a-z0-9-]{1,32}$/.test(name)) { setStatus('names use 1–32 lowercase letters, digits or hyphens.', 'err', 'warn'); return; }
    setStatus('saving…', '', 'info');
    try {
      // B1: saving into an existing strategy starts from its LOADED revision's
      // stored roles document (the one shown in the detail panel) — roles map
      // plus every stored profile family — and changes only the edited policy
      // and description fields, so the global roles never overwrite it. Only a
      // new strategy snapshots the WHOLE saved global roles document (S4):
      // roles map plus every stored profile family (orchestratorProfiles,
      // decisionProfiles, reviewerProfiles) and their defaults, so a snapshot
      // never drops dedicated-reviewer or default-decision configuration. Only
      // the edited fields (policy, description) change. The document endpoint
      // carries stored fields only, never synthetic defaults.
      let rolesDoc;
      if (data.strategies[name]) {
        const loaded = (detail && detail.name === name && detail.revision && detail.revision.roles)
          ? detail
          : await api(`/api/strategies/${encodeURIComponent(name)}`);
        if (!loaded || !loaded.revision || !loaded.revision.roles) {
          throw new Error(`revision for "${name}" did not load; not saving.`);
        }
        detail = loaded;
        rolesDoc = JSON.parse(JSON.stringify(loaded.revision.roles));
      } else {
        const doc = await api('/api/roles/document');
        const docBody = (doc && doc.document) || {};
        rolesDoc = { roles: docBody.roles || {} };
        for (const key of ['orchestratorProfiles', 'defaultOrchestratorProfile',
          'decisionProfiles', 'defaultDecisionProfile',
          'reviewerProfiles', 'defaultReviewerProfile', 'invalidReviewerProfiles']) {
          if (docBody[key] !== undefined) rolesDoc[key] = docBody[key];
        }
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
      isNew = false;
      revA = String(saved.revision);
      await load();
      setStatus(`saved ${name} rev-${saved.revision}.`, 'ok', 'ok');
    } catch (e) { setStatus(String(e.message || e), 'err', 'warn'); }
  }

  async function compare() {
    const a = byId('strat-rev-a').value || byId('strat-rev').value;
    const b = byId('strat-rev-b').value || a;
    revB = String(b);
    if (!selected) return;
    setStatus('comparing…', '', 'info');
    try {
      const d = await api(`/api/strategies/${encodeURIComponent(selected)}/diff?from=${encodeURIComponent(a)}&to=${encodeURIComponent(b)}`);
      const out = byId('strat-diff-out');
      if (!d.changes.length) { out.innerHTML = '<span class="strat-meta">no differences.</span>'; }
      else {
        out.innerHTML = `<table class="strat-diff"><tr><th>path</th><th>rev-${esc(a)}</th><th>rev-${esc(b)}</th></tr>` +
          d.changes.map((c) => `<tr><td>${esc(c.path)}</td><td>${esc(JSON.stringify(c.from))}</td><td>${esc(JSON.stringify(c.to))}</td></tr>`).join('') + '</table>';
      }
      setStatus(`rev-${esc(a)} vs rev-${esc(b)}: ${d.changes.length} change${d.changes.length === 1 ? '' : 's'}.`, '', 'compare');
    } catch (e) { setStatus(String(e.message || e), 'err', 'warn'); }
  }

  async function assign(clear) {
    const project = byId('strat-proj').value;
    if (!project) return;
    setStatus('assigning…', '', 'info');
    try {
      const rev = Number(byId('strat-rev').value);
      const body = clear ? { project, strategy: null } : { project, strategy: selected, revision: rev };
      await api('/api/strategies/assign', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      await load();
      setStatus(clear ? `${project} is back on the global roles.` : `${project} → ${selected} rev-${rev}.`, 'ok', 'ok');
    } catch (e) { setStatus(String(e.message || e), 'err', 'warn'); }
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
