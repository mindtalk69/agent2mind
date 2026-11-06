let S = null;
let ARCH_PROJECT = '';
let ARCH_TIMER = null;
let ARCH_TOOLING = '';
let ARCH_PLAN = null;
let ARCH_CONTROLLER = 'opus';
try { const c = localStorage.getItem('a2m-controller'); if (c === 'opus' || c === 'fable') ARCH_CONTROLLER = c; } catch {}
const ORID = (id) => (id || '').replace(/^openrouter\//, '');
const orModel = (id) => (S?.openrouter?.models?.models || []).find((m) => m.id === ORID(id));
// Human-set rates in data/strategy.json are a real source, not a guess; prefer
// the live catalog price, then fall back to these USD-per-1M-token rates.
const strategyPrice = (id) => {
  const prices = S?.strategy?.prices || {};
  const p = id && (prices[ORID(id)] || prices[id]);
  if (!p || !Number.isFinite(Number(p.in)) || !Number.isFinite(Number(p.out))) return null;
  return { promptPerM: Number(p.in), completionPerM: Number(p.out), free: false };
};
const fmt$ = (n) => '$' + (n >= 100 ? n.toFixed(0) : n >= 1 ? n.toFixed(2) : n.toFixed(3));
const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const human = (n) => (n >= 1e9 ? (n / 1e9).toFixed(2) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(n ?? 0));
const short = (v, n = 26) => { const s = String(v ?? '—'); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const WHY = {
  billing: 'top up credits, or move the lane to a free/hosted model',
  auth: 're-login that CLI, then re-run one tiny task to confirm',
  model: 'model removed or at capacity — pick another id',
  timeout: 'task too large: split it, or raise --timeout',
  process: 'read the worker log before resending the same task',
  scope: 'brief too vague: name the exact files and acceptance check',
  repair: 'you repaired it by hand — tighten the acceptance criteria',
  slow: 'not a failure, but budget the time'
};

async function load(refresh) {
  const r = await fetch('/api/state' + (refresh ? '?refresh=1' : ''));
  S = await r.json();
  render();
}

function render() {
  $('#machine').textContent = S.scan.home;
  $('#orca').textContent = 'orca ' + (S.scan.orca || 'n/a');
  $('#stamp').textContent = 'scanned ' + new Date(S.scan.generatedAt).toLocaleTimeString();
  if (!S.scan.agentHomeWritable) $('#machine').textContent += ' · read-only (preview only)';
  renderKPIs();
  renderFleet();
  renderReasons();
  renderSpend();
  renderProjects();
  renderTooling();
  renderArchitecture();
  renderPlan(S.plan);
  animate();
}

function renderKPIs() {
  const h = S.health.totals;
  const scored = Object.values(S.health.agents).filter((a) => a.score != null);
  const avg = scored.length ? Math.round(scored.reduce((s, a) => s + a.score, 0) / scored.length) : 0;
  const gate = S.gate;
  const tiles = [
    { v: S.summary.ready + '/' + S.summary.agents, l: 'agents ready', s: 'resolvable on PATH' },
    { v: avg, l: 'fleet health', s: 'weighted, last 20 dispatches' },
    { v: S.summary.dispatches, l: 'dispatches logged', s: S.summary.projects + ' projects' },
    { v: gate ? Math.round((gate.accept / Math.max(1, gate.runs)) * 100) + '%' : '—', l: 'gate accept', s: gate ? gate.runs + ' runs' : 'no gate log' },
    { v: human(S.spend.total.total), l: 'tokens observed', s: human(S.spend.total.input) + ' in / ' + human(S.spend.total.output) + ' out' }
  ];
  $('#kpis').innerHTML = tiles.map((t) => `<div class="kpi"><div class="v" data-count="${typeof t.v === 'number' ? t.v : ''}">${esc(t.v)}</div><div class="l">${esc(t.l)}</div><div class="s">${esc(t.s)}</div></div>`).join('');
}

function renderFleet() {
  const strat = Object.fromEntries(S.strategy.agents.map((a) => [a.id, a]));
  $('#fleet').innerHTML = S.scan.agents.map((a) => {
    const s = strat[a.id] || { model: '', extraFlags: '' };
    const h = S.health.agents[a.id] || {};
    const drift = s.model && a.model.value && s.model !== a.model.value;
    const vendorManaged = !a.flag || (a.openrouter === 'vendor' && !(a.models || []).length);
    const setupError = !a.ready || a.dispatchable === false;
    const softSetup = !setupError && !vendorManaged && (!a.flagVerified || !a.model.value);
    const isNew = a.source === 'scan';
    const cls = ['card', !a.ready ? 'off' : '', setupError ? 'error' : '', softSetup ? 'attention' : '', isNew ? 'new' : ''].filter(Boolean).join(' ');
    const dotCls = setupError ? 'error' : softSetup ? 'attention' : drift ? 'drift' : 'ok';
    const reasons = Object.entries(h.reasons || {}).sort((x, y) => y[1] - x[1]).slice(0, 3);
    const capacity = (S.capabilities?.agents || []).find((x) => x.id === a.id)?.capacity || null;
    const score = h.score ?? 0;
    const C = 113;
    const nativeOpts = (a.models || []).filter((m) => !orModel(m)).map((m) => `<option value="${esc(m)}">${esc(m)}</option>`).join('');
    const canOR = a.openrouter === 'native' || a.openrouter === 'supported';
    const orOpts = !canOR ? '' : (S.openrouter?.models?.models || []).slice(0, 400).map((m) => {
      const val = (a.orPrefix || '') + m.id;
      const price = m.free ? 'free' : fmt$(m.promptPerM) + '/' + fmt$(m.completionPerM) + ' per 1M';
      return `<option value="${esc(val)}">${esc(m.name)} · ${esc(price)}</option>`;
    }).join('');
    // options are built by the picker modal (openPicker), not by a datalist
    const chosen = orModel(s.model || a.model.value || '');
    const priceLine = chosen ? (chosen.free ? 'free tier' : fmt$(chosen.promptPerM) + ' in / ' + fmt$(chosen.completionPerM) + ' out per 1M') : '';
    return `<div class="card ${cls}" data-agent="${esc(a.id)}">
      <div class="hd"><span class="dot ${dotCls}"></span><span class="name">${esc(a.id)}</span><span class="lane">${esc(a.lane)}</span>
        <button class="x" data-remove="${esc(a.id)}" title="remove from roster">×</button></div>
      <div>
        <div class="lbl"><span>model</span><span class="src">${esc(a.model.source || '')}</span></div>
        ${vendorManaged
          ? `<div class="vendor-model" title="${esc(a.orNote || 'configured by the vendor CLI')}"><span>vendor-managed</span><span class="src">own auth</span></div>`
          : `<button type="button" class="pickerbtn" data-pick="${esc(a.id)}" title="Choose the model written to ${esc(a.flagsVar)}; auto-save keeps it in strategy, Apply writes the files">
          <span class="pv">${esc(s.model || a.model.value || 'choose a model')}</span><span class="caret">▾</span>
        </button>`}
        <div class="src" style="margin-top:4px">${a.openrouter === 'vendor' ? '⛔ ' + esc(a.orNote) : a.openrouter === 'proxy' ? '⚠ ' + esc(a.orNote) + ' — not offered' : priceLine || (canOR ? 'openrouter models available' : esc(a.orNote || ''))}</div>
      </div>
      <div>
        <div class="lbl"><span>extra flags</span><span class="src">${esc(a.flagsVar)}</span></div>
        <input data-field="extraFlags" value="${esc(s.extraFlags || '')}" placeholder="e.g. --effort high" title="Raw CLI flags appended after the model flag; auto-save, then Apply writes them to env.sh and project files" />
        <div class="src" style="margin-top:5px">→ ${esc(preview(s, a))}</div>
      </div>
      <div class="ft">
        <svg class="ring" viewBox="0 0 44 44"><circle class="bg" cx="22" cy="22" r="18"></circle>
          <circle class="fg" cx="22" cy="22" r="18" data-score="${score}" stroke-dasharray="${C}" stroke-dashoffset="${C}"></circle></svg>
        <div class="chips">
          ${!a.ready ? '<span class="tag bad">not on PATH</span>' : ''}
          ${isNew ? '<span class="tag new">scanned · new</span>' : ''}
          ${setupError ? '<span class="tag bad">setup required</span>' : softSetup ? '<span class="tag warn">needs setup</span>' : ''}
          ${a.dispatchable === false ? '<span class="tag bad">dispatch unsupported</span>' : ''}
          ${drift ? `<span class="tag">observed ${esc(a.model.value)}</span>` : ''}
          ${a.flagVerified ? '' : '<span class="tag warn">flag unverified</span>'}
          ${a.catalogAgeDays != null && a.catalogAgeDays > 7 ? `<span class="tag warn">catalog ${a.catalogAgeDays}d old</span>` : ''}
          ${a.research && a.research.status !== 'fixed' ? '<span class="tag bad">headless unverified</span>' : ''}
          ${capacity ? `<span class="tag ${capacity.status === 'busy' ? 'warn' : 'ok'}">${esc(capacity.status)}${capacity.activeRuns ? ' ' + capacity.activeRuns : ''}</span>` : ''}
          ${capacity?.provider ? `<span class="tag">${esc(capacity.provider)}</span>` : ''}
          ${capacity && capacity.tokenHeadroom !== 'unknown' ? `<span class="tag ${capacity.tokenHeadroom === 'exhausted' ? 'bad' : 'warn'}">tokens ${esc(capacity.tokenHeadroom)}</span>` : ''}
          ${reasons.map(([k, v]) => `<span class="tag ${k === 'billing' || k === 'auth' || k === 'model' ? 'bad' : k === 'timeout' || k === 'scope' ? 'warn' : ''}">${esc(k)} ${v}</span>`).join('')}
          ${h.lastDate ? `<span class="tag">${esc(h.lastDate)}</span>` : '<span class="tag">no history</span>'}
        </div>
      </div>
      <div class="card-actions"><button type="button" class="btn ghost mini" data-verify="${esc(a.id)}" title="Run static checks and get copyable manual steps for anything outside agent2mind">Verify</button></div>
      <div class="src dispatch">${h.dispatches || 0} dispatches${h.trend != null ? ` · trend ${h.trend > 0 ? '+' : ''}${h.trend}` : ''}</div>
      ${providerMark(a, s.model || a.model.value)}
    </div>`;
  }).join('');
  renderFleetModels();
  $('#fleet-note').textContent = S.summary.drift.length ? 'drift: ' + S.summary.drift.join(', ') : 'in sync with observed config';
}

const FLEET_MODELS = [
  { family: 'Qwen', tone: 'qwen', prefix: 'qwen/', prefer: ['qwen/qwen3-coder-30b-a3b-instruct', 'qwen/qwen3-coder-flash'] },
  { family: 'MiniMax', tone: 'minimax', prefix: 'minimax/', prefer: ['minimax/minimax-m3.1-flash'] },
  { family: 'Kimi', tone: 'kimi', prefix: 'moonshotai/', prefer: ['moonshotai/kimi-k2.7-code'] }
];

function fmtCtx(n) {
  if (!n) return '';
  return n >= 1e6 ? (n / 1e6).toFixed(n % 1e6 ? 1 : 0) + 'M' : Math.round(n / 1e3) + 'k';
}

// Qwen, MiniMax and Kimi are models, not CLIs: the fleet reaches them through
// pi/opencode on OpenRouter. They stay visible even when the catalog has no
// matching id (a catalog miss is amber, not hidden), with a family color.
function renderFleetModels() {
  const el = $('#fleet-models');
  if (!el) return;
  const all = S.openrouter?.models?.models || [];
  const groups = FLEET_MODELS.map(({ family, tone, prefix, prefer }) => {
    let rows = prefer.map((id) => all.find((m) => m.id === id)).filter(Boolean);
    if (!rows.length) {
      const cheap = all.filter((m) => String(m.id).startsWith(prefix))
        .sort((a, b) => (a.promptPerM ?? 1e9) - (b.promptPerM ?? 1e9))[0];
      if (cheap) rows = [cheap];
    }
    return { family, tone, rows };
  });
  el.hidden = false;
  el.innerHTML = '<div class="fm-head">models<span>reachable through pi · opencode · color = family</span></div>'
    + groups.map((g) => `<div class="fm-group fm-${g.tone}"><b>${esc(g.family)}</b>${g.rows.length ? g.rows.map((m) => {
      const name = String(m.name || m.id).replace(/^[^:]+:\s*/, '');
      const price = m.free ? 'free' : fmt$(m.promptPerM) + '/' + fmt$(m.completionPerM);
      return `<span class="fm-chip fm-${g.tone}" title="${esc(m.id)}">${esc(name)}<em>${esc(price)}${m.context ? ' · ' + fmtCtx(m.context) : ''}</em></span>`;
    }).join('') : `<span class="fm-chip fm-${g.tone} missing" title="no ${esc(g.family)} model in the current catalog">not in catalog<em>refresh catalog</em></span>`}</div>`).join('');
}


// ---------- model picker ----------
let PK = { agent: null, search: "", freeOnly: false, provider: "", sort: "name" };

function modelRows(a) {
  const rows = [];
  const canOR = a.openrouter === "native" || a.openrouter === "supported";
  for (const m of a.models || []) if (!(S.openrouter?.models?.models || []).some((x) => x.id === ORID(m)))
    rows.push({ value: m, label: m, provider: "native", price: "inherited", free: false, context: null });
  if (canOR) for (const m of S.openrouter?.models?.models || []) rows.push({
    value: (a.orPrefix || "") + m.id, label: m.name, provider: m.id.split("/")[0],
    price: m.free ? "free" : fmt$(m.promptPerM) + " / " + fmt$(m.completionPerM),
    free: m.free, context: m.context, sortPrice: m.promptPerM
  });
  return rows;
}

function openPicker(agentId) {
  const a = S.scan.agents.find((x) => x.id === agentId);
  if (!a) return;
  PK = { agent: agentId, search: "", freeOnly: false, provider: "", sort: "name" };
  const catalogCount = S.openrouter?.models?.count || 0;
  const searchHint = catalogCount ? `search ${catalogCount} models — name, provider, id…` : 'search models — name, provider, id…';
  const el = $("#picker");
  el.hidden = false;
  el.innerHTML = [
    '<div class="modal-bg" data-close></div>',
    '<div class="modal-panel" role="dialog" aria-modal="true">',
    '  <div class="modal-head"><div><b>' + esc(a.id) + '</b> · ' + esc(a.lane) +
    ' <span class="src">' + esc(a.openrouter === "vendor" ? "vendor-locked" : "native + openrouter") + '</span></div>',
    '    <button class="x" data-close>×</button></div>',
    '  <input id="pk-search" class="pk-search" placeholder="' + esc(searchHint) + '" autocomplete="off" />',
    '  <div class="pk-filters">',
    '    <label class="chk"><input type="checkbox" id="pk-free" /> free only</label>',
    '    <select id="pk-provider"><option value="">all providers</option></select>',
    '    <select id="pk-sort"><option value="name">a → z</option><option value="price">cheapest first</option><option value="context">largest context</option></select>',
    '    <span class="hint" id="pk-count"></span>',
    '  </div>',
    '  <div class="pk-list" id="pk-list"></div>',
    '  <div class="pk-custom"><input id="pk-custom" placeholder="or paste a model id" /><button class="btn ghost" id="pk-custom-ok">use it</button></div>',
    '</div>'
  ].join("");
  renderPicker();
  const s = $("#pk-search"); if (s) s.focus();
}

function renderPicker() {
  const a = S.scan.agents.find((x) => x.id === PK.agent);
  if (!a) return;
  const all = modelRows(a);
  const provSel = $("#pk-provider");
  if (provSel && provSel.options.length <= 1) {
    const provs = [...new Set(all.map((r) => r.provider))].sort();
    provSel.innerHTML = '<option value="">all providers</option>' + provs.map((p) => '<option value="' + esc(p) + '">' + esc(p) + '</option>').join("");
    provSel.value = PK.provider;
  }
  const q = PK.search.toLowerCase();
  let rows = all.filter((r) => (!PK.freeOnly || r.free) && (!PK.provider || r.provider === PK.provider) &&
    (!q || r.value.toLowerCase().includes(q) || String(r.label).toLowerCase().includes(q)));
  rows.sort((x, y) => PK.sort === "price" ? (x.sortPrice ?? 1e9) - (y.sortPrice ?? 1e9)
    : PK.sort === "context" ? (y.context || 0) - (x.context || 0)
    : x.value.localeCompare(y.value));
  const current = (S.strategy.agents.find((x) => x.id === a.id) || {}).model || a.model.value;
  const shown = rows.slice(0, 300);
  $("#pk-list").innerHTML = shown.map((r) => {
    const ctx = r.context ? (r.context >= 1000 ? Math.round(r.context / 1000) + "k ctx" : r.context + " ctx") : "";
    return '<button class="pk-row' + (r.value === current ? " on" : "") + '" data-choose="' + esc(r.value) + '">' +
      '<span class="pk-name">' + esc(r.label || r.value) + '<em>' + esc(r.value) + '</em></span>' +
      '<span class="pk-meta">' + esc(r.price) + '<i>' + esc(ctx) + '</i></span></button>';
  }).join("") || '<div class="src" style="padding:14px">nothing matches</div>';
  $("#pk-count").textContent = rows.length + " of " + all.length + (rows.length > 300 ? " · showing 300" : "");
}

function closePicker() { const el = $("#picker"); if (el) { el.hidden = true; el.innerHTML = ""; } }

function preview(s, a) {
  const parts = [];
  if (s.baseFlags || a.baseFlags) parts.push(s.baseFlags || a.baseFlags);
  if (s.model) parts.push((s.modelFlag || a.flag) + ' ' + s.model);
  if (s.extraFlags) parts.push(s.extraFlags);
  return parts.join(' ') || '(no flags)';
}

function renderReasons() {
  const t = S.health.totals;
  const keys = Object.keys(WHY).filter((k) => t[k]);
  const max = Math.max(1, ...keys.map((k) => t[k]));
  $('#reasons').innerHTML = keys.sort((a, b) => t[b] - t[a]).map((k) => `
    <div class="rrow" title="${esc(WHY[k])}">
      <div class="n">${esc(k)}<div class="src">${esc(WHY[k])}</div></div>
      <div class="bar"><i data-w="${Math.round((t[k] / max) * 100)}" class="${['billing', 'auth', 'model'].includes(k) ? 'hot' : ''}"></i></div>
      <div class="c">${t[k]}</div>
    </div>`).join('') || '<div class="src">no failures logged yet</div>';
}

function renderSpend() {
  const or = S.openrouter || {};
  const cr = or.credits || {};
  const md = or.models || {};
  const used = cr.usage != null && cr.limit ? Math.min(100, (cr.usage / cr.limit) * 100) : 0;
  const orPanel = `<div class="orc">
      <div class="lbl"><span>OpenRouter</span><span class="src">${esc(or.key && or.key.found ? or.key.masked + ' · ' + or.key.source : 'no key — paste one below')}</span></div>
      ${cr.ok ? `<div class="big">${cr.remaining != null ? fmt$(cr.remaining) : '—'}<span class="of"> / ${cr.limit ? fmt$(cr.limit) : 'no cap'}</span></div>
        <div class="bar" style="margin:8px 0"><i data-w="${Math.round(used)}%" class="hot"></i></div>
        <div class="sub">used ${fmt$(cr.usage || 0)}${cr.freeTier ? ' · free tier' : ''} · ${esc(cr.source)}</div>`
        : `<div class="sub">${esc(cr.error || 'not fetched')}</div>`}
      <div class="sub" style="margin-top:8px">${md.count || 0} models · ${md.free || 0} free · ${md.at ? new Date(md.at).toLocaleString() : '—'}</div>
      <button class="btn ghost" id="or-refresh" style="margin-top:10px">Refresh catalog + credits</button>
      <details style="margin-top:10px"><summary class="src">use a different key</summary>
        <input id="or-key" type="password" placeholder="sk-or-v1-..." autocomplete="off" style="width:100%;margin-top:8px;background:#0a0f16;border:1px solid #223049;color:#dbe6f7;border-radius:8px;padding:7px 9px;font-size:12px;font-family:ui-monospace,Menlo,monospace" />
        <div class="row" style="margin-top:8px">
          <button class="btn ghost" id="or-key-save">Save key</button>
          ${or.key && or.key.owned ? '<button class="btn ghost" id="or-key-rm">Remove stored key</button>' : ''}
        </div>
        <div class="src" style="margin-top:6px">stored in ~/.config/agent2mind/openrouter.key, mode 600, never in git</div>
      </details>
    </div>`;
  $('#spend')._or = orPanel;
  const g = S.gate;
  const days = g ? Object.entries(g.byDay).sort().slice(-14) : [];
  const max = Math.max(1, ...days.map(([, d]) => d.tokens));
  $('#spend').innerHTML = `
    <div class="big">${human(S.spend.total.total)}</div>
    <div class="sub">tokens across pi · grok · codex · opencode session logs (${S.spend.scanned} files)</div>
    <div class="sub" style="margin-top:10px">gate spend <b>${human(g ? g.tokens : 0)}</b> tokens · ${g ? g.accept + ' accept / ' + g.escalate + ' escalate' : 'no log'}</div>
    <div class="spark">${days.map(([d, v]) => `<i data-h="${Math.max(4, Math.round((v.tokens / max) * 52))}" title="${esc(d)} · ${v.tokens} tokens"></i>`).join('')}</div>
    <div class="sub" style="margin-top:10px">${esc(costLine())}</div>${orPanel}`;
}

function costLine() {
  const parts = [];
  for (const [agent, t] of Object.entries(S.spend.byAgent || {})) {
    const st = (S.strategy.agents || []).find((x) => x.id === agent);
    const p = st && (orModel(st.model) || strategyPrice(st.model));
    if (!p || p.free) continue;
    const usd = ((t.input || 0) / 1e6) * p.promptPerM + ((t.output || 0) / 1e6) * p.completionPerM;
    if (usd > 0) parts.push(agent + ' ≈ ' + fmt$(usd));
  }
  return parts.length ? 'estimated from listed rates × observed tokens: ' + parts.join(' · ') : 'no priced model is selected yet — pick an OpenRouter model to get a money estimate.';
}

function renderProjects() {
  const DOC_KEYS = ['claude', 'agents', 'context', 'log', 'ladder'];
  const allChecked = S.scan.projects.length > 0 && S.scan.projects.every((p) => S.strategy.projects[p.name]?.apply);
  const someChecked = S.scan.projects.some((p) => S.strategy.projects[p.name]?.apply);
  const rows = S.scan.projects.map((p) => {
    const cfg = S.strategy.projects[p.name] || { apply: false };
    const gaps = [];
    if (!p.hasSetupHook && p.stack !== 'node') gaps.push(p.stack + ' setup hook');
    if (!p.hasFleet && cfg.apply) gaps.push('fleet.json');
    if (!p.hasRoutingLog) gaps.push('routing log');
    const docs = p.docs || {};
    const have = DOC_KEYS.filter((k) => docs[k]).length;
    const activeAgents = Array.isArray(p.fleetAgents) && p.fleetAgents.length
      ? p.fleetAgents
      : (Array.isArray(cfg.agents) && cfg.agents.length ? cfg.agents : []);
    const shownAgents = activeAgents.length ? activeAgents : (p.agentsUsed || []);
    const agentSource = activeAgents.length ? 'project fleet' : (p.agentsUsed || []).length ? 'dispatch history' : 'none';
    const docsBtn = `<button class="btn ghost mini${have < DOC_KEYS.length ? ' thin' : ''}" data-docs="${esc(p.name)}" title="${have}/${DOC_KEYS.length} project documents present — click to scan">${have}/${DOC_KEYS.length}</button>`;
    return `<tr class="${cfg.apply ? 'project-on' : ''}">
      <td><label class="chk"><input type="checkbox" data-project="${esc(p.name)}" ${cfg.apply ? 'checked' : ''}/> ${esc(p.name)}</label></td>
      <td><span class="tag">${esc(p.stack)}</span></td>
      <td style="font-variant-numeric:tabular-nums">${p.dispatches}</td>
      <td class="src">${esc(p.lastDispatch || '—')}</td>
      <td class="src" title="Source: ${esc(agentSource)}"><span>${esc(shownAgents.join(', ') || '—')}</span><span class="src" style="display:block;color:var(--faint)">${esc(agentSource)}</span></td>
      <td>${docsBtn}</td>
      <td class="src">${gaps.length ? '<span class="gap">' + esc(gaps.join(', ')) + '</span>' : '—'}</td>
      <td><button class="btn ghost mini btn-with-icon" data-diagram="${esc(p.name)}" title="Open the saved fleet.json lane map"><svg class="btn-ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 3.5 6 2l4 2 4-1.5v11L10 15l-4-2-4 1.5zM6 2v11m4-9v11" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg><span>map</span></button></td>
    </tr>`;
  }).join('');
  $('#projects').innerHTML = `<thead><tr><th><label class="chk"><input type="checkbox" data-projects-all ${allChecked ? 'checked' : ''} ${someChecked && !allChecked ? 'data-indeterminate="1"' : ''} ${S.scan.projects.length ? '' : 'disabled'} aria-label="select all projects" /> all projects</label></th><th>stack</th><th>dispatches</th><th>last</th><th>agents</th><th>docs</th><th>gaps</th><th>map</th></tr></thead><tbody>${rows}</tbody>`;
  const all = document.querySelector('[data-projects-all]');
  if (all && someChecked && !allChecked) all.indeterminate = true;
}

function renderTooling() {
  const el = $('#tooling');
  if (!el) return;
  if (!S.scan.projects.length) { el.innerHTML = '<div class="hint">no projects found</div>'; return; }
  el.innerHTML = S.scan.projects.map((p) => {
    const t = p.tooling || {};
    const ready = !!(t.rtk && t.codexHook && t.agentsPolicy && t.claudePolicy);
    const flag = (on, label) => `<span class="tool-flag ${on ? 'on' : 'off'}"><b class="dot ${on ? 'ok' : 'off'}"></b>${esc(label)}</span>`;
    return `<div class="tool-card">
      <div class="tool-head"><b>${esc(p.name)}</b><span class="tag">${esc(p.stack)}</span></div>
      <div class="tool-flags">
        ${flag(t.rtk, 'RTK')}
        ${flag(t.codexHook, 'codex hook')}
        ${flag(t.agentsPolicy, 'jCM AGENTS')}
        ${flag(t.claudePolicy, 'jCM CLAUDE')}
      </div>
      <div class="tool-foot"><span class="src">${ready ? 'ready for worktrees' : 'missing setup'}</span>
        <button class="btn ghost" data-tool="${esc(p.name)}">${ready ? 'Re-apply' : 'Apply'}</button>
      </div>
    </div>`;
  }).join('');
}

const TONE = {
  observe: '#56CCF2', decide: '#BB86FC', apply: '#6FCF97', execute: '#F2C94C', gate: '#FF7A90',
  jev: '#2DD4BF', hermes: '#60A5FA', claude: '#F59E0B', inactive: '#64748B',
  qwen: '#A78BFA', minimax: '#FF6B6B', kimi: '#22D3EE'
};
const LOGOS = (typeof window !== 'undefined' && window.LOGOS) || {};
const AGENT_LOGO = {
  codex: 'openai', agy: 'gemini', dsh: 'deepseek', pi: 'openrouter', grok: 'x', muse: 'meta',
  opencode: 'openrouter', qwen: 'qwen', minimax: 'minimax', 'minimax-code': 'minimax', codebuddy: 'codebuddy'
};
// Fallback only: a disabled codebuddy stays a dashed node. Qwen/MiniMax are models,
// not CLIs, so they live in the models row instead (renderFleetModels). Kimi is
// installed under .agents/bin but agent-dispatch has no kimi branch yet.
const INACTIVE_AGENTS = [{ id: 'codebuddy' }, { id: 'kimi' }];
const agentLogo = (id) => AGENT_LOGO[id] || id;
const PROVIDER_LABEL = {
  openai: 'OpenAI', gemini: 'Google Gemini', deepseek: 'DeepSeek', openrouter: 'OpenRouter',
  x: 'xAI', meta: 'Meta', anthropic: 'Anthropic', qwen: 'Qwen', minimax: 'MiniMax',
  kimi: 'Kimi', codebuddy: 'CodeBuddy', goose: 'Goose'
};
function providerOf(a, model) {
  const raw = String(ORID(model) || '').toLowerCase();
  const prefix = raw.split('/')[0];
  if (prefix === 'qwen' || raw.includes('qwen')) return 'qwen';
  if (prefix === 'minimax' || raw.includes('minimax')) return 'minimax';
  if (prefix === 'moonshotai' || raw.includes('kimi')) return 'kimi';
  if (prefix === 'anthropic' || raw.includes('claude')) return 'anthropic';
  if (prefix === 'openai' || raw.startsWith('gpt')) return 'openai';
  if (prefix === 'google' || raw.includes('gemini')) return 'gemini';
  if (prefix === 'deepseek' || raw.includes('deepseek')) return 'deepseek';
  if (prefix === 'x-ai' || raw.includes('grok')) return 'x';
  if (prefix === 'meta-llama' || raw.includes('muse')) return 'meta';
  if (raw.startsWith('opencode') || a.id === 'opencode' || a.id === 'pi') return 'openrouter';
  if (a.id === 'codex') return 'openai';
  if (a.id === 'agy') return 'gemini';
  if (a.id === 'dsh') return 'deepseek';
  if (a.id === 'grok') return 'x';
  if (a.id === 'muse') return 'meta';
  if (a.id === 'kimi') return 'kimi';
  if (a.id === 'minimax-code') return 'minimax';
  return a.id || 'agent';
}
function providerMark(a, model) {
  const provider = providerOf(a, model);
  const label = PROVIDER_LABEL[provider] || provider;
  const glyph = LOGOS[provider] || `<text x="12" y="18" font-size="16" text-anchor="middle">${esc(String(label).slice(0, 1).toUpperCase())}</text>`;
  return `<svg class="card-provider t-${esc(provider)}" viewBox="0 0 24 24" width="24" height="24" role="img" aria-label="${esc(label)} provider"><title>${esc(label)}</title>${glyph}</svg>`;
}
function archMarkers(prefix) {
  return Object.entries(TONE).map(([k, c]) => `<marker id="${prefix}-${k}" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0 L8 4 L0 8 z" fill="${c}"/></marker>`).join('');
}
function archNode(x, y, w, h, title, sub, d = 0, tone = 'execute', logo = '') {
  const glyph = logo
    ? (LOGOS[logo] || `<text x="12" y="18" font-size="18" text-anchor="middle">${esc(String(logo).slice(0, 1).toUpperCase())}</text>`)
    : '';
  const mark = glyph ? `<g class="a-logo t-${logo}" transform="translate(${x + w - 28} ${y + 5}) scale(0.8333)">${glyph}</g>` : '';
  return `<g class="a-node t-${tone}" style="--d:${d}s"><title>${esc(title)}${sub ? ' — ' + esc(sub) : ''}</title><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="10"/>${mark}<text x="${x + 13}" y="${y + 22}" class="a-t">${esc(title)}</text><text x="${x + 13}" y="${y + 40}" class="a-s">${esc(short(sub))}</text></g>`;
}
function archFlow(d, tone = 'execute', prefix = 'arr') {
  return `<path class="a-flow t-${tone}" d="${d}" marker-end="url(#${prefix}-${tone})"/><circle class="a-dot t-${tone}" r="3"><animateMotion dur="2.4s" repeatCount="indefinite" path="${d}"/></circle>`;
}
function archStage(x, label, tone = 'observe', y = 24) {
  return `<text class="a-stage t-${tone}" x="${x}" y="${y}">${esc(label)}</text>`;
}

function archVisible() {
  const pane = document.getElementById('tab-architecture');
  return !!(pane && !pane.hidden);
}
// The architecture has two view models: a wide landscape canvas and a stacked
// portrait/compact canvas. Orientation wins over a raw width breakpoint, so a
// landscape phone still gets the horizontal view and a portrait tablet the stack.
function viewMode() {
  const w = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const h = typeof window !== 'undefined' ? window.innerHeight : 800;
  return { w, h, portrait: h > w, narrow: h > w || w < 640 };
}
function archConditionsInitial(p) {
  const t = p.tooling || {};
  return [
    `<span class="arch-chip">${esc(p.stack)}</span>`,
    `<span class="arch-chip">${p.dispatches} dispatches</span>`,
    `<span class="arch-chip ${p.hasSetupHook ? 'ok' : 'warn'}">setup ${p.hasSetupHook ? 'ok' : 'missing'}</span>`,
    `<span class="arch-chip ${p.hasFleet ? 'ok' : 'warn'}">fleet ${p.hasFleet ? 'ok' : 'missing'}</span>`,
    `<span class="arch-chip ${t.rtk ? 'ok' : 'warn'}">RTK ${t.rtk ? 'ok' : 'missing'}</span>`,
    `<span class="arch-chip ${t.agentsPolicy ? 'ok' : 'warn'}">jCM ${t.agentsPolicy ? 'ok' : 'missing'}</span>`,
    '<span class="arch-chip">loading live…</span>'
  ].join('');
}
function renderArchConditions(a) {
  const el = $('#arch-conditions');
  if (!el) return;
  const g = a.git || {};
  const t = a.tooling || {};
  const dirty = g.dirty ? `${g.dirty} dirty` : 'clean';
  el.innerHTML = [
    `<span class="arch-chip ${g.dirty ? 'warn' : 'ok'}">${esc(g.branch || '—')}</span>`,
    `<span class="arch-chip ${g.dirty ? 'warn' : 'ok'}">${esc(dirty)}</span>`,
    `<span class="arch-chip">HEAD ${esc(g.head || '—')}</span>`,
    `<span class="arch-chip">${a.totalDispatches || 0} dispatches</span>`,
    `<span class="arch-chip ${t.rtk ? 'ok' : 'warn'}">RTK ${t.rtk ? 'ok' : 'missing'}</span>`,
    `<span class="arch-chip ${t.agentsPolicy ? 'ok' : 'warn'}">jCM ${t.agentsPolicy ? 'ok' : 'missing'}</span>`,
    `<span class="arch-chip ok">live ${new Date(a.generatedAt).toLocaleTimeString()}</span>`,
    g.error ? `<span class="arch-chip warn">${esc(short(g.error, 40))}</span>` : ''
  ].join('');
}
function stopArchActivity() {
  if (ARCH_TIMER) clearInterval(ARCH_TIMER);
  ARCH_TIMER = null;
}
async function pollArchActivity(name) {
  if (ARCH_PROJECT !== name || !archVisible()) return stopArchActivity();
  try {
    const r = await fetch('/api/projects/' + encodeURIComponent(name) + '/activity');
    const a = await r.json();
    if (!r.ok) throw new Error(a.error || 'HTTP ' + r.status);
    if (ARCH_PROJECT !== name) return;
    renderArchConditions(a);
    const stamp = JSON.stringify(a.tooling || {});
    if (stamp !== ARCH_TOOLING) {
      ARCH_TOOLING = stamp;
      const p = S.scan.projects.find((x) => x.name === name);
      if (p) { p.tooling = a.tooling; renderArchitecture(); }
    }
  } catch (e) {
    const el = $('#arch-conditions');
    if (el && ARCH_PROJECT === name) { const old = document.getElementById('arch-activity-error'); if (old) old.remove(); el.insertAdjacentHTML('beforeend', `<span id="arch-activity-error" class="arch-chip warn">activity unavailable: ${esc(short(String(e.message || e), 40))}</span>`); }
  }
}
function startArchActivity() {
  stopArchActivity();
  if (!ARCH_PROJECT || !archVisible()) return;
  const name = ARCH_PROJECT;
  pollArchActivity(name);
  ARCH_TIMER = setInterval(() => pollArchActivity(name), 5000);
}

function archHub(x, y, w, h) {
  return `<g class="a-hub"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="18"/></g>`;
}

function layoutWide(n, g, agents, inactive) {
  const nodes = [];
  const flows = [];
  const N = (...a) => nodes.push(archNode(...a));
  const F = (d, tone = 'execute') => flows.push(archFlow(d, tone));
  const obs = [70, 155, 240, 325];
  nodes.push(archStage(30, 'OBSERVE', 'observe'));
  N(30, obs[0], 190, 64, 'machine scan', `${n.ready}/${n.agents} agents ready`, 0, 'observe');
  N(30, obs[1], 190, 64, 'session logs', `${n.dispatches} dispatches`, 0.05, 'observe');
  N(30, obs[2], 190, 64, 'gate log', `${g.runs || 0} runs · ${g.accept || 0} accept`, 0.1, 'observe');
  N(30, obs[3], 190, 64, 'projects', `${n.projects} repos`, 0.15, 'observe');

  nodes.push(archStage(280, 'ORCHESTRATOR', 'decide'));
  nodes.push(archHub(265, 55, 430, 430));
  N(285, 70, 390, 60, 'agent2mind', `${n.ready}/${n.agents} agents · ${n.projects} projects`, 0.05, 'decide');
  N(410, 170, 140, 64, 'Claude', 'lead · plan · review', 0.1, 'claude', 'anthropic');
  N(290, 320, 140, 60, 'Jev', 'triage · classify · route', 0.15, 'jev', 'jev');
  N(540, 320, 140, 60, 'Hermes', 'context · recall', 0.2, 'hermes', 'hermes');
  F('M480 130 V170', 'claude');
  F('M480 234 C480 270 360 280 360 320', 'jev');
  F('M480 234 C480 270 610 280 610 320', 'hermes');
  [102, 187, 272, 357].forEach((y) => F(`M220 ${y} H265`, 'observe'));

  nodes.push(archStage(730, 'APPLY', 'apply'));
  const app = [70, 145, 220, 295, 370];
  N(730, app[0], 200, 60, 'env.sh', 'flags the coordinator sources', 0, 'apply');
  N(730, app[1], 200, 60, '.profile / .bashrc', 'muse flags', 0.05, 'apply');
  N(730, app[2], 200, 60, 'fleet.json', 'per-project lanes', 0.1, 'apply');
  N(730, app[3], 200, 60, 'CLAUDE.md', 'lane table', 0.15, 'apply');
  N(730, app[4], 200, 60, 'RTK + jCodeMunch', 'project defaults', 0.2, 'apply');
  [100, 250, 400].forEach((y) => F(`M695 ${y} H730`, 'decide'));

  nodes.push(archStage(970, 'EXECUTE', 'execute'));
  const ex = 970;
  const cx = ex + 140;
  N(ex, 70, 280, 60, 'agent-dispatch', 'one worktree per task', 0, 'execute');
  N(ex, 145, 280, 60, 'worktree', 'isolated branch', 0.05, 'execute');
  agents.forEach((a, i) => N(ex + (i % 2) * 145, 230 + Math.floor(i / 2) * 68, 130, 54, a.id, `${a.lane} · ${a.model || '—'}`, 0.04 * i, 'execute', agentLogo(a.id)));
  const rows = Math.max(1, Math.ceil(agents.length / 2));
  const inactiveTop = 230 + rows * 68 + 8;
  inactive.forEach((a, i) => N(ex + (i % 2) * 145, inactiveTop + Math.floor(i / 2) * 58, 130, 48, a.id, a.why || 'installed · inactive', 0.05 * i, 'inactive', agentLogo(a.id)));
  const gateY = inactive.length ? inactiveTop + Math.ceil(inactive.length / 2) * 58 + 12 : 530;
  const mergeY = gateY + 76;
  const agentBottom = inactive.length ? inactiveTop + Math.ceil(inactive.length / 2) * 58 - 10 : 230 + rows * 68 - 14;
  N(ex, gateY, 280, 58, 'gate-push', `${g.accept || 0} accept / ${g.escalate || 0} escalate`, 0.2, 'gate');
  N(ex, mergeY, 280, 50, 'merge', 'review → rebase', 0.25, 'gate');
  [100, 250, 400].forEach((y) => F(`M930 ${y} H${ex}`, 'apply'));
  F(`M${cx} 130 V145`, 'execute');
  F(`M${cx} 205 V230`, 'execute');
  F(`M${cx} ${agentBottom} V${gateY}`, 'execute');
  F(`M${cx} ${gateY + 58} V${mergeY}`, 'gate');
  nodes.push(`<text class="a-edge" x="226" y="50">reads</text><text class="a-edge" x="531" y="50">writes</text><text class="a-edge" x="940" y="50">dispatch</text>`);
  nodes.push(`<text class="a-edge" x="${ex + 300}" y="${gateY - 10}">gate</text><text class="a-edge" x="${ex + 300}" y="${mergeY - 6}">merge</text>`);
  if (inactive.length) nodes.push(`<text class="a-edge" x="${ex}" y="${inactiveTop - 6}">installed · inactive</text>`);
  const modelY = mergeY + 64;
  nodes.push(archStage(ex, 'MODELS', 'apply', modelY - 12));
  [['Qwen', 'qwen'], ['MiniMax', 'minimax'], ['Kimi', 'kimi']].forEach(([name, tone], i) =>
    N(ex + i * 95, modelY, 85, 44, name, 'via pi/opencode', 0.1 * i, tone, tone));
  return { VW: 1280, VH: modelY + 60, nodes: nodes.join(''), flows: flows.join('') };
}

function layoutNarrow(n, g, agents, inactive) {
  const nodes = [];
  const flows = [];
  const N = (...a) => nodes.push(archNode(...a));
  const F = (d, tone = 'execute') => flows.push(archFlow(d, tone));
  nodes.push(archStage(20, 'OBSERVE', 'observe'));
  N(20, 50, 230, 58, 'machine scan', `${n.ready}/${n.agents} ready`, 0, 'observe');
  N(270, 50, 230, 58, 'session logs', `${n.dispatches} dispatches`, 0.05, 'observe');
  N(20, 118, 230, 58, 'gate log', `${g.runs || 0} runs`, 0.1, 'observe');
  N(270, 118, 230, 58, 'projects', `${n.projects} repos`, 0.15, 'observe');

  nodes.push(archStage(20, 'ORCHESTRATOR', 'decide'));
  nodes.push(archHub(20, 200, 480, 300));
  N(35, 215, 450, 50, 'agent2mind', `${n.ready}/${n.agents} agents · ${n.projects} projects`, 0.05, 'decide');
  N(190, 285, 140, 60, 'Claude', 'lead · plan · review', 0.1, 'claude', 'anthropic');
  N(35, 385, 130, 56, 'Jev', 'triage · classify', 0.15, 'jev', 'jev');
  N(355, 385, 130, 56, 'Hermes', 'context · recall', 0.2, 'hermes', 'hermes');
  F('M260 265 V285', 'claude');
  F('M260 345 C260 365 100 365 100 385', 'jev');
  F('M260 345 C260 365 420 365 420 385', 'hermes');
  F('M260 176 V200', 'observe');

  nodes.push(archStage(20, 'APPLY', 'apply'));
  N(20, 540, 230, 52, 'env.sh', 'coordinator-sourced flags', 0, 'apply');
  N(270, 540, 230, 52, '.profile / .bashrc', 'muse flags', 0.05, 'apply');
  N(20, 604, 230, 52, 'fleet.json', 'per-project lanes', 0.1, 'apply');
  N(270, 604, 230, 52, 'CLAUDE.md', 'lane table', 0.15, 'apply');
  N(20, 668, 230, 52, 'RTK + jCodeMunch', 'project defaults', 0.2, 'apply');
  F('M260 500 V540', 'decide');

  nodes.push(archStage(20, 'EXECUTE', 'execute'));
  N(20, 760, 480, 52, 'agent-dispatch', 'one worktree per task', 0, 'execute');
  N(20, 822, 480, 52, 'worktree', 'isolated branch', 0.05, 'execute');
  agents.forEach((a, i) => N(20 + (i % 2) * 250, 900 + Math.floor(i / 2) * 64, 230, 52, a.id, `${a.lane} · ${a.model || '—'}`, 0.04 * i, 'execute', agentLogo(a.id)));
  const rows = Math.max(1, Math.ceil(agents.length / 2));
  const inactiveTop = 900 + rows * 64 + 8;
  inactive.forEach((a, i) => N(20 + (i % 2) * 250, inactiveTop + Math.floor(i / 2) * 56, 230, 48, a.id, a.why || 'installed · inactive', 0.05 * i, 'inactive', agentLogo(a.id)));
  const gateY = inactive.length ? inactiveTop + Math.ceil(inactive.length / 2) * 56 + 14 : 900 + rows * 64;
  const mergeY = gateY + 62;
  const agentBottom = inactive.length ? inactiveTop + Math.ceil(inactive.length / 2) * 56 - 8 : 900 + rows * 64 - 12;
  N(20, gateY, 480, 54, 'gate-push', `${g.accept || 0} accept / ${g.escalate || 0} escalate`, 0.2, 'gate');
  N(20, mergeY, 480, 48, 'merge', 'review → rebase', 0.25, 'gate');
  F('M260 720 V760', 'apply');
  F('M260 812 V822', 'execute');
  F('M260 874 V900', 'execute');
  F(`M260 ${agentBottom} V${gateY}`, 'execute');
  F(`M260 ${gateY + 54} V${mergeY}`, 'gate');
  if (inactive.length) nodes.push(`<text class="a-edge" x="20" y="${inactiveTop - 6}">installed · inactive</text>`);
  const modelY = mergeY + 60;
  nodes.push(archStage(20, 'MODELS', 'apply', modelY - 12));
  [['Qwen', 'qwen'], ['MiniMax', 'minimax'], ['Kimi', 'kimi']].forEach(([name, tone], i) =>
    N(20 + i * 160, modelY, 150, 44, name, 'via pi/opencode', 0.1 * i, tone, tone));
  return { VW: 520, VH: modelY + 56, nodes: nodes.join(''), flows: flows.join('') };
}

function renderArchitecture() {
  const el = $('#arch');
  if (!el || !S) return;
  if (ARCH_PROJECT && !S.scan.projects.some((p) => p.name === ARCH_PROJECT)) ARCH_PROJECT = '';
  const project = ARCH_PROJECT ? S.scan.projects.find((p) => p.name === ARCH_PROJECT) : null;
  const select = $('#arch-project');
  if (select) {
    select.innerHTML = '<option value="">Fleet · all projects</option>' + S.scan.projects.map((p) => `<option value="${esc(p.name)}">${esc(p.name)}</option>`).join('');
    select.value = project ? project.name : '';
  }
  if (project) {
    ARCH_TOOLING = JSON.stringify(project.tooling || {});
    const planState = ARCH_PLAN && ARCH_PLAN.project === project.name ? ARCH_PLAN : null;
    const body = planState && planState.plan ? projectPlanSvg(project, planState.plan) : projectSvg(project);
    el.innerHTML = `<div id="arch-conditions" class="arch-conditions">${archConditionsInitial(project)}</div>${archPlanPanel(project, planState)}${body}`;
    startArchActivity();
    return;
  }
  stopArchActivity();
  const n = S.summary;
  const g = S.gate || {};
  const roster = new Map(S.scan.agents.map((a) => [a.id, a]));
  const dispatchable = (id) => roster.has(id) && roster.get(id).dispatchable !== false;
  const enabled = S.strategy.agents.filter((a) => a.enabled && roster.has(a.id));
  const agents = enabled.filter((a) => dispatchable(a.id));
  const activeIds = new Set(agents.map((a) => a.id));
  // All registered agents appear in the all-projects view; anything not
  // dispatchable/enabled is shown in the inactive section, not silently hidden.
  const inactive = S.scan.agents
    .filter((a) => !activeIds.has(a.id))
    .map((a) => ({ id: a.id, why: a.dispatchable === false ? 'dispatch unsupported' : !enabled.some((e) => e.id === a.id) ? 'disabled' : 'inactive' }));
  const { narrow } = viewMode();
  const layout = narrow ? layoutNarrow(n, g, agents, inactive) : layoutWide(n, g, agents, inactive);
  el.innerHTML = `<svg class="arch-svg ${narrow ? 'narrow' : 'wide'}" viewBox="0 0 ${layout.VW} ${layout.VH}" role="img" aria-label="agent2mind fleet architecture">${layout.nodes}${layout.flows}</svg>`;
}


function archPlanAgent(a) {
  const fb = (a.fallback || []).length ? `<span class="arch-plan-fb">fb: ${a.fallback.map(esc).join(', ')}</span>` : '';
  return `<div class="arch-plan-agent"><b>${esc(a.id)}</b><span>${esc(a.model)}${a.effort ? ` · ${esc(a.effort)}` : ''}</span>${fb}<small>${esc(a.reason || '')}</small></div>`;
}
function controllerSelect() {
  return `<select id="arch-controller" class="arch-select" aria-label="Controller model">
    <option value="opus" ${ARCH_CONTROLLER === 'opus' ? 'selected' : ''}>Opus 5.5</option>
    <option value="fable" ${ARCH_CONTROLLER === 'fable' ? 'selected' : ''}>Fable</option>
  </select>`;
}
function archPlanPanel(p, state) {
  const checked = !!(S.strategy.projects[p.name] && S.strategy.projects[p.name].apply);
  const generator = `<button class="btn ghost" data-generator-plan="${esc(p.name)}" ${checked ? '' : 'disabled title="Check this project in Projects first"'}>Generator</button>`;
  const head = `<div class="arch-plan-head"><b>Claude controller</b>${controllerSelect()}${generator}`;
  const note = checked ? '<span class="src">Generator reads the codebase</span>' : '<span class="arch-chip warn">check project in Projects first</span>';
  if (!state) {
    return `<div class="arch-plan">${head}${note}<button class="btn arch-plan-right" data-generate-plan="${esc(p.name)}">Generate layout</button></div></div>`;
  }
  if (state.loading) {
    return `<div class="arch-plan">${head}<span class="arch-chip">${state.mode === 'generator' ? 'Generator is reading the codebase…' : 'Claude is analyzing…'}</span></div></div>`;
  }
  if (state.error) {
    return `<div class="arch-plan">${head}<button class="btn ghost arch-plan-right" data-generate-plan="${esc(p.name)}">Retry</button></div><div class="arch-plan-error">${esc(state.error)}</div></div>`;
  }
  const plan = state.plan;
  const prefix = state.mode === 'generator' ? 'Generator · ' : 'Claude · ';
  const source = state.source === 'claude'
    ? `${prefix}${state.controllerModel === 'fable' ? 'Fable' : 'Opus 5.5'}${state.controllerFallback ? ' (fallback)' : ''}`
    : state.source === 'openrouter' ? 'OpenRouter free' : 'local fallback';
  const applied = state.applied ? '<span class="arch-chip ok">applied to fleet.json</span>' : '';
  const routing = state.routing;
  const routeChip = routing ? `<span class="arch-chip ${routing.ok ? 'ok' : 'warn'}">routing ${routing.ok ? 'passed' : 'blocked'}</span>` : '';
  const routeNote = routing
    ? `${routeChip}<span class="src">${routing.autoDispatch ? `auto-dispatch: ${routing.autoDispatch.allowed ? 'allowed' : 'no — ' + esc(routing.autoDispatch.reason)}` : ''}</span>`
    : '';
  const blocked = !!(routing && !routing.ok);
  const routeErrors = routing && routing.errors && routing.errors.length
    ? `<div class="arch-plan-error">${routing.errors.map(esc).join(' · ')}</div>` : '';
  const deployed = state.deployed
    ? `<div class="arch-chip ${state.deployed.every((d) => d.ok || d.skipped) ? 'ok' : 'warn'}">Orca: ${state.deployed.map((d) => `${esc(d.agent)}${d.skipped ? ' skipped' : d.ok ? ' deployed' : ' failed'}`).join(' · ')}</div>`
    : '';
  return `<div class="arch-plan">
    <div class="arch-plan-head"><b>Claude controller</b>${controllerSelect()}${generator}<span class="arch-chip">${source}</span>${applied}${routeNote}
      <button class="btn ghost arch-plan-right" data-generate-plan="${esc(p.name)}">Regenerate layout</button></div>
    ${routeErrors}
    <p class="arch-plan-why">${esc(plan.rationale || '')}</p>
    <div class="arch-plan-agents">${(plan.agents || []).map(archPlanAgent).join('')}</div>
    <div class="arch-plan-actions">
      <button class="btn" data-apply-plan="${esc(p.name)}" ${state.applying || state.applied || blocked ? 'disabled' : ''}>${state.applying ? 'Applying…' : state.applied ? 'Applied' : 'Apply to project'}</button>
      <button class="btn ghost" data-deploy-plan="${esc(p.name)}" ${checked && !state.deployed && !blocked ? '' : 'disabled'}>${state.deployed ? 'Deployed' : 'Deploy to Orca'}</button>
      ${deployed}
      <span class="src">writes lanes + fallbacks + effort into fleet.json; deploy creates Orca workers for this project</span>
    </div>
  </div>`;
}
async function generateProjectPlan(name, deep = false) {
  ARCH_PLAN = { project: name, loading: true, mode: deep ? 'generator' : 'layout' };
  renderArchitecture();
  try {
    const r = await fetch(`/api/projects/${encodeURIComponent(name)}/architect`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ controllerModel: ARCH_CONTROLLER, mode: deep ? 'generator' : 'layout' }) });
    const out = await r.json();
    if (!r.ok) throw new Error(out.error || `HTTP ${r.status}`);
    ARCH_PLAN = { project: name, plan: out.plan, routing: out.routing, source: out.source, mode: out.mode || (deep ? 'generator' : 'layout'), controllerModel: out.controllerModel, controllerFallback: out.controllerFallback };
  } catch (e) {
    ARCH_PLAN = { project: name, error: String(e.message || e) };
  }
  renderArchitecture();
}
async function applyProjectPlan(name) {
  const state = ARCH_PLAN;
  if (!state || !state.plan || state.applying) return;
  ARCH_PLAN = { ...state, applying: true };
  renderArchitecture();
  try {
    const r = await fetch(`/api/projects/${encodeURIComponent(name)}/architect`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ apply: true, plan: state.plan, controllerModel: ARCH_CONTROLLER }) });
    const out = await r.json();
    if (!r.ok) throw new Error(out.error || `HTTP ${r.status}`);
    ARCH_PLAN = { project: name, plan: state.plan, routing: out.routing || state.routing, source: state.source, mode: state.mode, controllerModel: state.controllerModel, controllerFallback: state.controllerFallback, applied: true };
    toast('project lanes applied to fleet.json');
    await load(true);
  } catch (e) {
    ARCH_PLAN = { ...state, error: String(e.message || e) };
    renderArchitecture();
  }
}


