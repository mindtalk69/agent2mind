let S = null;
let ARCH_PROJECT = '';
let ARCH_TIMER = null;
let ARCH_TOOLING = '';
const ORID = (id) => (id || '').replace(/^openrouter\//, '');
const orModel = (id) => (S?.openrouter?.models?.models || []).find((m) => m.id === ORID(id));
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
    const cls = !a.ready ? 'off' : drift ? '' : 'ok';
    const dotCls = !a.ready ? 'off' : drift ? 'drift' : 'ok';
    const reasons = Object.entries(h.reasons || {}).sort((x, y) => y[1] - x[1]).slice(0, 3);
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
        <button type="button" class="pickerbtn" data-pick="${esc(a.id)}">
          <span class="pv">${esc(s.model || a.model.value || 'choose a model')}</span><span class="caret">▾</span>
        </button>
        <div class="src" style="margin-top:4px">${a.openrouter === 'vendor' ? '⛔ ' + esc(a.orNote) : a.openrouter === 'proxy' ? '⚠ ' + esc(a.orNote) + ' — not offered' : priceLine || (canOR ? 'openrouter models available' : esc(a.orNote || ''))}</div>
      </div>
      <div>
        <div class="lbl"><span>extra flags</span><span class="src">${esc(a.flagsVar)}</span></div>
        <input data-field="extraFlags" value="${esc(s.extraFlags || '')}" placeholder="e.g. --effort high" />
        <div class="src" style="margin-top:5px">→ ${esc(preview(s, a))}</div>
      </div>
      <div class="ft">
        <svg class="ring" viewBox="0 0 44 44"><circle class="bg" cx="22" cy="22" r="18"></circle>
          <circle class="fg" cx="22" cy="22" r="18" data-score="${score}" stroke-dasharray="${C}" stroke-dashoffset="${C}"></circle></svg>
        <div class="chips">
          ${!a.ready ? '<span class="tag bad">not on PATH</span>' : ''}
          ${drift ? `<span class="tag">observed ${esc(a.model.value)}</span>` : ''}
          ${a.flagVerified ? '' : '<span class="tag warn">flag unverified</span>'}
          ${a.catalogAgeDays != null && a.catalogAgeDays > 7 ? `<span class="tag warn">catalog ${a.catalogAgeDays}d old</span>` : ''}
          ${reasons.map(([k, v]) => `<span class="tag ${k === 'billing' || k === 'auth' || k === 'model' ? 'bad' : k === 'timeout' || k === 'scope' ? 'warn' : ''}">${esc(k)} ${v}</span>`).join('')}
          ${h.lastDate ? `<span class="tag">${esc(h.lastDate)}</span>` : '<span class="tag">no history</span>'}
        </div>
      </div>
      <div class="src">${h.dispatches || 0} dispatches${h.trend != null ? ` · trend ${h.trend > 0 ? '+' : ''}${h.trend}` : ''}</div>
    </div>`;
  }).join('');
  $('#fleet-note').textContent = S.summary.drift.length ? 'drift: ' + S.summary.drift.join(', ') : 'in sync with observed config';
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
  const el = $("#picker");
  el.hidden = false;
  el.innerHTML = [
    '<div class="modal-bg" data-close></div>',
    '<div class="modal-panel" role="dialog" aria-modal="true">',
    '  <div class="modal-head"><div><b>' + esc(a.id) + '</b> · ' + esc(a.lane) +
    ' <span class="src">' + esc(a.openrouter === "vendor" ? "vendor-locked" : "native + openrouter") + '</span></div>',
    '    <button class="x" data-close>×</button></div>',
    '  <input id="pk-search" class="pk-search" placeholder="search 467 models — name, provider, id…" autocomplete="off" />',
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
    const p = st && orModel(st.model);
    if (!p || p.free) continue;
    const usd = ((t.input || 0) / 1e6) * p.promptPerM + ((t.output || 0) / 1e6) * p.completionPerM;
    if (usd > 0) parts.push(agent + ' ≈ ' + fmt$(usd));
  }
  return parts.length ? 'estimated from listed rates × observed tokens: ' + parts.join(' · ') : 'no priced model is selected yet — pick an OpenRouter model to get a money estimate.';
}

function renderProjects() {
  const rows = S.scan.projects.map((p) => {
    const cfg = S.strategy.projects[p.name] || { apply: false };
    const gaps = [];
    if (!p.hasSetupHook && p.stack !== 'node') gaps.push(p.stack + ' setup hook');
    if (!p.hasFleet && cfg.apply) gaps.push('fleet.json');
    if (!p.hasRoutingLog) gaps.push('routing log');
    return `<tr>
      <td><label class="chk"><input type="checkbox" data-project="${esc(p.name)}" ${cfg.apply ? 'checked' : ''}/> ${esc(p.name)}</label></td>
      <td><span class="tag">${esc(p.stack)}</span></td>
      <td style="font-variant-numeric:tabular-nums">${p.dispatches}</td>
      <td class="src">${esc(p.lastDispatch || '—')}</td>
      <td class="src">${esc(p.agentsUsed.join(', ') || '—')}</td>
      <td class="src">${gaps.length ? '<span class="gap">' + esc(gaps.join(', ')) + '</span>' : '—'}</td>
      <td><button class="btn ghost mini" data-diagram="${esc(p.name)}">map</button></td>
    </tr>`;
  }).join('');
  $('#projects').innerHTML = `<thead><tr><th>project</th><th>stack</th><th>dispatches</th><th>last</th><th>agents</th><th>gaps</th><th>map</th></tr></thead><tbody>${rows}</tbody>`;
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
  jev: '#2DD4BF', hermes: '#60A5FA', claude: '#F59E0B', inactive: '#64748B'
};
const LOGOS = (typeof window !== 'undefined' && window.LOGOS) || {};
const AGENT_LOGO = {
  codex: 'openai', agy: 'gemini', dsh: 'deepseek', pi: 'openrouter', grok: 'x', muse: 'meta',
  opencode: 'openrouter', qwen: 'qwen', minimax: 'minimax'
};
const INACTIVE_AGENTS = [{ id: 'qwen' }, { id: 'minimax' }];
const agentLogo = (id) => AGENT_LOGO[id] || id;
function archMarkers(prefix) {
  return Object.entries(TONE).map(([k, c]) => `<marker id="${prefix}-${k}" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0 L8 4 L0 8 z" fill="${c}"/></marker>`).join('');
}
function archNode(x, y, w, h, title, sub, d = 0, tone = 'execute', logo = '') {
  const glyph = logo
    ? (LOGOS[logo] || `<text x="12" y="18" font-size="18" text-anchor="middle">${esc(String(logo).slice(0, 1).toUpperCase())}</text>`)
    : '';
  const mark = glyph ? `<g class="a-logo t-${logo}" transform="translate(${x + w - 28} ${y + 5}) scale(0.8333)">${glyph}</g>` : '';
  return `<g class="a-node t-${tone}" style="--d:${d}s"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="10"/>${mark}<text x="${x + 13}" y="${y + 22}" class="a-t">${esc(title)}</text><text x="${x + 13}" y="${y + 40}" class="a-s">${esc(short(sub))}</text></g>`;
}
function archFlow(d, tone = 'execute', prefix = 'arr') {
  return `<path class="a-flow t-${tone}" d="${d}" marker-end="url(#${prefix}-${tone})"/><circle class="a-dot t-${tone}" r="3"><animateMotion dur="2.4s" repeatCount="indefinite" path="${d}"/></circle>`;
}
function archStage(x, label, tone = 'observe') {
  return `<text class="a-stage t-${tone}" x="${x}" y="24">${esc(label)}</text>`;
}

