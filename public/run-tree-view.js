/*
 * Run Tree view — read-only attempt tree over the RT1 model.
 *
 * A fifth fleet-panel view alongside Cards, Characters, Atomic and Neural.
 * It answers three questions at a glance: what the fleet is working on (one
 * selected objective with its orchestrator), which tasks run in parallel
 * (side-by-side branch columns), and what needs the operator (Needs-you
 * cards plus a summary strip).
 *
 * Data in: `buildRunTree({ tasks, coordination, gates, plans })` from
 * `public/run-tree-model.js`, fed by the dashboard's live store. This module
 * never fetches, never mutates records, never dispatches and never guesses
 * lineage: connectors render only for edges the model recorded, the summary
 * strip reads `tree.summary` (never the visible DOM), and cost renders
 * "not recorded" unless the model carries a recorded value.
 *
 * Browser code attaches to `window.RUN_TREE_VIEW`; `node:test` imports it
 * directly. Pure helpers (grouping, labels, HTML strings) are testable
 * without a DOM; the controller (mount/update/destroy) owns only rendering,
 * selection paint and collapse toggles. Selection and collapse state live
 * with the caller (ARCH_UI in the dashboard) and are re-applied on every
 * update so live refreshes never lose them.
 */
(function (root) {
  'use strict';

  /* ---------- pure helpers ----------------------------------------------- */

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  // Model tone -> existing tone class (text and colour together; never colour
  // alone). The dashboard's archTone knows idle/cyan/violet/mint/amber/coral;
  // the model's `orchestrator` tone has no card class, so it reads violet.
  function toneClass(tone) {
    const t = String(tone || 'idle');
    if (t === 'cyan' || t === 'violet' || t === 'mint' || t === 'amber' || t === 'coral' || t === 'idle') return t;
    return 'violet';
  }

  var GLYPHS = {
    'running': '●',
    'needs-you': '▲',
    'failed': '✗',
    'accepted': '✓',
    'done': '✓',
    'in-review': '◐',
    'orchestrator-deciding': '◌',
    'queued': '○',
    'blocked': '◼',
    'cancelled': '—'
  };
  function statusGlyph(status) {
    return GLYPHS[String(status || '')] || '○';
  }

  // Elapsed milliseconds -> compact clock. Missing stays missing, never 0.
  function formatElapsed(ms) {
    if (ms == null || !Number.isFinite(ms) || ms < 0) return '—';
    const total = Math.floor(ms / 1000);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  }

  function formatCost(cost) {
    if (cost == null || !Number.isFinite(cost)) return 'not recorded';
    return '$' + Number(cost).toFixed(2);
  }

  // Summary cost tile, counted once per attemptId by the model. Partial
  // whenever coverage is incomplete — including zero recorded costs.
  function costSummaryLabel(cost) {
    const c = cost || { recordedUsd: 0, attemptsWithCost: 0, attemptsTotal: 0, partial: true };
    const total = Number(c.attemptsTotal) || 0;
    const withCost = Number(c.attemptsWithCost) || 0;
    if (!withCost) return `not recorded (0 of ${total} attempts)`;
    const money = '$' + Number(c.recordedUsd || 0).toFixed(2);
    return withCost < total ? `${money} partial (${withCost} of ${total} attempts)` : `${money} (${withCost} of ${total} attempts)`;
  }

  function nodeById(tree, id) {
    const nodes = (tree && tree.nodes) || [];
    for (const n of nodes) if (n && n.id === id) return n;
    return null;
  }

  function nodesForTask(tree, taskId) {
    return ((tree && tree.nodes) || [])
      .filter((n) => n && n.taskId === taskId)
      .sort((a, b) => (a.attempt - b.attempt) || String(a.id).localeCompare(String(b.id)));
  }

  // Tasks the model attached straight to the objective because no parent was
  // recorded. Parsed from the model's own warnings — never re-derived here.
  function orphanTaskIds(tree) {
    const out = new Set();
    for (const w of ((tree && tree.warnings) || [])) {
      const m = String(w || '').match(/^Task (.+): parent not recorded/);
      if (m) out.add(m[1]);
    }
    return out;
  }

  function shortId(id) {
    const s = String(id == null ? '' : id);
    return s.length > 26 ? s.slice(0, 25) + '…' : s;
  }

  // Layout grouping: one column per root task (a task with no recorded
  // parent task). Descendant tasks stack under their parent in the same
  // column; review nodes render in their target's column. Siblings never
  // share a column, so parallel tasks always sit side by side.
  function columnsFor(tree) {
    const nodes = (tree && tree.nodes) || [];
    const byId = new Map();
    const taskOrder = [];
    const byTask = new Map();
    for (const n of nodes) {
      if (!n || !n.id) continue;
      byId.set(n.id, n);
      if (!byTask.has(n.taskId)) { byTask.set(n.taskId, []); taskOrder.push(n.taskId); }
      byTask.get(n.taskId).push(n);
    }
    for (const list of byTask.values()) {
      list.sort((a, b) => (a.attempt - b.attempt) || String(a.id).localeCompare(String(b.id)));
    }
    const taskOfNode = new Map();
    for (const [taskId, list] of byTask) for (const n of list) taskOfNode.set(n.id, taskId);

    const reviewTaskIds = new Set();
    for (const [taskId, list] of byTask) {
      if (list.length && list.every((n) => n.reviewOf)) reviewTaskIds.add(taskId);
    }

    const parentTaskOf = new Map(); // taskId -> parent taskId (recorded only)
    for (const taskId of taskOrder) {
      const first = byTask.get(taskId)[0];
      const pid = first && first.parentId;
      if (pid && byId.has(pid)) {
        const pt = taskOfNode.get(pid);
        if (pt && pt !== taskId) parentTaskOf.set(taskId, pt);
      }
    }

    const childrenOf = new Map();
    for (const [taskId, parentId] of parentTaskOf) {
      if (reviewTaskIds.has(taskId)) continue;
      if (!childrenOf.has(parentId)) childrenOf.set(parentId, []);
      childrenOf.get(parentId).push(taskId);
    }

    const orphans = orphanTaskIds(tree);
    const objectiveId = tree && tree.objective ? tree.objective.id : null;
    const columns = [];
    const claimed = new Set();
    const subtreeTasks = (rootTaskId) => {
      const out = [];
      const visit = (tid) => {
        if (claimed.has(tid)) return;
        claimed.add(tid);
        out.push(tid);
        for (const child of (childrenOf.get(tid) || [])) visit(child);
      };
      visit(rootTaskId);
      return out;
    };

    for (const taskId of taskOrder) {
      if (claimed.has(taskId) || reviewTaskIds.has(taskId)) continue;
      if (parentTaskOf.has(taskId)) continue; // picked up by its parent's subtree
      const first = byTask.get(taskId)[0];
      const attachedToObjective = !first.parentId || first.parentId === objectiveId;
      if (!attachedToObjective && !byId.has(first.parentId)) continue;
      columns.push({
        key: taskId,
        kind: orphans.has(taskId) ? 'orphan' : 'branch',
        tasks: subtreeTasks(taskId)
      });
    }
    // Tasks whose parent resolved to nothing usable still belong under the
    // objective: one column each, no connector invented.
    for (const taskId of taskOrder) {
      if (claimed.has(taskId) || reviewTaskIds.has(taskId)) continue;
      columns.push({ key: taskId, kind: 'orphan', tasks: subtreeTasks(taskId) });
    }

    // Reviews attach to the column holding their target node.
    const columnOfTask = new Map();
    columns.forEach((col, i) => { for (const tid of col.tasks) columnOfTask.set(tid, i); });
    const nodeColumn = new Map();
    columns.forEach((col, i) => {
      for (const tid of col.tasks) for (const n of (byTask.get(tid) || [])) nodeColumn.set(n.id, i);
    });
    columns.forEach((col) => { col.reviews = []; });
    const unclaimedReviews = [];
    for (const taskId of taskOrder) {
      if (!reviewTaskIds.has(taskId)) continue;
      const list = byTask.get(taskId);
      const targetRef = list[0] && list[0].reviewOf;
      let idx = -1;
      if (targetRef) {
        if (nodeColumn.has(targetRef)) idx = nodeColumn.get(targetRef);
        else {
          for (const n of nodes) {
            if (n && n.attemptId === targetRef && nodeColumn.has(n.id)) { idx = nodeColumn.get(n.id); break; }
          }
        }
      }
      if (idx >= 0) columns[idx].reviews.push(...list);
      else unclaimedReviews.push(...list);
    }
    if (unclaimedReviews.length) {
      columns.push({ key: '__reviews__', kind: 'reviews', tasks: [], reviews: unclaimedReviews });
    }
    return { columns, byTask, byId };
  }

  // Descendant attempt count for a task's collapse toggle: every node hidden
  // when this task's branch collapses (child tasks plus reviews attached to
  // the task itself or to anything in its subtree).
  function hiddenCountFor(tree, taskId) {
    const laid = columnsFor(tree);
    const inSubtree = new Set();
    const visit = (tid) => {
      if (inSubtree.has(tid)) return;
      inSubtree.add(tid);
      for (const n of (laid.byTask.get(tid) || [])) {
        for (const m of (tree.nodes || [])) {
          if (m && m.parentId === n.id && m.taskId !== tid && laid.byTask.has(m.taskId)) visit(m.taskId);
        }
      }
    };
    visit(taskId);
    inSubtree.delete(taskId);
    let count = 0;
    for (const tid of inSubtree) count += (laid.byTask.get(tid) || []).length;
    const targets = new Set();
    for (const tid of [taskId, ...inSubtree]) {
      for (const n of (laid.byTask.get(tid) || [])) { targets.add(n.id); targets.add(n.attemptId); }
    }
    for (const n of (tree.nodes || [])) {
      if (n && n.reviewOf && targets.has(n.reviewOf)) count += 1;
    }
    return count;
  }

  // Visible nodes in display order with depth, honouring collapsed branches.
  // Reviews show when their target node shows.
  function visibleNodes(tree, collapsed) {
    const laid = columnsFor(tree);
    const shut = new Set(Object.keys(collapsed || {}).filter((k) => collapsed[k]));
    const out = [];
    const shown = new Set();
    const taskHidden = (taskId) => {
      let tid = taskId;
      // Hidden when any strict ancestor task is collapsed.
      const ancestors = [];
      const findParent = (t) => {
        for (const n of (laid.byTask.get(t) || [])) {
          const pid = n.parentId;
          if (pid && laid.byId.has(pid)) {
            const pt = laid.byId.get(pid).taskId;
            if (pt && pt !== t) return pt;
          }
        }
        return null;
      };
      let p = findParent(tid);
      while (p) { ancestors.push(p); p = findParent(p); }
      return ancestors.some((a) => shut.has(a));
    };
    for (const col of laid.columns) {
      for (const tid of col.tasks) {
        if (taskHidden(tid)) continue;
        const depth = col.tasks.indexOf(tid) === 0 ? 0 : 1;
        for (const n of (laid.byTask.get(tid) || [])) { out.push({ node: n, depth }); shown.add(n.id); }
      }
      for (const r of (col.reviews || [])) {
        const targetShown = shown.has(r.reviewOf) || (tree.nodes || []).some((n) => n && n.attemptId === r.reviewOf && shown.has(n.id));
        if (targetShown) { out.push({ node: r, depth: 1 }); shown.add(r.id); }
      }
    }
    return out;
  }

  function firstMatch(tree, kind) {
    const nodes = (tree && tree.nodes) || [];
    if (kind === 'running') return nodes.find((n) => n && n.status === 'running') || null;
    if (kind === 'decisions') return nodes.find((n) => n && n.needsOperator) || null;
    if (kind === 'failed') return nodes.find((n) => n && (n.status === 'failed')) || null;
    if (kind === 'cost') return nodes.find((n) => n && n.cost == null) || nodes[0] || null;
    return null;
  }

  function cardLabel(node) {
    const parts = [];
    if (node.needsOperator) parts.push('Needs you:');
    parts.push(node.title || node.id);
    parts.push('·');
    parts.push(node.agent || 'unassigned');
    parts.push(node.model ? `(${node.model})` : '(no model)');
    parts.push('·');
    parts.push(node.statusLabel || node.status || 'unknown');
    if (node.elapsedMs != null) parts.push(`· elapsed ${formatElapsed(node.elapsedMs)}`);
    return parts.join(' ');
  }

  function renderCard(node, tree, ui) {
    const selected = ui && ui.selectedId === node.id;
    const tone = toneClass(node.tone);
    const retryPrev = node.retryOf ? nodeById(tree, node.retryOf) : null;
    const retryChip = node.retryOf
      ? `<span class="rt-retry">retry of attempt ${retryPrev ? esc(String(retryPrev.attempt)) : esc(shortId(node.retryOf))}</span>`
      : '';
    const needsLine = node.needsOperator
      ? '<span class="rt-needs"><b>NEEDS YOU</b><span>open operator decision</span></span>'
      : '';
    const reviewTag = node.stage === 'review' ? '<span class="rt-tag">review</span>' : '';
    const initial = esc(String(node.agent || '?').charAt(0).toUpperCase());
    return `<button type="button" class="rt-card tone-${tone}${node.status === 'failed' ? ' is-failed' : ''}${selected ? ' is-selected' : ''}"` +
      ` data-rt-node="${esc(node.id)}" aria-pressed="${selected ? 'true' : 'false'}" aria-label="${esc(cardLabel(node))}" title="${esc(node.taskId)} · ${esc(node.attemptId)}">` +
      `<span class="rt-rail" aria-hidden="true"></span>` +
      `<span class="rt-row1"><span class="rt-agent"><i aria-hidden="true">${initial}</i>${esc(node.agent || 'unassigned')}</span>` +
      `<span class="rt-badge">${esc(statusGlyph(node.status))} ${esc(node.statusLabel || node.status || 'unknown')}</span></span>` +
      `<span class="rt-model">${esc(node.model || 'no model')}</span>` +
      `<span class="rt-title">${esc(node.title || node.id)}</span>` +
      `${reviewTag}${retryChip}${needsLine}` +
      `<span class="rt-foot"><span>elapsed ${esc(formatElapsed(node.elapsedMs))}</span><span>${node.cost == null ? 'cost not recorded' : 'cost ' + esc(formatCost(node.cost))}</span></span>` +
      `</button>`;
  }

  function renderTaskGroup(tree, laid, taskId, depth, ui, orphans) {
    const list = laid.byTask.get(taskId) || [];
    const kids = [];
    for (const n of list) {
      for (const m of (tree.nodes || [])) {
        if (m && m.parentId === n.id && m.taskId !== taskId && laid.byTask.has(m.taskId) && !kids.includes(m.taskId)) kids.push(m.taskId);
      }
    }
    const collapsed = !!(ui && ui.collapsed && ui.collapsed[taskId]);
    const descendantCount = kids.length ? hiddenCountFor(tree, taskId) : 0;
    const toggle = kids.length
      ? `<button type="button" class="rt-toggle" data-rt-toggle="${esc(taskId)}" aria-expanded="${collapsed ? 'false' : 'true'}"` +
        ` aria-label="${collapsed ? 'Expand' : 'Collapse'} branch ${esc(list[0] ? (list[0].title || taskId) : taskId)}, ${descendantCount} child attempts">${collapsed ? `+${descendantCount}` : '–'}</button>`
      : '';
    const orphanNote = orphans.has(taskId) ? '<span class="rt-orphan">parent not recorded</span>' : '';
    let html = `<div class="rt-task" data-rt-task="${esc(taskId)}">${orphanNote}`;
    for (const n of list) html += renderCard(n, tree, ui);
    html += toggle;
    if (kids.length) {
      html += `<div class="rt-kids"${collapsed ? ' hidden' : ''}>`;
      for (const k of kids) html += renderTaskGroup(tree, laid, k, depth + 1, ui, orphans);
      html += '</div>';
    }
    return html + '</div>';
  }

  function renderSummary(tree) {
    const s = (tree && tree.summary) || { running: 0, openDecisions: 0, failed: 0, cost: null };
    const cost = s.cost || { recordedUsd: 0, attemptsWithCost: 0, attemptsTotal: (tree.nodes || []).length, partial: true };
    const tile = (kind, value, label, extra) =>
      `<button type="button" class="rt-tile" data-rt-goto="${kind}" aria-label="${esc(label)}: ${esc(value)} — show first">` +
      `<b>${esc(value)}</b><span>${esc(label)}${extra ? ` · ${esc(extra)}` : ''}</span></button>`;
    return `<div class="rt-summary" role="group" aria-label="Run summary">` +
      tile('running', String(s.running || 0), 'Running', null) +
      tile('decisions', String(s.openDecisions || 0), 'Needs you', null) +
      tile('failed', String(s.failed || 0), 'Failed', null) +
      tile('cost', cost.attemptsWithCost ? '$' + Number(cost.recordedUsd || 0).toFixed(2) : 'not recorded',
        'Cost', costSummaryLabel(cost)) +
      `</div>`;
  }

  function renderObjective(tree) {
    const o = (tree && tree.objective) || null;
    const orch = (tree && tree.orchestrator) || null;
    if (!o) return '';
    const orchText = orch && orch.agent ? `orchestrator: ${orch.agent}${orch.model ? ` (${orch.model})` : ''}` : 'orchestrator not recorded';
    const count = (tree.nodes || []).length;
    return `<div class="rt-objective" data-rt-objective>` +
      `<span class="rt-obj-eyebrow">Objective · ${esc(orchText)}</span>` +
      `<b>${esc(o.title || o.id)}</b>` +
      `<span class="rt-obj-meta">${esc(o.id)}${o.state ? ` · ${esc(o.state)}` : ''} · ${count} attempt${count === 1 ? '' : 's'}</span>` +
      `</div>`;
  }

  function renderEdges(tree) {
    const edges = (tree && tree.edges) || [];
    const paths = edges.map((e) =>
      `<path data-rt-edge data-from="${esc(e.from)}" data-to="${esc(e.to)}" data-kind="${esc(e.kind)}" ` +
      `class="rt-edge edge-${esc(e.kind)}" d="M0 0 L0 1"><title>${esc(e.from)} → ${esc(e.to)} (${esc(e.kind)})</title></path>`
    ).join('');
    return `<svg class="rt-edges" aria-hidden="true" focusable="false">${paths}</svg>`;
  }

  // Full tree HTML. `ui` is { selectedId, collapsed } — owned by the caller,
  // re-applied on every refresh so live updates never lose it.
  function renderTree(tree, ui) {
    if (!tree || !tree.objective) {
      const warnings = ((tree && tree.warnings) || []).map((w) => `<span>${esc(w)}</span>`).join('');
      return `<section class="rt" data-rt-root aria-label="Run Tree"><div class="rt-empty">` +
        `<b>No objective recorded</b><span>Run Tree follows the recorded plans, coordination and tasks; nothing is recorded for this scope yet.</span>${warnings}</div></section>`;
    }
    const laid = columnsFor(tree);
    const orphans = orphanTaskIds(tree);
    const cols = laid.columns.map((col) => {
      // col.tasks starts at the subtree root; children nest via recursion.
      let inner = col.tasks.length ? renderTaskGroup(tree, laid, col.tasks[0], 0, ui, orphans) : '';
      for (const r of (col.reviews || [])) {
        if (!inner.includes(`data-rt-node="${r.id.replace(/"/g, '')}"`)) {
          inner += `<div class="rt-reviews" data-rt-reviews><span class="rt-reviews-label">reviews ${esc(shortId(r.reviewOf))}</span>${renderCard(r, tree, ui)}</div>`;
        }
      }
      const title = col.key === '__reviews__' ? 'Reviews' : ((laid.byTask.get(col.key) || [])[0] || {}).title || col.key;
      return `<section class="rt-col" data-rt-col="${esc(col.key)}" aria-label="Branch: ${esc(title)}${col.kind === 'orphan' ? ' (parent not recorded)' : ''}">${inner}</section>`;
    }).join('');
    return `<section class="rt" data-rt-root aria-label="Run Tree">` +
      `${renderSummary(tree)}${renderObjective(tree)}` +
      `<div class="rt-cols">${cols || '<div class="rt-empty"><b>No tasks recorded</b></div>'}</div>` +
      `${renderEdges(tree)}</section>`;
  }

  // Attempt evidence for the existing inspector. Every line is a recorded
  // field from the model; nothing is estimated. Missing cost renders as
  // "cost not recorded", never $0.
  function attemptInspector(node, tree) {
    if (!node) return '<div class="inspector-empty">That attempt is no longer in the recorded tree.</div>';
    const laid = columnsFor(tree || { nodes: [] });
    const history = nodesForTask(tree, node.taskId);
    const field = (label, value, tone) => (value == null || value === ''
      ? '' : `<div class="inspector-field"><span>${esc(label)}</span><b class="${tone || ''}">${esc(value)}</b></div>`);
    const rel = [];
    if (node.parentId) rel.push(['parent', node.parentId, '']);
    if (node.retryOf) {
      const prev = nodeById(tree, node.retryOf);
      rel.push(['retry of', `${node.retryOf}${prev ? ` (attempt ${prev.attempt}, ${prev.statusLabel || prev.status})` : ''}`, prev && prev.status === 'failed' ? 'bad' : '']);
    }
    const retriedBy = ((tree && tree.nodes) || []).filter((m) => m && m.retryOf === node.id);
    for (const next of retriedBy) {
      rel.push(['retried by', `${next.id} (attempt ${next.attempt}, ${next.statusLabel || next.status})`, next.status === 'failed' ? 'bad' : '']);
    }
    if (node.reviewOf) rel.push(['reviews', node.reviewOf, '']);
    const children = ((tree && tree.nodes) || []).filter((m) => m && m.parentId === node.id && m.id !== node.id);
    for (const c of children) rel.push(['child', `${c.id} (attempt ${c.attempt}, ${c.statusLabel || c.status})`, '']);
    const edgeKinds = [...new Set(((tree && tree.edges) || []).filter((e) => e.from === node.id || e.to === node.id).map((e) => e.kind))];
    const histRows = history.map((h) =>
      `<div class="exec-attempt"><b>attempt ${esc(String(h.attempt))}</b><span>${esc(h.agent || 'unassigned')}</span>` +
      `<span>${esc(h.statusLabel || h.status || 'unknown')}</span><em>${esc(h.attemptId || '')}</em>` +
      `${h.id === node.id ? '<b class="ok">selected</b>' : ''}</div>`
    ).join('');
    return `<div class="inspector-banner ${toneClass(node.tone)}"><span class="bd"></span><span><b>${esc(node.statusLabel || node.status || 'unknown')}</b>` +
      `${node.needsOperator ? ' — an operator decision is recorded as open' : ''}${node.stage ? ` · ${esc(node.stage)}` : ''}</span></div>` +
      `<div class="inspector-fields">` +
      field('task', node.taskId, '') +
      field('attempt', `${node.attempt} · ${node.attemptId}`, '') +
      field('agent', node.agent || 'unassigned', '') +
      field('model', node.model || 'no model recorded', '') +
      field('stage', node.stage, '') +
      field('status', node.statusLabel || node.status, toneClass(node.tone)) +
      field('started', node.startedAt || 'not recorded', '') +
      field('ended', node.endedAt || (node.elapsedMs != null ? 'still running' : 'not recorded'), '') +
      field('elapsed', formatElapsed(node.elapsedMs), '') +
      `<div class="inspector-field"><span>cost</span><b class="${node.cost == null ? 'warn' : ''}">${esc(node.cost == null ? 'cost not recorded' : formatCost(node.cost))}</b></div>` +
      `</div>` +
      `<div class="inspector-block"><h4>Attempt history (task ${esc(node.taskId)})</h4><div class="exec-attempts">${histRows || '<p>No attempts recorded.</p>'}</div></div>` +
      (rel.length
        ? `<div class="inspector-block"><h4>Recorded relationships</h4><div class="inspector-fields">${rel.map(([l, v, t]) => field(l, v, t)).join('')}</div>` +
          (edgeKinds.length ? `<p class="exec-note">Recorded edge kinds on this attempt: ${esc(edgeKinds.join(', '))}. Only recorded relationships are shown; lineage is never guessed.</p>` : '') +
          `</div>`
        : '<div class="inspector-block"><h4>Recorded relationships</h4><p class="exec-note">No recorded parent, retry or review edge on this attempt. It hangs directly under the objective.</p></div>') +
      `<div class="inspector-note">Read-only: task assignment and record edits belong to Hermes. ${node.cost == null ? 'No cost is recorded for this attempt.' : ''}</div>`;
  }

  var api = {
    esc, toneClass, statusGlyph, formatElapsed, formatCost, costSummaryLabel,
    nodeById, nodesForTask, orphanTaskIds, columnsFor, hiddenCountFor,
    visibleNodes, firstMatch, renderTree, renderSummary, renderObjective,
    renderEdges, attemptInspector, cardLabel, createController
  };

  /* ---------- DOM controller ------------------------------------------------ */

  function createController(opts) {
    opts = opts || {};
    const getTree = opts.getTree || (() => null);
    const onSelect = opts.onSelect || (() => {});
    const getSelected = opts.getSelected || (() => null);
    const getCollapsed = opts.getCollapsed || (() => ({}));
    const onToggle = opts.onToggle || (() => {});

    const state = { root: null, tree: null, handler: null };

    function snapshot() {
      return { selectedId: getSelected(), collapsed: getCollapsed() || {} };
    }

    function paintSelection() {
      if (!state.root || !state.root.querySelectorAll) return;
      const sel = getSelected();
      try {
        state.root.querySelectorAll('[data-rt-node]').forEach((btn) => {
          const on = btn.dataset && btn.dataset.rtNode === sel;
          btn.classList.toggle('is-selected', !!on);
          btn.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
      } catch {}
    }

    function selectNode(node, opener) {
      if (!node) return;
      try { onSelect(node, opener || null); } catch {}
      paintSelection();
    }

    function gotoKind(kind) {
      const node = firstMatch(state.tree, kind);
      if (node) {
        selectNode(node, null);
        try {
          const el = state.root && state.root.querySelector
            ? state.root.querySelector(`[data-rt-node="${CSS.escape ? CSS.escape(node.id) : node.id}"]`)
            : null;
          if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest', behavior: 'auto' });
          if (el && el.focus) el.focus({ preventScroll: true });
        } catch {}
      }
    }

    function onClick(ev) {
      const target = ev && ev.target;
      if (!target || !target.closest) return;
      const toggle = target.closest('[data-rt-toggle]');
      if (toggle && toggle.dataset) { onToggle(toggle.dataset.rtToggle); return; }
      const go = target.closest('[data-rt-goto]');
      if (go && go.dataset) { gotoKind(go.dataset.rtGoto); return; }
      const card = target.closest('[data-rt-node]');
      if (card && card.dataset) {
        const node = nodeById(state.tree, card.dataset.rtNode);
        if (node) selectNode(node, card);
      }
    }

    // Position the thin elbow connectors behind the cards. Geometry is
    // measured from the live DOM; when measurement is unavailable (tests,
    // hidden panels) the recorded edges still render as data elements and
    // the paths keep a harmless placeholder.
    function layoutConnectors() {
      if (!state.root || !state.root.querySelectorAll) return;
      let cards = [];
      try { cards = [...state.root.querySelectorAll('[data-rt-node]')]; } catch { return; }
      if (!cards.length) return;
      let svg = null;
      try { svg = state.root.querySelector('.rt-edges'); } catch {}
      if (!svg) return;
      let box = null;
      try { box = state.root.getBoundingClientRect(); } catch {}
      if (!box || !(box.width > 0)) return;
      const pos = new Map();
      for (const c of cards) {
        try {
          const r = c.getBoundingClientRect();
          if (r && r.width > 0) pos.set(c.dataset.rtNode, { x: r.left - box.left + r.width / 2, top: r.top - box.top, bottom: r.top - box.top + r.height });
        } catch {}
      }
      const narrow = box.width <= 640;
      let paths = [];
      try { paths = [...svg.querySelectorAll('[data-rt-edge]')]; } catch {}
      for (const p of paths) {
        const a = pos.get(p.dataset.from);
        const b = pos.get(p.dataset.to);
        if (!a || !b) continue;
        const x1 = Math.round(a.x);
        const x2 = Math.round(b.x);
        const y1 = Math.round(a.bottom);
        const y2 = Math.round(b.top);
        if (!(y2 > y1)) continue;
        const mid = Math.round((y1 + y2) / 2);
        const d = narrow
          ? `M12 ${y1} L12 ${y2}`
          : `M${x1} ${y1} L${x1} ${mid} L${x2} ${mid} L${x2} ${y2}`;
        try { p.setAttribute('d', d); } catch {}
      }
    }

    function update(nextTree) {
      state.tree = nextTree === undefined ? getTree() : nextTree;
      if (!state.root) return;
      try {
        state.root.innerHTML = renderTree(state.tree, snapshot());
      } catch (err) {
        try {
          state.root.innerHTML = `<section class="rt" data-rt-root aria-label="Run Tree"><div class="rt-empty"><b>Run Tree failed to render</b><span>${esc(err && err.message)}</span></div></section>`;
        } catch {}
        return;
      }
      layoutConnectors();
    }

    function mount(root) {
      destroy();
      state.root = root;
      try { root.classList.add('rt-root'); } catch {}
      try {
        state.handler = (ev) => onClick(ev);
        root.addEventListener('click', state.handler);
      } catch {}
      update();
    }

    function setSelected() {
      paintSelection();
    }

    function destroy() {
      if (state.root && state.handler) {
        try { state.root.removeEventListener('click', state.handler); } catch {}
      }
      state.handler = null;
      state.root = null;
      state.tree = null;
    }

    return { mount, update, destroy, setSelected, goto: gotoKind, select: selectNode, state };
  }

  api.createController = createController;

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.RUN_TREE_VIEW = api;
})(typeof window !== 'undefined' ? window : globalThis);