async function deployProjectPlan(name) {
  const state = ARCH_PLAN;
  if (!state || !state.plan || state.deploying) return;
  const cfg = S.strategy.projects[name] || {};
  if (!cfg.apply) { toast('check the project in Projects first'); return; }
  if (typeof window !== 'undefined' && !window.confirm(`Deploy ${state.plan.agents.length} Orca worker(s) for ${name}?`)) return;
  ARCH_PLAN = { ...state, deploying: true };
  renderArchitecture();
  try {
    const r = await fetch(`/api/projects/${encodeURIComponent(name)}/deploy`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ plan: state.plan, controllerModel: ARCH_CONTROLLER, mode: state.mode })
    });
    const out = await r.json();
    if (!r.ok) throw new Error(out.error || `HTTP ${r.status}`);
    ARCH_PLAN = { ...state, applied: true, routing: out.routing || state.routing, deployed: out.deployed || [] };
    toast(out.deployed && out.deployed.length ? 'Orca deployment requested' : 'No Orca workers deployed');
    await load(true);
  } catch (e) {
    ARCH_PLAN = { ...state, error: String(e.message || e) };
    renderArchitecture();
  }
}

function projectLaneData(p) {
  const cfg = S.strategy.projects[p.name] || {};
  // The map is the saved project manifest when it exists. Strategy is only a
  // preview for a project that has not been applied yet.
  if (p.fleet && Array.isArray(p.fleet.lanes)) {
    const lanes = p.fleet.lanes.slice(0, 9).filter((l) => l && l.agent).map((l) => ({
      id: l.agent,
      lane: l.lane || 'lane',
      model: l.model != null ? l.model : '—',
      effort: l.effort || '',
      fallback: Array.isArray(l.fallbackModels) ? l.fallbackModels : Array.isArray(l.fallback) ? l.fallback : [],
      flags: l.flags || '',
      seen: l.dispatches === true
    }));
    return { cfg, lanes, source: 'fleet', updated: p.fleet.updated, laneCount: p.fleet.lanes.length, policy: p.fleet.policy };
  }
  const roster = new Map(S.scan.agents.map((a) => [a.id, a]));
  const dispatchable = (id) => roster.has(id) && roster.get(id).dispatchable !== false;
  const enabled = S.strategy.agents.filter((a) => a.enabled && roster.has(a.id) && dispatchable(a.id));
  const known = new Set(enabled.map((a) => a.id));
  const used = (p.agentsUsed || []).filter((id) => known.has(id));
  const wanted = (cfg.agents && cfg.agents.length ? cfg.agents : used).filter((id) => known.has(id));
  const rosterOnly = !wanted.length && !!cfg.apply;
  const ids = wanted.length ? wanted : rosterOnly ? enabled.map((a) => a.id) : [];
  const lanes = ids.slice(0, 9).map((id) => {
    const a = S.strategy.agents.find((x) => x.id === id) || {};
    const ov = (cfg.lanes && cfg.lanes[id]) || {};
    return { id, lane: a.lane || 'lane', model: ov.model || a.model || '—', effort: ov.effort || a.effort || '', fallback: ov.fallback || [], flags: '', seen: used.includes(id) };
  });
  return { cfg, lanes, source: 'strategy' };
}