function archVisible() {
  const pane = document.getElementById('tab-architecture');
  return !!(pane && !pane.hidden);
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
    el.innerHTML = `<div id="arch-conditions" class="arch-conditions">${archConditionsInitial(project)}</div>${projectSvg(project)}`;
    startArchActivity();
    return;
  }
  stopArchActivity();
  const n = S.summary;
  const g = S.gate || {};
  const agents = S.strategy.agents.filter((a) => a.enabled);
  const activeIds = new Set(agents.map((a) => a.id));
  const inactive = INACTIVE_AGENTS.filter((a) => !activeIds.has(a.id));
  const agentRows = Math.max(1, Math.ceil(agents.length / 2));
  const inactiveRows = Math.ceil(inactive.length / 2);
  const inactiveTop = 230 + agentRows * 70;
  const gateY = inactive.length ? inactiveTop + inactiveRows * 60 + 10 : 530;
  const mergeY = gateY + 76;
  const viewH = mergeY + 60;
  const agentBottom = inactive.length
    ? inactiveTop + (inactiveRows - 1) * 60 + 50
    : 230 + (agentRows - 1) * 70 + 54;
  const boxes = agents.map((a, i) => archNode(860 + (i % 2) * 150, 230 + Math.floor(i / 2) * 70, 135, 54, a.id, `${a.lane} · ${a.model || '—'}`, 0.04 * i, 'execute', agentLogo(a.id))).join('');
  const inactiveBoxes = inactive.map((a, i) => archNode(860 + (i % 2) * 150, inactiveTop + Math.floor(i / 2) * 60, 135, 50, a.id, 'installed · inactive', 0.05 * i, 'inactive', agentLogo(a.id))).join('');
  const flows = [
    ...[56, 138, 220, 302].map((y) => archFlow(`M220 ${y + 29} H280`, 'observe')),
    ...[56, 138, 220, 302, 384].map((y) => archFlow(`M520 ${y + 29} H570`, 'decide')),
    archFlow('M770 85 H860', 'apply'),
    archFlow('M770 167 H860', 'apply'),
    archFlow('M770 413 C810 413 810 167 860 167', 'apply'),
    archFlow('M400 386 V400', 'jev'),
    archFlow('M400 450 V460', 'hermes'),
    archFlow('M400 510 V520', 'claude'),
    archFlow('M1000 114 V138', 'execute'),
    archFlow('M1000 196 V230', 'execute'),
    archFlow(`M1000 ${agentBottom} V${gateY}`, 'execute'),
    archFlow(`M1000 ${gateY + 58} V${mergeY}`, 'gate')
  ].join('');
  el.innerHTML = `<svg class="arch-svg" viewBox="0 0 1180 ${viewH}" role="img" aria-label="agent2mind fleet architecture">
    <defs>${archMarkers('arr')}</defs>
    ${archStage(30, 'OBSERVE', 'observe')}${archStage(280, 'DECIDE', 'decide')}${archStage(570, 'APPLY', 'apply')}${archStage(860, 'EXECUTE', 'execute')}
    ${archNode(30, 56, 190, 58, 'machine scan', `${n.ready}/${n.agents} agents ready`, 0, 'observe')}
    ${archNode(30, 138, 190, 58, 'session logs', `${n.dispatches} dispatches`, 0.05, 'observe')}
    ${archNode(30, 220, 190, 58, 'gate log', `${g.runs || 0} runs · ${g.accept || 0} accept`, 0.1, 'observe')}
    ${archNode(30, 302, 190, 58, 'projects', `${n.projects} repos`, 0.15, 'observe')}
    <g class="a-node t-decide" style="--d:.1s"><rect x="280" y="56" width="240" height="330" rx="12"/>
      <text x="300" y="88" class="a-t">agent2mind</text>
      <text x="300" y="116" class="a-s">scan · health · spend</text>
      <text x="300" y="140" class="a-s">strategy · plan · apply</text>
      <text x="300" y="164" class="a-s">dashboard · API</text>
      <line x1="300" y1="184" x2="500" y2="184" stroke="#4a3a6a"/>
      <text x="300" y="210" class="a-k">${n.ready}/${n.agents} agents</text>
      <text x="300" y="234" class="a-k">${n.projects} projects</text>
      <text x="300" y="258" class="a-k">${n.dispatches} dispatches</text>
      <text x="300" y="282" class="a-k">${g.runs || 0} gate runs</text>
      <text x="300" y="306" class="a-k">${n.applied} applied</text>
      <text x="300" y="330" class="a-k">${(n.drift || []).length ? (n.drift || []).length + ' model drift' : 'no model drift'}</text>
    </g>
    ${archNode(280, 400, 240, 50, 'Jev', 'triage · classify · route', 0.2, 'jev', 'jev')}
    ${archNode(280, 460, 240, 50, 'Hermes', 'context · recall · spec lint', 0.25, 'hermes', 'hermes')}
    ${archNode(280, 520, 240, 50, 'Claude', 'lead · plan · review', 0.3, 'claude', 'anthropic')}
    ${archNode(570, 56, 200, 58, 'env.sh', 'flags the dispatcher reads', 0, 'apply')}
    ${archNode(570, 138, 200, 58, '.profile / .bashrc', 'muse flags', 0.05, 'apply')}
    ${archNode(570, 220, 200, 58, 'fleet.json', 'per-project lanes', 0.1, 'apply')}
    ${archNode(570, 302, 200, 58, 'CLAUDE.md', 'lane table', 0.15, 'apply')}
    ${archNode(570, 384, 200, 58, 'RTK + jCodeMunch', 'project defaults', 0.2, 'apply')}
    ${archNode(860, 56, 280, 58, 'agent-dispatch', 'one worktree per task', 0, 'execute')}
    ${archNode(860, 138, 280, 58, 'worktree', 'isolated branch', 0.05, 'execute')}
    ${boxes}${inactiveBoxes}
    ${inactive.length ? `<text class="a-edge" x="860" y="${inactiveTop - 6}">installed · inactive</text>` : ''}
    ${archNode(860, gateY, 280, 58, 'gate-push', `${g.accept || 0} accept / ${g.escalate || 0} escalate`, 0.2, 'gate')}
    ${archNode(860, mergeY, 280, 50, 'merge', 'review → rebase', 0.25, 'gate')}
    ${flows}
    <text class="a-edge" x="226" y="50">reads</text><text class="a-edge" x="531" y="50">writes</text><text class="a-edge" x="790" y="50">dispatch</text>
    <text class="a-edge" x="1006" y="${gateY - 10}">gate</text><text class="a-edge" x="1006" y="${mergeY - 6}">merge</text>
  </svg>`;
}

