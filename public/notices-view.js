/*
 * Operator notices view components (PRD T10d part b).
 * Pure rendering functions + data lookup (no DOM, no fetch).
 *
 * Exposes globalThis.A2M_NOTICES = { bellLabel, panelHtml, agentBadges,
 * archAlerts, kindLabel, shouldApply, dismissSucceeded }. Data: GET /api/notices (src/notices.mjs).
 *
 * Rules:
 * - Every string through the passed `esc` helper.
 * - panelHtml lists newest first; audits fold into a collapsed <details>.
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

  var KIND_META = {
    'top-up': { label: 'needs top-up', icon: '\u2B06' },
    'plan-limit': { label: 'plan limit', icon: '\u25D4' },
    'sign-in': { label: 'sign in', icon: '\u26BF' },
    'failure': { label: 'failed', icon: '\u2715' },
    'recovered': { label: 'recovered', icon: '\u2713' },
    'audit': { label: 'audit', icon: '\u2630' }
  };

  function kindMeta(kind) {
    return KIND_META[kind] || { label: String(kind ?? 'notice'), icon: '\u2022' };
  }

  function kindLabel(kind) {
    return kindMeta(kind).label;
  }

  function bellLabel(unread) {
    var n = Number(unread);
    if (!Number.isFinite(n) || n <= 0) return '';
    var whole = Math.floor(n);
    if (whole <= 0) return '';
    return whole > 99 ? '99+' : String(whole);
  }

  function toMs(value) {
    if (value instanceof Date) return value.getTime();
    if (typeof value === 'number') return value;
    var t = Date.parse(value);
    return Number.isFinite(t) ? t : NaN;
  }

  function relTime(at, now) {
    var then = toMs(at);
    var base = now === undefined || now === null ? Date.now() : toMs(now);
    if (!Number.isFinite(then) || !Number.isFinite(base)) return '';
    var diff = Math.max(0, base - then);
    var minute = 60 * 1000;
    var hour = 60 * minute;
    var day = 24 * hour;
    if (diff < minute) return 'just now';
    if (diff < hour) return Math.floor(diff / minute) + 'm ago';
    if (diff < day) return Math.floor(diff / hour) + 'h ago';
    return Math.floor(diff / day) + 'd ago';
  }

  function byNewest(a, b) {
    return (toMs(b && b.at) || 0) - (toMs(a && a.at) || 0);
  }

  function whereHtml(notice, escape) {
    var parts = [];
    if (notice.project) parts.push(escape(notice.project));
    if (notice.branch) parts.push(escape(notice.branch));
    if (!parts.length) return '';
    return `<div class="notice-where">${parts.join(' \u00B7 ')}</div>`;
  }

  function itemHtml(notice, escape, now, dismissible) {
    var meta = kindMeta(notice.kind);
    var severity = notice.severity === 'high' ? 'high' : notice.severity === 'medium' ? 'medium' : 'info';
    var canDismiss = dismissible === undefined ? true : !!dismissible;
    return `<li class="notice-item sev-${escape(severity)}" data-kind="${escape(notice.kind)}">`
      + `<span class="notice-icon" aria-hidden="true">${escape(meta.icon)}</span>`
      + `<div class="notice-body">`
      + `<div class="notice-title">${escape(notice.title || meta.label)}</div>`
      + `<div class="notice-meta"><span class="notice-kind">${escape(meta.label)}</span>`
      + (notice.agent ? ` <span class="notice-agent">${escape(notice.agent)}</span>` : '')
      + (relTime(notice.at, now) ? ` <span class="notice-time">${escape(relTime(notice.at, now))}</span>` : '')
      + `</div>`
      + whereHtml(notice, escape)
      + `</div>`
      + (canDismiss ? `<button type="button" class="notice-dismiss" data-dismiss="${escape(notice.id)}" aria-label="${escape('Dismiss: ' + (notice.title || meta.label))}">\u00D7</button>` : '')
      + `</li>`;
  }

  function panelHtml(notices, options) {
    var opts = options || {};
    var escape = typeof opts.esc === 'function' ? opts.esc : defaultEsc;
    var list = Array.isArray(notices) ? notices.slice().sort(byNewest) : [];
    var active = list.filter((n) => n && !n.dismissed);
    var dismissed = list.filter((n) => n && n.dismissed);
    var main = active.filter((n) => n.kind !== 'audit');
    var audits = active.filter((n) => n.kind === 'audit');
    var body = main.length
      ? `<ul class="notices-list">${main.map((n) => itemHtml(n, escape, opts.now)).join('')}</ul>`
      : `<p class="notices-empty">${escape('Nothing needs you')}</p>`;
    var auditBlock = audits.length
      ? `<details class="notices-audits"><summary data-focus-key="audits">${escape('Weekly audits')} (${audits.length})</summary>`
        + `<ul class="notices-list">${audits.map((n) => itemHtml(n, escape, opts.now)).join('')}</ul></details>`
      : '';
    var dismissAll = main.length
      ? `<button type="button" class="notices-dismiss-all" data-dismiss-all>${escape('Dismiss all')}</button>`
      : '';
    var dismissedBlock = dismissed.length
      ? `<details class="notices-dismissed"><summary data-focus-key="dismissed">${escape('Dismissed')} (${dismissed.length})</summary>`
        + `<ul class="notices-list">${dismissed.map((n) => itemHtml(n, escape, opts.now, false)).join('')}</ul></details>`
      : '';
    return `<div class="notices-panel">${body}${auditBlock}${dismissAll}${dismissedBlock}</div>`;
  }

  function isActionable(notice) {
    return !!notice
      && typeof notice.agent === 'string'
      && notice.agent.length > 0
      && (notice.severity === 'high' || notice.severity === 'medium');
  }

  // Sequence rule for the GET /api/notices poll: a response started before
  // a dismiss must never overwrite the state fetched after it. Each fetch
  // takes the next sequence number; only a newer response applies. A dismiss
  // POST success raises the floor past every outstanding request, so even
  // when the forced refresh afterwards fails, an older poll still drops.
  function shouldApply(seq, lastApplied, floor) {
    var s = Number(seq);
    var last = Number(lastApplied);
    if (!Number.isFinite(s)) return false;
    if (Number.isFinite(Number(floor)) && s <= Number(floor)) return false;
    if (!Number.isFinite(last)) return true;
    return s > last;
  }

  // Dismiss decision: the POST succeeded (r.ok) so the server applied the
  // dismiss — an unreadable response body must not turn success into
  // "dismiss failed". Pure so the wiring can be tested without a DOM.
  function dismissSucceeded(responseOk) {
    return responseOk === true;
  }

  function agentBadges(notices) {
    var list = Array.isArray(notices) ? notices.slice().sort(byNewest) : [];
    // Null-prototype map: agent ids like `constructor` or `__proto__` get
    // their own entry instead of colliding with Object.prototype.
    var badges = Object.create(null);
    for (var i = list.length - 1; i >= 0; i--) {
      var n = list[i];
      if (!isActionable(n) || n.dismissed) continue;
      var entry = badges[n.agent];
      if (!entry) {
        badges[n.agent] = { kind: n.kind, severity: n.severity, title: n.title, count: 1 };
      } else {
        entry.kind = n.kind;
        entry.severity = n.severity;
        entry.title = n.title;
        entry.count += 1;
      }
    }
    return badges;
  }

  function archAlerts(notices) {
    var list = Array.isArray(notices) ? notices : [];
    var alerts = new Set();
    var moves = [];
    var seen = new Set();
    for (var i = 0; i < list.length; i++) {
      var n = list[i];
      if (!n || n.dismissed) continue;
      if (isActionable(n)) alerts.add(n.agent);
      var moved = n.moved;
      if (moved && moved.from && moved.to) {
        var key = moved.from + ' \u2192 ' + moved.to;
        if (!seen.has(key)) {
          seen.add(key);
          moves.push({ from: moved.from, to: moved.to });
        }
      }
    }
    return { alerts, moves };
  }

  var api = {
    bellLabel,
    panelHtml,
    agentBadges,
    archAlerts,
    kindLabel,
    shouldApply,
    dismissSucceeded
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.A2M_NOTICES = api;
})(typeof window !== 'undefined' ? window : globalThis);