function projectSvgNarrow(p) {
  const t = p.tooling || {};
  const { cfg, lanes } = projectLaneData(p);
  const node = (x, y, w, h, title, sub, d = 0, tone = 'execute', logo = '') => archNode(x, y, w, h, title, sub, d, tone, logo);
  const nodes = [];
  const flows = [];
  const N = (...a) => nodes.push(node(...a));
  const F = (d, tone = 'decide') => flows.push(archFlow(d, tone, 'p-arr'));
  const laneTop = 600;
  const laneBottom = lanes.length ? laneTop + lanes.length * 64 - 12 : laneTop + 56;
  const gateY = laneBottom + 22;
  const VH = gateY + 70;

  nodes.push(archStage(20, 'PROJECT', 'observe'));
  N(20, 40, 480, 60, p.name, `${p.stack} · ${p.dispatches} dispatches · ${p.lastDispatch || 'no dispatch'}`, 0, 'observe');
  nodes.push(archStage(20, 'TOOLING', 'apply', 112));
  N(20, 124, 230, 52, '.agent-setup.sh', p.hasSetupHook ? 'present' : 'missing', 0.02, 'apply');
  N(270, 124, 230, 52, 'fleet.json', p.hasFleet ? 'present' : 'missing', 0.05, 'apply');
  N(20, 186, 230, 52, 'RTK', t.rtk ? 'ready' : 'missing', 0.08, 'apply');
  N(270, 186, 230, 52, 'jCodeMunch', (t.agentsPolicy && t.claudePolicy) ? 'ready' : (t.agentsPolicy || t.claudePolicy) ? 'partial' : 'missing', 0.11, 'apply');
  nodes.push(archStage(20, 'ORCHESTRATOR', 'decide', 260));
  nodes.push(archHub(20, 270, 480, 190));
  N(190, 290, 140, 60, 'Claude', 'controller · plan · review', 0.1, 'claude', 'anthropic');
  N(35, 370, 130, 50, 'Jev', 'triage · classify', 0.15, 'jev', 'jev');
  N(355, 370, 130, 50, 'Hermes', 'context · recall', 0.2, 'hermes', 'hermes');
  nodes.push(archStage(20, 'WORKERS', 'execute', 500));
  N(20, 512, 480, 52, 'agent-dispatch', 'one worktree per task', 0.1, 'execute');
  lanes.forEach((a, i) => N(20, laneTop + i * 64, 480, 52, a.id, `${a.lane} · ${a.model}${a.effort ? ' · ' + a.effort : ''}${a.fallback.length ? ' · +' + a.fallback.length + ' fb' : ''}${a.flags ? ' · ' + a.flags : ''}${a.seen ? '' : ' · roster'}`, 0.04 * i, 'execute', agentLogo(a.id)));
  if (!lanes.length) N(20, laneTop, 480, 56, 'no dispatch history', cfg.apply ? 'roster configured' : 'not applied to this project', 0.1, 'observe');
  N(20, gateY, 480, 50, 'gate-push', `${p.dispatches} dispatches logged`, 0.2, 'gate');

  F('M260 100 V124', 'observe');
  F('M260 238 V270', 'observe');
  F('M260 350 C260 360 100 360 100 370', 'jev');
  F('M260 350 C260 360 420 360 420 370', 'hermes');
  F('M260 460 V512', 'decide');
  F('M260 564 V600', 'execute');
  F(`M260 ${laneBottom} V${gateY}`, 'gate');

  return `<svg class="arch-svg proj-svg narrow" viewBox="0 0 520 ${VH}" role="img" aria-label="${esc(p.name)} lane map (portrait)">
    <defs>${archMarkers('p-arr')}</defs>${nodes.join('')}${flows.join('')}</svg>`;
}