function projectSvg(p) {
  const t = p.tooling || {};
  const cfg = S.strategy.projects[p.name] || {};
  const enabled = S.strategy.agents.filter((a) => a.enabled);
  const known = new Set(enabled.map((a) => a.id));
  const used = (p.agentsUsed || []).filter((id) => known.has(id));
  const wanted = (cfg.agents && cfg.agents.length ? cfg.agents : used).filter((id) => known.has(id));
  const rosterOnly = !wanted.length && !!cfg.apply;
  const ids = wanted.length ? wanted : rosterOnly ? enabled.map((a) => a.id) : [];
  const lanes = ids.slice(0, 9).map((id) => {
    const a = S.strategy.agents.find((x) => x.id === id) || {};
    return { id, lane: a.lane || 'lane', model: a.model || '—', seen: used.includes(id) };
  });
  const node = (x, y, w, h, title, sub, d = 0, tone = 'execute', logo = '') => archNode(x, y, w, h, title, sub, d, tone, logo);
  const lanesSvg = lanes.map((a, i) => node(40 + (i % 3) * 320, 300 + Math.floor(i / 3) * 70, 280, 56, a.id, `${a.lane} · ${a.model}${a.seen ? '' : ' · roster'}`, 0.04 * i, 'execute', agentLogo(a.id))).join('');
  const tooling = [
    node(40, 120, 210, 54, '.agent-setup.sh', p.hasSetupHook ? 'present' : 'missing', 0.02, 'apply'),
    node(270, 120, 210, 54, 'fleet.json', p.hasFleet ? 'present' : 'missing', 0.06, 'apply'),
    node(500, 120, 210, 54, 'RTK', t.rtk ? 'ready' : 'missing', 0.1, 'apply'),
    node(730, 120, 210, 54, 'jCodeMunch', (t.agentsPolicy && t.claudePolicy) ? 'ready' : (t.agentsPolicy || t.claudePolicy) ? 'partial' : 'missing', 0.14, 'apply')
  ].join('');
  const flows = [
    ['M500 82 V98', 'observe'], ['M145 98 H835', 'observe'], ['M145 98 V120', 'observe'], ['M375 98 V120', 'observe'], ['M605 98 V120', 'observe'], ['M835 98 V120', 'observe'],
    ['M500 174 V210', 'apply'], ['M500 264 V282', 'execute'], ['M180 282 H820', 'execute'],
    ...[40, 360, 680].map((x) => [`M${x + 140} 282 V300`, 'execute']),
    ['M500 496 V530', 'gate']
  ].map(([d, tone]) => archFlow(d, tone, 'p-arr')).join('');
  return `<svg class="arch-svg proj-svg" viewBox="0 0 1000 620" role="img" aria-label="${esc(p.name)} lane map">
    <defs>${archMarkers('p-arr')}</defs>
    ${node(340, 24, 320, 58, p.name, `${p.stack} · ${p.dispatches} dispatches · ${p.lastDispatch || 'no dispatch'}`, 0, 'observe')}
    ${tooling}${lanesSvg}
    ${lanes.length ? '' : node(360, 300, 280, 56, 'no dispatch history', cfg.apply ? 'roster configured' : 'not applied to this project', 0.1, 'observe')}
    ${node(360, 210, 280, 54, 'agent-dispatch', 'one worktree per task', 0.1, 'execute')}
    ${node(360, 530, 280, 50, 'gate-push', `${p.dispatches} dispatches logged`, 0.2, 'gate')}
    ${flows}
    <text class="a-edge" x="705" y="92">tools</text>
    <text class="a-edge" x="650" y="208">dispatch</text>
  </svg>`;
}

