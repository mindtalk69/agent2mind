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

  // Branch footer for one card: a leaf shows its own cost, a parent shows
  // the recorded branch total (own + descendants) with a partial label when
  // any branch member has no recorded cost. Never $0 for missing data. The
  // "branch" wording belongs only on a card that has rendered children
  // (child attempts or attached reviews); a leaf never says "branch".
  function branchCostLabel(node, hasKids) {
    const branch = node && node.branchCost;
    const members = branch ? (Number(branch.attemptsTotal) || 0) : 1;
    const kids = hasKids == null ? members > 1 : !!hasKids;
    if (!branch || !kids) {
      return node && node.cost != null ? '$' + Number(node.cost).toFixed(2) : 'not recorded';
    }
    const withCost = Number(branch.attemptsWithCost) || 0;
    if (!withCost) return 'branch not recorded';
    const money = '$' + Number(branch.recordedUsd || 0).toFixed(2);
    return branch.partial ? `${money} branch partial (${withCost} of ${members})` : `${money} branch total`;
  }

  // Rendered children of one attempt card: child attempts via recorded
  // parentId plus reviews attached to this node. Retry predecessors and
  // successors render as sibling cards, never as children.
  function nodeHasKids(tree, node) {
    if (!node) return false;
    const nodes = (tree && tree.nodes) || [];
    for (const m of nodes) {
      if (!m || m.id === node.id) continue;
      if (m.parentId === node.id) return true;
      const ref = m.reviewOf;
      if (ref == null) continue;
      const target = (ref && typeof ref === 'object') ? (ref.attemptId || ref.id) : ref;
      if (target === node.id || (node.attemptId && target === node.attemptId)) return true;
    }
    return false;
  }

  function branchHasKids(node) {
    const branch = node && node.branchCost;
    return !!branch && (Number(branch.attemptsTotal) || 0) > 1;
  }

  // First-level task ids: one per branch column, used by the root fold-all control.
  function rootTaskIds(tree) {
    const laid = columnsFor(tree);
    const out = [];
    for (const col of laid.columns) {
      if (col.tasks && col.tasks.length && !out.includes(col.tasks[0])) out.push(col.tasks[0]);
    }
    return out;
  }

  // A task settles when every worker attempt in its rendered branch (own
  // attempts, child tasks) reached a settled state — done, accepted or
  // cancelled. Review tasks never settle away and never count as branch
  // members: only worker attempt cards move, the orchestration panels and
  // every reviewer stay on screen.
  var SETTLED_OK = { done: true, accepted: true, cancelled: true };

  function branchMemberIds(tree, taskId) {
    const laid = columnsFor(tree);
    const inSubtree = new Set([taskId]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const n of (tree.nodes || [])) {
        if (!n || n.reviewOf || inSubtree.has(n.taskId)) continue;
        const parent = n.parentId && laid.byId.get(n.parentId);
        if (parent && inSubtree.has(parent.taskId)) { inSubtree.add(n.taskId); grew = true; }
      }
    }
    const ids = [];
    for (const n of (tree.nodes || [])) {
      if (!n || n.reviewOf) continue;
      if (inSubtree.has(n.taskId)) ids.push(n.id);
    }
    return ids;
  }

  // Pure settle detection for the controller: tasks whose worker branch
  // turned fully settled between two recorded trees. A branch containing a
  // failed (or open, queued, needs-you) worker never settles; review tasks
  // are never branch members, so reviewers neither fold nor block a fold.
  function settleCandidates(prevTree, nextTree) {
    if (!prevTree || !nextTree) return [];
    const prevById = new Map((prevTree.nodes || []).filter(Boolean).map((n) => [n.id, n]));
    const nextById = new Map((nextTree.nodes || []).filter(Boolean).map((n) => [n.id, n]));
    const laid = columnsFor(nextTree);
    const reviewTaskIds = new Set();
    for (const [taskId, list] of laid.byTask) {
      if (list.length && list.every((n) => n.reviewOf)) reviewTaskIds.add(taskId);
    }
    const out = [];
    for (const taskId of laid.byTask.keys()) {
      if (reviewTaskIds.has(taskId)) continue;
      const members = branchMemberIds(nextTree, taskId);
      if (members.length <= (laid.byTask.get(taskId) || []).length) continue; // no descendants
      const statesNext = members.map((id) => nextById.get(id)).filter(Boolean);
      if (statesNext.length !== members.length) continue;
      if (!statesNext.every((n) => SETTLED_OK[n.status])) continue;
      const statesPrev = members.map((id) => prevById.get(id)).filter(Boolean);
      if (!statesPrev.length || statesPrev.length !== statesNext.length) continue;
      if (statesPrev.every((n) => SETTLED_OK[n.status])) continue; // already settled
      if (statesNext.some((n) => n.status === 'failed' || n.needsOperator)) continue;
      out.push(taskId);
    }
    return out;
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

    // Reviews stay visible while worker branches fold, so they are never
    // part of the fold membership: this map only records which task holds
    // each review's target node (for cost roll-ups and inspector links).
    // Every review renders at column level outside all collapsible
    // containers — including a reviewer whose target is a folded worker.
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

  // Descendant attempt count for a task's collapse toggle: every worker node
  // hidden when this task's branch collapses (child tasks only — reviewers
  // stay on screen and never count toward the `+N` toggle).
  function hiddenCountFor(tree, taskId) {
    const laid = columnsFor(tree);
    const inSubtree = new Set();
    const visit = (tid) => {
      if (inSubtree.has(tid)) return;
      inSubtree.add(tid);
      for (const n of (laid.byTask.get(tid) || [])) {
        if (n && n.reviewOf) continue;
        for (const m of (tree.nodes || [])) {
          if (m && !m.reviewOf && m.parentId === n.id && m.taskId !== tid && laid.byTask.has(m.taskId)) visit(m.taskId);
        }
      }
    };
    visit(taskId);
    inSubtree.delete(taskId);
    let count = 0;
    for (const tid of inSubtree) {
      for (const n of (laid.byTask.get(tid) || [])) {
        if (n && !n.reviewOf) count += 1;
      }
    }
    return count;
  }

  // Visible nodes in display order with depth, honouring collapsed branches.
  // Reviewers always stay visible: they render in their column's review strip
  // outside every collapsible container, even when their target folds.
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
        out.push({ node: r, depth: 1 });
        shown.add(r.id);
      }
    }
    return out;
  }

  function firstMatch(tree, kind) {
    const nodes = (tree && tree.nodes) || [];
    if (kind === 'agents') return nodes[0] || null;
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
    const muted = node.status === 'queued' || node.status === 'cancelled';
    const spawnIndex = opts && typeof opts.spawnIndex === 'number' ? opts.spawnIndex : null;
    const retryPrev = node.retryOf ? nodeById(tree, node.retryOf) : null;
    const retryChip = node.retryOf
      ? `<span class="rt-retry">retry of attempt ${retryPrev ? esc(String(retryPrev.attempt)) : esc(shortId(node.retryOf))}</span>`
      : '';
    const needsLine = node.needsOperator
      ? '<span class="rt-needs"><b>NEEDS YOU</b><span>open operator decision</span></span>'
      : '';
    const reviewTag = node.stage === 'review' ? '<span class="rt-tag">review</span>' : '';
    const initial = esc(String(node.agent || '?').charAt(0).toUpperCase());
    return `<button type="button" class="rt-card tone-${tone}` +
      `${node.status === 'failed' ? ' is-failed' : ''}${muted ? ' is-muted' : ''}${selected ? ' is-selected' : ''}` +
      `${nodeHasKids(tree, node) ? ' has-kids' : ''}${spawnIndex != null ? ' is-spawn' : ''}"` +
      ` data-rt-node="${esc(node.id)}" role="treeitem" aria-level="${level}" aria-selected="${selected ? 'true' : 'false'}" tabindex="${tabbable ? '0' : '-1'}"` +
      `${expanded == null ? '' : ` aria-expanded="${expanded ? 'true' : 'false'}"`}` +
      `${spawnIndex != null ? ` style="--i:${spawnIndex}"` : ''}` +
      ` aria-label="${esc(cardLabel(node))}" title="${esc(node.taskId)} · ${esc(node.attemptId)}">` +
      `<span class="rt-rail" aria-hidden="true"></span>` +
      `<span class="rt-row1"><span class="rt-agent"><i aria-hidden="true">${initial}</i>${esc(node.agent || 'unassigned')}</span>` +
      `<span class="rt-badge">${esc(statusGlyph(node.status))} ${esc(node.statusLabel || node.status || 'unknown')}</span></span>` +
      `<span class="rt-model">${esc(node.model || 'no model')}</span>` +
      `<span class="rt-title"><span class="rt-tool" aria-hidden="true">${node.stage === 'review' ? '◐' : '⚙'}</span>${esc(node.title || node.id)}</span>` +
      `${reviewTag}${retryChip}${needsLine}` +
      `<span class="rt-foot"><span>cost <b>${esc(branchCostLabel(node, nodeHasKids(tree, node)))}</b></span><span>${esc(formatElapsed(node.elapsedMs))}</span></span>` +
      `</button>`;
  }

  // Fold labels read like the reference: "2 v" while open, "+2 >" while
  // shut. The accessible name carries the same count ("Show 2 sub-agents").
  // The owner is the latest attempt — the agent the cards show — never the
  // first (retry-predecessor) attempt.
  function foldLabel(taskId, list, descendantCount, collapsed) {
    const latest = list && list.length ? list[list.length - 1] : null;
    const owner = (latest && (latest.agent || latest.title)) || taskId;
    const verb = collapsed ? 'Show' : 'Hide';
    const unit = descendantCount === 1 ? 'sub-agent' : 'sub-agents';
    return {
      text: collapsed ? `+${descendantCount} >` : `${descendantCount} v`,
      label: `${verb} ${descendantCount} ${unit} of ${owner}`
    };
  }

  function renderTaskGroup(tree, laid, taskId, depth, ui, orphans) {
    const list = laid.byTask.get(taskId) || [];
    const kids = [];
    for (const n of list) {
      for (const m of (tree.nodes || [])) {
        if (m && m.parentId === n.id && m.taskId !== taskId && laid.byTask.has(m.taskId) && !kids.includes(m.taskId)) kids.push(m.taskId);
      }
    }
    // Only worker children hide inside the collapsible container below, so
    // hiding and counting never disagree. Attached reviews render at the
    // column level (see renderTree) and stay visible while the branch folds —
    // including a reviewer whose target is itself a folded worker.
    const shut = kids.length;
    const collapsed = !!(ui && ui.collapsed && ui.collapsed[taskId]);
    const settling = !!(ui && ui.settling && ui.settling.includes(taskId));
    const descendantCount = shut ? hiddenCountFor(tree, taskId) : 0;
    const branchOwners = new Set();
    if (shut) {
      for (const n of list) {
        const ownsChild = (tree.nodes || []).some((m) =>
          m && !m.reviewOf && kids.includes(m.taskId) && m.parentId === n.id);
        if (ownsChild) branchOwners.add(n.id);
      }
    }
    // Spawn stagger comes from renderTree (display order); one increment per
    // new card so siblings share the sequence instead of restarting it.
    const spawnFor = (node) => {
      if (!ui || !ui.spawnIndexById || !node) return null;
      const n = ui.spawnIndexById.get(node.id);
      return typeof n === 'number' ? n : null;
    };
    const toggle = shut
      ? (() => {
        const fl = foldLabel(taskId, list, descendantCount, collapsed);
        // fl.text is built from a count plus static marks only — no record text.
        return `<button type="button" class="rt-toggle" tabindex="-1" data-rt-toggle="${esc(taskId)}" aria-expanded="${collapsed ? 'false' : 'true'}"` +
          ` aria-label="${esc(fl.label)}">${fl.text}</button>`;
      })()
      : '';
    const orphanNote = orphans.has(taskId) ? '<span class="rt-orphan">parent not recorded</span>' : '';
    let html = `<div class="rt-task" data-rt-task="${esc(taskId)}">${orphanNote}`;
    for (const n of list) html += renderCard(n, tree, ui, {
      level: depth + 1,
      tabbable: ui && ui.tabId === n.id,
      expanded: branchOwners.has(n.id) ? !collapsed : null,
      spawnIndex: spawnFor(n)
    });
    html += toggle;
    if (shut) {
      html += `<div class="rt-kids${settling ? ' is-settling' : ''}"${collapsed && !settling ? ' hidden' : ''}>`;
      for (const k of kids) html += renderTaskGroup(tree, laid, k, depth + 1, ui, orphans);
      html += '</div>';
    }
    return html + '</div>';
  }

  function renderSummary(tree, ui) {
    const s = (tree && tree.summary) || { running: 0, openDecisions: 0, failed: 0, cost: null };
    const cost = s.cost || { recordedUsd: 0, attemptsWithCost: 0, attemptsTotal: (tree.nodes || []).length, partial: true };
    const dialogOpen = ui && ui.dialog;
    const gotoTile = (kind, value, label, extra) =>
      `<button type="button" class="rt-tile" data-rt-goto="${kind}" aria-label="${esc(label)}: ${esc(value)} — show first">` +
      `<b>${esc(value)}</b><span>${esc(label)}${extra ? ` · ${esc(extra)}` : ''}</span></button>`;
    // Needs-you and Failed are read-only dialog buttons: they name the open
    // gate question or the recorded failure reason. No approve, reject,
    // retry or any other action lives here — Hermes owns dispatch.
    const dialogTile = (kind, count, label) =>
      `<button type="button" class="rt-tile" data-rt-dialog="${kind}" aria-haspopup="dialog"` +
      ` aria-expanded="${dialogOpen === kind ? 'true' : 'false'}" aria-label="${esc(label)}: ${esc(count)} — open details">` +
      `<b>${esc(count)}</b><span>${esc(label)}</span></button>`;
    const attempts = (tree.nodes || []).length;
    return `<div class="rt-summary" role="group" aria-label="Run summary">` +
      gotoTile('agents', String(attempts), 'Agents', attempts === 1 ? '1 attempt' : `${attempts} attempts`) +
      gotoTile('running', String(s.running || 0), 'Running', null) +
      dialogTile('decisions', String(s.openDecisions || 0), 'Needs you') +
      dialogTile('failed', String(s.failed || 0), 'Failed') +
      gotoTile('cost', cost.attemptsWithCost ? '$' + Number(cost.recordedUsd || 0).toFixed(2) : 'not recorded',
        'Cost', costSummaryLabel(cost)) +
      `</div>`;
  }

  // Permanent orchestration row: the orchestrator root card plus the Hermes
  // (assistant) and decision-step (JEV / MS Decision) panels. These never
  // fold, fade or leave — only worker attempt cards settle. Everything shown
  // comes from the recorded tree; unobserved panels read "Not observed".
  function orchPanelHtml(panel, name, cls) {
    const observed = !!(panel && panel.observed);
    const tone = toneClass(panel && panel.tone);
    const label = (panel && panel.stateLabel) || 'Not observed';
    const detail = (panel && panel.detail) || null;
    const initial = esc(String(name).charAt(0).toUpperCase());
    return `<article class="rt-orch ${cls} tone-${tone}" data-rt-orch="${cls}" aria-label="${esc(name)}: ${esc(label)}">` +
      `<span class="rt-rail" aria-hidden="true"></span>` +
      `<span class="rt-row1"><span class="rt-agent"><i aria-hidden="true">${initial}</i>${esc(name)}</span>` +
      `<span class="rt-badge">${observed ? esc(label) : 'Not observed'}</span></span>` +
      `<span class="rt-model">${observed ? esc((panel && panel.state) || '') : 'no record'}</span>` +
      `<span class="rt-title">${observed && detail ? esc(detail) : 'Not observed'}</span>` +
      `</article>`;
  }

  function renderOrchRow(tree, ui) {
    const o = (tree && tree.objective) || null;
    const orch = (tree && tree.orchestrator) || null;
    const panels = (tree && tree.orchestration) || {};
    const agent = (orch && orch.agent) || 'Orchestrator';
    const model = (orch && orch.model) || 'not recorded';
    const title = (o && o.title) || (o && o.id) || 'Recorded objective';
    const total = tree && tree.summary && tree.summary.cost
      ? costSummaryLabel(tree.summary.cost) : 'not recorded';
    const kids = rootTaskIds(tree);
    const collapsedMap = (ui && ui.collapsed) || {};
    const allShut = kids.length > 0 && kids.every((id) => collapsedMap[id]);
    const rootState = (o && o.state) || 'Orchestrating';
    const initial = esc(String(agent).charAt(0).toUpperCase());
    const decision = panels.decision || null;
    // One label for the role — the recorded source (JEV / MS Decision /
    // Decision) moves into the detail line, never the panel name.
    const decisionName = 'Decision step';
    const decisionSource = !decision || !decision.observed ? null
      : decision.kind === 'ms-decision' ? 'MS Decision'
      : decision.kind === 'decision' ? 'Decision' : 'JEV';
    const decisionPanel = {
      ...(decision || {}),
      detail: !decision || !decision.observed ? null
        : decision.detail ? `${decisionSource} · ${decision.detail}` : decisionSource
    };
    return `<div class="rt-orch-row" data-rt-orch-row aria-label="Orchestration">` +
      `<article class="rt-orch rt-orch-root tone-violet" data-rt-orch="orchestrator" aria-label="Orchestrator ${esc(agent)}">` +
      `<span class="rt-rail" aria-hidden="true"></span>` +
      `<span class="rt-row1"><span class="rt-agent"><i aria-hidden="true">${initial}</i>${esc(agent)}</span>` +
      `<span class="rt-badge">${esc('◈')} ${esc(rootState)}</span></span>` +
      `<span class="rt-model">${esc(model)}</span>` +
      `<span class="rt-title"><span class="rt-tool" aria-hidden="true">◈</span>${esc(title)}</span>` +
      `<span class="rt-foot"><span>cost <b>${esc(total)}</b></span>` +
      (kids.length
        ? `<button type="button" class="rt-toggle rt-root-toggle" data-rt-toggle-all="1"` +
          ` aria-label="${allShut ? `Show all ${kids.length} branches` : `Fold all ${kids.length} branches`}">` +
          `${allShut ? `+${kids.length} >` : `${kids.length} v`}</button>`
        : '<span>no branches</span>') + `</span>` +
      `</article>` +
      orchPanelHtml(panels.hermes, 'Hermes', 'rt-orch-hermes') +
      orchPanelHtml(decisionPanel, decisionName, 'rt-orch-decision') +
      `</div>`;
  }

  // Read-only detail dialog for the header tiles: the recorded gate question
  // for needs-you, the recorded failure reason for failed, each with a link
  // that selects the card in the inspector. No actions.
  function dialogNodes(tree, kind) {
    const nodes = (tree && tree.nodes) || [];
    if (kind === 'decisions') return nodes.filter((n) => n && n.needsOperator);
    if (kind === 'failed') return nodes.filter((n) => n && n.status === 'failed');
    return [];
  }

  function renderDialog(tree, kind) {
    if (kind !== 'decisions' && kind !== 'failed') return '';
    const items = dialogNodes(tree, kind);
    const title = kind === 'decisions' ? `Needs you (${items.length})` : `Failed (${items.length})`;
    const rows = items.map((n) => {
      const text = kind === 'decisions'
        ? (n.gateQuestion || 'Question not recorded')
        : (n.failReason || 'Reason not recorded');
      return `<div class="rt-dlg-item" data-rt-dlg-item="${esc(n.id)}">` +
        `<div class="rt-dlg-text"><b>${esc(n.agent || 'unassigned')}${n.model ? ` · ${esc(n.model)}` : ''}</b>` +
        `<span>${esc(n.title || n.id)}</span><p>${esc(text)}</p></div>` +
        `<button type="button" class="rt-dlg-inspect" data-rt-inspect="${esc(n.id)}">Show in inspector</button>` +
        `</div>`;
    }).join('') || '<p class="rt-dlg-empty">Nothing recorded.</p>';
    return `<div class="rt-dialog" data-rt-dialog-open="${kind}" role="dialog" aria-modal="true" aria-label="${esc(title)}">` +
      `<div class="rt-dlg-head"><b>${esc(title)}</b>` +
      `<button type="button" class="rt-dlg-close" data-rt-dialog-close="1">Close</button></div>` +
      `<div class="rt-dlg-body">${rows}</div>` +
      `<p class="rt-dlg-note">Read-only: task assignment and record edits belong to Hermes.</p>` +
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

  function renderEdges(tree, ui) {
    const edges = (tree && tree.edges) || [];
    const byId = new Map(((tree && tree.nodes) || []).filter(Boolean).map((n) => [n.id, n]));
    const settling = (ui && ui.settling) || [];
    // A settling edge belongs to a branch whose worker cards are fading out:
    // the parent side of every edge that lands inside a settling branch.
    // Review edges never fade — reviewers stay on screen.
    const settlingTargets = new Set();
    if (settling.length) {
      const laid = columnsFor(tree);
      const byTask = laid.byTask;
      for (const taskId of settling) {
        const members = new Set(branchMemberIds(tree, taskId));
        const roots = new Set((byTask.get(taskId) || []).map((n) => n.id));
        for (const id of members) {
          if (!roots.has(id)) settlingTargets.add(id);
        }
      }
    }
    const paths = edges.map((e) => {
      const a = byId.get(e.from);
      const b = byId.get(e.to);
      const muted = (a && (a.status === 'queued' || a.status === 'cancelled'))
        || (b && (b.status === 'queued' || b.status === 'cancelled'));
      const fading = settlingTargets.has(e.to);
      return `<path data-rt-edge data-from="${esc(e.from)}" data-to="${esc(e.to)}" data-kind="${esc(e.kind)}" ` +
        `class="rt-edge edge-${esc(e.kind)}${muted ? ' is-muted' : ''}${fading ? ' is-fading' : ''}" d="M0 0 L0 1">` +
        `<title>${esc(e.from)} → ${esc(e.to)} (${esc(e.kind)})</title></path>`;
    }).join('');
    return `<svg class="rt-edges${settling.length ? ' is-settling' : ''}" aria-hidden="true" focusable="false">${paths}</svg>`;
  }

  // Full tree HTML. `ui` is { selectedId, collapsed } — owned by the caller,
  // re-applied on every refresh so live updates never lose it. The single
  // roving tab stop (`ui.tabId`, defaulting to the selection or the first
  // visible card) is resolved here; arrow keys move it in the controller.
  function renderTree(tree, ui) {
    // No recorded objective: an empty root stays mounted so live updates can
    // fill it later. Warnings stay in the model output; the view prints none
    // here. With an objective and zero attempts the objective card and the
    // summary strip still render — only the branch columns stay empty.
    if (!tree || !tree.objective) {
      return `<section class="rt" data-rt-root aria-label="Run Tree"></section>`;
    }
    const laid = columnsFor(tree);
    const orphans = orphanTaskIds(tree);
    const collapsedMap = (ui && ui.collapsed) || {};
    const order = visibleNodes(tree, collapsedMap).map((e) => e.node && e.node.id).filter(Boolean);
    const selectedId = ui && ui.selectedId;
    const tabId = (selectedId && order.includes(selectedId)) ? selectedId : (order[0] || null);
    // Spawn stagger: new cards (ids absent from the previous tree) fade in one
    // by one in display order. renderTree stays pure: the caller passes the
    // previous id set, or nothing on first paint (no animation).
    let spawnIndexById = null;
    if (ui && ui.spawnIds && typeof ui.spawnIds.has === 'function') {
      spawnIndexById = new Map();
      let n = 0;
      for (const id of order) {
        if (ui.spawnIds.has(id)) { n += 1; spawnIndexById.set(id, n); }
      }
      if (!n) spawnIndexById = null;
    }
    const view = { selectedId, collapsed: collapsedMap, tabId, dialog: ui && ui.dialog, settling: ui && ui.settling, spawnIndexById };
    const spawnFor = (node) => {
      if (!spawnIndexById || !node) return null;
      const n = spawnIndexById.get(node.id);
      return typeof n === 'number' ? n : null;
    };
    const cols = laid.columns.map((col) => {
      // col.tasks starts at the subtree root; children nest via recursion.
      // Every review renders here at column level, outside all collapsible
      // containers, so reviewers stay visible, selectable and in the roving
      // tab order while worker branches fold — including a reviewer whose
      // target is itself a folded worker. The label keeps the recorded link.
      let inner = col.tasks.length ? renderTaskGroup(tree, laid, col.tasks[0], 0, view, orphans) : '';
      for (const r of (col.reviews || [])) {
        inner += `<div class="rt-reviews" data-rt-reviews><span class="rt-reviews-label">reviews ${esc(shortId(r.reviewOf))}</span>` +
          renderCard(r, tree, view, { level: 1, tabbable: view.tabId === r.id, spawnIndex: spawnFor(r) }) + '</div>';
      }
      const title = col.key === '__reviews__' ? 'Reviews' : ((laid.byTask.get(col.key) || [])[0] || {}).title || col.key;
      return `<div class="rt-col" role="group" data-rt-col="${esc(col.key)}" aria-label="Branch: ${esc(title)}${col.kind === 'orphan' ? ' (parent not recorded)' : ''}">${inner}</div>`;
    }).join('');
    const dialogKind = ui && (ui.dialog === 'decisions' || ui.dialog === 'failed') ? ui.dialog : null;
    return `<section class="rt" data-rt-root aria-label="Run Tree">` +
      `${renderSummary(tree, view)}${renderObjective(tree)}${renderOrchRow(tree, view)}` +
      `<div class="rt-cols" role="tree" aria-label="Run attempts">${cols}</div>` +
      `${renderEdges(tree, view)}` +
      `${dialogKind ? renderDialog(tree, dialogKind) : ''}` +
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
    branchCostLabel, nodeHasKids, branchHasKids, rootTaskIds, branchMemberIds, settleCandidates,
    foldLabel, dialogNodes, renderDialog, renderOrchRow, orchPanelHtml,
    nodeById, nodesForTask, orphanTaskIds, columnsFor, hiddenCountFor,
    visibleNodes, firstMatch, renderTree, renderSummary, renderObjective,
    renderEdges, attemptInspector, cardLabel, createController,
    routeConnector, sampleEdgePath
  };

  /* ---------- DOM controller ------------------------------------------------ */

  function reducedMotion() {
    try {
      return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch { return false; }
  }

  function createController(opts) {
    opts = opts || {};
    const getTree = opts.getTree || (() => null);
    const onSelect = opts.onSelect || (() => {});
    const getSelected = opts.getSelected || (() => null);
    const getCollapsed = opts.getCollapsed || (() => ({}));
    const onToggle = opts.onToggle || (() => {});
    const settleMs = typeof opts.settleMs === 'number' && opts.settleMs >= 0 ? opts.settleMs : 450;

    const state = {
      root: null, tree: null, handler: null, keyHandler: null, tabItem: null,
      dialog: null, settling: [], settleTimer: null, pinOpen: new Set(), lastDialog: null
    };

    function clearSettleTimer() {
      if (state.settleTimer != null) {
        try { clearTimeout(state.settleTimer); } catch {}
        state.settleTimer = null;
      }
    }

    function snapshot() {
      // Spawn tracks cards the new tree added since the previous paint: they
      // fade in one by one. First paint has no previous tree — no animation.
      const prevIds = state.prevTree && state.prevTree.nodes
        ? new Set(state.prevTree.nodes.filter(Boolean).map((n) => n.id))
        : null;
      const nextIds = state.tree && state.tree.nodes
        ? state.tree.nodes.filter(Boolean).map((n) => n.id)
        : null;
      let spawnIds = null;
      if (prevIds && nextIds) {
        const fresh = nextIds.filter((id) => !prevIds.has(id));
        if (fresh.length) spawnIds = new Set(fresh);
      }
      return {
        selectedId: getSelected(),
        collapsed: getCollapsed() || {},
        dialog: state.dialog,
        settling: state.settling.slice(),
        spawnIds
      };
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
      if (data.rtToggleAll != null) return { type: 'toggle-all', id: '__all__' };
      if (data.rtDialog != null) return { type: 'dialog', id: data.rtDialog };
      return null;
    }

    // Roving tab stop inside the tree: cards and branch toggles only. The
    // header dialog tiles and the root fold-all control stay ordinary
    // tabbable buttons outside the roving order, so Tab reaches them in
    // DOM order before the single tree stop.
    var FOCUS_SEL = '[data-rt-node],[data-rt-toggle]';

    function navigationItems() {
      if (!state.root || typeof state.root.querySelectorAll !== 'function') return [];
      try {
        return [...state.root.querySelectorAll(FOCUS_SEL)].filter((el) => {
          try { return !(el.closest && el.closest('[hidden]')); } catch { return true; }
        });
      } catch { return []; }
    }

    function focusCloseButton() {
      try {
        const btn = state.root && state.root.querySelector
          ? state.root.querySelector('[data-rt-dialog-close]')
          : null;
        if (btn && btn.focus) btn.focus();
      } catch {}
    }

    function openDialog(kind, opener) {
      if (kind !== 'decisions' && kind !== 'failed') return;
      state.dialog = kind;
      // The invoking tile stays an ordinary tab stop outside the roving
      // order: never move the tree's single tabindex="0" onto it.
      const openerItem = itemIdentity(opener);
      if (openerItem && (openerItem.type === 'node' || openerItem.type === 'toggle')) {
        state.tabItem = openerItem;
      }
      paint();
      syncRovingItem();
      focusCloseButton();
    }

    function closeDialog(refocusTile) {
      const kind = state.dialog;
      state.dialog = null;
      state.lastDialog = kind;
      paint();
      syncRovingItem();
      if (refocusTile && kind) {
        try {
          const tile = state.root && state.root.querySelector
            ? state.root.querySelector(`[data-rt-dialog="${kind}"]`)
            : null;
          if (tile && tile.focus) tile.focus({ preventScroll: true });
        } catch {}
      }
    }

    function toggleAll() {
      const roots = state.tree ? rootTaskIds(state.tree) : [];
      if (!roots.length) return;
      const collapsed = getCollapsed() || {};
      const allShut = roots.every((id) => collapsed[id]);
      for (const id of roots) {
        const isShut = !!collapsed[id];
        if (allShut && isShut) {
          // Expanding by hand pins the branch open against auto-settle.
          state.pinOpen.add(id);
          onToggle(id);
        } else if (!allShut && !isShut) {
          state.pinOpen.delete(id);
          onToggle(id);
        }
      }
    }

    function syncRovingItem() {
      if (!state.root || typeof state.root.querySelectorAll !== 'function') return;
      let all = [];
      try { all = [...state.root.querySelectorAll(FOCUS_SEL)].filter(Boolean); } catch { return; }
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
      const closer = target.closest('[data-rt-dialog-close]');
      if (closer) { stop(); closeDialog(true); return; }
      const inspect = target.closest('[data-rt-inspect]');
      if (inspect && inspect.dataset) {
        const node = nodeById(state.tree, inspect.dataset.rtInspect);
        if (node) { stop(); closeDialog(false); selectNode(node, null); }
        return;
      }
      const dlg = target.closest('[data-rt-dialog]');
      if (dlg && dlg.dataset) { stop(); openDialog(dlg.dataset.rtDialog, dlg); return; }
      const all = target.closest('[data-rt-toggle-all]');
      if (all) {
        stop();
        // Fold-all stays an ordinary tab stop: the roving stop does not move.
        toggleAll();
        return;
      }
      const toggle = target.closest('[data-rt-toggle]');
      if (toggle && toggle.dataset) {
        stop();
        state.tabItem = itemIdentity(toggle);
        syncRovingItem();
        // Opening by hand pins the branch open so a later settle pass will
        // not fold away what the operator chose to read.
        if (getCollapsed() && getCollapsed()[toggle.dataset.rtToggle]) {
          state.pinOpen.add(toggle.dataset.rtToggle);
        } else {
          state.pinOpen.delete(toggle.dataset.rtToggle);
        }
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
      // Esc closes the read-only dialog and returns focus to its tile.
      if (ev.key === 'Escape' && state.dialog) {
        try {
          if (t.closest('[data-rt-dialog-open]')) {
            try { if (ev.preventDefault) ev.preventDefault(); } catch {}
            try { if (ev.stopPropagation) ev.stopPropagation(); } catch {}
            closeDialog(true);
            return;
          }
        } catch {}
      }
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
      const narrow = localWidth < 560;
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

    // A repaint replaces the focused button, so remember the stable card,
    // toggle, tile or dialog control id before replacing the markup and
    // focus its newcomer after.
    function captureFocus() {
      try {
        const ae = (typeof document !== 'undefined') ? document.activeElement : null;
        if (!ae || !ae.dataset) return null;
        const has = ae.dataset.rtNode || ae.dataset.rtToggle || ae.dataset.rtToggleAll
          || ae.dataset.rtGoto || ae.dataset.rtDialog || ae.dataset.rtDialogClose != null
          || ae.dataset.rtInspect || ae.dataset.rtDlgInspect;
        if (!has) return null;
        try { if (state.root && state.root.contains && !state.root.contains(ae)) return null; } catch {}
        if (ae.dataset.rtNode) return { attr: 'data-rt-node', id: ae.dataset.rtNode };
        if (ae.dataset.rtToggle) return { attr: 'data-rt-toggle', id: ae.dataset.rtToggle };
        if (ae.dataset.rtToggleAll != null) return { attr: 'data-rt-toggle-all', id: '' };
        if (ae.dataset.rtDialog) return { attr: 'data-rt-dialog', id: ae.dataset.rtDialog };
        if (ae.dataset.rtDialogClose != null) return { attr: 'data-rt-dialog-close', id: '__close__' };
        if (ae.dataset.rtInspect) return { attr: 'data-rt-inspect', id: ae.dataset.rtInspect };
        return { attr: 'data-rt-goto', id: ae.dataset.rtGoto };
      } catch { return null; }
    }

    function restoreFocus(identity) {
      if (!identity) return;
      try {
        if (!state.root || !state.root.querySelectorAll) return;
        const el = [...state.root.querySelectorAll('[data-rt-node],[data-rt-toggle],[data-rt-toggle-all],[data-rt-goto],[data-rt-dialog],[data-rt-dialog-close],[data-rt-inspect]')]
          .find((candidate) => {
            if (identity.attr === 'data-rt-toggle-all') return candidate.hasAttribute && candidate.hasAttribute(identity.attr);
            if (identity.attr === 'data-rt-dialog-close') return candidate.hasAttribute && candidate.hasAttribute(identity.attr);
            return candidate.getAttribute(identity.attr) === identity.id;
          });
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

    // Render the current tree into the mount: focus capture, markup paint,
    // roving tab stop, focus restore, live region, connectors.
    function paint() {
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

    // Settle animation, from the operator's recording: when a worker with
    // sub-agents turns Done and all its descendants are Done, its branch
    // folds on its own — cards fade out over ~450 ms ease-out while the
    // connector retracts, then they leave layout. Reduced motion takes the
    // same end state with no animation. A branch containing a Failed attempt
    // stays open, and so does anything the operator pinned open by hand.
    function update(nextTree) {
      const incoming = nextTree === undefined ? getTree() : nextTree;
      if (!state.root) {
        // Pre-mount data: hold it without advancing the settle diff, so the
        // first painted transition still compares against this tree.
        state.tree = incoming;
        return;
      }
      const prevTree = state.tree;
      state.prevTree = prevTree || null;
      state.tree = incoming;
      // A live tick may land mid-fade: keep branches already settling so the
      // intermediate update does not cancel their fold. Membership is
      // re-checked against the new tree below; only still-settled open
      // branches survive.
      const inFlight = (state.settling || []).slice();
      clearSettleTimer();
      // A pin lapses when new open work arrives in that branch: a later
      // settle pass may fold it again once it finishes.
      const collapsed = getCollapsed() || {};
      if (state.tree) {
        for (const id of [...state.pinOpen]) {
          const members = branchMemberIds(state.tree, id);
          const nodes = members
            .map((mid) => (state.tree.nodes || []).find((n) => n && n.id === mid))
            .filter(Boolean);
          if (!nodes.length || !nodes.every((n) => SETTLED_OK[n.status])) state.pinOpen.delete(id);
        }
      }
      if (prevTree && state.tree) {
        const open = (id) => !collapsed[id] && !state.pinOpen.has(id);
        // Branches already fading stay fading while their new tree is still
        // fully settled: the intermediate tick carries no new transition, so
        // the prev/next diff alone would name nothing and the branch would
        // snap back open.
        const stillSettled = inFlight.filter((id) => {
          if (!open(id)) return false;
          const members = branchMemberIds(state.tree, id);
          if (!members.length) return false;
          const byId = new Map((state.tree.nodes || []).filter(Boolean).map((n) => [n.id, n]));
          const nodes = members.map((mid) => byId.get(mid)).filter(Boolean);
          return nodes.length === members.length
            && nodes.every((n) => SETTLED_OK[n.status])
            && !nodes.some((n) => n.status === 'failed' || n.needsOperator);
        });
        const fresh = settleCandidates(prevTree, state.tree).filter(open);
        const pending = [...new Set([...stillSettled, ...fresh])];
        if (pending.length && state.root) {
          if (reducedMotion()) {
            for (const id of pending) {
              try { onToggle(id); } catch {}
            }
            paint();
            return;
          }
          state.settling = pending;
          paint();
          state.settleTimer = setTimeout(() => {
            state.settleTimer = null;
            state.settling = [];
            for (const id of pending) {
              try { onToggle(id); } catch {}
            }
            paint();
          }, settleMs);
          return;
        }
      }
      state.settling = [];
      paint();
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

    // Re-point a live controller at a fresh mount element after the host
    // repaint replaced it (the Architecture view rebuilds #arch-world on
    // every render). The previous tree, pins, dialog and settling state
    // survive, so the next update still diffs against the last painted
    // tree and the settle fold can fire. Unlike mount, this never paints:
    // the caller updates right after.
    function remount(root) {
      if (state.root && state.handler) {
        try { state.root.removeEventListener('click', state.handler); } catch {}
      }
      if (state.root && state.keyHandler) {
        try { state.root.removeEventListener('keydown', state.keyHandler); } catch {}
      }
      state.root = root || null;
      state.handler = null;
      state.keyHandler = null;
      state.lastLive = null;
      if (state.root) {
        try { state.root.classList.add('rt-root'); } catch {}
        try {
          state.handler = (ev) => onClick(ev);
          state.root.addEventListener('click', state.handler);
          state.keyHandler = (ev) => onKey(ev);
          state.root.addEventListener('keydown', state.keyHandler);
        } catch {}
      }
    }

    function setSelected() {
      paintSelection();
    }

    function destroy() {
      clearSettleTimer();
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
      state.prevTree = null;
      state.dialog = null;
      state.settling = [];
      state.pinOpen = new Set();
    }

    return { mount, remount, update, destroy, setSelected, goto: gotoKind, select: selectNode, toggleAll, state };
  }

  api.createController = createController;

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.RUN_TREE_VIEW = api;
})(typeof window !== 'undefined' ? window : globalThis);