function projectSvg(p) {
  const { portrait } = viewMode();
  if (portrait) return projectSvgNarrow(p);
  const t = p.tooling || {};
  const { cfg, lanes } = projectLaneData(p);
  const node = (x, y, w, h, title, sub, d = 0, tone = 'execute', logo = '') => archNode(x, y, w, h, title, sub, d, tone, logo);
  const laneY = 550;
  const laneRows = Math.max(1, Math.ceil(lanes.length / 3));
  const lanesSvg = lanes.map((a, i) => node(40 + (i % 3) * 320, laneY + Math.floor(i / 3) * 70, 280, 56, a.id, `${a.lane} · ${a.model}${a.effort ? ' · ' + a.effort : ''}${a.fallback.length ? ' · +' + a.fallback.length + ' fb' : ''}${a.flags ? ' · ' + a.flags : ''}${a.seen ? '' : ' · roster'}`, 0.04 * i, 'execute', agentLogo(a.id))).join('');
  const laneBottom = lanes.length ? laneY + laneRows * 70 - 14 : laneY + 56;
  const gateY = laneBottom + 34;
  const VH = gateY + 70;
  const tooling = [
    node(40, 120, 210, 54, '.agent-setup.sh', p.hasSetupHook ? 'present' : 'missing', 0.02, 'apply'),
    node(270, 120, 210, 54, 'fleet.json', p.hasFleet ? 'present' : 'missing', 0.06, 'apply'),
    node(500, 120, 210, 54, 'RTK', t.rtk ? 'ready' : 'missing', 0.1, 'apply'),
    node(730, 120, 210, 54, 'jCodeMunch', (t.agentsPolicy && t.claudePolicy) ? 'ready' : (t.agentsPolicy || t.claudePolicy) ? 'partial' : 'missing', 0.14, 'apply')
  ].join('');
  const flows = [
    ['M500 82 V98', 'observe'], ['M145 98 H835', 'observe'], ['M145 98 V120', 'observe'], ['M375 98 V120', 'observe'], ['M605 98 V120', 'observe'], ['M835 98 V120', 'observe'],
    ['M500 174 V218', 'apply'], ['M500 218 V232', 'decide'],
    ['M500 292 C500 307 225 307 225 322', 'jev'], ['M500 292 C500 307 775 307 775 322', 'hermes'],
    ['M500 408 V460', 'decide'], ['M500 514 V532', 'execute'], ['M180 532 H820', 'execute'],
    ...[180, 500, 820].map((x) => [`M${x} 532 V${laneY}`, 'execute']),
    [`M500 ${laneBottom} V${gateY}`, 'gate']
  ].map(([d, tone]) => archFlow(d, tone, 'p-arr')).join('');
  return `<svg class="arch-svg proj-svg wide" viewBox="0 0 1000 ${VH}" role="img" aria-label="${esc(p.name)} lane map">
    <defs>${archMarkers('p-arr')}</defs>
    ${node(340, 24, 320, 58, p.name, `${p.stack} · ${p.dispatches} dispatches · ${p.lastDispatch || 'no dispatch'}`, 0, 'observe')}
    ${tooling}
    ${archStage(30, 'ORCHESTRATOR', 'decide', 208)}
    ${archHub(30, 218, 940, 190)}
    ${node(400, 232, 200, 60, 'Claude', 'controller · plan · review', 0.1, 'claude', 'anthropic')}
    ${node(150, 322, 150, 52, 'Jev', 'triage · classify', 0.15, 'jev', 'jev')}
    ${node(700, 322, 150, 52, 'Hermes', 'context · recall', 0.2, 'hermes', 'hermes')}
    ${lanesSvg}
    ${lanes.length ? '' : node(360, laneY, 280, 56, 'no dispatch history', cfg.apply ? 'roster configured' : 'not applied to this project', 0.1, 'observe')}
    ${node(360, 460, 280, 54, 'agent-dispatch', 'one worktree per task', 0.1, 'execute')}
    ${node(360, gateY, 280, 50, 'gate-push', `${p.dispatches} dispatches logged`, 0.2, 'gate')}
    ${flows}
    <text class="a-edge" x="705" y="92">tools</text>
    <text class="a-edge" x="650" y="458">dispatch</text>
  </svg>`;
}