let DIAG_NAME = null;
let DIAG_TIMER = null;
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
function openDiagram(name) {
  const p = S.scan.projects.find((x) => x.name === name);
  if (!p) return;
  const el = $('#diagram');
  el.innerHTML = `<div class="modal-bg" data-close-diagram></div>
    <div class="modal-panel diagram-panel">
      <div class="modal-head"><b>${esc(name)} · lane map</b><span class="src">live · local state</span><button class="x" data-close-diagram>×</button></div>
      <div class="diagram-body"><div id="diagram-activity" class="diagram-activity"><span class="hint">loading live activity…</span></div>${projectSvg(p)}</div>
    </div>`;
  el.hidden = false;
  startActivity(name);
}
function closeDiagram() {
  stopActivity();
  const el = $('#diagram');
  if (el) { el.hidden = true; el.innerHTML = ''; }
}

function renderPlan(plan) {
  const el = $('#plan');
  if (!plan || !plan.changes.length) { el.className = 'plan empty'; el.textContent = 'Nothing to change — the strategy matches every writable target.'; }
  else {
    el.className = 'plan';
    el.innerHTML = plan.changes.map((c) => `<div class="chg">
      <div class="t">[${esc(c.kind)}] <b>${esc(c.file)}</b></div>
      <div class="m">${c.before.split('\n').length} → ${c.after.split('\n').length} lines · ${esc(c.target)}</div>
      <pre>${esc(c.after.slice(0, 1400))}${c.after.length > 1400 ? '\n… truncated' : ''}</pre>
    </div>`).join('');
  }
  $('#privileged').innerHTML = plan && plan.privileged.length ? `<div class="priv"><b>needs sudo (not writable by this account)</b><div>${esc(plan.privileged[0].reason)}</div><pre>${esc(plan.privileged[0].commands.join('\n'))}</pre></div>` : '';
  $('#apply').disabled = !plan || !plan.changes.length;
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
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    await fetch('/api/strategy', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ strategy: S.strategy }) });
    toast('strategy saved');
  }, 400);
}
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('on'), 2200);
}

