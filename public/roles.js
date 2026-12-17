// Settings → AI Models & Agent Roles control center. Self-contained; uses the
// dashboard design tokens only (no hardcoded theme colors). Talks to the
// existing role APIs (/api/roles, /save, /test, /apply, /backups, /restore)
// and never invents providers, models, latency or connection results.
(function () {
  'use strict';
  const ROLE_LABELS = {
    orchestrator: 'Orchestrator',
    hermes: 'Assistant · Hermes',
    'jev-decision': 'JEV',
    'ms-decision': 'Microsoft Decision',
    reviewer: 'Reviewer'
  };
  // Short row names the operator's design uses in the compact table.
  // Cards keep the longer ROLE_LABELS above; the table uses these.
  const ROLE_SHORT = {
    orchestrator: 'Orchestrator',
    hermes: 'Hermes',
    'jev-decision': 'JEV',
    'ms-decision': 'MS Decision',
    reviewer: 'Reviewer'
  };
  const ROLE_SUBS = {
    orchestrator: 'Planning & task routing',
    hermes: 'Tools & task execution',
    'jev-decision': 'Decision intelligence',
    'ms-decision': 'Independent decision engine',
    reviewer: 'Verification & approval'
  };
  const ROLE_INFO = {
    orchestrator: 'Plans the work and routes tasks to workers. Its provider and model set the default reasoning quality for the whole fleet.',
    hermes: 'Executes assigned tasks with tools. Pick a fast, tool-capable model here.',
    'jev-decision': 'First decision engine. Scores routing and recovery choices before they run.',
    'ms-decision': 'Second, independent decision engine on Azure OpenAI. Optional challenger that double-checks JEV.',
    reviewer: 'Reviews completed work before acceptance. Never the implementer; the reviewer policy sets how strict it is.'
  };
  // Cards shown in the grid. The two decision engines render as one connected
  // group card; the compact table still lists all five roles separately.
  const ORDER = ['orchestrator', 'hermes', 'jev-decision', 'ms-decision', 'reviewer'];
  const GRID = ['orchestrator', 'hermes', 'decisions', 'reviewer'];
  const REQUIRED = ['orchestrator', 'hermes', 'jev-decision', 'reviewer'];

  // Inline role glyphs (stroke = currentColor, so they follow every theme).
  const ICONS = {
    orchestrator: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><circle cx="8" cy="3" r="1.8" fill="none" stroke="currentColor" stroke-width="1.3"/><circle cx="3" cy="13" r="1.8" fill="none" stroke="currentColor" stroke-width="1.3"/><circle cx="13" cy="13" r="1.8" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M8 4.8v3.4M8 8.2L3.8 11.4M8 8.2l4.2 3.2" stroke="currentColor" stroke-width="1.3"/></svg>',
    hermes: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><rect x="2" y="2" width="12" height="9" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M5 13.5h6M8 11v2.5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><path d="M5 5.5h6M5 8h4" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>',
    'jev-decision': '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><circle cx="8" cy="8" r="2" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M8 1.5v2.2M8 12.3v2.2M1.5 8h2.2M12.3 8h2.2M3.4 3.4l1.5 1.5M11.1 11.1l1.5 1.5M12.6 3.4l-1.5 1.5M4.9 11.1l-1.5 1.5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>',
    'ms-decision': '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><circle cx="4" cy="4" r="1.8" fill="none" stroke="currentColor" stroke-width="1.3"/><circle cx="4" cy="12" r="1.8" fill="none" stroke="currentColor" stroke-width="1.3"/><circle cx="12" cy="8" r="1.8" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M5.6 4.6C8 5.5 8 6.8 10 7.2M5.6 11.4c2.4-.9 2.4-2.2 4.4-2.6" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>',
    reviewer: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M8 1.8l4.5 1.7v3.4c0 3-1.9 5-4.5 6.1-2.6-1.1-4.5-3.1-4.5-6.1V3.5z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><path d="M5.8 7.8l1.6 1.6 2.8-3" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>'
  };

  const CSS = `
  .roles-center{--ro-violet:var(--violet);--ro-cyan:var(--cyan);--ro-amber:var(--amber);--ro-mint:var(--mint)}
  .roles-head{display:flex;flex-wrap:wrap;gap:10px 16px;align-items:center;justify-content:space-between}
  .roles-title{display:flex;gap:10px;align-items:center;min-width:0}
  .roles-title-icon{display:inline-flex;color:var(--text-secondary);flex:none}
  .roles-title h2{margin:0}
  .roles-subtitle{margin:2px 0 0;font-size:12px;color:var(--text-muted)}
  .roles-head-side{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
  .roles-scope{font:11px var(--font-mono);color:var(--text-muted);border:1px solid var(--border);border-radius:99px;padding:3px 10px;background:var(--control-bg)}
  .roles-unsaved{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--amber)}
  .roles-unsaved i{width:8px;height:8px;border-radius:50%;background:var(--amber)}
  .roles-view{display:inline-flex;border:1px solid var(--border);border-radius:6px;overflow:hidden}
  .roles-view button{background:transparent;border:0;color:var(--text-muted);font-size:12px;padding:6px 10px;cursor:pointer}
  .roles-view button[aria-pressed="true"]{background:var(--control-bg);color:var(--text-primary);box-shadow:inset 0 0 0 1px var(--selection);font-weight:600}
  .roles-view button:focus-visible,.roles-flow-node:focus-visible,.role-card button:focus-visible,.role-card select:focus-visible,.role-card input:focus-visible,.roles-table-wrap button:focus-visible{outline:2px solid var(--selection);outline-offset:2px}
  .roles-gate{display:flex;gap:10px;align-items:flex-start;padding:10px 12px;border:1px solid var(--border);border-radius:8px;margin-bottom:12px;font-size:12px}
  .roles-gate.warn{border-color:var(--amber);background:color-mix(in srgb,var(--amber) 12%,transparent)}
  .roles-gate.err{border-color:var(--bad,var(--error));background:color-mix(in srgb,var(--bad,var(--error)) 10%,transparent)}
  .roles-gate b{font-weight:600}
  .roles-flow{display:flex;align-items:stretch;gap:4px;margin:2px 0 14px;overflow-x:auto;padding:2px}
  .roles-flow-node{display:flex;align-items:center;gap:8px;border:1px solid var(--border);border-radius:8px;background:var(--control-bg);color:var(--text-primary);padding:6px 10px;cursor:pointer;font-size:12px;white-space:nowrap}
  .roles-flow-node:hover{border-color:var(--selection)}
  .roles-flow-node .ro-ic{display:inline-flex}
  .roles-flow-node b{font-weight:600}
  .roles-flow-node small{color:var(--text-muted);font-size:11px}
  .roles-flow-node[data-accent="orchestrator"] .ro-ic{color:var(--ro-violet)}
  .roles-flow-node[data-accent="hermes"] .ro-ic{color:var(--ro-cyan)}
  .roles-flow-node[data-accent="decisions"] .ro-ic{color:var(--ro-amber)}
  .roles-flow-node[data-accent="reviewer"] .ro-ic{color:var(--ro-mint)}
  .roles-flow-link{align-self:center;color:var(--text-muted);flex:none;font-size:12px}
  .roles-flow-sub{display:flex;gap:4px}
  .roles-flow-cap{font-size:11px;color:var(--text-muted);margin:-8px 0 14px}
  .roles-panels{display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr));gap:12px;align-items:start}
  .role-card{border:1px solid var(--border);border-radius:10px;background:var(--panel);overflow:hidden;min-width:0}
  .role-card[data-accent]{border-top:2px solid var(--ro-accent,var(--border))}
  .role-card[data-accent="orchestrator"]{--ro-accent:var(--ro-violet)}
  .role-card[data-accent="hermes"]{--ro-accent:var(--ro-cyan)}
  .role-card[data-accent="decisions"]{--ro-accent:var(--ro-amber)}
  .role-card[data-accent="reviewer"]{--ro-accent:var(--ro-mint)}
  .role-card.is-dirty{border-color:var(--amber)}
  .role-card.flash{border-color:var(--success)}
  .role-head{display:flex;gap:8px;align-items:flex-start;padding:10px 12px 8px}
  .role-ic{flex:none;width:28px;height:28px;border-radius:7px;display:inline-flex;align-items:center;justify-content:center;background:var(--control-bg);border:1px solid var(--border)}
  [data-accent="orchestrator"] .role-ic{color:var(--ro-violet)}
  [data-accent="hermes"] .role-ic{color:var(--ro-cyan)}
  [data-accent="decisions"] .role-ic{color:var(--ro-amber)}
  [data-accent="reviewer"] .role-ic{color:var(--ro-mint)}
  .role-head .rn{font-weight:600;font-size:13px;display:flex;align-items:center;gap:6px}
  .role-head .rs{font-size:11px;color:var(--text-muted)}
  .role-head .dirty-dot{font-size:11px;color:var(--amber);font-weight:600}
  .role-info{margin-left:auto;flex:none;border:0;background:transparent;color:var(--text-muted);cursor:help;font-size:13px;line-height:1;padding:2px 4px;border-radius:4px}
  .role-provider-row .catalog-icon,.role-provider-row .catalog-icon img,.prov-row .catalog-icon,.prov-row .catalog-icon img{width:22px;height:22px}
  .role-body{padding:2px 12px 10px;display:grid;gap:8px}
  .role-field{display:grid;gap:3px;min-width:0}
  .role-field label{font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.4px}
  .role-provider-row{display:flex;gap:6px;align-items:center;min-width:0}
  .role-provider-row .catalog-icon{flex:none}
  .role-provider-row select{flex:1;min-width:0}
  .role-body select,.role-body input{background:var(--input-bg,var(--control-bg));color:var(--input-color,var(--text-primary));border:1px solid var(--border);border-radius:6px;padding:6px 8px;font-size:13px;width:100%;min-width:0}
  .role-body input[type="search"]{font-size:12px;padding:5px 8px}
  .role-adv{border-top:1px dashed var(--border);padding-top:8px;margin-top:2px}
  .role-adv summary{cursor:pointer;font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.4px}
  .role-adv .adv-hint{font-size:11px;color:var(--text-muted);margin:0 0 6px}
  .adv-reason{font-size:12px;color:var(--text-muted);line-height:1.35}
  .fb-list{display:grid;gap:6px}
  .fb-row{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.2fr) auto;gap:4px;align-items:center}
  .fb-row select{font-size:12px;padding:5px 6px}
  .fb-btns{display:inline-flex;gap:2px;flex:none}
  .fb-btn{padding:4px 7px;font-size:12px;line-height:1;min-width:26px}
  .fb-add{justify-self:start;font-size:12px;padding:4px 9px;margin-top:4px}
  .role-foot{display:flex;gap:8px;align-items:center;padding:10px 12px;border-top:1px solid var(--border);flex-wrap:wrap}
  .role-foot .spacer{flex:1}
  .role-status{display:inline-flex;align-items:center;gap:6px;font-size:11px;color:var(--text-muted)}
  .role-status i{width:8px;height:8px;border-radius:50%;background:currentColor;flex:none}
  .role-status.st-untested{color:var(--amber)}
  .role-status.st-testing{color:var(--selection)}
  .role-status.st-ok{color:var(--success)}
  .role-status.st-bad{color:var(--error)}
  .role-status.st-idle{color:var(--text-muted)}
  .role-status small{font-weight:400}
  .role-sub{display:grid;gap:8px;min-width:0}
  .role-sub+.role-sub{margin-top:10px;padding-top:10px;border-top:1px solid var(--border)}
  .role-subhead{font-size:11px;font-weight:600;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.4px;display:flex;align-items:center;gap:6px}
  .decisions-cols{display:grid;gap:0}
  @media (min-width:1400px){.decisions-cols{grid-template-columns:1fr 1fr;gap:12px}.decisions-cols .role-sub+.role-sub{margin-top:0;padding-top:0;border-top:0;border-left:1px solid var(--border);padding-left:12px}}
  .roles-assign-panel{border:1px solid var(--border);border-radius:10px;background:var(--panel);overflow:hidden}
  .roles-assign-panel #roles-panels{padding:0 12px 12px}
  .roles-assign-panel #roles-panels[hidden]{display:none}
  .roles-assign-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 12px}
  .roles-assign-head h3{margin:0;font-size:15px;font-weight:700}
  .roles-view button{display:inline-flex;align-items:center;justify-content:center;padding:6px 8px}
  .roles-view button svg{width:16px;height:16px}
  .roles-table-wrap{overflow-x:auto}
  .roles-table{width:100%;border-collapse:collapse;font-size:13px;min-width:560px}
  .roles-table th{font-size:12px;font-weight:400;color:var(--text-muted);text-align:left;padding:10px 12px;border-bottom:1px solid var(--border)}
  .roles-table td{padding:12px;border-bottom:1px solid var(--border);vertical-align:middle}
  .roles-table tbody tr:last-child td{border-bottom:0}
  .roles-table .rt-role{display:flex;align-items:center;gap:10px;font-weight:700;font-size:13px}
  .roles-table .rt-prov{display:block;font-size:13px;color:var(--text-primary)}
  .roles-table .rt-model{display:block;font-size:12px;color:var(--text-muted);margin-top:2px}
  .roles-table .rt-actions{display:flex;gap:2px;align-items:center}
  .rt-iconbtn{background:transparent;border:0;color:var(--text-secondary);padding:6px;border-radius:6px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center}
  .rt-iconbtn:hover{color:var(--text-primary);background:var(--control-bg)}
  .rt-iconbtn svg{width:16px;height:16px}
  .rt-iconbtn.is-testing{pointer-events:none;color:var(--selection)}
  .rt-iconbtn.is-testing svg{animation:rt-spin 1s linear infinite}
  @keyframes rt-spin{to{transform:rotate(360deg)}}
  .rt-dot{width:8px;height:8px;border-radius:50%;background:var(--amber);flex:none;margin-left:2px}
  .rt-dot.st-ok{background:var(--success)}
  .rt-dot.st-bad{background:var(--error)}
  .rt-dot.st-untested,.rt-dot.st-idle{background:var(--amber)}
  .rt-dot.st-testing{background:var(--selection)}
  .roles-table-foot{display:flex;gap:8px;align-items:flex-start;margin:0;padding:10px 12px;font-size:12px;color:var(--text-muted)}
  .roles-table-foot svg{flex:none;margin-top:1px;width:14px;height:14px}
  .roles-providers{display:grid;gap:6px;margin-bottom:14px}
  .prov-row{display:flex;gap:10px;align-items:center;padding:8px 10px;border:1px solid var(--border);border-radius:6px;font-size:12px}
  .prov-row .pid{font-family:var(--font-mono);color:var(--text-secondary)}
  .prov-row .pkind{color:var(--text-muted)}
  .roles-actions{display:flex;justify-content:flex-end;gap:10px;margin-top:4px}
  .roles-subhead{font-size:11px;font-weight:600;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.4px}
  .roles-profiles-wrap{margin-top:16px;display:grid;gap:12px}
  .roles-profiles-wrap>.roles-subhead{margin:0}
  .ro-dot{width:8px;height:8px;border-radius:50%;background:var(--amber);display:inline-block;flex:none}
  .rp-table-scroll{overflow-x:auto}
  .rp-default-line{margin-top:-8px}
  @media (max-width:700px){.roles-head{flex-direction:column;align-items:stretch}.roles-head-side{justify-content:flex-start}.roles-profiles .rp-table{display:block;overflow-x:auto}.roles-profiles .rp-table-scroll .rp-table{display:table;overflow-x:visible}.rp-form{grid-template-columns:1fr}}
  @media (prefers-reduced-motion:reduce){.roles-center *{animation:none!important;transition:none!important}}
  .roles-profiles{margin-top:16px;border:1px solid var(--border);border-radius:10px;background:var(--panel);padding:12px}
  .roles-profiles h3{margin:0 0 2px;font-size:14px}
  .rp-sub{margin:0 0 10px;font-size:12px;color:var(--text-muted)}
  .rp-table{width:100%;border-collapse:collapse;font-size:13px;margin-bottom:12px}
  .rp-table th{font-size:11px;text-transform:uppercase;letter-spacing:.4px;color:var(--text-muted);text-align:left;padding:6px 8px;border-bottom:1px solid var(--border)}
  .rp-table td{padding:8px;border-bottom:1px solid var(--border);vertical-align:middle}
  .rp-table tbody tr:last-child td{border-bottom:0}
  .rp-tag{display:inline-block;font-size:11px;color:var(--text-muted);border:1px solid var(--border);border-radius:99px;padding:1px 8px;margin-left:6px;background:var(--control-bg)}
  .rp-form{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:8px;align-items:end;margin-top:4px}
  .rp-field{display:grid;gap:3px;min-width:0}
  .rp-field label{font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.4px}
  .rp-field input,.rp-field select{background:var(--input-bg,var(--control-bg));color:var(--input-color,var(--text-primary));border:1px solid var(--border);border-radius:6px;padding:6px 8px;font-size:13px;width:100%;min-width:0}
  .rp-actions{display:flex;gap:8px;align-items:center}
  .rp-status{font-size:12px;color:var(--text-muted);margin:8px 0 0;min-height:1em}
  .rp-status.err{color:var(--error)}
  .rp-status.ok{color:var(--success)}
  .rp-chips{display:inline-flex;gap:4px;flex-wrap:wrap}
  .rp-chips .rp-tag{margin-left:0}
  .rp-default{color:var(--amber)}
  .rp-field-error{font-size:12px;color:var(--error)}
  `;

  let state = { roles: {}, defaults: {}, providers: [], rolesConfigured: false, reviewerPolicies: [] };
  // Per-role connection status from real backend test responses only. Never
  // synthesized: 'untested' until a test runs for that role.
  let testState = {};
  let capsState = {};
  let capsLoaded = {};
  let capsReqSeq = {};
  let applyReqSeq = {};
  let applyInFlight = {};
  let applyActive = {};
  let userEdited = {};
  let effortDraft = {};
  // Profiles sections (T7/R5): named owners for per-project routing. Loaded
  // beside /api/roles; the /api/roles/save path never touches them. Each
  // registered section owns its { profiles, default } data, edit name and
  // status line; the generic renderer below reads them, never globals.
  const PROFILE_AGENTS = ['claude', 'codex', 'agy'];
  const PROFILE_EFFORTS = ['low', 'medium', 'high'];
  let baseline = '';
  let view = 'cards';
  try { view = (typeof localStorage !== 'undefined' && localStorage.getItem('a2m-roles-view')) || 'cards'; } catch { view = 'cards'; }
  if (view !== 'table') view = 'cards';

  const $ = (s) => document.querySelector(s);
  const byId = (id) => (typeof document.getElementById === 'function' ? document.getElementById(id) : null);
  const api = async (url, opts) => {
    let r;
    try {
      r = await fetch(url, opts);
    } catch (e) {
      throw new Error((e && e.message) || String(e));
    }
    let d = null;
    try {
      d = r.json ? await r.json() : null;
    } catch {
      d = null;
    }
    if (!r.ok) {
      throw new Error((d && (d.error || d.message)) || `request failed${r.status ? ` (${r.status})` : ''}`);
    }
    return d;
  };

  function esc(s) {
    return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }

  function catalogIcon(providerId) {
    const p = state.providers.find((x) => x.id === providerId);
    const kind = (p && p.kind) || 'custom';
    const label = (p && (p.label || p.id)) || providerId || '?';
    try {
      if (typeof window !== 'undefined' && window.CATALOG && typeof window.CATALOG.icon === 'function') {
        return window.CATALOG.icon(kind, label);
      }
    } catch { /* fall through to the letter tile */ }
    return `<span class="catalog-icon"><span class="catalog-letter" aria-hidden="true">${esc(String(label).slice(0, 1).toUpperCase())}</span></span>`;
  }

  // Model ids for a provider row. Entries may be strings or { id } objects;
  // a missing/empty `models` array means "free text" (never invent ids here).
  function modelsFor(providerId) {
    const p = state.providers.find((x) => x.id === providerId);
    const ms = p && Array.isArray(p.models) ? p.models : [];
    return ms.map((m) => (typeof m === 'string' ? m : m && m.id)).filter(Boolean);
  }

  function sortedModels(providerId) {
    return modelsFor(providerId).slice().sort((a, b) =>
      String(a).localeCompare(String(b), undefined, { numeric: true }));
  }

  // Select scoped to the provider's models; falls back to the free-text
  // input when the provider lists no models. Keeps `data-f="model"` so the
  // cfg() contract (strings for provider/model) is unchanged.
  function modelFieldHTML(providerId, current) {
    const cur = current || '';
    const models = sortedModels(providerId);
    if (!models.length) {
      return `<input data-f="model" value="${esc(cur)}" placeholder="e.g. sonnet, deepseek-chat" aria-label="Model identifier" />`;
    }
    const extra = cur && !models.includes(cur)
      ? `<option value="${esc(cur)}" selected>${esc(cur)}</option>` : '';
    const filter = models.length > 6
      ? `<input type="search" data-model-filter placeholder="Filter ${models.length} models\u2026" aria-label="Filter models" />` : '';
    return filter + `<select data-f="model" aria-label="Model">` +
      `<option value=""${cur ? '' : ' selected'}>\u2014 none \u2014</option>` + extra +
      models.map((m) => `<option value="${esc(m)}"${m === cur ? ' selected' : ''}>${esc(m)}</option>`).join('') +
      `</select>`;
  }

  function providerOptions(sel) {
    const cur = state.providers.some((p) => p.id === sel) ? '' : (sel ? `<option value="${esc(sel)}">${esc(sel)}</option>` : '');
    return cur + state.providers.map((p) => `<option value="${esc(p.id)}" ${p.id === sel ? 'selected' : ''}>${esc(p.id)}</option>`).join('');
  }

  function filled(id) {
    // Empty stored values fall back per field: a fresh roles.json keeps every
    // role as an empty object, which must not shadow the defaults (otherwise
    // no provider is ever preselected and the first list entry just shows).
    const s = (state.roles && state.roles[id]) || {};
    const b = (state.defaults && state.defaults[id]) || {};
    const pick = (v, d) => (v === '' || v == null ? d : v);
    return { ...s, provider: pick(s.provider, b.provider), model: pick(s.model, b.model) };
  }

  function maxFallbackFor(id) {
    const n = capsState[id] && capsState[id].maxFallback;
    return typeof n === 'number' && n > 0 ? n : 3;
  }

  function initialFallbackRows(id) {
    const r = filled(id);
    const defProv = r.provider || (state.providers[0] && state.providers[0].id) || '';
    return (Array.isArray(r.fallback) ? r.fallback : []).map((e) => {
      if (typeof e === 'string') return { provider: defProv, model: e };
      return { provider: (e && e.provider) || defProv, model: (e && e.model) || '' };
    });
  }

  // Stale registry entries from GET /api/roles (`state.stale`, keyed by role
  // id; absent means none). Each entry is { kind, index?, provider, model,
  // reason } with reason `provider-not-registered` or `model-not-registered`.
  // A chip flags the saved slot that drifted out of the provider registry:
  // the primary slot, or a fallback row by its stored index. Slot matching
  // keeps the flag on the entry even when its model is no longer listed (the
  // exact drift case); the next load() after a save refreshes the flags.
  function staleFor(id) {
    const s = state.stale;
    if (!s || typeof s !== 'object') return [];
    const list = s[id];
    return Array.isArray(list) ? list : [];
  }

  function staleEntryTitle(kind, entry) {
    const why = entry.reason === 'provider-not-registered' ? 'provider is not registered'
      : entry.reason === 'model-not-registered' ? 'model is not registered'
      : String(entry.reason || 'unknown reason');
    return `Stale ${kind} entry ${entry.provider || ''}:${entry.model || ''} \u2014 ${why}; no longer in the provider registry`;
  }

  function staleChipHTML(id, kind, index, curProvider, curModel) {
    const hit = staleFor(id).find((e) => e && e.kind === kind && (kind !== 'fallback' || e.index === index));
    if (!hit) return '';
    // The chip follows the current selection: once the operator picks a
    // registered entry the flag is gone, and picking the stale entry back
    // shows it again. Callers without a current value keep the old slot match.
    if (curProvider !== undefined && String(curProvider ?? '') !== String(hit.provider ?? '')) return '';
    if (curModel !== undefined && String(curModel ?? '') !== String(hit.model ?? '')) return '';
    return `<span class="rp-tag" title="${esc(staleEntryTitle(kind, hit))}">stale</span>`;
  }

  // Stable host for the stale chip: the chip itself toggles by replacing only
  // this host's innerHTML, so the focused select and the model filter keep
  // their elements and focus is never lost on arrow-key changes.
  function staleHostHTML(id, kind, index, curProvider, curModel) {
    return `<span class="rp-stale-host" data-stale-host>${staleChipHTML(id, kind, index, curProvider, curModel)}</span>`;
  }

  function fallbackModelOptions(providerId, current) {
    const cur = current || '';
    const models = sortedModels(providerId);
    const extra = cur && !models.includes(cur)
      ? `<option value="${esc(cur)}" selected>${esc(cur)}</option>` : '';
    return `<option value=""${cur ? '' : ' selected'}>\u2014 none \u2014</option>` + extra +
      models.map((m) => `<option value="${esc(m)}"${m === cur ? ' selected' : ''}>${esc(m)}</option>`).join('');
  }

  function fallbackFieldHTML(id, rows, caps) {
    const lbl = `<label id="lbl-fallback-${id}" title="Extra models tried when the primary model fails">Fallback models</label>`;
    if (!caps) return `${lbl}<span class="adv-reason">Checking capabilities\u2026</span>`;
    if (caps.fallback === 'fixed') {
      return `${lbl}<span class="adv-reason" data-fallback-fixed>Falls back to MS Decision</span>`;
    }
    if (caps.fallback == null) {
      return `${lbl}<span class="adv-reason">No fallback models</span>`;
    }
    const max = maxFallbackFor(id);
    const list = (rows || []).slice(0, max);
    const rowsHtml = list.map((row, i) => {
      const provOpts = providerOptions(row.provider) || '<option value="" selected>\u2014 none \u2014</option>';
      return `<div class="fb-row" data-fb-row="${i}">` +
        `<select data-fb-provider="${i}" aria-label="Fallback ${i + 1} provider">${provOpts}</select>` +
        `<select data-fb-model="${i}" aria-label="Fallback ${i + 1} model">${fallbackModelOptions(row.provider, row.model)}</select>` +
        staleHostHTML(id, 'fallback', i, row.provider, row.model) +
        `<div class="fb-btns">` +
        `<button type="button" class="btn ghost fb-btn" data-fb-up="${i}" aria-label="Move fallback ${i + 1} up" title="Move up"${i === 0 ? ' disabled' : ''}>\u2191</button>` +
        `<button type="button" class="btn ghost fb-btn" data-fb-down="${i}" aria-label="Move fallback ${i + 1} down" title="Move down"${i === list.length - 1 ? ' disabled' : ''}>\u2193</button>` +
        `<button type="button" class="btn ghost fb-btn" data-fb-remove="${i}" aria-label="Remove fallback ${i + 1}" title="Remove">\u00d7</button>` +
        `</div></div>`;
    }).join('');
    const addBtn = list.length < max
      ? `<button type="button" class="btn ghost fb-add" data-fb-add aria-label="Add fallback model">Add fallback</button>`
      : '';
    return `${lbl}<div class="fb-list" role="group" aria-labelledby="lbl-fallback-${id}">${rowsHtml}</div>${addBtn}`;
  }

  function reasoningFieldHTML(id, current, caps) {
    const title = 'How hard the model should reason, when the provider supports it';
    if (!caps) {
      return `<label title="${title}">Reasoning effort</label><span class="adv-reason" data-effort-reason>Checking capabilities\u2026</span>`;
    }
    if (!Array.isArray(caps.effort)) {
      return `<label title="${title}">Reasoning effort</label><span class="adv-reason" data-effort-reason>${esc(caps.effortReason || '')}</span>`;
    }
    const sel = caps.effort.includes(current) ? current : '';
    const opts = `<option value=""${sel === '' ? ' selected' : ''}>(not set)</option>` +
      caps.effort.map((v) => `<option value="${esc(v)}"${v === sel ? ' selected' : ''}>${esc(v)}</option>`).join('');
    return `<label for="adv-reasoning-${id}" title="${title}">Reasoning effort</label>` +
      `<select id="adv-reasoning-${id}" data-f="reasoning">${opts}</select>`;
  }

  function readFallbackRows(card) {
    if (!card || typeof card.querySelectorAll !== 'function') return [];
    return [...card.querySelectorAll('[data-fb-row]')].map((row) => ({
      provider: row.querySelector('[data-fb-provider]')?.value ?? '',
      model: row.querySelector('[data-fb-model]')?.value ?? '',
    }));
  }

  function renderFallbackField(id, rows) {
    const card = document.querySelector(`[data-role="${id}"]`);
    if (!card) return;
    const box = card.querySelector('[data-fallback-field]');
    if (box) box.innerHTML = fallbackFieldHTML(id, rows, capsState[id]);
  }

  function cfg(id) {
    const root = document.querySelector(`[data-role="${id}"]`);
    if (!root) return {};
    const val = (sel) => root.querySelector(sel)?.value ?? '';
    const c = { provider: val('[data-f=provider]'), model: val('[data-f=model]') };
    const caps = capsState[id];
    const fixed = (caps && caps.fallback === 'fixed') || Boolean(root.querySelector('[data-fallback-fixed]'));
    if (!fixed) {
      if (!caps) {
        // Capabilities have not answered yet: preserve the stored fallback list
        // instead of reading an unrendered picker as empty.
        const storedFb = filled(id).fallback;
        if (Array.isArray(storedFb) && storedFb.length) c.fallback = storedFb.slice();
      } else if (caps.fallback != null) {
        const fb = readFallbackRows(root)
          .filter((e) => e.model !== '')
          .slice(0, maxFallbackFor(id));
        if (fb.length) c.fallback = fb;
      }
    }
    const reasonEl = root.querySelector('[data-f=reasoning]');
    if (reasonEl) {
      if (reasonEl.value) c.reasoningEffort = reasonEl.value;
    } else if (!caps || caps.ok === false) {
      // Preserve stored reasoningEffort until capabilities confirm effort is unsupported (null).
      const storedEffort = filled(id).reasoningEffort;
      if (typeof storedEffort === 'string' && storedEffort !== '') c.reasoningEffort = storedEffort;
    }
    if (val('[data-f=temperature]') !== '') c.temperature = Number(val('[data-f=temperature]'));
    if (val('[data-f=maxTokens]') !== '') c.maxTokens = Number(val('[data-f=maxTokens]'));
    if (val('[data-f=timeout]') !== '') c.timeoutMs = Number(val('[data-f=timeout]'));
    if (val('[data-f=retries]') !== '') c.retries = Number(val('[data-f=retries]'));
    if (id === 'reviewer' && val('[data-f=policy]')) c.reviewerPolicy = val('[data-f=policy]');
    return c;
  }

  function snapshot() {
    const o = {};
    for (const id of ORDER) o[id] = cfg(id);
    return JSON.stringify(o);
  }

  // Status pill content. Text always names the state (never color-only);
  // `st` picks the theme-adaptive color.
  function statusHTML(id) {
    const t = testState[id];
    const r = filled(id);
    if (t && t.state === 'testing') return { st: 'st-testing', label: 'Testing\u2026' };
    if (t && t.state === 'ok') return t.native
      ? { st: 'st-ok', label: `native \u00b7 ${t.agent} ready` }
      : { st: 'st-ok', label: `Verified \u00b7 ${t.latencyMs}ms \u00b7 ${t.count} models${t.modelFound ? '' : ' \u00b7 model NOT listed'}` };
    if (t && t.state === 'bad') return { st: 'st-bad', label: t.text || 'Connection failed' };
    if (!state.providers.length) return { st: 'st-idle', label: 'No providers' };
    if (!r.provider || !r.model) return { st: 'st-untested', label: 'Configuration required' };
    return { st: 'st-untested', label: 'Not tested' };
  }

  function paintStatus(id) {
    const el = document.querySelector(`[data-role="${id}"] [data-status]`);
    if (!el) return;
    const { st, label } = statusHTML(id);
    el.className = `role-status ${st}`;
    el.innerHTML = `<i aria-hidden="true"></i><span>${esc(label)}</span>`;
    if (typeof el.setAttribute === 'function') {
      el.setAttribute('role', 'status');
      el.setAttribute('aria-live', 'polite');
    }
  }

  function paintAllStatuses() {
    for (const id of ORDER) paintStatus(id);
    if (view === 'table') renderTable();
  }

  function showNotice(html, tone) {
    const el = byId('roles-gate');
    if (!el) return;
    if (!html) { el.hidden = true; el.innerHTML = ''; return; }
    el.hidden = false;
    el.className = `roles-gate ${tone === 'err' ? 'err' : 'warn'}`;
    el.innerHTML = html;
  }

  const APPLY_CAVEAT_TEXT = 'Apply runs four checks: runtime fit, minimum class, a live Test in the last 10 minutes, and JEV confirmation. JEV unavailable or escalating can be overridden with a reason, which is recorded. Other role changes (Save, Restore, strategy assignment, project owners) are not checked yet.';
  let caveatMounted = false;

  function ensureApplyCaveat() {
    if (caveatMounted || byId('roles-apply-caveat')) return;
    const gate = byId('roles-gate');
    if (!gate) return;
    const card = document.createElement('div');
    card.id = 'roles-apply-caveat';
    card.className = 'roles-caveat';
    if (typeof card.setAttribute === 'function') card.setAttribute('role', 'note');
    card.textContent = APPLY_CAVEAT_TEXT;
    if (typeof gate.after === 'function') gate.after(card);
    else if (gate.parentNode) gate.parentNode.insertBefore(card, gate.nextSibling);
    caveatMounted = true;
  }

  function renderGate() {
    ensureApplyCaveat();
    // Contextual alert only: nothing rendered when roles are configured and
    // no error is active (no permanent empty amber bar). Reviewer `invalid`
    // entries are advisory: stored profiles the backend ignores.
    let invalidCount = 0;
    try {
      const inv = reviewerSection && reviewerSection.data && reviewerSection.data.invalid;
      if (inv && typeof inv === 'object') invalidCount = Object.keys(inv).filter((k) => inv[k]).length;
    } catch { invalidCount = 0; }
    const advisory = invalidCount
      ? `<div>Advisory: ${invalidCount} stored reviewer profile(s) are invalid and ignored; see Profiles.</div>`
      : '';
    if (!state.rolesConfigured) {
      showNotice(`<div><b>Blocking:</b> Define roles to begin. Each role needs a provider + model before dispatch. Workers stay separate (Providers tab).</div>${advisory}`, 'warn');
      return;
    }
    if (advisory) { showNotice(advisory, 'warn'); return; }
    showNotice('', '');
  }

  // Flow-strip state dot: shown when a role's configured default profile is
  // not `default`, or (reviewer) when `invalid` entries exist. The `title`
  // carries the reason; the node keeps opening the role card as before.
  function profileDotTitle(kind) {
    try {
      if (kind === 'orchestrator') {
        const d = orchestratorSection && orchestratorSection.data && orchestratorSection.data.default;
        if (d && d !== 'default') return `Default profile: ${d}`;
        return '';
      }
      if (kind === 'decisions') {
        const d = decisionSection && decisionSection.data && decisionSection.data.default;
        if (d && d !== 'default') return `Default profile: ${d}`;
        return '';
      }
      if (kind === 'reviewer') {
        const data = (reviewerSection && reviewerSection.data) || {};
        const d = data.default;
        const inv = data.invalid || {};
        const n = Object.keys(inv).filter((k) => inv[k]).length;
        if (d && d !== 'default' && n) return `Default profile: ${d}; ${n} invalid reviewer profile(s) ignored`;
        if (d && d !== 'default') return `Default profile: ${d}`;
        if (n) return `${n} invalid reviewer profile(s) ignored; see Profiles.`;
        return '';
      }
    } catch { return ''; }
    return '';
  }

  function flowNode(id, sub) {
    const kind = id === 'orchestrator' ? 'orchestrator' : id === 'reviewer' ? 'reviewer' : '';
    const reason = kind ? profileDotTitle(kind) : '';
    const dot = reason ? `<i class="ro-dot" aria-hidden="true" title="${esc(reason)}"></i>` : '';
    const title = reason ? `Open ${ROLE_LABELS[id]} configuration \u2014 ${reason}` : `Open ${ROLE_LABELS[id]} configuration`;
    return `<button type="button" class="roles-flow-node" data-goto="${id}" data-accent="${id === 'jev-decision' || id === 'ms-decision' ? 'decisions' : id}" title="${esc(title)}">` +
      `<span class="ro-ic">${ICONS[id]}</span><span><b>${esc(ROLE_LABELS[id])}</b><br><small>${esc(sub)}</small></span>${dot}</button>`;
  }

  function renderOverview() {
    const el = byId('roles-overview');
    if (!el) return;
    const arrow = '<span class="roles-flow-link" aria-hidden="true">\u2192</span>';
    const decReason = profileDotTitle('decisions');
    const decDot = decReason ? `<i class="ro-dot" aria-hidden="true" title="${esc(decReason)}"></i>` : '';
    const decTitle = decReason ? ` title="${esc(decReason)}"` : '';
    el.innerHTML =
      flowNode('orchestrator', 'Plan') + arrow +
      flowNode('hermes', 'Execute') + arrow +
      `<span class="roles-flow-sub" role="group" aria-label="Decision intelligence engines"${decTitle}>${flowNode('jev-decision', 'Reason')}${flowNode('ms-decision', '2nd opinion')}${decDot}</span>` + arrow +
      flowNode('reviewer', 'Validate');
    const cap = byId('roles-overview-cap');
    if (!cap) {
      const p = document.createElement('p');
      p.id = 'roles-overview-cap';
      p.className = 'roles-flow-cap';
      p.textContent = 'Role relationships, not live routing. Click a role to open its configuration.';
      if (typeof el.after === 'function') el.after(p);
      else if (el.parentNode) el.parentNode.insertBefore(p, el.nextSibling);
    }
  }

  // One decisions panel for both decision roles. Each half keeps its own
  // data-role block, so cfg/test/apply and the provider-change re-scope keep
  // working per role unchanged. Hermes stays a single global setting: one
  // muted line says so and it has no profiles section.
  function roleInner(id) {
    const r = filled(id);
    const policyOpts = id === 'reviewer'
      ? state.reviewerPolicies.map((p) => `<option value="${esc(p)}" ${r.reviewerPolicy === p ? 'selected' : ''}>${esc(p)}</option>`).join('')
      : '';
    return `
      <div class="role-body">
        <div class="role-field"><label id="lbl-prov-${id}">Provider</label>
          <div class="role-provider-row"><span data-logo aria-hidden="true">${catalogIcon(r.provider)}</span><select data-f="provider" aria-labelledby="lbl-prov-${id}">${providerOptions(r.provider)}</select></div></div>
        <div class="role-field"><label>Model</label>
          <div data-model-field>${modelFieldHTML(r.provider, r.model || '')}${staleHostHTML(id, 'primary', undefined, r.provider, r.model || '')}</div></div>
        <details class="role-adv"><summary>Advanced settings</summary>
          <p class="adv-hint">Only settings the backend stores per role. Secrets stay in the provider registry, never here.</p>
          <div class="role-field" data-fallback-field>${fallbackFieldHTML(id, initialFallbackRows(id), capsState[id])}</div>
          <div class="role-field" data-reasoning-field>${reasoningFieldHTML(id, effortDraft[id] ?? (r.reasoningEffort || ''), capsState[id])}</div>
          <div class="role-field"><label for="adv-temperature-${id}" title="Sampling temperature, 0 to 2">Temperature</label>
            <input id="adv-temperature-${id}" data-f="temperature" type="number" step="0.1" min="0" max="2" value="${r.temperature ?? ''}" /></div>
          <div class="role-field"><label for="adv-maxTokens-${id}" title="Maximum tokens per response">Max tokens</label>
            <input id="adv-maxTokens-${id}" data-f="maxTokens" type="number" min="1" value="${r.maxTokens ?? ''}" /></div>
          <div class="role-field"><label for="adv-timeout-${id}" title="How long a connection test may take, in milliseconds">Timeout (ms)</label>
            <input id="adv-timeout-${id}" data-f="timeout" type="number" min="1000" value="${r.timeoutMs ?? ''}" /></div>
          <div class="role-field"><label for="adv-retries-${id}" title="How often a failed call is retried">Retries</label>
            <input id="adv-retries-${id}" data-f="retries" type="number" min="0" max="10" value="${r.retries ?? ''}" /></div>
          ${policyOpts ? `<div class="role-field"><label for="adv-policy-${id}" title="How strictly review gates block acceptance">Reviewer policy</label><select id="adv-policy-${id}" data-f="policy">${policyOpts}</select></div>` : ''}
        </details>
        ${id === 'hermes' ? '<p class="adv-reason">Hermes stays a single global setting; it has no profiles.</p>' : ''}
      </div>
      <div class="role-foot">
        <button type="button" class="btn ghost" data-act="test">Test</button>
        <button type="button" class="btn" data-act="apply">Apply</button>
        <span class="spacer"></span>
        <span class="role-status st-untested" data-status role="status" aria-live="polite"></span>
      </div>
      <div class="role-override" data-apply-override hidden></div>`;
  }

  function roleHead(id) {
    return `<div class="role-head"><span class="role-ic">${ICONS[id]}</span>` +
      `<div><div class="rn">${esc(ROLE_LABELS[id])}<span class="dirty-dot" data-dirty hidden>\u25cf unsaved</span></div>` +
      `<div class="rs">${esc(ROLE_SUBS[id])}</div></div>` +
      `<span class="role-info" title="${esc(ROLE_INFO[id])}"><span aria-hidden="true">&#9432;</span><span class="sr-only">${esc(ROLE_INFO[id])}</span></span></div>`;
  }

  function roleCard(id) {
    return `
      <div class="role-card" data-role="${id}" data-accent="${id}">
        ${roleHead(id)}
        ${roleInner(id)}
      </div>`;
  }

  function decisionsCard() {
    const half = (id) => `
      <div class="role-sub" data-role="${id}">
        <div class="role-subhead"><span class="role-ic">${ICONS[id]}</span>${esc(ROLE_LABELS[id])} \u00b7 ${esc(ROLE_SUBS[id])}</div>
        ${roleInner(id)}
      </div>`;
    return `
      <div class="role-card" data-accent="decisions">
        ${`<div class="role-head"><span class="role-ic">${ICONS['jev-decision']}</span>` +
          `<div><div class="rn">Decisions<span class="dirty-dot" data-dirty hidden>\u25cf unsaved</span></div>` +
          `<div class="rs">JEV &amp; Microsoft Decision</div></div></div>`}
        <div class="role-body"><div class="decisions-cols">
          ${half('jev-decision')}
          ${half('ms-decision')}
        </div></div>
      </div>`;
  }

  async function fetchCapabilities(id, providerOverride, modelOverride) {
    const card = document.querySelector(`[data-role="${id}"]`);
    if (!card) return;
    const provider = providerOverride !== undefined ? providerOverride : (card.querySelector('[data-f="provider"]')?.value ?? '');
    const model = modelOverride !== undefined ? modelOverride : (card.querySelector('[data-f="model"]')?.value ?? '');
    const seq = (capsReqSeq[id] = (capsReqSeq[id] || 0) + 1);
    let caps;
    try {
      const url = `/api/roles/capabilities?role=${encodeURIComponent(id)}&provider=${encodeURIComponent(provider)}&model=${encodeURIComponent(model)}`;
      caps = await api(url);
    } catch {
      caps = { ok: false, roleId: id, effort: null, effortReason: 'Capabilities unavailable', fallback: id === 'jev-decision' ? 'fixed' : 'models', maxFallback: 3 };
    }
    if (seq !== capsReqSeq[id]) return;
    const liveCard = document.querySelector(`[data-role="${id}"]`);
    if (!liveCard) return;
    const prevCaps = capsState[id];
    capsState[id] = caps;
    const reasonBox = liveCard.querySelector('[data-reasoning-field]');
    if (reasonBox) {
      const curReason = liveCard.querySelector('[data-f="reasoning"]')?.value ?? effortDraft[id] ?? (filled(id).reasoningEffort || '');
      reasonBox.innerHTML = reasoningFieldHTML(id, curReason, caps);
    }
    const fbBox = liveCard.querySelector('[data-fallback-field]');
    if (fbBox) {
      const hadPicker = prevCaps && prevCaps.fallback === 'models';
      const rows = hadPicker ? readFallbackRows(liveCard) : initialFallbackRows(id);
      fbBox.innerHTML = fallbackFieldHTML(id, rows, caps);
    }
    if (!capsLoaded[id]) {
      capsLoaded[id] = true;
      if (!userEdited[id] && baseline) {
        const b = JSON.parse(baseline);
        b[id] = cfg(id);
        baseline = JSON.stringify(b);
      }
    }
    markDirty();
  }

  function renderPanels() {
    const el = byId('roles-panels');
    if (!el) return;
    capsState = {};
    capsLoaded = {};
    capsReqSeq = {};
    for (const id of ORDER) {
      applyReqSeq[id] = (applyReqSeq[id] || 0) + 1;
      applyActive[id] = false;
      if (testState[id] && testState[id].state === 'testing' && testState[id].applySeq != null) {
        testState[id] = undefined;
      }
    }
    userEdited = {};
    effortDraft = {};
    el.innerHTML = roleCard('orchestrator') + roleCard('hermes') + decisionsCard() + roleCard('reviewer');
    for (const id of ORDER) {
      paintStatus(id);
      if (applyInFlight[id]) {
        const card = document.querySelector(`[data-role="${id}"]`);
        const applyBtn = card && typeof card.querySelector === 'function' ? card.querySelector('[data-act="apply"]') : null;
        if (applyBtn) applyBtn.disabled = true;
      }
    }
    baseline = snapshot();
    markDirty(false);
    for (const id of ORDER) fetchCapabilities(id);
  }

  // Role-agnostic profiles section (R5 step 1). One renderer for every
  // list + form + status block; each section declares its content while the
  // shared click/submit handlers below dispatch by the section the event
  // happens in, so later sections need no new global handlers.
  //
  // options: {
  //   key,          // 'orchestrator': default element ids derive from this
  //   title, sub,   // heading and sub line (also the aria-label and caption)
  //   columns: [{ label, cell(name, profile) -> html string (already escaped) }],
  //   fields:  [{ id, label, render(editing, editName, draft) -> html string }],
  //     draft is the unsaved { name, profile } kept after a client
  //     validation failure, or null; renderers fill from draft.profile /
  //     draft.name first, then fall back to the stored edited profile.
  //   canDelete(name, state) -> boolean,
  //   read(form) -> profile object,   // builds the POST body's `profile`
  //   endpoint,     // '/api/roles/orchestrator-profiles'
  //   noun,         // 'orchestrator profile' (confirm and status text)
  //   ids,          // optional legacy mapping { host, form, status, name,
  //                 //   edit, delete, cancel }; defaults derive from `key`
  // }
  // Returns the section handle { key, options, ids, hostId, data, editName,
  // status, html(state, editName, status), render() }: html is pure, render
  // paints the section's stored data into its host element.
  const profileSections = [];

  function sectionIds(key, options) {
    const ids = (options && options.ids) || {};
    return {
      host: ids.host || `${key}-profiles`,
      form: ids.form || `${key}-profile-form`,
      status: ids.status || `${key}-profiles-status`,
      name: ids.name || `${key}-profile-name`,
      edit: ids.edit || `data-${key}-profile-edit`,
      delete: ids.delete || `data-${key}-profile-delete`,
      cancel: ids.cancel || `data-${key}-profile-cancel`,
    };
  }

  function profilesSection(options) {
    const key = options.key;
    const ids = sectionIds(key, options);
    const section = {
      key,
      options,
      ids,
      hostId: ids.host,
      data: { profiles: {}, default: 'default' },
      editName: null,
      // Unsaved typed values kept across a client validation failure (see
      // the submit handler): { name, profile }. Field renderers fill from
      // the draft when one exists, before the stored edited profile.
      draft: null,
      status: { kind: '', text: '' },
      html(state, editName, status, draft) {
        return buildProfilesSectionHTML(options, ids, state, editName, status, draft === undefined ? section.draft : draft);
      },
      render() {
        renderSection(section);
      },
    };
    profileSections.push(section);
    return section;
  }

  function attrKey(attr) {
    return String(attr).replace(/^data-/, '').replace(/-([a-z])/g, (_, c) => c.toUpperCase());
  }

  function pickSectionAttr(target, attr) {
    const el = target.closest(`[${attr}]`);
    if (!el) return null;
    return (el.dataset && el.dataset[attrKey(attr)]) ||
      (el.getAttribute && el.getAttribute(attr)) || null;
  }

  function buildProfilesSectionHTML(options, ids, state, editName, status, draft) {
    const map = (state && state.profiles) || {};
    const def = (state && state.default) || 'default';
    const names = Object.keys(map);
    if (!names.includes('default')) names.unshift('default');
    const rows = names.map((name) => {
      const pr = map[name] || {};
      const tag = name === def ? '<span class="rp-tag">default</span>' : '';
      const del = options.canDelete(name, state)
        ? `<button type="button" class="btn ghost mini" ${ids.delete}="${esc(name)}">Delete</button>`
        : '';
      const tds = options.columns.map((c, i) => (i === 0
        ? `<td>${c.cell(name, pr)}${tag}</td>`
        : `<td>${c.cell(name, pr)}</td>`)).join('');
      return `<tr>${tds}` +
        `<td><span class="rt-actions"><button type="button" class="btn ghost mini" ${ids.edit}="${esc(name)}">Edit</button>${del}</span></td></tr>`;
    }).join('');
    const editing = (editName && Object.hasOwn(map, editName)) ? map[editName] : null;
    const st = status || { kind: '', text: '' };
    const stCls = st.kind ? `rp-status ${st.kind}` : 'rp-status';
    const afterTable = (typeof options.afterTable === 'function' ? options.afterTable(state) : '') || '';
    // Default line for every section except the orchestrator, whose markup
    // must stay byte-identical to the fixture (its default is tagged in the
    // table). It sits below the table, still under the header's sub line.
    // Narrow screens scroll non-orchestrator tables inside
    // .rp-table-scroll; the orchestrator keeps its bare table and relies on
    // the CSS-only `.roles-profiles .rp-table` rule instead. The reset rule
    // on `.rp-table-scroll .rp-table` keeps wrapped tables on table layout
    // so each table has exactly one horizontal scroll mechanism.
    const defaultLine = options.key === 'orchestrator'
      ? ''
      : `<p class="rp-sub rp-default-line">Default: <b>${esc(def)}</b></p>`;
    const tableHTML = `<table class="rp-table"><caption class="sr-only">${esc(options.title)}</caption>` +
      `<thead><tr>${options.columns.map((c) => `<th scope="col">${esc(c.label)}</th>`).join('')}<th scope="col">Actions</th></tr></thead>` +
      `<tbody>${rows}</tbody></table>`;
    const tableWrapped = options.key === 'orchestrator' ? tableHTML : `<div class="rp-table-scroll">${tableHTML}</div>`;
    return `<section class="roles-profiles" aria-label="${esc(options.title)}">` +
      `<h3>${esc(options.title)}</h3>` +
      `<p class="rp-sub">${esc(options.sub)}</p>` +
      tableWrapped +
      defaultLine +
      afterTable +
      `<form id="${ids.form}" class="rp-form">` +
      options.fields.map((f) => f.render(editing, editName, draft)).join('') +
      `<div class="rp-actions"><button type="submit" class="btn">${editing ? 'Save profile' : 'Add profile'}</button>` +
      ((editing || draft) ? `<button type="button" class="btn ghost" ${ids.cancel}>Cancel</button>` : '') +
      `</div></form>` +
      `<p class="${stCls}" id="${ids.status}" role="status">${esc(st.text)}</p>` +
      `</section>`;
  }

  function renderSection(section) {
    const host = byId(section.hostId);
    if (!host) return;
    if (section.fieldErrors && typeof section.fieldErrors === 'object') {
      // Field errors render inside the fields; drop cleared entries so a
      // fixed value removes its message on the next render.
      for (const k of Object.keys(section.fieldErrors)) {
        if (!section.fieldErrors[k]) delete section.fieldErrors[k];
      }
    }
    host.innerHTML = section.html(section.data, section.editName, section.status);
  }

  function renderProfiles() {
    renderSection(orchestratorSection);
    renderSection(decisionSection);
    renderSection(reviewerSection);
  }

  function setSectionStatus(section, kind, text) {
    section.status = { kind: kind || '', text: text || '' };
    const el = byId(section.ids.status);
    if (!el) return;
    el.className = section.status.kind ? `rp-status ${section.status.kind}` : 'rp-status';
    if (el.textContent !== undefined) el.textContent = section.status.text;
    else el.innerHTML = esc(section.status.text);
    if (typeof el.setAttribute === 'function') el.setAttribute('role', 'status');
  }

  // Raw fetch (not api()): a 400 carries errors[] and a 409 carries error +
  // projects, both of which belong in the section status line.
  async function postSectionProfile(section, name, profile) {
    // Repaint before the fetch so stale .rp-field-error notes from an
    // earlier client validation failure leave the DOM while "Saving…"
    // shows. The attempted values ride along as the draft, so the form
    // keeps what the user typed instead of reverting to stored data.
    section.fieldErrors = {};
    section.draft = (profile === null || profile === undefined) ? null : { name, profile };
    renderSection(section);
    setSectionStatus(section, '', 'Saving\u2026');
    let r = null;
    let d = null;
    try {
      r = await fetch(section.options.endpoint, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, profile }),
      });
      try { d = await r.json(); } catch { d = null; }
    } catch (e) {
      setSectionStatus(section, 'err', `Request failed: ${(e && e.message) || String(e)}`);
      return;
    }
    if (r && r.ok && d && d.ok) {
      const prev = (section.data && typeof section.data === 'object') ? section.data : {};
      const next = { profiles: (d && d.profiles) || {}, default: (d && d.default) || 'default' };
      // Keep every extra key the section's GET loader stores (e.g. the
      // reviewer `invalid` map): values come from the POST response when it
      // carries them, otherwise the previous section data is preserved.
      for (const k of Object.keys(d || {})) {
        if (k === 'ok' || k === 'error' || k === 'errors' || k === 'projects') continue;
        if (k === 'profiles' || k === 'default') continue;
        next[k] = d[k];
      }
      for (const k of Object.keys(prev)) {
        if (k === 'profiles' || k === 'default' || Object.hasOwn(next, k)) continue;
        next[k] = prev[k];
      }
      section.data = next;
      section.editName = null;
      section.draft = null;
      if (section.fieldErrors) section.fieldErrors = {};
      renderSection(section);
      setSectionStatus(section, 'ok', profile === null ? `Deleted profile ${name}.` : `Saved profile ${name}.`);
      renderOverview();
      renderGate();
      return;
    }
    if (r && r.status === 409) {
      const projects = (d && Array.isArray(d.projects)) ? d.projects : [];
      const noun = section.options.noun || 'profile';
      const head = (d && d.error) || `${noun.slice(0, 1).toUpperCase()}${noun.slice(1)} is in use`;
      setSectionStatus(section, 'err', head + (projects.length ? `: ${projects.join(', ')}` : ''));
      return;
    }
    const errors = (d && Array.isArray(d.errors) && d.errors.length)
      ? d.errors
      : [(d && d.error) || `Request failed${r ? ` (${r.status})` : ''}`];
    setSectionStatus(section, 'err', errors.join('; '));
  }

  async function deleteSectionProfile(section, name) {
    if (typeof confirm === 'function') {
      let ok = false;
      try { ok = confirm(`Delete ${section.options.noun || 'profile'} "${name}"?`); } catch { ok = false; }
      if (!ok) return;
    }
    await postSectionProfile(section, name, null);
  }

  // Orchestrator profiles (T7). Rendered below the role cards; every
  // user-controlled value goes through esc(). The `default` profile always has
  // a row and never has a Delete button.
  const orchestratorSection = profilesSection({
    key: 'orchestrator',
    title: 'Orchestrator profiles',
    sub: 'Named orchestrator owners. Assign one per project from the Projects tab.',
    columns: [
      { label: 'Name', cell: (name) => `<b>${esc(name)}</b>` },
      { label: 'Agent', cell: (name, pr) => esc(pr.agent || '\u2014') },
      { label: 'Provider', cell: (name, pr) => esc(pr.provider || '\u2014') },
      { label: 'Model', cell: (name, pr) => esc(pr.model || '\u2014') },
    ],
    fields: [
      {
        id: 'profile-name', label: 'Name',
        render: (editing, editName, draft) => {
          const v = (draft && typeof draft.name === 'string' && draft.name) ? draft.name : (editing ? editName : '');
          const locked = Boolean(editing) || Boolean(draft && editName);
          return `<div class="rp-field"><label for="profile-name">Name</label>` +
            `<input id="profile-name" value="${esc(v)}"${locked ? ' disabled' : ''} placeholder="e.g. gpt-lead" maxlength="32" /></div>`;
        },
      },
      {
        id: 'profile-agent', label: 'Agent',
        render: (editing, editName, draft) => {
          const src = (draft && draft.profile) || editing;
          const eAgent = (src && src.agent) || 'claude';
          const opts = PROFILE_AGENTS.map((a) => `<option value="${a}"${a === eAgent ? ' selected' : ''}>${a}</option>`).join('');
          return `<div class="rp-field"><label for="profile-agent">Agent</label><select id="profile-agent">${opts}</select></div>`;
        },
      },
      {
        id: 'profile-provider', label: 'Provider',
        render: (editing, editName, draft) => {
          const src = (draft && draft.profile) || editing;
          const eProv = (src && src.provider) || '';
          const opts = `<option value=""${eProv ? '' : ' selected'}>\u2014 select \u2014</option>` +
            state.providers.map((p) => `<option value="${esc(p.id)}"${p.id === eProv ? ' selected' : ''}>${esc(p.id)}</option>`).join('');
          return `<div class="rp-field"><label for="profile-provider">Provider</label><select id="profile-provider">${opts}</select></div>`;
        },
      },
      {
        id: 'profile-model', label: 'Model',
        render: (editing, editName, draft) => {
          const src = (draft && draft.profile) || editing;
          const eModel = (src && src.model) || '';
          return `<div class="rp-field"><label for="profile-model">Model</label><input id="profile-model" value="${esc(eModel)}" placeholder="model id" /></div>`;
        },
      },
      {
        id: 'profile-effort', label: 'Reasoning effort',
        render: (editing, editName, draft) => {
          const src = (draft && draft.profile) || editing;
          const eEffort = (src && src.reasoningEffort) || '';
          const opts = `<option value=""${eEffort ? '' : ' selected'}>\u2014 not set \u2014</option>` +
            PROFILE_EFFORTS.map((v) => `<option value="${v}"${v === eEffort ? ' selected' : ''}>${v}</option>`).join('');
          return `<div class="rp-field"><label for="profile-effort">Reasoning effort</label><select id="profile-effort">${opts}</select></div>`;
        },
      },
    ],
    canDelete: (name) => name !== 'default',
    read: (form) => {
      const val = (sel) => {
        const f = form.querySelector ? form.querySelector(sel) : null;
        return ((f && f.value) ?? '').trim();
      };
      const profile = { agent: val('#profile-agent') || 'claude', provider: val('#profile-provider'), model: val('#profile-model') };
      const effort = val('#profile-effort');
      if (effort) profile.reasoningEffort = effort;
      return profile;
    },
    endpoint: '/api/roles/orchestrator-profiles',
    noun: 'orchestrator profile',
    ids: {
      form: 'profile-form',
      status: 'profiles-status',
      name: 'profile-name',
      edit: 'data-profile-edit',
      delete: 'data-profile-delete',
      cancel: 'data-profile-cancel',
    },
  });

  let decisionProviders = ['jev', 'mai-decision', 'h2o-lightning', 'laya-local', 'laya-service'];
  let decisionMaxFallback = 3;
  // Reviewer modes (R5 step 4) come from the GET; the built-in default is
  // the backend's implicit profile.
  let reviewerModes = ['lanes', 'dedicated'];

  const decisionChip = (value) => value ? `<span class="rp-tag">${esc(value)}</span>` : '\u2014';

  const decisionSection = profilesSection({
    key: 'decision',
    title: 'Decision profiles',
    sub: 'Which engine answers routing checks, and what answers when it fails. Pick one per project from the Projects tab.',
    columns: [
      { label: 'Name', cell: (name) => `<b>${esc(name)}</b>` },
      { label: 'Provider', cell: (name, pr) => esc((pr && pr.provider) || '\u2014') },
      { label: 'JEV provider', cell: (name, pr) => decisionChip(pr.options?.provider) },
      { label: 'JEV model', cell: (name, pr) => decisionChip(pr.options?.model) },
      {
        label: 'Fallback',
        cell: (name, pr) => {
          const fb = (pr && Array.isArray(pr.fallback)) ? pr.fallback : [];
          if (!fb.length) return '\u2014';
          return `<span class="rp-chips">${fb.map((p) => `<span class="rp-tag">${esc(p)}</span>`).join('')}</span>`;
        },
      },
      { label: 'Endpoint', cell: (name, pr) => esc((pr && pr.options && pr.options.endpoint) || 'default') },
    ],
    fields: [
      {
        id: 'decision-profile-name', label: 'Name',
        render: (editing, editName, draft) => {
          const v = (draft && typeof draft.name === 'string' && draft.name) ? draft.name : (editing ? editName : '');
          const locked = Boolean(editing) || Boolean(draft && editName);
          return `<div class="rp-field"><label for="decision-profile-name">Name</label>` +
            `<input id="decision-profile-name" value="${esc(v)}"${locked ? ' disabled' : ''} placeholder="e.g. eu-decision" maxlength="32" /></div>`;
        },
      },
      {
        id: 'decision-profile-provider', label: 'Provider',
        render: (editing, editName, draft) => {
          const src = (draft && draft.profile) || editing;
          const eProv = (src && src.provider) || '';
          const opts = `<option value=""${eProv ? '' : ' selected'}>\u2014 select \u2014</option>` +
            decisionProviders.map((p) => `<option value="${esc(p)}"${p === eProv ? ' selected' : ''}>${esc(p)}</option>`).join('');
          return `<div class="rp-field"><label for="decision-profile-provider">Provider</label><select id="decision-profile-provider">${opts}</select></div>`;
        },
      },
      {
        id: 'decision-profile-jev-provider', label: 'JEV provider',
        render: (editing, editName, draft) => {
          const src = draft?.profile || editing;
          const current = src?.options?.provider || '';
          const providers = state.providers.filter((p) => p.kind === 'jev' || p.kind === 'sumopod');
          const direct = `<option value=""${current ? '' : ' selected'}>TypeSafe (direct)</option>`;
          const registered = providers.map((p) =>
            `<option value="${esc(p.id)}"${p.id === current ? ' selected' : ''}>${esc(p.label || p.id)}</option>`).join('');
          // Keep the saved selection when its registry entry is unavailable.
          const missing = current && !providers.some((p) => p.id === current)
            ? `<option value="${esc(current)}" selected>${esc(current)} (unavailable)</option>` : '';
          const error = decisionSection.fieldErrors?.jevProvider;
          const err = error ? `<p class="rp-field-error">${esc(error)}</p>` : '';
          return `<div class="rp-field"><label for="decision-profile-jev-provider">JEV provider</label>` +
            `<select id="decision-profile-jev-provider">${direct}${registered}${missing}</select>${err}</div>`;
        },
      },
      {
        id: 'decision-profile-jev-model', label: 'JEV model',
        render: (editing, editName, draft) => {
          const src = draft?.profile || editing;
          const error = decisionSection.fieldErrors?.jevModel;
          const err = error ? `<p class="rp-field-error">${esc(error)}</p>` : '';
          return `<div class="rp-field"><label for="decision-profile-jev-model">JEV model</label>` +
            `<input id="decision-profile-jev-model" value="${esc(src?.options?.model || '')}" placeholder="jev-1.14.0" maxlength="64" />${err}</div>`;
        },
      },
      {
        id: 'decision-profile-fallback', label: 'Fallback',
        render: (editing, editName, draft) => {
          const src = (draft && draft.profile) || editing;
          const fb = (src && Array.isArray(src.fallback)) ? src.fallback : [];
          const selects = [];
          for (let i = 0; i < decisionMaxFallback; i++) {
            const cur = fb[i] || '';
            const opts = `<option value=""${cur ? '' : ' selected'}>\u2014 none \u2014</option>` +
              decisionProviders.map((p) => `<option value="${esc(p)}"${p === cur ? ' selected' : ''}>${esc(p)}</option>`).join('');
            selects.push(`<select id="decision-profile-fallback-${i + 1}" aria-label="Fallback ${i + 1}">${opts}</select>`);
          }
          const err = (decisionSection.fieldErrors && decisionSection.fieldErrors.fallback)
            ? `<p class="rp-field-error">${esc(decisionSection.fieldErrors.fallback)}</p>` : '';
          return `<div class="rp-field"><label>Fallback</label>${selects.join('')}${err}</div>`;
        },
      },
      {
        id: 'decision-profile-endpoint', label: 'Endpoint',
        render: (editing, editName, draft) => {
          const src = (draft && draft.profile) || editing;
          const e = (src && src.options && src.options.endpoint) || '';
          const err = (decisionSection.fieldErrors && decisionSection.fieldErrors.endpoint)
            ? `<p class="rp-field-error">${esc(decisionSection.fieldErrors.endpoint)}</p>` : '';
          return `<div class="rp-field"><label for="decision-profile-endpoint">Endpoint</label>` +
            `<input id="decision-profile-endpoint" value="${esc(e)}" placeholder="https://\u2026" />${err}</div>`;
        },
      },
      {
        id: 'decision-profile-keyfile', label: 'Key file',
        render: (editing, editName, draft) => {
          const src = (draft && draft.profile) || editing;
          const k = (src && src.options && src.options.keyFile) || '';
          return `<div class="rp-field"><label for="decision-profile-keyfile">Key file</label>` +
            `<input id="decision-profile-keyfile" value="${esc(k)}" placeholder="/path/to/key" /></div>`;
        },
      },
    ],
    canDelete: (name) => name !== 'default',
    read: (form) => {
      const val = (sel) => {
        const f = form.querySelector ? form.querySelector(sel) : null;
        return ((f && f.value) ?? '').trim();
      };
      const provider = val('#decision-profile-provider');
      const fallback = [];
      for (let i = 1; i <= decisionMaxFallback; i++) {
        const v = val(`#decision-profile-fallback-${i}`);
        if (v) fallback.push(v);
      }
      const profile = { provider, fallback };
      const endpoint = val('#decision-profile-endpoint');
      const keyFile = val('#decision-profile-keyfile');
      const jevProvider = form.querySelector?.('#decision-profile-jev-provider')?.value;
      const jevModel = form.querySelector?.('#decision-profile-jev-model')?.value;
      if (endpoint || keyFile || jevProvider || jevModel) {
        profile.options = {};
        if (endpoint) profile.options.endpoint = endpoint;
        if (keyFile) profile.options.keyFile = keyFile;
        if (jevProvider) profile.options.provider = jevProvider;
        if (jevModel) profile.options.model = jevModel;
      }
      return profile;
    },
    validate: (profile) => {
      const errors = {};
      const provider = profile && profile.provider;
      const fallback = (profile && Array.isArray(profile.fallback)) ? profile.fallback : [];
      if (provider && fallback.includes(provider)) errors.fallback = 'Fallback must not repeat the provider.';
      else if (new Set(fallback).size !== fallback.length) errors.fallback = 'Fallback providers must be unique.';
      const { provider: jevProvider, model: jevModel } = profile?.options || {};
      if (jevProvider !== undefined && (typeof jevProvider !== 'string' || !/^[a-z0-9-]{1,32}$/.test(jevProvider))) {
        errors.jevProvider = 'JEV provider must contain 1–32 lowercase letters, digits, or hyphens.';
      }
      if (jevModel !== undefined && (typeof jevModel !== 'string' || !/^[A-Za-z0-9._:/-]{1,64}$/.test(jevModel))) {
        errors.jevModel = 'JEV model must contain 1–64 letters, digits, or ._:/-.';
      }
      const endpoint = profile && profile.options && profile.options.endpoint;
      if (endpoint) {
        // Same rule as the server (src/decision-profile.mjs): an HTTP(S)
        // URL that parses, not just a matching prefix.
        let endpointOk = false;
        try {
          let parsed = null;
          if (typeof URL !== 'undefined') {
            if (typeof URL.canParse === 'function') {
              parsed = URL.canParse(endpoint) ? new URL(endpoint) : null;
            } else {
              try { parsed = new URL(endpoint); } catch { parsed = null; }
            }
          }
          endpointOk = !!parsed && (parsed.protocol === 'http:' || parsed.protocol === 'https:');
        } catch { endpointOk = false; }
        if (!endpointOk) errors.endpoint = 'Endpoint must start with http:// or https://.';
      }
      return errors;
    },
    endpoint: '/api/roles/decision-profiles',
    noun: 'decision profile',
  });
  // Built-in row while the GET is pending or fails, mirroring the
  // orchestrator section's empty-default behaviour with real content: the
  // implicit jev + mai-decision fallback the backend resolves.
  decisionSection.data = { profiles: { default: { provider: 'jev', fallback: ['mai-decision'] } }, default: 'default' };
  decisionSection.fieldErrors = {};

  // Reviewer profiles (R5 step 4). Same shared renderer: `lanes` is today's
  // behaviour (no further fields); `dedicated` reveals agent + model +
  // fallback. Mode switches re-render from a draft of the current form
  // values via the section onChange hook below. Client checks mirror the
  // server rules (dedicated needs an agent and a model; the reviewer is
  // never hermes or jev); the server 400 errors[] go to the status line.
  function reviewerDedicated(editing, draft) {
    const src = (draft && draft.profile) || editing;
    return ((src && src.mode) || 'lanes') === 'dedicated';
  }

  const reviewerSection = profilesSection({
    key: 'reviewer',
    title: 'Reviewer profiles',
    sub: "Who reviews a finished task: the project's review lanes, or one dedicated agent and model. Pick one per project from the Projects tab.",
    columns: [
      { label: 'Name', cell: (name) => `<b>${esc(name)}</b>` },
      { label: 'Mode', cell: (name, pr) => esc((pr && pr.mode) || '\u2014') },
      {
        label: 'Agent / model',
        cell: (name, pr) => (pr && pr.mode === 'dedicated'
          ? `${esc(pr.agent || '\u2014')} \u00b7 ${esc(pr.model || '\u2014')}`
          : 'project lanes'),
      },
      {
        label: 'If unavailable',
        cell: (name, pr) => {
          if (!pr || pr.mode !== 'dedicated') return '\u2014';
          return (pr.fallback || 'hold') === 'lanes' ? 'use project lanes' : 'hold the task';
        },
      },
    ],
    fields: [
      {
        id: 'reviewer-profile-name', label: 'Name',
        render: (editing, editName, draft) => {
          const v = (draft && typeof draft.name === 'string' && draft.name) ? draft.name : (editing ? editName : '');
          const locked = Boolean(editing) || Boolean(draft && editName);
          return `<div class="rp-field"><label for="reviewer-profile-name">Name</label>` +
            `<input id="reviewer-profile-name" value="${esc(v)}"${locked ? ' disabled' : ''} placeholder="e.g. strict-review" maxlength="32" /></div>`;
        },
      },
      {
        id: 'reviewer-profile-mode', label: 'Mode',
        render: (editing, editName, draft) => {
          const src = (draft && draft.profile) || editing;
          const eMode = (src && src.mode) || 'lanes';
          const opts = reviewerModes.map((m) => `<option value="${esc(m)}"${m === eMode ? ' selected' : ''}>${esc(m)}</option>`).join('');
          return `<div class="rp-field"><label for="reviewer-profile-mode">Mode</label><select id="reviewer-profile-mode">${opts}</select></div>`;
        },
      },
      {
        id: 'reviewer-profile-agent', label: 'Agent',
        render: (editing, editName, draft) => {
          if (!reviewerDedicated(editing, draft)) return '';
          const src = (draft && draft.profile) || editing || {};
          const err = (reviewerSection.fieldErrors && reviewerSection.fieldErrors.agent)
            ? `<p class="rp-field-error">${esc(reviewerSection.fieldErrors.agent)}</p>` : '';
          return `<div class="rp-field"><label for="reviewer-profile-agent">Agent</label>` +
            `<input id="reviewer-profile-agent" value="${esc(src.agent || '')}" placeholder="e.g. codex" />${err}</div>`;
        },
      },
      {
        id: 'reviewer-profile-model', label: 'Model',
        render: (editing, editName, draft) => {
          if (!reviewerDedicated(editing, draft)) return '';
          const src = (draft && draft.profile) || editing || {};
          const err = (reviewerSection.fieldErrors && reviewerSection.fieldErrors.model)
            ? `<p class="rp-field-error">${esc(reviewerSection.fieldErrors.model)}</p>` : '';
          return `<div class="rp-field"><label for="reviewer-profile-model">Model</label>` +
            `<input id="reviewer-profile-model" value="${esc(src.model || '')}" placeholder="model id" />${err}</div>`;
        },
      },
      {
        id: 'reviewer-profile-fallback', label: 'If unavailable',
        render: (editing, editName, draft) => {
          if (!reviewerDedicated(editing, draft)) return '';
          const src = (draft && draft.profile) || editing || {};
          const fb = (src && src.fallback) || 'hold';
          return `<div class="rp-field"><label for="reviewer-profile-fallback">If unavailable</label>` +
            `<select id="reviewer-profile-fallback">` +
            `<option value="hold"${fb === 'lanes' ? '' : ' selected'}>hold</option>` +
            `<option value="lanes"${fb === 'lanes' ? ' selected' : ''}>lanes</option>` +
            `</select></div>`;
        },
      },
    ],
    afterTable: (state) => {
      const invalid = (state && state.invalid) || {};
      const names = Object.keys(invalid).filter((n) => invalid[n]);
      if (!names.length) return '';
      return `<div class="roles-gate warn" role="status"><div>Some stored reviewer profiles are invalid: ` +
        names.map((n) => `${esc(n)}: ${esc(invalid[n])}`).join('; ') + `</div></div>`;
    },
    canDelete: (name) => name !== 'default',
    read: (form) => {
      const val = (sel) => {
        const f = form.querySelector ? form.querySelector(sel) : null;
        return ((f && f.value) ?? '').trim();
      };
      const mode = val('#reviewer-profile-mode') || 'lanes';
      if (mode !== 'dedicated') return { mode: 'lanes' };
      const fallback = val('#reviewer-profile-fallback');
      return {
        mode: 'dedicated',
        agent: val('#reviewer-profile-agent'),
        model: val('#reviewer-profile-model'),
        fallback: fallback === 'lanes' ? 'lanes' : 'hold',
      };
    },
    validate: (profile) => {
      const errors = {};
      if ((profile && profile.mode) === 'dedicated') {
        if (!profile.agent) errors.agent = 'Agent is required for a dedicated reviewer.';
        else if (profile.agent === 'hermes' || profile.agent === 'jev') errors.agent = 'The reviewer cannot be hermes or jev.';
        if (!profile.model) errors.model = 'Model is required for a dedicated reviewer.';
      }
      return errors;
    },
    // A Mode switch re-renders the section from a draft of the current form
    // values, so the dedicated fields appear or disappear without losing
    // what was typed. Fields missing from the DOM keep their previous
    // draft values, so a lanes round-trip restores typed agent/model text.
    onChange: (section, form, target) => {
      const tid = (target && (target.id || (target.getAttribute && target.getAttribute('id')))) || '';
      if (tid !== 'reviewer-profile-mode') return;
      const q = (sel) => {
        try { return (form.querySelector && form.querySelector(sel)) || null; } catch { return null; }
      };
      const pick = (sel, prev) => {
        const el = q(sel);
        if (!el || !('value' in el)) return prev == null ? '' : prev;
        return String(el.value);
      };
      const prev = (section.draft && section.draft.profile) || {};
      const prevName = (section.draft && typeof section.draft.name === 'string' && section.draft.name)
        ? section.draft.name : (section.editName || '');
      const mode = pick('#reviewer-profile-mode', prev.mode || 'lanes');
      section.draft = {
        name: pick('#reviewer-profile-name', prevName),
        profile: {
          mode,
          agent: pick('#reviewer-profile-agent', prev.agent || ''),
          model: pick('#reviewer-profile-model', prev.model || ''),
          fallback: pick('#reviewer-profile-fallback', prev.fallback || 'hold') || 'hold',
        },
      };
      if (section.fieldErrors) section.fieldErrors = {};
      // Clear the status line so a stale "Saved profile X" or server 400
      // message does not survive the Mode switch.
      section.status = { kind: '', text: '' };
      renderSection(section);
    },
    endpoint: '/api/roles/reviewer-profiles',
    noun: 'reviewer profile',
  });
  // Built-in row while the GET is pending or fails, mirroring the backend's
  // implicit profile: project lanes.
  reviewerSection.data = { profiles: { default: { mode: 'lanes' } }, default: 'default' };
  reviewerSection.fieldErrors = {};

  // Test seam (no production effect): the profiles-component test sets
  // globalThis.__rolesProfilesTest = {} before load and reads the renderer
  // back through it. Browsers never set the flag, so nothing is exposed.
  try {
    const hook = (typeof globalThis !== 'undefined' && globalThis) ? globalThis.__rolesProfilesTest : null;
    if (hook && typeof hook === 'object') {
      hook.profilesSection = profilesSection;
      hook.sections = profileSections;
    }
  } catch { /* test seam is best-effort */ }


  // Table action icons (inline SVG, stroke = currentColor, no new files).
  const BOLT_SVG = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M9 1.5L3 9h4l-1 5.5L12 7H8z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>';
  const SPIN_SVG = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-dasharray="28" stroke-dashoffset="10" stroke-linecap="round"/></svg>';
  const SLIDERS_SVG = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M2 5h12M2 11h12" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><circle cx="6" cy="5" r="1.8" fill="var(--panel)" stroke="currentColor" stroke-width="1.3"/><circle cx="10" cy="11" r="1.8" fill="var(--panel)" stroke="currentColor" stroke-width="1.3"/></svg>';
  const INFO_SVG = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M8 7.4v3.4" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><circle cx="8" cy="5" r="0.9" fill="currentColor"/></svg>';

  // Display name for a provider id: registry label when present, else the id.
  function providerLabel(providerId) {
    const p = state.providers.find((x) => x.id === providerId);
    return (p && (p.label || p.id)) || providerId || '';
  }

  // Footer reports real session state only: testState holds real backend test
  // responses (or failures), never synthesized results.
  function tableFooter() {
    const tested = ORDER.filter((id) => testState[id] && (testState[id].state === 'ok' || testState[id].state === 'bad'));
    if (!tested.length) return 'Connection status has not been verified - use \u26a1 to test a role.';
    const failed = tested.filter((id) => testState[id].state === 'bad').length;
    return `${tested.length} of ${ORDER.length} roles tested \u00b7 ${failed} failed`;
  }

  function renderTable() {
    const wrap = byId('roles-table-wrap');
    if (!wrap) return;
    const rows = ORDER.map((id) => {
      // Live card edits win: cards stay mounted (hidden, not removed) in
      // table view, so cfg() reflects unsaved input. Fall back to the saved
      // payload only when the cards are not rendered yet (cfg returns {}).
      // The key check is explicit, not ||, so a cleared "" model or provider
      // shows "—" — exactly what Save would send — instead of the stale
      // saved value.
      let live = {};
      try {
        live = cfg(id) || {};
      } catch {
        live = {};
      }
      const saved = filled(id);
      const r = {
        ...saved,
        provider: (('provider' in live ? live.provider : saved.provider) ?? saved.provider),
        model: (('model' in live ? live.model : saved.model) ?? saved.model),
      };
      const { st, label } = statusHTML(id);
      const testing = testState[id] && testState[id].state === 'testing';
      const dotCls = st === 'st-ok' ? 'st-ok' : st === 'st-bad' ? 'st-bad' : st === 'st-testing' ? 'st-testing' : 'st-untested';
      const roleName = ROLE_SHORT[id] || ROLE_LABELS[id];
      const accent = (id === 'jev-decision' || id === 'ms-decision') ? 'decisions' : id;
      // The status dot is aria-hidden, so the Test button's label carries the
      // result for screen readers (not only the dot's title tooltip).
      const testLabel = testing ? `Test ${roleName} \u2014 testing` : `Test ${roleName} \u2014 ${label}`;
      return `<tr data-accent="${accent}"><td><span class="rt-role"><span class="role-ic">${ICONS[id]}</span><b>${esc(roleName)}</b></span></td>` +
        `<td><span class="rt-prov">${esc(providerLabel(r.provider) || '\u2014')}<span class="rt-model">${esc(r.model || '\u2014')}</span></span></td>` +
        `<td><span class="rt-actions">` +
        `<button type="button" class="rt-iconbtn${testing ? ' is-testing' : ''}" data-act="test" data-for="${id}" aria-label="${esc(testLabel)}" title="Test ${esc(roleName)}${testing ? '' : ` \u00b7 ${esc(label)}`}"${testing ? ' aria-busy="true"' : ''}>${testing ? SPIN_SVG : BOLT_SVG}</button>` +
        `<span class="rt-dot ${dotCls}" title="${esc(label)}" aria-hidden="true"></span>` +
        `<button type="button" class="rt-iconbtn" data-configure="${id}" aria-label="Configure ${esc(roleName)}" title="Configure ${esc(roleName)}">${SLIDERS_SVG}</button>` +
        `</span></td></tr>`;
    }).join('');
    wrap.innerHTML = `<table class="roles-table"><caption class="sr-only">Model assignments per role</caption>` +
      `<thead><tr><th scope="col">Role</th><th scope="col">Provider / Model</th><th scope="col">Action</th></tr></thead>` +
      `<tbody>${rows}</tbody></table>` +
      `<p class="roles-table-foot" role="status"><span aria-hidden="true">${INFO_SVG}</span><span>${esc(tableFooter())}</span></p>`;
  }

  function renderProviders() {
    const el = byId('roles-providers');
    if (!el) return;
    if (!state.providers.length) { el.innerHTML = '<p class="role-status st-idle" role="status"><i aria-hidden="true"></i><span>No providers registered \u2014 add them on the Providers tab first.</span></p>'; return; }
    el.innerHTML = state.providers.map((p) =>
      `<div class="prov-row">${catalogIcon(p.id)}<span class="pid">${esc(p.id)}</span><span class="pkind">${esc(p.kind)}${p.label ? ' \u00b7 ' + esc(p.label) : ''}</span></div>`
    ).join('');
  }

  function applyView() {
    const panels = byId('roles-panels');
    const wrap = byId('roles-table-wrap');
    const cards = view === 'cards';
    if (panels) panels.hidden = !cards;
    if (wrap) { wrap.hidden = cards; if (!cards) renderTable(); }
    const vc = byId('roles-view-cards');
    const vt = byId('roles-view-table');
    if (vc) vc.setAttribute('aria-pressed', String(cards));
    if (vt) vt.setAttribute('aria-pressed', String(!cards));
    try { if (typeof localStorage !== 'undefined') localStorage.setItem('a2m-roles-view', view); } catch { /* private mode: view just resets */ }
  }

  async function load() {
    try {
      const d = await api('/api/roles');
      state = { ...state, ...d };
      // A response without `stale` means no flags: clear old ones so they
      // cannot survive a load after a save.
      if (!d || d.stale === undefined) state.stale = {};
    } catch (e) {
      const panels = byId('roles-panels');
      if (panels) panels.innerHTML = '<p class="role-status st-bad" role="alert"><i aria-hidden="true"></i><span>Failed to load roles: ' + esc(e.message || e) + '</span></p>';
      return;
    }
    try {
      const pr = await api('/api/roles/orchestrator-profiles');
      if (pr && pr.profiles) orchestratorSection.data = { profiles: pr.profiles, default: pr.default || 'default' };
    } catch {
      // Profiles stay at the empty default: the section still renders the
      // default row so the page is usable without them.
    }
    try {
      const dp = await api('/api/roles/decision-profiles');
      if (dp) {
        if (dp.profiles) decisionSection.data = { profiles: dp.profiles, default: dp.default || 'default' };
        if (Array.isArray(dp.providers) && dp.providers.length) decisionProviders = dp.providers.slice();
        if (typeof dp.maxFallback === 'number' && dp.maxFallback > 0) decisionMaxFallback = dp.maxFallback;
        decisionSection.fieldErrors = {};
      }
    } catch {
      // The section keeps its built-in default row (jev + mai-decision) so
      // the page is usable without the endpoint, as the orchestrator does.
    }
    try {
      const rp = await api('/api/roles/reviewer-profiles');
      if (rp) {
        if (rp.profiles) reviewerSection.data = { profiles: rp.profiles, default: rp.default || 'default', invalid: rp.invalid || {} };
        if (Array.isArray(rp.modes) && rp.modes.length) reviewerModes = rp.modes.slice();
        reviewerSection.fieldErrors = {};
      }
    } catch {
      // The section keeps its built-in default row ({ mode: 'lanes' }) so
      // the page is usable without the endpoint, as the others do.
    }
    render();
  }

  function render() {
    renderGate();
    renderOverview();
    renderPanels();
    // Beside the panels, not inside them: the static profile hosts render
    // even when #roles-panels is missing.
    renderProfiles();
    renderTable();
    applyView();
    renderProviders();
  }

  function validateAll(roles) {
    const errors = [];
    for (const id of REQUIRED) {
      if (!roles[id].provider) errors.push(`${ROLE_LABELS[id]}: provider is required`);
      if (!roles[id].model) errors.push(`${ROLE_LABELS[id]}: model is required`);
      else if (/\s/.test(roles[id].model)) errors.push(`${ROLE_LABELS[id]}: model must not contain whitespace`);
    }
    return errors;
  }

  async function save() {
    const roles = {};
    for (const id of ORDER) roles[id] = cfg(id);
    // Missing fields are a warning, not a blocker: the server normalizes
    // partial configs and the first-run gate flags them. Blocking here would
    // prevent saving work in progress.
    const errors = validateAll(roles);
    if (errors.length) {
      showNotice('<div><b>Incomplete:</b> ' + esc(errors.join('; ')) + ' Saving anyway.</div>', 'warn');
    }
    const saveBtn = byId('roles-save');
    if (saveBtn) saveBtn.disabled = true;
    try {
      const r = await api('/api/roles/save', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ roles }) });
      if (r.ok) {
        // A save that passes with warnings (e.g. unchanged entries the
        // registry has since dropped) carries them on the save response.
        // Optional: absent means none, and the line stays exactly as before.
        const warnList = Array.isArray(r.warnings) ? r.warnings.filter(Boolean) : [];
        await load();
        flash('roles-save', 'Saved');
        if (warnList.length) {
          showNotice('<div><b>Saved with warnings:</b> ' + esc(warnList.join('; ')) + '</div>', 'warn');
        }
      } else {
        showNotice('<div><b>Save failed:</b> ' + esc(r.error || 'unknown error') + '. Your edits are preserved.</div>', 'err');
      }
    } catch (e) {
      showNotice('<div><b>Save failed:</b> ' + esc((e && e.message) || String(e)) + '. Your edits are preserved.</div>', 'err');
    } finally {
      // Recompute from the live form so the button re-enables whenever edits
      // remain, even when the request failed before touching state.
      markDirty();
    }
  }

  // Re-rendering the table replaces the focused Test button mid-interaction.
  // The Test button is the only control carrying data-for, so refocusing it
  // by role restores keyboard focus to the same button.
  function restoreTableFocus(forId) {
    if (!forId) return;
    let next = null;
    try {
      next = document.querySelector(`#roles-table-wrap [data-for="${forId}"]`);
    } catch {
      next = null;
    }
    if (next && next.focus) {
      try {
        next.focus();
      } catch { /* focus is best-effort */ }
    }
  }

  function focusedTableRole() {
    const a = typeof document !== 'undefined' ? document.activeElement : null;
    return (a && a.dataset && a.dataset.for) || null;
  }

  async function testRole(id) {
    const focusId = focusedTableRole();
    setApplyOverrideForm(id, false);
    testState[id] = { state: 'testing' };
    paintStatus(id);
    if (view === 'table') renderTable();
    try {
      const r = await api('/api/roles/test', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ roleId: id, config: cfg(id) }) });
      if (r.ok) {
        testState[id] = r.native
          ? { state: 'ok', native: true, agent: r.agent, modelFound: true }
          : r.modelFound
          ? { state: 'ok', latencyMs: r.latencyMs, count: r.count, modelFound: true }
          : { state: 'bad', text: `Model NOT listed \u00b7 ${r.latencyMs}ms \u00b7 ${r.count} models` };
      } else {
        testState[id] = { state: 'bad', text: (r.error || 'failed') + (r.errors ? ' \u00b7 ' + r.errors.join('; ') : '') };
      }
    } catch (e) {
      testState[id] = { state: 'bad', text: (e && e.message) || String(e) };
    }
    paintStatus(id);
    if (view === 'table') { renderTable(); restoreTableFocus(focusId || id); }
  }

  async function testAll() {
    const btn = byId('roles-test-all');
    const focusId = focusedTableRole();
    if (btn) btn.disabled = true;
    try {
      for (const id of ORDER) {
        // Read each config fresh so edits made mid-run still test correctly.
        setApplyOverrideForm(id, false);
        testState[id] = { state: 'testing' };
        paintStatus(id);
      }
      if (view === 'table') renderTable();
      for (const id of ORDER) {
        try {
          const r = await api('/api/roles/test', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ roleId: id, config: cfg(id) }) });
          if (r.ok) {
            testState[id] = r.native
              ? { state: 'ok', native: true, agent: r.agent, modelFound: true }
              : r.modelFound
              ? { state: 'ok', latencyMs: r.latencyMs, count: r.count, modelFound: true }
              : { state: 'bad', text: `Model NOT listed \u00b7 ${r.latencyMs}ms \u00b7 ${r.count} models` };
          } else {
            testState[id] = { state: 'bad', text: (r.error || 'failed') + (r.errors ? ' \u00b7 ' + r.errors.join('; ') : '') };
          }
        } catch (e) {
          testState[id] = { state: 'bad', text: (e && e.message) || String(e) };
        }
        paintStatus(id);
      }
      if (view === 'table') renderTable();
    } finally {
      if (btn) btn.disabled = false;
      if (view === 'table') restoreTableFocus(focusId);
    }
  }

  const APPLY_CHECKS = [
    { key: 'assignment', label: 'assignment (runtime fit, provider and model valid)' },
    { key: 'minClass', label: 'minimum class (orchestrator needs a top-tier Claude model)' },
    { key: 'liveTest', label: 'live test (a successful Test of this exact role, provider and model in the last 10 minutes)' },
    { key: 'jev', label: 'JEV confirmation' },
  ];

  function onlyJevFailed(checks) {
    return Boolean(checks && checks.assignment && checks.minClass && checks.liveTest && !checks.jev);
  }

  function renderApplyChecksHTML(checks, errorText) {
    const head = `<div class="apply-blocked-head"><i aria-hidden="true"></i><span>${esc(errorText || 'Apply blocked')}</span></div>`;
    const items = APPLY_CHECKS.map((c) => {
      const ok = Boolean(checks[c.key]);
      const mark = ok ? '\u2713' : '\u2717';
      const stateWord = ok ? 'passed' : 'failed';
      return `<li class="apply-check ${ok ? 'is-pass' : 'is-fail'}">` +
        `<span class="apply-check-mark" aria-hidden="true">${mark}</span>` +
        `<span class="sr-only">${esc(stateWord)}: </span>` +
        `<span>${esc(c.label)}</span>` +
        `</li>`;
    }).join('');
    return `${head}<ul class="apply-checks">${items}</ul>`;
  }

  function setApplyOverrideForm(id, show) {
    const card = document.querySelector(`[data-role="${id}"]`);
    if (!card || typeof card.querySelector !== 'function') return;
    const box = card.querySelector('[data-apply-override]');
    if (!box) return;
    if (!show) {
      box.hidden = true;
      box.innerHTML = '';
      return;
    }
    const inputId = `apply-override-reason-${id}`;
    const hintId = `apply-override-hint-${id}`;
    box.hidden = false;
    box.innerHTML = `<form class="role-override-form" data-apply-override-form="${esc(id)}">` +
      `<label for="${esc(inputId)}">Reason for applying without JEV confirmation</label>` +
      `<div class="role-override-row">` +
      `<input id="${esc(inputId)}" type="text" data-apply-override-reason required maxlength="500" autocomplete="off" placeholder="Why apply without JEV? Type a reason, then press Enter" aria-describedby="${esc(hintId)}" />` +
      `<button type="submit" class="btn" data-apply-override-submit>Apply with override</button>` +
      `</div>` +
      `<p class="role-override-hint" id="${esc(hintId)}">JEV did not confirm this change. Your reason is recorded with the role. Tab to the field, type, press Enter to apply.</p></form>`;
    // Keyboard path is Tab, type, Enter: focus the field so the operator can
    // type straight away. Guarded: hidden forms never steal focus, and stub
    // containers without querySelector simply skip.
    const input = box.querySelector ? box.querySelector('[data-apply-override-reason]') : null;
    if (input && typeof input.focus === 'function') { try { input.focus(); } catch { /* best effort */ } }
  }

  function setApplyButtonsDisabled(id, capturedApplyBtn, disabled) {
    if (capturedApplyBtn) capturedApplyBtn.disabled = disabled;
    const liveCard = document.querySelector(`[data-role="${id}"]`);
    if (!liveCard || typeof liveCard.querySelector !== 'function') return;
    const liveApplyBtn = liveCard.querySelector('[data-act="apply"]');
    if (liveApplyBtn) liveApplyBtn.disabled = disabled;
    const liveOverrideBtn = liveCard.querySelector('[data-apply-override-submit]');
    if (liveOverrideBtn) liveOverrideBtn.disabled = disabled;
  }

  function invalidateApply(id) {
    if (!id) return;
    applyReqSeq[id] = (applyReqSeq[id] || 0) + 1;
    applyActive[id] = false;
    setApplyOverrideForm(id, false);
    if (testState[id] && testState[id].state === 'testing' && testState[id].applySeq != null) {
      testState[id] = undefined;
      paintStatus(id);
      if (view === 'table') renderTable();
    }
  }

  async function applyRole(id, override) {
    if (applyActive[id]) return;
    const seq = (applyReqSeq[id] = (applyReqSeq[id] || 0) + 1);
    applyActive[id] = seq;
    const card = document.querySelector(`[data-role="${id}"]`);
    const applyBtn = card && typeof card.querySelector === 'function' ? card.querySelector('[data-act="apply"]') : null;
    setApplyButtonsDisabled(id, applyBtn, true);
    testState[id] = { state: 'testing', applySeq: seq };
    paintStatus(id);
    if (view === 'table') renderTable();
    const setStatus = (st, html) => {
      const el = document.querySelector(`[data-role="${id}"] [data-status]`);
      if (el) {
        el.className = `role-status ${st}`;
        if (typeof el.setAttribute === 'function') {
          el.setAttribute('role', 'status');
          el.setAttribute('aria-live', 'polite');
        }
        el.innerHTML = html;
      }
    };
    setStatus('st-testing', `<i aria-hidden="true"></i><span>Applying\u2026</span>`);
    let sent = null;
    const isStale = () => {
      if (seq !== applyReqSeq[id]) return true;
      if (!document.querySelector(`[data-role="${id}"]`)) return true;
      if (!sent) return false;
      const cur = cfg(id);
      return (cur.provider ?? '') !== sent.provider || (cur.model ?? '') !== sent.model;
    };
    const clearStalePending = () => {
      if (testState[id] && testState[id].state === 'testing' && testState[id].applySeq === seq) {
        testState[id] = undefined;
        paintStatus(id);
        if (view === 'table') renderTable();
      }
    };
    let releaseFlight = null;
    try {
      const c = cfg(id);
      sent = { provider: c.provider ?? '', model: c.model ?? '' };
      while (applyInFlight[id]) {
        await applyInFlight[id].promise;
      }
      if (isStale()) { clearStalePending(); return; }
      const flightPromise = new Promise((resolve) => { releaseFlight = resolve; });
      applyInFlight[id] = { seq, promise: flightPromise };
      const payload = { roleId: id, provider: c.provider, model: c.model };
      if (override && override.reason) payload.override = { reason: override.reason };
      const resp = await fetch('/api/roles/apply', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      let r = null;
      try { r = resp.json ? await resp.json() : null; } catch { r = null; }
      if (isStale()) { clearStalePending(); return; }
      if (resp.ok && r && r.ok) {
        testState[id] = undefined;
        if (view === 'table') renderTable();
        setApplyOverrideForm(id, false);
        const usedReason = (r.override && typeof r.override.reason === 'string' && r.override.reason)
          || (!r.checks && override && override.reason)
          || '';
        const beforePart = r.before != null ? ` (was ${r.before})` : '';
        const baseMsg = usedReason
          ? `Applied under override: ${usedReason}${beforePart}`
          : `Applied${beforePart}`;
        const warnList = Array.isArray(r.warnings) ? r.warnings.filter(Boolean) : [];
        const warnHTML = warnList.length
          ? `<span class="apply-warning" role="note">${esc(warnList.join('; '))}</span>`
          : '';
        setStatus('st-ok', `<i aria-hidden="true"></i><span>${esc(baseMsg)}</span>${warnHTML}`);
      } else if (r && r.blocked && r.checks) {
        // Record the failure so the table view clears its testing spinner.
        const errList = Array.isArray(r.errors) ? r.errors.filter(Boolean) : [];
        const summary = r.error || (errList.length ? errList.join('; ') : 'apply blocked');
        const text = errList.length && r.error && r.error !== errList.join('; ')
          ? `${r.error} \u00b7 ${errList.join('; ')}`
          : summary;
        testState[id] = { state: 'bad', text };
        paintStatus(id);
        if (view === 'table') renderTable();
        setStatus('st-bad has-checks', renderApplyChecksHTML(r.checks, summary));
        setApplyOverrideForm(id, onlyJevFailed(r.checks));
      } else {
        const fallbackErr = (r && (r.error || r.message)) || (!resp.ok ? `request failed${resp.status ? ` (${resp.status})` : ''}` : 'apply failed');
        const errList = r && Array.isArray(r.errors) && r.errors.length ? r.errors : null;
        const text = fallbackErr + (errList ? ' \u00b7 ' + errList.join('; ') : '');
        testState[id] = { state: 'bad', text };
        paintStatus(id);
        if (view === 'table') renderTable();
        setApplyOverrideForm(id, false);
        setStatus('st-bad', `<i aria-hidden="true"></i><span>${esc(text)}</span>`);
      }
    } catch (e) {
      if (isStale()) { clearStalePending(); return; }
      const text = (e && e.message) || String(e);
      testState[id] = { state: 'bad', text };
      paintStatus(id);
      if (view === 'table') renderTable();
      setApplyOverrideForm(id, false);
      setStatus('st-bad', `<i aria-hidden="true"></i><span>${esc(text)}</span>`);
    } finally {
      if (applyInFlight[id] && applyInFlight[id].seq === seq) applyInFlight[id] = null;
      if (applyActive[id] === seq) applyActive[id] = false;
      if (releaseFlight) releaseFlight();
      if (!applyInFlight[id] && !applyActive[id]) {
        setApplyButtonsDisabled(id, applyBtn, false);
      }
    }
  }

  async function restore() {
    const btn = byId('roles-restore');
    if (btn) btn.disabled = true;
    try {
      const backups = await api('/api/roles/backups');
      const list = (backups && backups.backups) || [];
      if (!list.length) { flash('roles-restore', 'No previous versions'); return; }
      const latest = list[0];
      const r = await api('/api/roles/restore', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ backup: latest }) });
      if (r.ok) {
        testState = {}; await load(); flash('roles-restore', 'Restored');
      } else {
        showNotice('<div><b>Restore failed:</b> ' + esc(r.error || 'unknown error') + '. Your edits are preserved.</div>', 'err');
      }
    } catch (e) {
      showNotice('<div><b>Restore failed:</b> ' + esc((e && e.message) || String(e)) + '. Your edits are preserved.</div>', 'err');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function isDirty() {
    return baseline !== '' && snapshot() !== baseline;
  }

  function gotoRole(id) {
    if (view !== 'cards') { view = 'cards'; applyView(); }
    const card = document.querySelector(`[data-role="${id}"]`);
    if (!card) return;
    const host = card.closest ? (card.closest('.role-card') || card) : card;
    if (host.scrollIntoView) {
      try { host.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch { host.scrollIntoView(); }
    }
    const sel = card.querySelector ? card.querySelector('[data-f=provider]') : null;
    if (sel && sel.focus) sel.focus({ preventScroll: true });
  }

  let flashTimer = null;
  function flash(id, msg) {
    const btn = byId(id);
    if (!btn) return;
    const old = btn.textContent; btn.textContent = msg;
    clearTimeout(flashTimer); flashTimer = setTimeout(() => { btn.textContent = old; }, 1500);
  }

  function filterModels(input) {
    const card = input.closest ? input.closest('[data-role]') : null;
    if (!card) return;
    const q = (input.value || '').toLowerCase();
    const sel = card.querySelector ? card.querySelector('[data-f=model]') : null;
    if (!sel || !sel.options) return;
    for (const opt of sel.options) {
      if (!opt.value) { opt.hidden = false; continue; }
      opt.hidden = q !== '' && !opt.text.toLowerCase().includes(q) && !opt.value.toLowerCase().includes(q);
    }
  }

  function fbIndex(el, key, attr) {
    return Number((el.dataset && el.dataset[key]) ?? (el.getAttribute && el.getAttribute(attr)));
  }

  function mutateFallback(card, fn) {
    const id = card && card.dataset && card.dataset.role;
    if (!id) return;
    if (capsState[id] && capsState[id].fallback !== 'models') return;
    const rows = readFallbackRows(card);
    if (fn(rows, id) === false) return;
    userEdited[id] = true;
    renderFallbackField(id, rows);
    markDirty();
  }

  document.addEventListener('click', (e) => {
    const t = e.target;
    if (!t || typeof t.closest !== 'function') return;
    const settings = byId('tab-settings');
    if (!settings || settings.hidden) return;
    const go = t.closest('[data-goto]');
    if (go) { gotoRole(go.dataset.goto); return; }
    const conf = t.closest('[data-configure]');
    if (conf) { gotoRole(conf.dataset.configure); return; }
    const fbAdd = t.closest('[data-fb-add]');
    if (fbAdd) {
      const card = fbAdd.closest('[data-role]');
      mutateFallback(card, (rows, id) => {
        if (rows.length >= maxFallbackFor(id)) return false;
        const prov = card.querySelector('[data-f="provider"]')?.value || filled(id).provider || ((state.providers[0] && state.providers[0].id) || '');
        rows.push({ provider: prov, model: '' });
      });
      return;
    }
    const fbUp = t.closest('[data-fb-up]');
    if (fbUp) {
      const idx = fbIndex(fbUp, 'fbUp', 'data-fb-up');
      mutateFallback(fbUp.closest('[data-role]'), (rows) => {
        if (!Number.isInteger(idx) || idx <= 0 || idx >= rows.length) return false;
        [rows[idx - 1], rows[idx]] = [rows[idx], rows[idx - 1]];
      });
      return;
    }
    const fbDown = t.closest('[data-fb-down]');
    if (fbDown) {
      const idx = fbIndex(fbDown, 'fbDown', 'data-fb-down');
      mutateFallback(fbDown.closest('[data-role]'), (rows) => {
        if (!Number.isInteger(idx) || idx < 0 || idx >= rows.length - 1) return false;
        [rows[idx], rows[idx + 1]] = [rows[idx + 1], rows[idx]];
      });
      return;
    }
    const fbRemove = t.closest('[data-fb-remove]');
    if (fbRemove) {
      const idx = fbIndex(fbRemove, 'fbRemove', 'data-fb-remove');
      mutateFallback(fbRemove.closest('[data-role]'), (rows) => {
        if (!Number.isInteger(idx) || idx < 0 || idx >= rows.length) return false;
        rows.splice(idx, 1);
      });
      return;
    }
    const btn = t.closest('[data-act]');
    if (!btn || btn.disabled) return;
    const scope = btn.closest('[data-for]') || btn.closest('[data-role]');
    const id = (btn.dataset && btn.dataset.for) || (scope && scope.dataset && (scope.dataset.for || scope.dataset.role));
    if (!id) return;
    if (btn.dataset.act === 'test') testRole(id);
    else if (btn.dataset.act === 'apply') applyRole(id);
  });

  // Re-scope the Model field when the card's Provider select changes. The
  // previous model carries over only when the new provider actually lists
  // it; otherwise the field resets so the model always relates to the
  // selected provider. A provider with no model list keeps free text.
  // The provider logo follows the selection.
  document.addEventListener('change', (e) => {
    const t = e.target;
    if (!t || typeof t.closest !== 'function') return;
    // Profiles mode switches (R5 step 4) dispatch here by section — one
    // delegated change listener, not a reviewer-only global: the section
    // owning the changed form runs its onChange hook, if it declares one.
    for (const section of profileSections) {
      let form = null;
      try { form = t.closest(`#${section.ids.form}`); } catch { form = null; }
      if (!form) continue;
      if (typeof section.options.onChange === 'function') section.options.onChange(section, form, t);
      return;
    }
    const prov = t.closest('[data-f="provider"]');
    if (prov) {
      const card = prov.closest('[data-role]');
      if (!card) return;
      const cur = card.querySelector('[data-f="model"]');
      if (!cur) return;
      const typed = 'value' in cur ? cur.value : '';
      const listed = sortedModels(prov.value);
      const related = !listed.length || listed.includes(typed) ? typed : '';
      // Replace the whole model field group at once: the filter search input
      // and the model control render together, so swapping only the control
      // would strand or duplicate the filter.
      const field = card.querySelector('[data-model-field]');
      const roleIdForChip = card.dataset && card.dataset.role;
      const chip = staleHostHTML(roleIdForChip, 'primary', undefined, prov.value, related);
      if (field) field.innerHTML = modelFieldHTML(prov.value, related) + chip;
      else cur.outerHTML = modelFieldHTML(prov.value, related);
      const logo = card.querySelector('[data-logo]');
      if (logo) logo.innerHTML = catalogIcon(prov.value);
      const roleId = card.dataset && card.dataset.role;
      if (roleId) {
        userEdited[roleId] = true;
        invalidateApply(roleId);
      }
      markDirty();
      if (roleId) fetchCapabilities(roleId, prov.value, related);
      return;
    }
    const modelEl = t.closest('[data-f="model"]');
    if (modelEl) {
      const card = modelEl.closest('[data-role]');
      const roleId = card && card.dataset && card.dataset.role;
      if (roleId) {
        userEdited[roleId] = true;
        invalidateApply(roleId);
      }
      markDirty();
      if (roleId) {
        const provVal = card.querySelector('[data-f="provider"]')?.value ?? '';
        const modelVal = modelEl.value ?? '';
        // Refresh only the stale chip host: the select and the filter keep
        // their elements so arrow-key changes never lose focus or filter text.
        const field = card.querySelector('[data-model-field]');
        const host = field ? field.querySelector('[data-stale-host]') : null;
        if (host) host.innerHTML = staleChipHTML(roleId, 'primary', undefined, provVal, modelVal);
        fetchCapabilities(roleId, provVal, modelVal);
      }
      return;
    }
    const reason = t.closest('[data-f="reasoning"]');
    if (reason) {
      const card = reason.closest('[data-role]');
      const roleId = card && card.dataset && card.dataset.role;
      if (roleId) {
        userEdited[roleId] = true;
        effortDraft[roleId] = reason.value ?? '';
      }
      markDirty();
      return;
    }
    const fbProv = t.closest('[data-fb-provider]');
    if (fbProv) {
      const idx = fbIndex(fbProv, 'fbProvider', 'data-fb-provider');
      mutateFallback(fbProv.closest('[data-role]'), (rows) => {
        if (!Number.isInteger(idx) || idx < 0 || idx >= rows.length) return false;
        const listed = sortedModels(fbProv.value);
        rows[idx] = { provider: fbProv.value, model: listed.includes(rows[idx].model) ? rows[idx].model : '' };
      });
      return;
    }
    const fbModel = t.closest('[data-fb-model]');
    if (fbModel) {
      const card = fbModel.closest('[data-role]');
      const roleId = card && card.dataset && card.dataset.role;
      if (roleId) userEdited[roleId] = true;
      // Refresh only this row's stale chip host so the focused select keeps
      // its element and focus is never lost on arrow-key changes.
      const row = fbModel.closest('[data-fb-row]');
      if (row && roleId) {
        const host = row.querySelector('[data-stale-host]');
        if (host) {
          const idx = fbIndex(fbModel, 'fbModel', 'data-fb-model');
          const provVal = row.querySelector('[data-fb-provider]')?.value ?? '';
          const modelVal = fbModel.value ?? '';
          host.innerHTML = staleChipHTML(roleId, 'fallback', idx, provVal, modelVal);
        }
      }
      markDirty();
      return;
    }
    const anyCard = t.closest('[data-role]');
    if (anyCard) {
      const roleId = anyCard.dataset && anyCard.dataset.role;
      if (roleId) userEdited[roleId] = true;
      markDirty();
    }
  });

  document.addEventListener('input', (e) => {
    const t = e.target;
    if (!t || typeof t.closest !== 'function') return;
    const settings = byId('tab-settings');
    if (!settings || settings.hidden) return;
    if (t.matches && t.matches('[data-model-filter]')) { filterModels(t); return; }
    const modelEl = (t.matches && t.matches('[data-f="model"]')) ? t : t.closest('[data-f="model"]');
    const card = (modelEl && modelEl.closest && modelEl.closest('[data-role]')) || t.closest('[data-role]');
    if (card) {
      const roleId = card.dataset && card.dataset.role;
      if (roleId) {
        userEdited[roleId] = true;
        if (modelEl) invalidateApply(roleId);
      }
      markDirty();
    }
  });

  // Profiles controls delegate here so re-renders keep working. Attribute
  // names avoid data-act/data-for so the role card handler above ignores them.
  // Dispatch is by section: every registered section is tried in order, so a
  // second section later needs no new global handlers.
  document.addEventListener('click', (e) => {
    const t = e.target;
    if (!t || typeof t.closest !== 'function') return;
    for (const section of profileSections) {
      const delName = pickSectionAttr(t, section.ids.delete);
      if (delName) { deleteSectionProfile(section, delName); return; }
      const editName = pickSectionAttr(t, section.ids.edit);
      if (editName) {
        section.editName = Object.hasOwn((section.data && section.data.profiles) || {}, editName) ? editName : null;
        section.draft = null;
        if (section.fieldErrors) section.fieldErrors = {};
        renderSection(section);
        const nameEl = byId(section.ids.name);
        if (nameEl && nameEl.focus) { try { nameEl.focus(); } catch { /* best effort */ } }
        return;
      }
      if (t.closest(`[${section.ids.cancel}]`)) {
        section.editName = null;
        section.draft = null;
        if (section.fieldErrors) section.fieldErrors = {};
        renderSection(section);
        return;
      }
    }
  });

  document.addEventListener('submit', (e) => {
    const t = e.target;
    if (!t || typeof t.closest !== 'function') return;
    const overrideForm = t.closest('[data-apply-override-form]');
    if (overrideForm) {
      if (typeof e.preventDefault === 'function') e.preventDefault();
      const roleId = (overrideForm.dataset && overrideForm.dataset.applyOverrideForm) ||
        (overrideForm.getAttribute && overrideForm.getAttribute('data-apply-override-form')) || '';
      const input = overrideForm.querySelector ? overrideForm.querySelector('[data-apply-override-reason]') : null;
      const reason = String((input && input.value) ?? '').trim();
      if (!roleId || !reason) return;
      applyRole(roleId, { reason });
      return;
    }
    for (const section of profileSections) {
      const form = t.closest(`#${section.ids.form}`);
      if (!form) continue;
      if (typeof e.preventDefault === 'function') e.preventDefault();
      const val = (sel) => {
        const f = form.querySelector ? form.querySelector(sel) : null;
        return ((f && f.value) ?? '').trim();
      };
      const name = section.editName || val(`#${section.ids.name}`);
      if (!name) { setSectionStatus(section, 'err', 'Profile name is required.'); return; }
      const profile = section.options.read(form);
      if (typeof section.options.validate === 'function') {
        const errors = section.options.validate(profile) || {};
        const bad = Object.keys(errors).filter((k) => errors[k]);
        if (bad.length) {
          section.fieldErrors = errors;
          section.draft = { name, profile };
          // Clear the status line so a stale "Saved profile X" does not
          // survive a failed check.
          section.status = { kind: '', text: '' };
          renderSection(section);
          return;
        }
        section.fieldErrors = {};
      }
      postSectionProfile(section, name, profile);
      return;
    }
  });

  document.addEventListener('DOMContentLoaded', () => {
    const style = document.createElement('style'); style.textContent = CSS; document.head.appendChild(style);
    const saveBtn = byId('roles-save');
    const restoreBtn = byId('roles-restore');
    const testAllBtn = byId('roles-test-all');
    const discardBtn = byId('roles-discard');
    const viewCards = byId('roles-view-cards');
    const viewTable = byId('roles-view-table');
    if (saveBtn) saveBtn.addEventListener('click', save);
    if (restoreBtn) restoreBtn.addEventListener('click', restore);
    if (testAllBtn) testAllBtn.addEventListener('click', testAll);
    if (discardBtn) discardBtn.addEventListener('click', () => { testState = {}; renderPanels(); renderProfiles(); renderTable(); renderGate(); });
    if (viewCards) viewCards.addEventListener('click', () => { view = 'cards'; applyView(); });
    if (viewTable) viewTable.addEventListener('click', () => { view = 'table'; applyView(); });
    load();
  });

  function markDirty(force) {
    const dirty = typeof force === 'boolean' ? force : isDirty();
    const unsaved = byId('roles-unsaved');
    if (unsaved) unsaved.hidden = !dirty;
    const saveBtn = byId('roles-save');
    if (saveBtn) saveBtn.disabled = !dirty;
    const discard = byId('roles-discard');
    if (discard) discard.hidden = !dirty;
    // The two decision roles share one outer .role-card (with the single
    // dirty dot): either role's edits mark the shared card, so combine them
    // with OR instead of letting the clean role un-toggle the edited one.
    const mineFor = (id) => JSON.stringify(cfg(id)) !== JSON.stringify(baseline ? JSON.parse(baseline)[id] : {});
    const decisionsMine = mineFor('jev-decision') || mineFor('ms-decision');
    for (const id of ORDER) {
      const card = document.querySelector(`[data-role="${id}"]`);
      if (!card) continue;
      // Toggling must land on the outer .role-card, not the inner .role-sub.
      const host = (card.closest && card.closest('.role-card')) || card;
      if (!host.classList) continue;
      const mine = (id === 'jev-decision' || id === 'ms-decision') ? decisionsMine : mineFor(id);
      host.classList.toggle('is-dirty', dirty && mine);
      const dot = (host.querySelector && host.querySelector('[data-dirty]')) ||
        (card.querySelector && card.querySelector('[data-dirty]'));
      if (dot) dot.hidden = !(dirty && mine);
    }
  }
})();