function projectPlanSvg(p, plan) {
  const t = p.tooling || {};
  const agents = plan.agents || [];
  const { narrow } = viewMode();
  const nodes = [];
  const flows = [];
  const N = (...a) => nodes.push(archNode(...a));
  const F = (d, tone = 'decide') => flows.push(archFlow(d, tone, 'plan-arr'));
  const tooling = [
    ['.agent-setup.sh', p.hasSetupHook ? 'present' : 'missing'],
    ['fleet.json', p.hasFleet ? 'present' : 'missing'],
    ['RTK', t.rtk ? 'ready' : 'missing'],
    ['jCodeMunch', (t.agentsPolicy && t.claudePolicy) ? 'ready' : (t.agentsPolicy || t.claudePolicy) ? 'partial' : 'missing']
  ];
  if (narrow) {
    nodes.push(archStage(20, 'PROJECT', 'observe'));
    N(20, 40, 480, 60, p.name, `${p.stack} · ${p.dispatches} dispatches`, 0, 'observe');
    nodes.push(archStage(20, 'TOOLING', 'apply'));
    N(20, 110, 230, 52, tooling[0][0], tooling[0][1], 0.02, 'apply');
    N(270, 110, 230, 52, tooling[1][0], tooling[1][1], 0.05, 'apply');
    N(20, 170, 230, 52, tooling[2][0], tooling[2][1], 0.08, 'apply');
    N(270, 170, 230, 52, tooling[3][0], tooling[3][1], 0.11, 'apply');
    nodes.push(archStage(20, 'ORCHESTRATOR', 'decide'));
    nodes.push(archHub(20, 250, 480, 210));
    N(190, 300, 140, 60, 'Claude', 'controller · plan · review', 0.1, 'claude', 'anthropic');
    N(35, 380, 130, 50, 'Jev', 'triage · classify', 0.15, 'jev', 'jev');
    N(355, 380, 130, 50, 'Hermes', 'context · recall', 0.2, 'hermes', 'hermes');
    nodes.push(archStage(20, 'WORKERS', 'execute'));
    agents.forEach((a, i) => N(20, 500 + i * 72, 480, 64, a.id, `${a.model}${a.effort ? ' · ' + a.effort : ''}${(a.fallback || []).length ? ' · +' + a.fallback.length + ' fb' : ''}`, 0.04 * i, 'execute', agentLogo(a.id)));
    const gateY = 500 + agents.length * 72 + 20;
    const VH = gateY + 70;
    N(20, gateY, 480, 52, 'gate-push', `${p.dispatches} dispatches logged`, 0.2, 'gate');
    F('M260 100 V110', 'observe');
    F('M260 222 V250', 'observe');
    F('M260 360 C260 370 100 370 100 380', 'jev');
    F('M260 360 C260 370 420 370 420 380', 'hermes');
    F('M260 360 V500', 'decide');
    if (agents.length) F(`M260 ${500 + agents.length * 72 - 8} V${gateY}`, 'execute');
    return `<svg class="arch-svg plan-svg narrow" viewBox="0 0 520 ${VH}" role="img" aria-label="${esc(p.name)} Claude layout">
      <defs>${archMarkers('plan-arr')}</defs>${nodes.join('')}${flows.join('')}</svg>`;
  }
  const VW = 1100;
  const VH = 480;
  nodes.push(archStage(30, 'PROJECT', 'observe'));
  N(30, 60, 250, 70, p.name, `${p.stack} · ${p.dispatches} dispatches · ${p.lastDispatch || 'no dispatch'}`, 0, 'observe');
  nodes.push(archStage(30, 'TOOLING', 'apply'));
  N(30, 160, 120, 52, tooling[0][0], tooling[0][1], 0.02, 'apply');
  N(160, 160, 120, 52, tooling[1][0], tooling[1][1], 0.05, 'apply');
  N(30, 222, 120, 52, tooling[2][0], tooling[2][1], 0.08, 'apply');
  N(160, 222, 120, 52, tooling[3][0], tooling[3][1], 0.11, 'apply');
  nodes.push(archStage(320, 'ORCHESTRATOR', 'decide'));
  nodes.push(archHub(320, 60, 280, 360));
  N(380, 170, 160, 70, 'Claude', 'controller · plan · review', 0.1, 'claude', 'anthropic');
  N(335, 270, 110, 54, 'Jev', 'triage · classify', 0.15, 'jev', 'jev');
  N(475, 270, 110, 54, 'Hermes', 'context · recall', 0.2, 'hermes', 'hermes');
  nodes.push(archStage(650, 'WORKERS', 'execute'));
  agents.forEach((a, i) => N(650, 80 + i * 95, 380, 76, a.id, `${a.model}${a.effort ? ' · ' + a.effort : ''}${(a.fallback || []).length ? ' · +' + a.fallback.length + ' fb' : ''}`, 0.04 * i, 'execute', agentLogo(a.id)));
  N(650, 400, 380, 52, 'gate-push', `${p.dispatches} dispatches logged`, 0.2, 'gate');
  F('M280 95 H320', 'observe');
  F('M460 240 C460 252 390 252 390 270', 'jev');
  F('M460 240 C460 252 530 252 530 270', 'hermes');
  agents.forEach((a, i) => F(`M600 ${118 + i * 95} H650`, 'decide'));
  if (agents.length) F(`M840 ${80 + agents.length * 95 - 8} V400`, 'execute');
  return `<svg class="arch-svg plan-svg wide" viewBox="0 0 ${VW} ${VH}" role="img" aria-label="${esc(p.name)} Claude layout">
    <defs>${archMarkers('plan-arr')}</defs>${nodes.join('')}${flows.join('')}</svg>`;
}

let DIAG_NAME = null;
let DIAG_TIMER = null;
let DIAG_GEN = 0;
function stopActivity() {
  if (DIAG_TIMER) clearInterval(DIAG_TIMER);
  DIAG_TIMER = null;
  DIAG_NAME = null;
}
function renderActivity(el, a) {
  const g = a.git || {};
  const t = a.tooling || {};
  const dirty = g.dirty ? `${g.dirty} change${g.dirty === 1 ? '' : 's'}` : 'clean';
  const when = g.committedAt ? new Date(g.committedAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
  const fails = Object.entries(a.failures || {}).sort((x, y) => y[1] - x[1]).slice(0, 3).map(([k, v]) => `${k} ×${v}`).join(' · ') || 'no failures recorded';
  const cards = [
    `<div class="act-card"><span>HEAD</span><b>${esc(g.head || '—')}</b><em>${esc(short(g.subject || 'no commits', 46))}</em><small>${esc(when)}</small></div>`,
    `<div class="act-card"><span>working tree</span><b class="${g.dirty ? 'act-warn' : 'act-ok'}">${esc(dirty)}</b><em>${g.untracked ? g.untracked + ' untracked' : 'no untracked files'}</em><small>${esc(g.branch || '—')}</small></div>`,
    `<div class="act-card"><span>dispatches</span><b>${a.totalDispatches || 0}</b><em>${esc(fails)}</em><small>${(a.dispatches || []).length} recent</small></div>`,
    `<div class="act-card"><span>tooling</span><b>${t.rtk ? 'RTK' : '—'} · ${t.agentsPolicy ? 'jCM' : '—'}</b><em>${t.codexHook ? 'codex hook' : 'no codex hook'}</em><small>${t.claudePolicy ? 'CLAUDE pointer' : 'no CLAUDE policy'}</small></div>`
  ].join('');
  const feed = (a.dispatches || []).map((d) => {
    const cls = /merged|fixed|ok|accept/i.test(d.result) ? 'ok' : /drop|fail|escalat/i.test(d.result) ? 'bad' : '';
    return `<div class="act-row"><time>${esc(d.date)}</time><b>${esc(d.agent)}</b><span>${esc(short(d.lane, 18))}</span><em class="${cls}">${esc(d.result)}</em><small>${esc(short(d.note, 80))}</small></div>`;
  }).join('');
  el.innerHTML = `<div class="act-head"><span class="act-live"><i></i>live</span><span>branch <code>${esc(g.branch || '—')}</code></span><span class="${g.dirty ? 'act-warn' : 'act-ok'}">${esc(dirty)}</span><span class="src">updated ${new Date(a.generatedAt).toLocaleTimeString()}</span>${g.error ? `<span class="act-warn">${esc(short(g.error, 50))}</span>` : ''}</div>
    <div class="act-cards">${cards}</div>
    <div class="act-feed">${feed || '<div class="hint">no dispatches logged yet</div>'}</div>`;
}
async function pollActivity(name) {
  const box = document.getElementById('diagram-activity');
  if (!box || DIAG_NAME !== name) { stopActivity(); return; }
  try {
    const r = await fetch('/api/projects/' + encodeURIComponent(name) + '/activity');
    const a = await r.json();
    if (!r.ok) throw new Error(a.error || 'HTTP ' + r.status);
    if (DIAG_NAME !== name) return;
    renderActivity(box, a);
  } catch (e) {
    if (DIAG_NAME === name) box.innerHTML = `<div class="act-head"><span class="act-warn">activity unavailable</span><span class="src">${esc(short(String(e.message || e), 80))}</span></div>`;
  }
}
function startActivity(name) {
  stopActivity();
  DIAG_NAME = name;
  pollActivity(name);
  DIAG_TIMER = setInterval(() => pollActivity(name), 5000);
}
async function openDiagram(name) {
  const p = S.scan.projects.find((x) => x.name === name);
  if (!p) return;
  const el = $('#diagram');
  const gen = ++DIAG_GEN;
  el.innerHTML = `<div class="modal-bg" data-close-diagram></div>
    <div class="modal-panel diagram-panel">
      <div class="modal-head"><b>${esc(name)} · lane map</b><span class="src">loading docs/agents/fleet.json…</span><button class="x" data-close-diagram>×</button></div>
      <div class="diagram-body"><div class="scan-loading"><span class="spinner"></span><div><b>Reading the saved project manifest…</b><div class="why">The map is rendered from <code>docs/agents/fleet.json</code>, then falls back to strategy only if the file is absent.</div></div></div></div>
    </div>`;
  el.hidden = false;
  try {
    const r = await fetch(`/api/projects/${encodeURIComponent(name)}/fleet`);
    if (gen !== DIAG_GEN) return;
    let d = {};
    try { d = await r.json(); } catch {}
    if (r.ok && d.manifest) {
      p.fleet = d.manifest;
      p.fleetFile = d.file;
      p.fleetError = null;
    } else {
      p.fleet = null;
      p.fleetFile = d.file || p.fleetPath;
      p.fleetError = d.error || `HTTP ${r.status}`;
    }
  } catch (e) {
    if (gen !== DIAG_GEN) return;
    p.fleet = null;
    p.fleetError = String(e.message || e);
  }
  if (gen !== DIAG_GEN) return;
  const source = p.fleet
    ? `fleet.json · ${p.fleet.updated ? esc(p.fleet.updated) : 'saved manifest'}`
    : `strategy preview · ${esc(p.fleetError || 'fleet.json missing')}`;
  const shown = p.fleet ? Math.min(9, p.fleet.lanes.length) : 0;
  const cfg = S.strategy.projects[name] || {};
  const expected = cfg.agents && cfg.agents.length ? cfg.agents : (cfg.apply ? S.strategy.agents.filter((a) => a.enabled).map((a) => a.id) : []);
  const missing = p.fleet ? expected.filter((id) => !p.fleet.lanes.some((l) => l.agent === id)) : [];
  const stale = missing.length
    ? ` · stale: ${missing.length} enabled agent(s) not saved${missing.slice(0, 4).length ? ' (' + missing.slice(0, 4).join(', ') + ')' : ''} — Apply to include them`
    : '';
  const note = p.fleet
    ? `${shown}${p.fleet.lanes.length > shown ? ' of ' + p.fleet.lanes.length : ''} lane(s) · maxConcurrent ${p.fleet.policy?.maxConcurrent ?? '—'} · ${esc(p.fleet.project || name)}${esc(stale)}`
    : 'No saved manifest was loaded; this map is the strategy fallback and is not proof of what is on disk.';
  el.innerHTML = `<div class="modal-bg" data-close-diagram></div>
    <div class="modal-panel diagram-panel">
      <div class="modal-head"><b>${esc(name)} · lane map</b><span class="src">${source}</span><button class="x" data-close-diagram>×</button></div>
      <div class="diagram-body"><div class="fleet-map-note ${p.fleet && !missing.length ? '' : 'warn'}"><b>${p.fleet ? 'saved fleet.json' : 'fleet.json fallback'}</b><span>${note}</span></div><div id="diagram-activity" class="diagram-activity"><span class="hint">loading live activity…</span></div>${projectSvg(p)}</div>
    </div>`;
  startActivity(name);
}
function closeDiagram() {
  DIAG_GEN++;
  stopActivity();
  const el = $('#diagram');
  if (el) { el.hidden = true; el.innerHTML = ''; }
}

// The five project documents, scanned on demand. Presence is cheap and comes from
// /api/state; the commands and lint here need the repo, so they load when opened.
const PROJECT_DOCS = [
  ['CLAUDE.md', 'claude', 'lead map: commands, layout, what to read'],
  ['AGENTS.md', 'agents', 'worker protocol, scope rule, quality gate'],
  ['CONTEXT.md', 'context', 'glossary — the project\'s own language'],
  ['tasks/ROUTING-LOG.md', 'log', 'dispatch history, append-only'],
  ['docs/agents/LADDER.md', 'ladder', 'compiled order per task type'],
  ['docs/agents/fleet.json', 'fleet', 'lane map (agent2mind writes it)'],
  ['decisions.md', 'decisions', 'optional: run-level decision log']
];
function docsModal(name, facts, lint) {
  const coreKeys = ['claude', 'agents', 'context', 'log', 'ladder'];
  const have = coreKeys.filter((k) => facts.docs[k]).length;
  const rows = PROJECT_DOCS.map(([file, key, why]) => {
    const ok = !!facts.docs[key];
    return `<div class="docs-row"><b class="dot ${ok ? 'ok' : 'off'}"></b><span class="lbl">${esc(file)}</span><span class="why">${esc(why)}</span><span class="src" style="margin-left:auto">${ok ? 'present' : 'missing'}</span></div>`;
  }).join('');
  const cmds = facts.commands.length
    ? `<div class="docs-sec"><b>Commands detected</b>${facts.commands.map((c) => `<div class="docs-row"><span class="lbl">${esc(c.label)}</span><code>${esc(c.cmd)}</code><span class="src" style="margin-left:auto">${esc(c.source)}</span></div>`).join('')}</div>`
    : '<div class="docs-sec"><b>Commands detected</b><div class="hint">none — add scripts to the manifest instead of guessing.</div></div>';
  const findings = lint.findings.length
    ? lint.findings.map((f) => `<div class="docs-row"><span class="gap">${esc(f.level)}</span><span class="lbl">${esc(f.file)}</span><span class="why">${esc(f.message)}</span></div>`).join('')
    : '<div class="docs-row"><b class="dot ok"></b><span class="why">clean — the documents match the repo</span></div>';
  return `<div class="modal-bg" data-close-docs></div>
    <div class="modal-panel">
      <div class="modal-head"><b>${esc(name)} · project documents</b><span class="src">${esc(facts.stack)} · ${facts.files} files</span><button class="x" data-close-docs>×</button></div>
      <div class="docs-body">
        <div class="docs-sum">${have}/${coreKeys.length} core documents present · ${lint.findings.length} lint finding${lint.findings.length === 1 ? '' : 's'}</div>
        ${rows}
        ${cmds}
        <div class="docs-sec"><b>Lint</b>${findings}</div>
      </div>
      <div class="docs-foot"><span class="src">fill the gaps, then re-scan:</span><code>node src/cli.mjs bootstrap ${esc(name)} --yes</code></div>
    </div>`;
}
async function openDocs(name) {
  const el = $('#docs');
  if (!el) return;
  el.innerHTML = `<div class="modal-bg" data-close-docs></div>
    <div class="modal-panel">
      <div class="modal-head"><b>${esc(name)} · project documents</b><span class="src">scanning the repo…</span><button class="x" data-close-docs>×</button></div>
      <div class="docs-body"><span class="hint">reading ${esc(name)}…</span></div>
    </div>`;
  el.hidden = false;
  try {
    const r = await fetch('/api/projects/' + encodeURIComponent(name) + '/context');
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'HTTP ' + r.status);
    el.innerHTML = docsModal(name, d.facts, d.lint);
  } catch (e) {
    el.innerHTML = `<div class="modal-bg" data-close-docs></div>
      <div class="modal-panel"><div class="modal-head"><b>${esc(name)} · project documents</b><button class="x" data-close-docs>×</button></div>
      <div class="docs-body"><div class="hint">scan failed: ${esc(String(e.message || e))}</div></div></div>`;
  }
}
function closeDocs() {
  const el = $('#docs');
  if (el) { el.hidden = true; el.innerHTML = ''; }
}

