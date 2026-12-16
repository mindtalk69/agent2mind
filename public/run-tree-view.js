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

    // Reviews hide with the branch that counts them: attach each review to
    // the task holding its target node, so hiding and counting share the
    // same membership. Reviews without a recorded target stay in their
    // column and render outside any collapsible container.
    const reviewsByTask = new Map();
    const attachedReviewIds = new Set();
    const taskOfAttempt = (attemptRef) => {
      for (const n of nodes) {
        if (n && (n.id === attemptRef || n.attemptId === attemptRef)) {
          const t = taskOfNode.get(n.id);
          if (t) return t;
        }
      }
      return null;
    };
    for (const col of columns) {
      for (const r of (col.reviews || [])) {
        const t = (r && r.reviewOf && taskOfAttempt(r.reviewOf)) || null;
        if (!t) continue;
        if (!reviewsByTask.has(t)) reviewsByTask.set(t, []);
        reviewsByTask.get(t).push(r);
        attachedReviewIds.add(r.id);
      }
    }
    return { columns, byTask, byId, reviewsByTask, attachedReviewIds };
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

  function renderCard(node, tree, ui, opts) {
    const selected = ui && ui.selectedId === node.id;
    const level = (opts && opts.level) || 1;
    const tabbable = !!(opts && opts.tabbable);
    const expanded = opts && opts.expanded;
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
      ` data-rt-node="${esc(node.id)}" role="treeitem" aria-level="${level}" aria-selected="${selected ? 'true' : 'false'}" tabindex="${tabbable ? '0' : '-1'}"` +
      `${expanded == null ? '' : ` aria-expanded="${expanded ? 'true' : 'false'}"`}` +
      ` aria-label="${esc(cardLabel(node))}" title="${esc(node.taskId)} · ${esc(node.attemptId)}">` +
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
    // The reviews counted by hiddenCountFor render inside this same
    // collapsible container, so hiding and counting never disagree.
    const attached = (laid.reviewsByTask && laid.reviewsByTask.get(taskId)) || [];
    const shut = kids.length || attached.length;
    const collapsed = !!(ui && ui.collapsed && ui.collapsed[taskId]);
    const descendantCount = shut ? hiddenCountFor(tree, taskId) : 0;
    const branchOwners = new Set();
    if (shut) {
      for (const n of list) {
        const ownsChild = (tree.nodes || []).some((m) =>
          m && kids.includes(m.taskId) && m.parentId === n.id);
        const ownsReview = attached.some((r) =>
          r && (r.parentId === n.id || r.reviewOf === n.id ||
            (r.reviewOf && r.reviewOf.attemptId === n.id)));
        if (ownsChild || ownsReview) branchOwners.add(n.id);
      }
    }
    const toggle = shut
      ? `<button type="button" class="rt-toggle" tabindex="-1" data-rt-toggle="${esc(taskId)}" aria-expanded="${collapsed ? 'false' : 'true'}"` +
        ` aria-label="${collapsed ? 'Expand' : 'Collapse'} branch ${esc(list[0] ? (list[0].title || taskId) : taskId)}, ${descendantCount} child attempts">${collapsed ? `+${descendantCount}` : '–'}</button>`
      : '';
    const orphanNote = orphans.has(taskId) ? '<span class="rt-orphan">parent not recorded</span>' : '';
    let html = `<div class="rt-task" data-rt-task="${esc(taskId)}">${orphanNote}`;
    for (const n of list) html += renderCard(n, tree, ui, {
      level: depth + 1,
      tabbable: ui && ui.tabId === n.id,
      expanded: branchOwners.has(n.id) ? !collapsed : null
    });
    html += toggle;
    if (shut) {
      html += `<div class="rt-kids"${collapsed ? ' hidden' : ''}>`;
      for (const k of kids) html += renderTaskGroup(tree, laid, k, depth + 1, ui, orphans);
      for (const r of attached) {
        html += `<div class="rt-reviews" data-rt-review="${esc(r.id)}"><span class="rt-reviews-label">reviews ${esc(shortId(r.reviewOf))}</span>` +
          renderCard(r, tree, ui, { level: depth + 2, tabbable: ui && ui.tabId === r.id }) + '</div>';
      }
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
  // re-applied on every refresh so live updates never lose it. The single
  // roving tab stop (`ui.tabId`, defaulting to the selection or the first
  // visible card) is resolved here; arrow keys move it in the controller.
  function renderTree(tree, ui) {
    if (!tree || !tree.objective) {
      const warnings = ((tree && tree.warnings) || []).map((w) => `<span>${esc(w)}</span>`).join('');
      return `<section class="rt" data-rt-root aria-label="Run Tree"><div class="rt-empty">` +
        `<b>No objective recorded</b><span>Run Tree follows the recorded plans, coordination and tasks; nothing is recorded for this scope yet.</span>${warnings}</div></section>`;
    }
    const laid = columnsFor(tree);
    const orphans = orphanTaskIds(tree);
    const collapsedMap = (ui && ui.collapsed) || {};
    const order = visibleNodes(tree, collapsedMap).map((e) => e.node && e.node.id).filter(Boolean);
    const selectedId = ui && ui.selectedId;
    const tabId = (selectedId && order.includes(selectedId)) ? selectedId : (order[0] || null);
    const view = { selectedId, collapsed: collapsedMap, tabId };
    const cols = laid.columns.map((col) => {
      // col.tasks starts at the subtree root; children nest via recursion.
      // Reviews with a recorded target already render inside their target's
      // collapsible container; only target-less leftovers render here.
      let inner = col.tasks.length ? renderTaskGroup(tree, laid, col.tasks[0], 0, view, orphans) : '';
      for (const r of (col.reviews || [])) {
        if (laid.attachedReviewIds && laid.attachedReviewIds.has(r.id)) continue;
        inner += `<div class="rt-reviews" data-rt-reviews><span class="rt-reviews-label">reviews ${esc(shortId(r.reviewOf))}</span>` +
          renderCard(r, tree, view, { level: 1, tabbable: view.tabId === r.id }) + '</div>';
      }
      const title = col.key === '__reviews__' ? 'Reviews' : ((laid.byTask.get(col.key) || [])[0] || {}).title || col.key;
      return `<div class="rt-col" role="group" data-rt-col="${esc(col.key)}" aria-label="Branch: ${esc(title)}${col.kind === 'orphan' ? ' (parent not recorded)' : ''}">${inner}</div>`;
    }).join('');
    return `<section class="rt" data-rt-root aria-label="Run Tree">` +
      `${renderSummary(tree)}${renderObjective(tree)}` +
      `<div class="rt-cols" role="tree" aria-label="Run attempts">${cols || '<div class="rt-empty"><b>No tasks recorded</b></div>'}</div>` +
      `${renderEdges(tree)}` +
      `<div class="rt-live sr-only" data-rt-live aria-live="polite" role="status"></div></section>`;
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

  // Connector geometry. The straight elbow (down from the parent, across
  // at the vertical midpoint, down into the child) can cross an unrelated
  // card when both endpoints sit in one column with cards between them.
  // routeConnector keeps that elbow when its lane is clear and otherwise
  // detours through the nearest vertical gutter between card columns.
  // Pure: boxes are {id,left,top,right,bottom}; from/to are {id,x,top,bottom}.
  function pointInCard(x, y, b, pad) {
    const p = pad == null ? 1 : pad;
    return x > b.left + p && x < b.right - p && y > b.top + p && y < b.bottom - p;
  }

  function sampleEdgePath(d, step) {
    const pts = [];
    const runs = String(d || '').match(/[ML]\s*-?\d+(\.\d+)?\s+-?\d+(\.\d+)?/g) || [];
    const nodes = runs.map((t) => {
      const m = t.match(/-?\d+(\.\d+)?/g) || [];
      return { x: Number(m[0]), y: Number(m[1]) };
    }).filter((n) => Number.isFinite(n.x) && Number.isFinite(n.y));
    const s = step > 0 ? step : 4;
    for (let i = 0; i + 1 < nodes.length; i++) {
      const a = nodes[i];
      const b = nodes[i + 1];
      const dist = Math.hypot(b.x - a.x, b.y - a.y);
      const n = Math.max(1, Math.ceil(dist / s));
      for (let k = (i === 0 ? 0 : 1); k <= n; k++) {
        pts.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n });
      }
    }
    return pts;
  }

  function edgeCrossesBoxes(d, boxes) {
    const pts = sampleEdgePath(d, 4);
    for (const p of pts) {
      for (const b of (boxes || [])) {
        if (b && pointInCard(p.x, p.y, b, 1)) return true;
      }
    }
    return false;
  }

  function gutterLanes(boxes, width) {
    const cols = [];
    const sorted = (boxes || []).filter(Boolean).slice().sort((a, b) => a.left - b.left);
    for (const b of sorted) {
      const last = cols[cols.length - 1];
      if (last && b.left <= last.right + 2) last.right = Math.max(last.right, b.right);
      else cols.push({ left: b.left, right: b.right });
    }
    const lanes = [];
    for (let i = 0; i + 1 < cols.length; i++) lanes.push((cols[i].right + cols[i + 1].left) / 2);
    if (cols.length && width > 0) {
      lanes.push(Math.max(8, cols[0].left - 12));
      lanes.push(Math.min(width - 8, cols[cols.length - 1].right + 12));
    }
    return lanes;
  }

  function routeConnector(from, to, boxes, opts) {
    opts = opts || {};
    const fx = Math.round(from.x);
    const tx = Math.round(to.x);
    const y1 = Math.round(from.bottom);
    const y2 = Math.round(to.top);
    if (!(y2 > y1)) return 'M' + fx + ' ' + y1 + ' L' + tx + ' ' + y2;
    if (opts.narrow) return 'M12 ' + y1 + ' L12 ' + y2;
    const mid = Math.round((y1 + y2) / 2);
    const straight = 'M' + fx + ' ' + y1 + ' L' + fx + ' ' + mid + ' L' + tx + ' ' + mid + ' L' + tx + ' ' + y2;
    const ignore = {};
    if (from.id) ignore[from.id] = true;
    if (to.id) ignore[to.id] = true;
    const others = (boxes || []).filter((b) => b && !ignore[b.id]);
    if (!edgeCrossesBoxes(straight, others)) return straight;
    const span = y2 - y1;
    const inset = span >= 32 ? 8 : Math.max(2, Math.floor(span * 0.25));
    const yA = y1 + inset;
    const yB = y2 - inset;
    const lanes = gutterLanes(others, opts.width || 0).sort((a, b) =>
      Math.min(Math.abs(a - fx), Math.abs(a - tx)) - Math.min(Math.abs(b - fx), Math.abs(b - tx)));
    for (const lane of lanes) {
      const g = Math.round(lane);
      const d = 'M' + fx + ' ' + y1 + ' L' + fx + ' ' + yA + ' L' + g + ' ' + yA +
        ' L' + g + ' ' + yB + ' L' + tx + ' ' + yB + ' L' + tx + ' ' + y2;
      if (!edgeCrossesBoxes(d, others)) return d;
    }
    return straight;
  }

  var api = {
    esc, toneClass, statusGlyph, formatElapsed, formatCost, costSummaryLabel,
    nodeById, nodesForTask, orphanTaskIds, columnsFor, hiddenCountFor,
    visibleNodes, firstMatch, renderTree, renderSummary, renderObjective,
    renderEdges, attemptInspector, cardLabel, createController,
    routeConnector, sampleEdgePath
  };

  /* ---------- DOM controller ------------------------------------------------ */

  function createController(opts) {
    opts = opts || {};
    const getTree = opts.getTree || (() => null);
    const onSelect = opts.onSelect || (() => {});
    const getSelected = opts.getSelected || (() => null);
    const getCollapsed = opts.getCollapsed || (() => ({}));
    const onToggle = opts.onToggle || (() => {});

    const state = { root: null, tree: null, handler: null, tabItem: null };

    function snapshot() {
      return { selectedId: getSelected(), collapsed: getCollapsed() || {} };
    }

    function paintSelection() {
      if (!state.root || !state.root.querySelectorAll) return;
      const sel = getSelected();
      try {
        state.root.querySelectorAll('[data-rt-node]').forEach((btn) => {
          const on = !!(btn.dataset && btn.dataset.rtNode === sel);
          try { btn.classList.toggle('is-selected', on); } catch {}
          try { btn.setAttribute('aria-selected', on ? 'true' : 'false'); } catch {}
        });
      } catch {}
    }

    function itemIdentity(el) {
      const data = (el && el.dataset) || {};
      if (data.rtNode != null) return { type: 'node', id: data.rtNode };
      if (data.rtToggle != null) return { type: 'toggle', id: data.rtToggle };
      return null;
    }

    function navigationItems() {
      if (!state.root || typeof state.root.querySelectorAll !== 'function') return [];
      try {
        return [...state.root.querySelectorAll('[data-rt-node],[data-rt-toggle]')].filter((el) => {
          try { return !(el.closest && el.closest('[hidden]')); } catch { return true; }
        });
      } catch { return []; }
    }

    function syncRovingItem() {
      if (!state.root || typeof state.root.querySelectorAll !== 'function') return;
      let all = [];
      try { all = [...state.root.querySelectorAll('[data-rt-node],[data-rt-toggle]')].filter(Boolean); } catch { return; }
      const visible = navigationItems();
      const matches = (el, identity) => {
        const item = itemIdentity(el);
        return item && identity && item.type === identity.type && item.id === identity.id;
      };
      let current = visible.find((el) => matches(el, state.tabItem));
      if (!current) current = visible.find((el) =>
        el.dataset && el.dataset.rtNode === getSelected());
      if (!current) current = visible[0] || null;
      state.tabItem = itemIdentity(current);
      for (const el of all) {
        try { el.setAttribute('tabindex', el === current ? '0' : '-1'); } catch {}
      }
    }

    function selectNode(node, opener) {
      if (!node) return;
      try { onSelect(node, opener || null); } catch {}
      const identity = itemIdentity(opener);
      if (identity) state.tabItem = identity;
      paintSelection();
      if (identity) syncRovingItem();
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

    // The mount owns every click inside #arch-runtree (like Atomic and
    // Neural own theirs): it stops the event so the Architecture document
    // handler never fires a second toggle for the same activation.
    function onClick(ev) {
      const target = ev && ev.target;
      if (!target || !target.closest) return;
      const stop = () => {
        try { if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation(); } catch {}
      };
      const toggle = target.closest('[data-rt-toggle]');
      if (toggle && toggle.dataset) {
        stop();
        state.tabItem = itemIdentity(toggle);
        syncRovingItem();
        onToggle(toggle.dataset.rtToggle);
        return;
      }
      const go = target.closest('[data-rt-goto]');
      if (go && go.dataset) { stop(); gotoKind(go.dataset.rtGoto); return; }
      const card = target.closest('[data-rt-node]');
      if (card && card.dataset) {
        const node = nodeById(state.tree, card.dataset.rtNode);
        if (node) { stop(); selectNode(node, card); }
      }
    }

    // Roving keyboard model: Tab reaches the tree once; arrows move between
    // visible cards and toggles, Home/End jump, Left/Right collapse or
    // expand the current branch. Native buttons keep activation (Enter/Space
    // fire click); Esc is owned by the dashboard drawer, which returns focus
    // to the current card.
    function onKey(ev) {
      const t = ev && ev.target;
      if (!t || typeof t.closest !== 'function') return;
      let item = null;
      try { item = t.closest('[data-rt-node],[data-rt-toggle]'); } catch { return; }
      if (!item || !state.root || typeof state.root.querySelectorAll !== 'function') return;
      const items = navigationItems();
      const idx = items.indexOf(item);
      if (idx < 0) return;
      const move = (n) => {
        try { if (ev.preventDefault) ev.preventDefault(); } catch {}
        const el = items[n];
        state.tabItem = itemIdentity(el);
        syncRovingItem();
        if (el && el.focus) { try { el.focus(); } catch {} }
      };
      const key = ev.key;
      if (key === 'ArrowDown') { move(Math.min(items.length - 1, idx + 1)); return; }
      if (key === 'ArrowUp') { move(Math.max(0, idx - 1)); return; }
      if (key === 'Home') { move(0); return; }
      if (key === 'End') { move(items.length - 1); return; }
      if (key !== 'ArrowLeft' && key !== 'ArrowRight') return;
      let taskId = null;
      let toggleEl = null;
      try {
        const group = item.closest('[data-rt-task]');
        if (group && group.dataset) taskId = group.dataset.rtTask || null;
        if (group && group.querySelector) toggleEl = group.querySelector('[data-rt-toggle]');
        if (!toggleEl && item.dataset && item.dataset.rtToggle) {
          toggleEl = item;
          taskId = taskId || item.dataset.rtToggle;
        }
      } catch { return; }
      if (!taskId || !toggleEl) return;
      const shut = !!(getCollapsed() && getCollapsed()[taskId]);
      if (key === 'ArrowLeft' && !shut) {
        try { if (ev.preventDefault) ev.preventDefault(); } catch {}
        onToggle(taskId);
      } else if (key === 'ArrowRight' && shut) {
        try { if (ev.preventDefault) ev.preventDefault(); } catch {}
        onToggle(taskId);
      }
    }

    // Position the thin elbow connectors behind the cards. Geometry is
    // measured from the live DOM; when measurement is unavailable (tests,
    // hidden panels) the recorded edges still render as data elements and
    // the paths keep a harmless placeholder. Edges route through the
    // column gutters when the straight elbow would cross an unrelated card.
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
      const localWidth = Number(state.root.offsetWidth) || box.width;
      const scale = box.width / localWidth;
      if (!(scale > 0)) return;
      let svgBox = null;
      try { svgBox = svg.getBoundingClientRect(); } catch {}
      const svgWidth = svgBox && svgBox.width > 0 ? svgBox.width / scale : localWidth;
      const svgHeight = svgBox && svgBox.height > 0
        ? svgBox.height / scale
        : (Number(state.root.offsetHeight) || box.height / scale);
      const originLeft = svgBox && svgBox.width > 0 ? svgBox.left : box.left;
      const originTop = svgBox && svgBox.height > 0 ? svgBox.top : box.top;
      try {
        svg.setAttribute('viewBox', `0 0 ${Math.round(svgWidth)} ${Math.round(svgHeight)}`);
      } catch {}
      const pos = new Map();
      const boxes = [];
      for (const c of cards) {
        try {
          const r = c.getBoundingClientRect();
          if (r && r.width > 0) {
            const entry = {
              id: c.dataset.rtNode,
              x: (r.left - originLeft + r.width / 2) / scale,
              top: (r.top - originTop) / scale,
              bottom: (r.top - originTop + r.height) / scale
            };
            pos.set(c.dataset.rtNode, entry);
            boxes.push({
              id: entry.id,
              left: (r.left - originLeft) / scale,
              top: entry.top,
              right: (r.left - originLeft + r.width) / scale,
              bottom: entry.bottom
            });
          }
        } catch {}
      }
      const narrow = localWidth <= 640;
      let paths = [];
      try { paths = [...svg.querySelectorAll('[data-rt-edge]')]; } catch {}
      for (const p of paths) {
        const a = pos.get(p.dataset.from);
        const b = pos.get(p.dataset.to);
        if (!a || !b) continue;
        if (!(b.top > a.bottom)) continue;
        const d = routeConnector(
          { id: p.dataset.from, x: a.x, top: a.top, bottom: a.bottom },
          { id: p.dataset.to, x: b.x, top: b.top, bottom: b.bottom },
          boxes, { narrow, width: localWidth });
        try { p.setAttribute('d', d); } catch {}
      }
    }

    // A repaint replaces the focused button, so remember the stable card or
    // toggle id before replacing the markup and focus its newcomer after.
    function captureFocus() {
      try {
        const ae = (typeof document !== 'undefined') ? document.activeElement : null;
        if (!ae || !ae.dataset || !(ae.dataset.rtNode || ae.dataset.rtToggle || ae.dataset.rtGoto)) return null;
        try { if (state.root && state.root.contains && !state.root.contains(ae)) return null; } catch {}
        if (ae.dataset.rtNode) return { attr: 'data-rt-node', id: ae.dataset.rtNode };
        if (ae.dataset.rtToggle) return { attr: 'data-rt-toggle', id: ae.dataset.rtToggle };
        return { attr: 'data-rt-goto', id: ae.dataset.rtGoto };
      } catch { return null; }
    }

    function restoreFocus(identity) {
      if (!identity) return;
      try {
        if (!state.root || !state.root.querySelectorAll) return;
        const el = [...state.root.querySelectorAll('[data-rt-node],[data-rt-toggle],[data-rt-goto]')]
          .find((candidate) => candidate.getAttribute(identity.attr) === identity.id);
        if (el && el.focus) el.focus({ preventScroll: true });
      } catch {}
    }

    // The polite live region announces running/decisions totals, but only
    // when they actually change — never on every repaint.
    function updateLive() {
      if (!state.root || !state.root.querySelector) return;
      let live = null;
      try { live = state.root.querySelector('[data-rt-live]'); } catch { return; }
      if (!live) return;
      const s = (state.tree && state.tree.summary) || {};
      const key = String(s.running || 0) + '/' + String(s.openDecisions || 0);
      if (state.lastLive === null) { state.lastLive = key; return; }
      if (key === state.lastLive) return;
      state.lastLive = key;
      try { live.textContent = String(s.running || 0) + ' running, ' + String(s.openDecisions || 0) + ' need you'; } catch {}
    }

    function update(nextTree) {
      state.tree = nextTree === undefined ? getTree() : nextTree;
      if (!state.root) return;
      const focusSel = captureFocus();
      try {
        state.root.innerHTML = renderTree(state.tree, snapshot());
      } catch (err) {
        try {
          state.root.innerHTML = `<section class="rt" data-rt-root aria-label="Run Tree"><div class="rt-empty"><b>Run Tree failed to render</b><span>${esc(err && err.message)}</span></div></section>`;
        } catch {}
        return;
      }
      syncRovingItem();
      restoreFocus(focusSel);
      updateLive();
      layoutConnectors();
    }

    function mount(root) {
      destroy();
      state.root = root;
      state.lastLive = null;
      state.tabItem = null;
      try { root.classList.add('rt-root'); } catch {}
      try {
        state.handler = (ev) => onClick(ev);
        root.addEventListener('click', state.handler);
        state.keyHandler = (ev) => onKey(ev);
        root.addEventListener('keydown', state.keyHandler);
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
      if (state.root && state.keyHandler) {
        try { state.root.removeEventListener('keydown', state.keyHandler); } catch {}
      }
      state.handler = null;
      state.keyHandler = null;
      state.lastLive = null;
      state.root = null;
      state.tree = null;
    }

    return { mount, update, destroy, setSelected, goto: gotoKind, select: selectNode, state };
  }

  api.createController = createController;

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.RUN_TREE_VIEW = api;
})(typeof window !== 'undefined' ? window : globalThis);