document.addEventListener('change', (e) => {
  if (e.target.id === 'arch-project') { ARCH_PROJECT = e.target.value; renderArchitecture(); return; }
  if (e.target.id === 'pk-provider') { PK.provider = e.target.value; return renderPicker(); }
  if (e.target.id === 'pk-sort') { PK.sort = e.target.value; return renderPicker(); }
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closePicker(); closeDiagram(); } });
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
  const cb = e.target.closest('[data-project]');
  if (cb) {
    const name = cb.dataset.project;
    S.strategy.projects[name] = S.strategy.projects[name] || { apply: false, agents: [] };
    S.strategy.projects[name].apply = cb.checked;
    save();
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
$('#rescan').onclick = () => load(true);
document.addEventListener('click', async (e) => {
  if (e.target.closest('[data-close-diagram]')) return closeDiagram();
  const diag = e.target.closest('[data-diagram]');
  if (diag) return openDiagram(diag.dataset.diagram);
  const tool = e.target.closest("[data-tool]");
  if (tool) {
    const project = tool.dataset.tool;
    tool.disabled = true; tool.textContent = 'applying…';
    const r = await fetch('/api/tooling', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ project, apply: true }) });
    const out = await r.json();
    const row = (out.results || []).find((x) => x.project === project);
    if (!out.ok || !row || !row.ok) toast((row && row.error) || out.error || 'tooling failed');
    else toast(project + ' tooling ready');
    return load(true);
  }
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
$('#preview').onclick = async () => {
  const r = await fetch('/api/plan', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ strategy: S.strategy, updateClaudeMd: $('#opt-claude').checked }) });
  renderPlan(await r.json());
  toast('plan previewed');
};
$('#apply').onclick = async () => {
  const r = await fetch('/api/apply', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ strategy: S.strategy, confirm: true, updateClaudeMd: $('#opt-claude').checked }) });
  const out = await r.json();
  if (out.applied) { toast(`applied ${out.written.length} file(s)`); load(true); }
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

load(false);