// Projects → Rescan checked docs. The preview is read-only; Apply rewrites only
// generated document sections for projects already checked in the Projects table.
let RESCAN_NAMES = [];
function checkedProjectNames() {
  return S.scan.projects
    .filter((p) => S.strategy.projects[p.name]?.apply)
    .map((p) => p.name);
}
function rescanModal(data) {
  const results = data.results || [];
  const changes = results.reduce((n, r) => n + (r.plan?.entries || []).filter((e) => e.action !== 'skip').length, 0);
  const errors = results.filter((r) => r.error).length;
  const blocks = results.map((r) => {
    if (r.error) {
      return `<div class="docs-sec"><b>${esc(r.project)}</b><div class="docs-row"><span class="gap">error</span><span class="why">${esc(r.error)}</span></div></div>`;
    }
    const entries = (r.plan?.entries || []).filter((e) => e.action !== 'skip');
    const rows = entries.length
      ? entries.map((e) => `<div class="docs-row"><span class="src">${esc(e.action)}</span><span class="lbl">${esc(e.file)}</span><span class="why">${esc(e.note || '')}</span></div>`).join('')
      : '<div class="docs-row"><b class="dot ok"></b><span class="why">up to date</span></div>';
    return `<div class="docs-sec"><b>${esc(r.project)}</b>${rows}</div>`;
  }).join('');
  return `<div class="modal-bg" data-close-rescan></div>
    <div class="modal-panel">
      <div class="modal-head"><b>Rescan selected documents</b><span class="src">${results.length} project(s) · ${changes} change(s)${errors ? ` · ${errors} error(s)` : ''}</span><button class="x" data-close-rescan>×</button></div>
      <div class="docs-body">
        <div class="docs-sum">Only marker-delimited generated blocks are rewritten; hand-written text stays.</div>
        ${blocks}
      </div>
      <div class="docs-foot"><span class="src">checked projects only</span><button class="btn danger" data-rescan-apply ${changes ? '' : 'disabled'}>Apply ${changes} file(s)</button></div>
    </div>`;
}
async function openRescanDocs() {
  const names = checkedProjectNames();
  if (!names.length) return toast('check at least one project first');
  const el = $('#rescan-modal');
  if (!el) return;
  try {
    const r = await fetch('/api/projects/rescan', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ projects: names, apply: false })
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'HTTP ' + r.status);
    RESCAN_NAMES = names;
    el.innerHTML = rescanModal(d);
    el.hidden = false;
  } catch (e) { toast('rescan preview failed: ' + String(e.message || e)); }
}
async function applyRescanDocs() {
  if (!RESCAN_NAMES.length) return;
  try {
    const r = await fetch('/api/projects/rescan', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ projects: RESCAN_NAMES, apply: true })
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'HTTP ' + r.status);
    const written = (d.results || []).reduce((n, x) => n + (x.written?.length || 0), 0);
    const errors = (d.results || []).filter((x) => x.error).length;
    toast(`docs updated: ${written} file(s)${errors ? `; ${errors} project(s) failed` : ''}`);
    closeRescan();
    await load(true);
  } catch (e) { toast('rescan failed: ' + String(e.message || e)); }
}
function closeRescan() {
  const el = $('#rescan-modal');
  if (el) { el.hidden = true; el.innerHTML = ''; }
}

function renderPlan(plan) {
  const el = $('#plan');
  const changes = (plan && plan.changes) || [];
  const syncs = ((plan && plan.syncs) || []).filter((s) => s.action !== 'skip');
  if (!changes.length && !syncs.length) {
    el.className = 'plan empty';
    el.textContent = 'Nothing to change — the strategy matches every writable target.';
  } else {
    const changesHtml = changes.map((c) => `<div class="chg">
      <div class="t">[${esc(c.kind)}] <b>${esc(c.file)}</b></div>
      <div class="m">${c.before.split('\n').length} → ${c.after.split('\n').length} lines · ${esc(c.target)}</div>
      <pre>${esc(c.after.slice(0, 1400))}${c.after.length > 1400 ? '\n… truncated' : ''}</pre>
    </div>`).join('');
    const syncHtml = syncs.map((s) => `<div class="chg sync">
      <div class="t">[sync] <b>${esc(s.bin)}</b> · ${esc(s.action)}</div>
      <div class="m">${s.source ? esc(s.source) : esc(s.reason || '')}${s.target ? ' → ' + esc(s.target) : ''}${s.reason && s.source ? ' · ' + esc(s.reason) : ''}</div>
    </div>`).join('');
    el.className = 'plan';
    el.innerHTML = changesHtml + syncHtml;
  }
  $('#privileged').innerHTML = plan && plan.privileged.length ? `<div class="priv"><b>needs sudo (not writable by this account)</b><div>${esc(plan.privileged[0].reason)}</div><pre>${esc(plan.privileged[0].commands.join('\n'))}</pre></div>` : '';
  $('#apply').disabled = !plan || (!changes.length && !syncs.some((s) => s.action === 'symlink' || s.action === 'mcp'));
}

function animate() {
  const g = window.gsap;
  document.querySelectorAll('.ring .fg').forEach((c) => {
    const score = Number(c.dataset.score || 0);
    const off = 113 * (1 - score / 100);
    if (g) g.to(c, { strokeDashoffset: off, duration: 1, ease: 'power2.out' }); else c.style.strokeDashoffset = off;
  });
  document.querySelectorAll('.bar i').forEach((b) => {
    const w = b.dataset.w + '%';
    if (g) g.to(b, { width: w, duration: .8, ease: 'power2.out' }); else b.style.width = w;
  });
  document.querySelectorAll('.spark i').forEach((s) => {
    const h = s.dataset.h + 'px';
    if (g) g.fromTo(s, { height: 0 }, { height: h, duration: .5, ease: 'power2.out' }); else s.style.height = h;
  });
  if (g) {
    g.from('.kpi', { y: 14, opacity: 0, duration: .45, stagger: .05, ease: 'power2.out' });
    g.from('.card', { y: 16, opacity: 0, duration: .5, stagger: .04, ease: 'power2.out', clearProps: 'opacity' });
    g.from('.rrow', { x: -10, opacity: 0, duration: .4, stagger: .04 });
    document.querySelectorAll('.card').forEach((c) => {
      if (c.querySelector('.tag')) g.to(c, { boxShadow: '0 0 0 1px #b28bff33 inset', duration: 1.6, repeat: -1, yoyo: true, ease: 'sine.inOut' });
    });
  } else document.body.classList.add('no-anim');
  if (window.anime) anime({ targets: '.spark i', opacity: [.5, .95], delay: anime.stagger(40), direction: 'alternate', loop: true, duration: 1200, easing: 'easeInOutSine' });
}

let saveTimer = null;
async function persistStrategy() {
  const r = await fetch('/api/strategy', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ strategy: S.strategy }) });
  const raw = await r.text();
  let d = {};
  try { d = raw ? JSON.parse(raw) : {}; } catch {}
  if (!r.ok) throw new Error(d.error || 'HTTP ' + r.status);
  return d;
}
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    try { await persistStrategy(); toast('strategy saved'); }
    catch (e) { toast('strategy save failed: ' + String(e.message || e)); }
  }, 400);
}
async function saveNow() {
  clearTimeout(saveTimer);
  await persistStrategy();
}
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('on'), 2200);
}

document.addEventListener('change', (e) => {
  if (e.target.matches('[data-scan-pick]')) return updateScanSelection();
  if (e.target.matches('[data-scan-all]')) {
    document.querySelectorAll('[data-scan-pick]').forEach((el) => { el.checked = e.target.checked; });
    return updateScanSelection();
  }
  if (e.target.id === 'arch-project') {
    ARCH_PROJECT = e.target.value;
    ARCH_PLAN = null;
    if (ARCH_PROJECT) {
      const cfg = S.strategy.projects[ARCH_PROJECT] || { apply: false, agents: [] };
      cfg.apply = true;
      S.strategy.projects[ARCH_PROJECT] = cfg;
      saveNow().catch((e) => toast('strategy save failed: ' + String(e.message || e)));
    }
    renderArchitecture();
    return;
  }
  if (e.target.id === 'arch-controller') { ARCH_CONTROLLER = e.target.value === 'fable' ? 'fable' : 'opus'; try { localStorage.setItem('a2m-controller', ARCH_CONTROLLER); } catch {} ARCH_PLAN = null; renderArchitecture(); return; }
  if (e.target.id === 'pk-provider') { PK.provider = e.target.value; return renderPicker(); }
  if (e.target.id === 'pk-sort') { PK.sort = e.target.value; return renderPicker(); }
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closePicker(); closeDiagram(); closeEnvModal(); closeVerify(); } });
document.addEventListener('input', (e) => {
  if (e.target.id === 'pk-search') { PK.search = e.target.value; return renderPicker(); }
  if (e.target.id === 'pk-free') { PK.freeOnly = e.target.checked; return renderPicker(); }
  const card = e.target.closest('.card');
  if (card) {
    const a = S.strategy.agents.find((x) => x.id === card.dataset.agent);
    if (!a) return;
    a[e.target.dataset.field] = e.target.value;
    const p = card.querySelector('.src[style]');
    if (p) p.textContent = '→ ' + preview(a, S.scan.agents.find((x) => x.id === a.id) || {});
    save(); return;
  }
  if (e.target.matches('[data-projects-all]')) {
    const checked = e.target.checked;
    for (const p of S.scan.projects) {
      S.strategy.projects[p.name] = S.strategy.projects[p.name] || { apply: false, agents: [] };
      S.strategy.projects[p.name].apply = checked;
    }
    if (checked) {
      if (!ARCH_PROJECT || !S.strategy.projects[ARCH_PROJECT]?.apply) ARCH_PROJECT = S.scan.projects[0]?.name || '';
      ARCH_PLAN = null;
    } else {
      ARCH_PROJECT = '';
      ARCH_PLAN = null;
    }
    renderProjects();
    renderArchitecture();
    saveNow().catch((e) => toast('strategy save failed: ' + String(e.message || e)));
    return;
  }
  const cb = e.target.closest('[data-project]');
  if (cb) {
    const name = cb.dataset.project;
    S.strategy.projects[name] = S.strategy.projects[name] || { apply: false, agents: [] };
    S.strategy.projects[name].apply = cb.checked;
    if (cb.checked) {
      ARCH_PROJECT = name;
      ARCH_PLAN = null;
    } else if (ARCH_PROJECT === name) {
      const next = S.scan.projects.find((p) => p.name !== name && S.strategy.projects[p.name]?.apply);
      ARCH_PROJECT = next ? next.name : '';
      ARCH_PLAN = null;
    }
    cb.closest('tr')?.classList.toggle('project-on', cb.checked);
    const boxes = [...document.querySelectorAll('[data-project]')];
    const all = document.querySelector('[data-projects-all]');
    if (all) {
      const checked = boxes.filter((el) => el.checked).length;
      all.checked = boxes.length > 0 && checked === boxes.length;
      all.indeterminate = checked > 0 && checked < boxes.length;
    }
    renderArchitecture();
    saveNow().catch((e) => toast('strategy save failed: ' + String(e.message || e)));
  }
});

