/*
 * Assignment validation view for the Projects tab.
 * Pure rendering + URL helpers (no DOM, no fetch).
 *
 * Exposes globalThis.A2M_ASSIGN = { url, render, worst }.
 *
 * Rules:
 * - Every string through the passed `esc` helper.
 * - One row per project with its verdict, blockers, non-passing checks and hints.
 * - JEV outcome (when present) is its own labelled line, never merged into a row.
 * - Nothing may say "verified".
 */
(function (root) {
  'use strict';

  function defaultEsc(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function url({ projects, agent, model, jev } = {}) {
    if (!Array.isArray(projects) || projects.length === 0 || !agent) return null;
    let u = '/api/capabilities/validate-assignment?projects='
      + encodeURIComponent(projects.join(','))
      + '&agent=' + encodeURIComponent(agent);
    if (model) u += '&model=' + encodeURIComponent(model);
    if (jev) u += '&jev=1';
    return u;
  }

  function rank(v) {
    if (v === 'block') return 2;
    if (v === 'warn') return 1;
    return 0;
  }

  function worst(body) {
    const results = (body && body.results) || [];
    let w = 'ok';
    for (const r of results) {
      const v = r && (r.verdict === 'ok' || r.verdict === 'warn' || r.verdict === 'block') ? r.verdict : 'warn';
      if (rank(v) > rank(w)) w = v;
    }
    return w;
  }

  function rowHtml(r, esc) {
    const verdict = r.verdict === 'block' ? 'block' : r.verdict === 'ok' ? 'ok' : 'warn'; // unknown values never show as ok
    const blockers = Array.isArray(r.blockers) ? r.blockers : [];
    const hints = Array.isArray(r.hints) ? r.hints : [];
    const checks = Array.isArray(r.checks) ? r.checks : [];
    const untested = Array.isArray(r.untested) ? r.untested : [];
    const failing = checks.filter((c) => c && c.status !== 'pass');
    const parts = [];
    if (blockers.length) {
      parts.push(`<ul class="assign-val-blockers">${blockers.map((b) => `<li>${esc(b)}</li>`).join('')}</ul>`);
    }
    if (failing.length) {
      parts.push(`<ul class="assign-val-checks">${failing.map((c) => `<li>${esc(c.id)}: ${esc(c.status)}${c.detail ? ` — ${esc(c.detail)}` : ''}</li>`).join('')}</ul>`);
    }
    if (hints.length) {
      parts.push(`<ul class="assign-val-hints">${hints.map((h) => `<li>${esc(h)}</li>`).join('')}</ul>`);
    }
    if (untested.length) {
      parts.push(`<div class="assign-val-untested">not yet exercised: ${esc(untested.join(', '))}</div>`);
    }
    if (!parts.length) {
      parts.push('<div class="assign-val-clear">no blockers or hints for this lane</div>');
    }
    return `<div class="assign-val-row" data-assign-project="${esc(r.project)}" data-verdict="${verdict}">`
      + `<span class="assign-val-name">${esc(r.project)}</span>`
      + `<span class="assign-val-badge">${esc(verdict)}</span>`
      + parts.join('')
      + '</div>';
  }

  function jevHtml(jev, esc) {
    if (!jev) return '';
    if (jev.ok) {
      const bits = [`JEV: ${esc(jev.verdict)}`];
      if (Number.isFinite(jev.probability)) bits.push(`p=${esc(String(jev.probability))}`);
      if (Number.isFinite(jev.confidence)) bits.push(`confidence=${esc(String(jev.confidence))}`);
      return `<div class="assign-val-jevv" data-assign-jev="${esc(jev.verdict)}">${bits.join(' · ')}</div>`;
    }
    return `<div class="assign-val-jevv" data-assign-jev="unavailable">JEV: ${esc(jev.error || 'unavailable')}</div>`;
  }

  function render(body, esc) {
    const escape = typeof esc === 'function' ? esc : defaultEsc;
    const results = (body && body.results) || [];
    if (!body || body.ok === false || !Array.isArray(body.results) || results.length === 0) {
      return '<div class="assign-val assign-val-empty">No assignment check to show.</div>';
    }
    const rows = results.map((r) => rowHtml(r, escape)).join('');
    const snap = body.snapshot ? `<div class="assign-val-snap">snapshot ${escape(body.snapshot)}</div>` : '';
    const note = body.note ? `<div class="assign-val-note">${escape(body.note)}</div>` : '';
    const jev = jevHtml(body.jev, escape);
    return `<div class="assign-val" data-assign-verdict="${escape(worst(body))}">${rows}${jev}${snap}${note}</div>`;
  }

  // Shown while a check is running. A JEV review calls out to the model and can
  // take many seconds, so the line says what is being checked and for how long.
  // The elapsed counter is aria-hidden so screen readers are not re-announced
  // every second.
  function progress({ projects, agent, jev, elapsedS } = {}, esc) {
    const escape = typeof esc === 'function' ? esc : defaultEsc;
    const list = Array.isArray(projects) ? projects : [];
    const what = list.length === 1 ? escape(list[0]) : `${list.length} projects`;
    const step = jev ? 'readiness checks and JEV review' : 'readiness checks';
    const secs = Number.isFinite(elapsedS) && elapsedS > 0 ? ` · <span aria-hidden="true">${Math.floor(elapsedS)}s</span>` : '';
    return `<div class="assign-val assign-val-progress" role="status" data-assign-progress="${jev ? 'jev' : 'check'}">`
      + `<div class="bind-progress"><span class="bind-spinner" aria-hidden="true"></span>`
      + `<span>Checking <b>${escape(agent)}</b> for ${what}: ${step}…${secs}</span></div>`
      + `<div class="agent-progress indeterminate" aria-hidden="true"><i></i></div></div>`;
  }

  const api = { url, render, worst, progress };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.A2M_ASSIGN = api;
})(typeof window !== 'undefined' ? window : globalThis);