$('#newproj').onsubmit = async (e) => {
  e.preventDefault();
  const name = $('#np-name').value.trim();
  if (!name) return toast('name required');
  const r = await fetch('/api/scaffold', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, stack: $('#np-stack').value, git: $('#np-git').checked }) });
  const out = await r.json();
  if (out.error) return toast(out.error);
  $('#np-out').textContent = 'created ' + out.dir;
  toast('created ' + name + ' — ' + out.created.length + ' entries');
  $('#np-name').value = '';
  load(true);
};
$('#addform').onsubmit = async (e) => {
  e.preventDefault();
  const spec = { id: $('#f-id').value, bin: $('#f-bin').value, lane: $('#f-lane').value, flag: $('#f-flag').value, openrouter: $('#f-or').value };
  const r = await fetch('/api/agents', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(spec) });
  const out = await r.json();
  if (out.error) return toast(out.error);
  toast('added ' + out.added.id);
  $('#addform').reset(); $('#f-flag').value = '--model';
  load(true);
};

// Fleet → Scan & register: discover known installed CLIs that are not in
// data/agents.json yet. Preview first; the operator decides to register.
let AGENT_SCAN = [];
let AGENT_SCAN_BUSY = false;
let AGENT_SCAN_GEN = 0;
let AGENT_SCAN_RESEARCH = [];

function scanSelectedIds() {
  return [...document.querySelectorAll('[data-scan-pick]:checked')].map((el) => el.value);
}
function updateScanSelection() {
  const picks = [...document.querySelectorAll('[data-scan-pick]')];
  const selected = picks.filter((el) => el.checked).length;
  const all = document.querySelector('[data-scan-all]');
  if (all) {
    all.checked = picks.length > 0 && selected === picks.length;
    all.indeterminate = selected > 0 && selected < picks.length;
    all.disabled = picks.length === 0 || AGENT_SCAN_BUSY;
  }
  const btn = document.querySelector('[data-agent-scan-apply]');
  if (btn) {
    btn.disabled = AGENT_SCAN_BUSY || selected === 0;
    btn.textContent = AGENT_SCAN_BUSY ? 'Researching & registering…' : selected ? `Research & register selected (${selected})` : 'Research & register selected';
  }
  const count = $('#scan-selected');
  if (count) count.textContent = `${selected} of ${picks.length} selected`;
}
function agentScanLoading() {
  return `<div class="modal-bg"></div>
    <div class="modal-panel">
      <div class="modal-head"><b>Scan &amp; register agents</b><span class="src">waiting for discovery</span><button class="x" data-close-agent-scan>×</button></div>
      <div class="docs-body">
        <div class="scan-loading"><span class="spinner"></span><div><b>Scanning installed CLIs…</b><div class="why">Checking PATH and <code>.agents/bin</code>. The form appears when the scan finishes; nothing is written yet.</div></div></div>
      </div>
      <div class="docs-foot"><span class="src">please wait for the candidate form</span><button class="btn danger" disabled>Scanning…</button></div>
    </div>`;
}
function agentScanError(message) {
  return `<div class="modal-bg" data-close-agent-scan></div>
    <div class="modal-panel">
      <div class="modal-head"><b>Scan &amp; register agents</b><span class="src">scan failed</span><button class="x" data-close-agent-scan>×</button></div>
      <div class="docs-body"><div class="docs-sum">${esc(message)}</div></div>
      <div class="docs-foot"><span class="src">no files were changed</span><button class="btn" data-agent-scan-retry>Retry scan</button></div>
    </div>`;
}
function agentScanModal(candidates) {
  const rows = candidates.length ? candidates.map((c) => {
    const needs = !c.flagVerified || c.dispatchable === false;
    const why = c.dispatchable === false ? 'dispatch unsupported' : needs ? 'needs setup' : 'ready to add';
    return `<div class="docs-sec scan-sec">
      <div class="scan-head">
        <label class="chk"><input type="checkbox" data-scan-pick value="${esc(c.id)}" checked aria-label="select ${esc(c.id)}" /> <b>${esc(c.id)}</b></label>
        <span class="src">${esc(c.bin)}${c.version ? ' · ' + esc(c.version) : ''}</span>
        <span class="tag ${needs ? 'warn' : 'ok'}">${esc(why)}</span>
      </div>
      <div class="docs-row"><span class="lbl">model flag</span><span class="why">${esc(c.flag)}${c.flagVerified ? ' · found in --help' : ' · unverified'}</span></div>
      ${c.headless ? `<div class="docs-row"><span class="lbl">headless</span><span class="why">${esc(c.headless.command)}</span></div>` : ''}
      <div class="docs-row"><span class="lbl">default model</span><span class="why">not set — choose it on the card after registering</span></div>
      ${c.flagNote ? `<div class="docs-row"><span class="why">${esc(c.flagNote)}</span></div>` : ''}
    </div>`;
  }).join('') : '<div class="docs-row"><b class="dot ok"></b><span class="why">No new known agent binaries found. The roster is unchanged.</span></div>';
  return `<div class="modal-bg" data-close-agent-scan></div>
    <div class="modal-panel">
      <div class="modal-head"><b>Scan &amp; register agents</b><span class="src">${candidates.length} new candidate(s)</span><button class="x" data-close-agent-scan>×</button></div>
      <div class="docs-body">
        <div class="docs-sum">Known CLIs found on PATH / <code>.agents/bin</code> that are not in <code>data/agents.json</code>. Nothing is written until you register the selected agents.</div>
        ${candidates.length ? `<div class="scan-tools"><label class="chk"><input type="checkbox" data-scan-all checked /> Select all candidates</label><span class="src" id="scan-selected"></span></div>` : ''}
        ${rows}
      </div>
      <div class="docs-foot"><span class="src">new agents land as <b>needs setup</b> until a model + verified flag are set</span><button class="btn danger" data-agent-scan-apply ${candidates.length ? '' : 'disabled'}>Research &amp; register selected</button></div>
    </div>`;
}
function agentScanResultModal(results, added) {
  AGENT_SCAN_RESEARCH = Array.isArray(results) ? results : [];
  const rows = AGENT_SCAN_RESEARCH.map((r, i) => {
    const fixed = r.status === 'fixed';
    const cmd = r.command || '';
    const docs = r.docs || '';
    const evidence = Array.isArray(r.evidence) ? r.evidence : [];
    return `<div class="docs-sec">
      <div class="scan-head"><b>${esc(r.id)}</b><span class="tag ${fixed ? 'ok' : 'bad'}">${esc(r.status)}</span><span class="src" style="margin-left:auto">${esc(r.source || 'none')}</span></div>
      ${cmd ? `<div class="docs-row"><span class="lbl">headless</span><span class="why">${esc(cmd)}</span></div>` : ''}
      ${docs ? `<div class="docs-row"><span class="lbl">docs</span><span class="why">${esc(docs)}</span></div>` : ''}
      ${r.error ? `<div class="docs-row"><span class="why">${esc(r.error)}</span></div>` : ''}
      ${evidence.length ? `<div class="docs-row"><span class="lbl">web</span><span class="why">${evidence.map((e) => `<a href="${esc(e.url)}" target="_blank" rel="noreferrer">${esc(e.title || e.url)}</a>`).join(' · ')}</span></div>` : ''}
      ${cmd ? `<div class="docs-row"><button type="button" class="btn ghost mini" data-copy-research="${i}">Copy command</button></div>` : ''}
      ${fixed ? '' : '<div class="docs-row"><span class="why">Not auto-fixed. Open the card and press Verify to see the manual steps.</span></div>'}
    </div>`;
  }).join('');
  return `<div class="modal-bg" data-close-agent-scan></div>
    <div class="modal-panel verify-panel">
      <div class="modal-head"><b>Research &amp; registration results</b><span class="src">${added} registered · ${AGENT_SCAN_RESEARCH.length} researched</span><button class="x" data-close-agent-scan>×</button></div>
      <div class="docs-body">
        <div class="docs-sum">Context7 docs were checked first; if no headless command was found, a web fallback was recorded. A fixed command is attached to the agent; unverified agents remain manual-only and <b>Verify</b> shows the exact outside steps.</div>
        ${rows || '<div class="docs-row"><span class="why">No research results returned.</span></div>'}
      </div>
      <div class="docs-foot"><span class="src">nothing was written outside the selected agents</span><button class="btn" data-close-agent-scan>Close</button></div>
    </div>`;
}
async function copyResearchCommand(i) {
  const r = AGENT_SCAN_RESEARCH[i];
  if (!r || !r.command) return;
  if (await copyText(r.command)) toast('headless command copied');
  else toast('copy blocked — select the command manually');
}

async function openAgentScan() {
  const el = $('#agent-scan');
  if (!el || AGENT_SCAN_BUSY) return;
  const gen = ++AGENT_SCAN_GEN;
  AGENT_SCAN_BUSY = true;
  AGENT_SCAN = [];
  el.innerHTML = agentScanLoading();
  el.hidden = false;
  try {
    const r = await fetch('/api/agents/discover', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    const d = await r.json();
    if (gen !== AGENT_SCAN_GEN) return;
    if (!r.ok) throw new Error(d.error || 'HTTP ' + r.status);
    AGENT_SCAN = d.candidates || [];
    el.innerHTML = agentScanModal(AGENT_SCAN);
    AGENT_SCAN_BUSY = false;
    updateScanSelection();
  } catch (e) {
    if (gen !== AGENT_SCAN_GEN) return;
    AGENT_SCAN_BUSY = false;
    el.innerHTML = agentScanError('Agent scan failed: ' + String(e.message || e));
  }
}
async function applyAgentScan() {
  if (AGENT_SCAN_BUSY) return;
  const ids = scanSelectedIds();
  if (!ids.length) return toast('select at least one agent to register');
  AGENT_SCAN_BUSY = true;
  updateScanSelection();
  try {
    const r = await fetch('/api/agents/discover', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ apply: true, ids }) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'HTTP ' + r.status);
    const failed = (d.errors || []).length;
    const added = (d.added || []).length;
    AGENT_SCAN_BUSY = false;
    if (Array.isArray(d.research) && d.research.length) {
      $('#agent-scan').innerHTML = agentScanResultModal(d.research, added);
    } else {
      closeAgentScan();
    }
    toast(`registered ${added} agent(s)${failed ? `; ${failed} failed` : ''}`);
    await load(true);
  } catch (e) {
    AGENT_SCAN_BUSY = false;
    updateScanSelection();
    toast('agent registration failed: ' + String(e.message || e));
  }
}
function closeAgentScan() {
  AGENT_SCAN_GEN++;
  const el = $('#agent-scan');
  if (el) { el.hidden = true; el.innerHTML = ''; }
  AGENT_SCAN_BUSY = false;
}
$('#scan-agents').onclick = openAgentScan;

let TOOLING_RESULT = null;

function toolingLoadingModal(project) {
  return `<div class="modal-bg"></div><div class="modal-panel verify-panel">
    <div class="modal-head"><b>${esc(project)} · tooling</b><span class="src">applying</span><button class="x" data-close-tooling>×</button></div>
    <div class="docs-body"><div class="scan-loading"><span class="spinner"></span><div><b>Applying RTK + jCodeMunch…</b><div class="why">Running the project initializers and waiting for the result form. Do not close the page.</div></div></div></div>
    <div class="docs-foot"><span class="src">project files are backed up before apply</span><button class="btn danger" disabled>Applying…</button></div>
  </div>`;
}


function toolingResultModal(project, row) {
  TOOLING_RESULT = row;
  const flags = row.status || {};
  const flag = (on, label) => `<span class="tool-flag ${on ? 'on' : 'off'}"><b class="dot ${on ? 'ok' : 'off'}"></b>${esc(label)}</span>`;
  const commands = (row.commands || []).map((c, i) => `<div class="verify-step">
      <div class="verify-step-head"><b>${c.exit === 0 ? 'ok' : 'failed'} · ${esc(c.cmd)}</b><span class="src">exit ${esc(c.exit)}</span></div>
      ${c.stdout ? `<pre class="verify-cmd">${esc(c.stdout)}</pre>` : ''}
      ${c.error ? `<pre class="verify-cmd warn">${esc(c.error)}</pre>` : ''}
    </div>`).join('');
  return `<div class="modal-bg" data-close-tooling></div>
    <div class="modal-panel verify-panel">
      <div class="modal-head"><b>${esc(project)} · tooling ${row.ok ? 'ready' : 'needs attention'}</b><span class="tag ${row.ok ? 'ok' : 'bad'}">${row.ok ? 'ready' : 'failed'}</span><button class="x" data-close-tooling>×</button></div>
      <div class="docs-body">
        <div class="docs-sum">${row.ok ? 'RTK and jCodeMunch are configured for this project.' : esc(row.error || 'One or more tooling commands failed; see the output below.')}</div>
        <div class="tool-flags">${flag(flags.rtk, 'RTK')}${flag(flags.codexHook, 'codex hook')}${flag(flags.agentsPolicy, 'jCM AGENTS')}${flag(flags.claudePolicy, 'jCM CLAUDE')}</div>
        ${row.backups && row.backups.length ? `<div class="docs-row"><span class="lbl">backups</span><span class="why">${row.backups.map(esc).join(' · ')}</span></div>` : ''}
        <div class="verify-steps-head"><b>Commands</b>${commands ? '<button type="button" class="btn ghost mini" data-copy-tooling>Copy commands</button>' : ''}</div>
        ${commands || '<div class="docs-row"><span class="why">No command output returned.</span></div>'}
      </div>
      <div class="docs-foot"><span class="src">project files are backed up before apply</span><button class="btn" data-close-tooling>Close</button></div>
    </div>`;
}
async function copyToolingCommands() {
  if (!TOOLING_RESULT) return;
  const text = (TOOLING_RESULT.commands || []).map((c) => c.cmd).join('\n');
  if (await copyText(text)) toast('tooling commands copied');
  else toast('copy blocked — select the commands manually');
}

let VERIFY_STEPS = [];
let VERIFY_AGENT = '';
let VERIFY_GEN = 0;

function verifyCheckRow(c) {
  const cls = c.status === 'pass' ? 'ok' : c.status === 'warn' ? 'warn' : c.status === 'fail' ? 'bad' : 'skip';
  return `<div class="verify-check"><b class="dot ${cls}"></b><div><b>${esc(c.label)}</b><span>${esc(c.detail)}</span></div><span class="tag ${cls === 'bad' ? 'bad' : cls === 'warn' ? 'warn' : cls === 'ok' ? 'ok' : ''}">${esc(c.status)}</span></div>`;
}
function verifyModal(d) {
  VERIFY_STEPS = Array.isArray(d.manual) ? d.manual : [];
  const cls = d.status === 'ready' ? 'ok' : d.status === 'needs_attention' ? 'warn' : 'bad';
  const steps = VERIFY_STEPS.length ? VERIFY_STEPS.map((m, i) => `<div class="verify-step">
      <div class="verify-step-head"><b>${i + 1}. ${esc(m.title)}</b><button type="button" class="btn ghost mini" data-copy-verify="${i}">Copy steps</button></div>
      <div class="why">${esc(m.why || '')}</div>
      ${(m.commands || []).length ? `<pre class="verify-cmd">${esc(m.commands.join('\n'))}</pre>` : ''}
    </div>`).join('') : '<div class="docs-sum">No outside-agent2mind steps are required by the static checks.</div>';
  const context = (d.context7 || []).length ? `<div class="verify-context"><b>Context7 / docs</b><span>Documentation only; it cannot prove local auth or a model response. Ask Hermes:</span>${d.context7.map((c) => `<code>${esc(c.library)} · ${esc(c.query)}</code>`).join('')}</div>` : '';
  return `<div class="modal-bg" data-close-verify></div>
    <div class="modal-panel verify-panel">
      <div class="modal-head"><b>${esc(d.agent)} · verify</b><span class="tag ${cls}">${esc(d.status)}</span><button class="x" data-close-verify>×</button></div>
      <div class="docs-body">
        <div class="docs-sum">${esc(d.summary)}${d.model ? ' · selected model <code>' + esc(d.model) + '</code>' : ''}. ${esc(d.note || '')}</div>
        <div class="verify-checks">${(d.checks || []).map(verifyCheckRow).join('')}</div>
        ${context}
        <div class="verify-steps-head"><b>Manual steps</b>${VERIFY_STEPS.length ? `<button type="button" class="btn ghost mini" data-copy-verify-all>Copy all</button>` : ''}</div>
        ${steps}
        <div class="src">Checked ${esc(new Date(d.checkedAt).toLocaleString())}. Static checks do not send a prompt; run a tiny live task before calling a model verified.</div>
      </div>
      <div class="docs-foot"><span class="src">read-only verification; no files were written</span><button type="button" class="btn" data-verify-retry="${esc(d.agent)}">Re-run checks</button></div>
    </div>`;
}
function verifyLoading() {
  return `<div class="modal-bg"></div><div class="modal-panel verify-panel">
    <div class="modal-head"><b>verify</b><span class="src">checking the agent</span><button class="x" data-close-verify>×</button></div>
    <div class="docs-body"><div class="scan-loading"><span class="spinner"></span><div><b>Running static checks…</b><div class="why">Binary, CLI startup, model flag, advertised model, dispatcher branch and Orca support.</div></div></div></div>
    <div class="docs-foot"><span class="src">no prompt is sent</span><button class="btn danger" disabled>Checking…</button></div>
  </div>`;
}
async function openVerify(id) {
  const el = $('#verify-modal');
  if (!el) return;
  const gen = ++VERIFY_GEN;
  VERIFY_AGENT = id;
  VERIFY_STEPS = [];
  el.innerHTML = verifyLoading();
  el.hidden = false;
  try {
    const r = await fetch(`/api/agents/${encodeURIComponent(id)}/verify`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    const text = await r.text();
    let d = {};
    try { d = JSON.parse(text); } catch { d = { error: text.slice(0, 300) || ('HTTP ' + r.status) }; }
    if (gen !== VERIFY_GEN) return;
    if (!r.ok) throw new Error(`HTTP ${r.status}${d.error ? ': ' + d.error : ''}${d.hint ? ' — ' + d.hint : ''}`);
    el.innerHTML = verifyModal(d);
  } catch (e) {
    if (gen !== VERIFY_GEN) return;
    el.innerHTML = `<div class="modal-bg" data-close-verify></div><div class="modal-panel verify-panel">
      <div class="modal-head"><b>${esc(id)} · verify</b><span class="src">failed</span><button class="x" data-close-verify>×</button></div>
      <div class="docs-body"><div class="docs-sum">Verification failed: ${esc(e.message || e)}</div></div>
      <div class="docs-foot"><span class="src">no files were written</span><button class="btn" data-verify-retry="${esc(id)}">Retry</button></div>
    </div>`;
  }
}
function closeVerify() {
  VERIFY_GEN++;
  const el = $('#verify-modal');
  if (el) { el.hidden = true; el.innerHTML = ''; }
}
async function copyVerifyStep(i) {
  const m = VERIFY_STEPS[i];
  if (!m) return;
  const text = [m.title, m.why || '', ...(m.commands || [])].filter(Boolean).join('\n\n');
  if (await copyText(text)) toast('steps copied');
  else toast('copy blocked — select the command manually');
}
async function copyAllVerifySteps() {
  if (!VERIFY_STEPS.length) return;
  const text = VERIFY_STEPS.map((m) => [m.title, m.why || '', ...(m.commands || [])].filter(Boolean).join('\n')).join('\n\n');
  if (await copyText(text)) toast('all steps copied');
  else toast('copy blocked — select the commands manually');
}

const ENV_CMD = 'source ~/.config/agent2mind/env.sh';
function openEnvModal() {
  const el = $('#env-modal');
  if (!el) return;
  el.innerHTML = `<div class="modal-bg" data-close-env></div>
    <div class="modal-panel">
      <div class="modal-head"><b>One shell step remains</b><span class="src">after Apply</span><button type="button" class="x" data-close-env>×</button></div>
      <div class="docs-body">
        <div class="docs-sum">agent2mind wrote the files. <code>agent-dispatch</code> reads the environment, not the file, so run this in the coordinator shell that launches dispatches:</div>
        <div class="env-cmd"><code id="env-cmd-text" title="Click to select the command">${ENV_CMD}</code><button type="button" class="btn ghost" data-copy-env>Copy</button></div>
        <div class="docs-sum">A browser cannot change another terminal's environment. Run it once in every new coordinator shell before dispatching. If Copy is blocked, click the command to select it and press Ctrl+C.</div>
      </div>
      <div class="docs-foot"><span class="src">required once per shell</span><button type="button" class="btn" data-close-env>Done</button></div>
    </div>`;
  el.hidden = false;
}
function closeEnvModal() {
  const el = $('#env-modal');
  if (el) { el.hidden = true; el.innerHTML = ''; }
}
function selectEnvCommand() {
  const el = $('#env-cmd-text');
  if (!el) return false;
  const range = document.createRange();
  range.selectNodeContents(el);
  const sel = window.getSelection();
  if (!sel) return false;
  sel.removeAllRanges();
  sel.addRange(range);
  return true;
}
function legacyCopy(text) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.left = '-9999px';
  ta.style.top = '0';
  document.body.appendChild(ta);
  let ok = false;
  try { ta.select(); ta.setSelectionRange(0, ta.value.length); ok = document.execCommand('copy'); } catch {}
  ta.remove();
  return ok;
}
async function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) {
    try { await navigator.clipboard.writeText(text); return true; } catch {}
  }
  return legacyCopy(text);
}
async function copyEnvCommand() {
  if (await copyText(ENV_CMD)) { toast('env command copied'); return; }
  selectEnvCommand();
  toast('copy blocked — command selected; press Ctrl+C');
}
$('#rescan').onclick = () => load(true);
$('#export').addEventListener('click', async (e) => {
  e.preventDefault();
  try {
    await saveNow();
    const a = document.createElement('a');
    a.href = '/api/export';
    a.download = 'STRATEGY.md';
    document.body.appendChild(a);
    a.click();
    a.remove();
    toast('strategy saved · export started');
  } catch (err) { toast('strategy save failed: ' + String(err.message || err)); }
});
$('#rescan-docs').onclick = openRescanDocs;
document.addEventListener('click', async (e) => {
  const gen = e.target.closest('[data-generate-plan]');
  if (gen) return generateProjectPlan(gen.dataset.generatePlan, false);
  const generator = e.target.closest('[data-generator-plan]');
  if (generator) return generateProjectPlan(generator.dataset.generatorPlan, true);
  const deployPlan = e.target.closest('[data-deploy-plan]');
  if (deployPlan) return deployProjectPlan(deployPlan.dataset.deployPlan);
  const applyPlanBtn = e.target.closest('[data-apply-plan]');
  if (applyPlanBtn) return applyProjectPlan(applyPlanBtn.dataset.applyPlan);
  if (e.target.closest('[data-close-diagram]')) return closeDiagram();
  const diag = e.target.closest('[data-diagram]');
  if (diag) return openDiagram(diag.dataset.diagram);
  if (e.target.closest('#env-cmd-text')) { selectEnvCommand(); return; }
  if (e.target.closest('[data-close-env]')) return closeEnvModal();
  if (e.target.closest('[data-copy-env]')) return copyEnvCommand();
  const verifyBtn = e.target.closest('[data-verify]');
  if (verifyBtn) return openVerify(verifyBtn.dataset.verify);
  if (e.target.closest('[data-close-verify]')) return closeVerify();
  const retryVerify = e.target.closest('[data-verify-retry]');
  if (retryVerify) return openVerify(retryVerify.dataset.verifyRetry || VERIFY_AGENT);
  const copyVerify = e.target.closest('[data-copy-verify]');
  if (copyVerify) return copyVerifyStep(Number(copyVerify.dataset.copyVerify));
  if (e.target.closest('[data-copy-verify-all]')) return copyAllVerifySteps();
  const copyResearch = e.target.closest('[data-copy-research]');
  if (copyResearch) return copyResearchCommand(Number(copyResearch.dataset.copyResearch));
  if (e.target.closest('[data-close-agent-scan]')) return closeAgentScan();
  if (e.target.closest('[data-agent-scan-apply]')) return applyAgentScan();
  if (e.target.closest('[data-agent-scan-retry]')) return openAgentScan();
  if (e.target.closest('[data-close-rescan]')) return closeRescan();
  if (e.target.closest('[data-rescan-apply]')) return applyRescanDocs();
  if (e.target.closest('[data-close-docs]')) return closeDocs();
  const docsBtn = e.target.closest('[data-docs]');
  if (docsBtn) return openDocs(docsBtn.dataset.docs);
  const tool = e.target.closest("[data-tool]");
  if (tool) {
    const project = tool.dataset.tool;
    tool.disabled = true; tool.textContent = 'applying…';
    const box = $('#tooling-modal');
    if (box) { box.innerHTML = toolingLoadingModal(project); box.hidden = false; }
    try {
      const r = await fetch('/api/tooling', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ project, apply: true }) });
      const out = await r.json();
      const row = (out.results || []).find((x) => x.project === project);
      if (!row) { if (box) { box.hidden = true; box.innerHTML = ''; } return toast(out.error || 'tooling failed: no result'); }
      box.innerHTML = toolingResultModal(project, row);
      box.hidden = false;
      toast(row.ok ? project + ' tooling ready' : project + ' tooling needs attention');
      await load(true);
    } catch (err) {
      if (box) {
        box.innerHTML = `<div class="modal-bg" data-close-tooling></div><div class="modal-panel verify-panel">
          <div class="modal-head"><b>${esc(project)} · tooling</b><span class="src">failed</span><button class="x" data-close-tooling>×</button></div>
          <div class="docs-body"><div class="docs-sum">Tooling apply failed: ${esc(err.message || err)}</div></div>
          <div class="docs-foot"><span class="src">no files were written</span><button class="btn" data-close-tooling>Close</button></div>
        </div>`;
        box.hidden = false;
      }
      toast('tooling failed: ' + String(err.message || err));
    }
    return;
  }
  if (e.target.closest('[data-close-tooling]')) {
    const box = $('#tooling-modal');
    if (box) { box.hidden = true; box.innerHTML = ''; }
    return;
  }
  if (e.target.closest('[data-copy-tooling]')) return copyToolingCommands();
  const pick = e.target.closest("[data-pick]");
  if (pick) return openPicker(pick.dataset.pick);
  if (e.target.closest("[data-close]")) return closePicker();
  const choose = e.target.closest("[data-choose]");
  if (choose) {
    const st = S.strategy.agents.find((x) => x.id === PK.agent);
    if (st) { st.model = choose.dataset.choose; save(); }
    const id = PK.agent; closePicker(); renderFleet();
    toast(id + " → " + choose.dataset.choose);
    return;
  }
  if (e.target.id === "pk-custom-ok") {
    const v = ($("#pk-custom") || {}).value || "";
    const st = S.strategy.agents.find((x) => x.id === PK.agent);
    if (st && v.trim()) { st.model = v.trim(); save(); }
    const id = PK.agent; closePicker(); renderFleet(); toast(id + " → " + v.trim());
    return;
  }
  const rm = e.target.closest('[data-remove]');
  if (rm) {
    const id = rm.dataset.remove;
    if (!confirm('Remove ' + id + ' from the roster? Its history stays in the routing logs.')) return;
    const r = await fetch('/api/agents', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'remove', id }) });
    const out = await r.json();
    toast(out.error || ('removed ' + id));
    return load(true);
  }
  if (e.target.id === 'or-key-save') {
    const el = $('#or-key');
    const r = await fetch('/api/openrouter/key', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: el ? el.value : '' }) });
    const out = await r.json();
    toast(out.error || ('key saved ' + (out.masked || '')));
    return load(true);
  }
  if (e.target.id === 'or-key-rm') {
    if (!confirm('Remove the stored key file? pi and opencode auth files are untouched.')) return;
    await fetch('/api/openrouter/key', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'remove' }) });
    toast('stored key removed');
    return load(true);
  }
  if (e.target.id === 'probe') {
    const bin = $('#f-bin').value.trim() || $('#f-id').value.trim();
    const r = await fetch('/api/agents/probe', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ bin }) });
    const p = await r.json();
    $('#probe-out').textContent = p.found ? `found ${p.path} ${p.version || ''} · model flag ${p.modelFlag || 'none'} · ${p.providerLine || ''}` : 'not on PATH';
    if (p.modelFlag) $('#f-flag').value = p.modelFlag;
    return;
  }
  if (e.target.id !== 'or-refresh') return;
  e.target.disabled = true; e.target.textContent = 'refreshing…';
  await fetch('/api/openrouter/refresh', { method: 'POST' });
  await load(true);
});
$('#save-strategy').onclick = async () => {
  try { await saveNow(); toast('strategy saved'); }
  catch (e) { toast('strategy save failed: ' + String(e.message || e)); }
};
$('#preview').onclick = async () => {
  const r = await fetch('/api/plan', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ strategy: S.strategy, updateClaudeMd: $('#opt-claude').checked, syncOrca: $('#opt-sync-orca').checked }) });
  renderPlan(await r.json());
  toast('plan previewed');
};
$('#apply').onclick = async () => {
  const r = await fetch('/api/apply', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ strategy: S.strategy, confirm: true, updateClaudeMd: $('#opt-claude').checked, syncOrca: $('#opt-sync-orca').checked }) });
  const out = await r.json();
  const synced = (out.synced || []).filter((s) => s.applied).length;
  if (out.applied) {
    toast(`applied ${out.written.length} file(s)${synced ? ` · synced ${synced} item(s)` : ''}`);
    await load(true);
    openEnvModal();
  }
  else toast(out.reason || 'not applied');
};
const TABS = ['fleet', 'projects', 'tooling', 'architecture'];
function showTab(name, push) {
  if (!TABS.includes(name)) name = 'fleet';
  document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('on', b.dataset.tab === name));
  TABS.forEach((t) => { const el = document.getElementById('tab-' + t); if (el) el.hidden = t !== name; });
  if (push) history.replaceState(null, '', '#' + name);
  if (name !== 'architecture') stopArchActivity();
  if (name === 'architecture' && S) renderArchitecture();
}
document.addEventListener('click', (e) => {
  const tab = e.target.closest('[data-tab]');
  if (tab) { e.preventDefault(); showTab(tab.dataset.tab, true); }
});
window.addEventListener('hashchange', () => showTab(location.hash.slice(1), false));
showTab(location.hash.slice(1) || 'fleet', false);

let ARCH_RESIZE = null;
window.addEventListener('resize', () => {
  clearTimeout(ARCH_RESIZE);
  ARCH_RESIZE = setTimeout(() => { if (S && archVisible()) renderArchitecture(); }, 150);
});

load(false);
