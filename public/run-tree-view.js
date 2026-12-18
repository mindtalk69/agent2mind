/* Run Tree renders one recorded objective as an org chart. The caller owns
 * selection and manual collapse, and the controller owns motion and fit. */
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

  // Manual collapse follows recorded worker task membership. Reviews stay
  // reachable even when the worker they review is folded.
  function branchesFor(tree) {
    const nodes = (tree?.nodes || []).filter(Boolean);
    const byId = new Map(nodes.map((node) => [node.id, node]));
    const tasks = new Map();
    for (const node of nodes) {
      if (node.reviewOf) continue;
      if (!tasks.has(node.taskId)) tasks.set(node.taskId, { nodes: [], children: [] });
      tasks.get(node.taskId).nodes.push(node);
    }
    const roots = [];
    for (const [id, task] of tasks) {
      task.nodes.sort((a, b) => (a.attempt - b.attempt) || String(a.id).localeCompare(String(b.id)));
      const parent = byId.get(task.nodes[0].parentId)?.taskId;
      if (parent !== id && tasks.has(parent)) {
        task.parent = parent;
        tasks.get(parent).children.push(id);
      } else if (task.nodes.some((node) => node.status !== 'cancelled')) {
        roots.push(id);
      }
    }
    return { byId, tasks, roots };
  }

  function hiddenCountFor(tree, taskId, branches = branchesFor(tree)) {
    const seen = new Set([taskId]);
    const pending = [...(branches.tasks.get(taskId)?.children || [])];
    let count = 0;
    while (pending.length) {
      const id = pending.pop();
      if (seen.has(id)) continue;
      seen.add(id);
      const task = branches.tasks.get(id);
      count += task.nodes.filter((node) => node.status !== 'cancelled').length;
      pending.push(...task.children);
    }
    return count;
  }

  function chartFor(tree, ui) {
    if (!tree?.objective) return null;
    const branches = branchesFor(tree);
    const folded = (node) => {
      if (node.reviewOf) return false;
      const seen = new Set([node.taskId]);
      let parent = branches.tasks.get(node.taskId)?.parent;
      while (parent && !seen.has(parent)) {
        if (Object.hasOwn(ui.collapsed || {}, parent) && ui.collapsed[parent]) return true;
        seen.add(parent);
        parent = branches.tasks.get(parent)?.parent;
      }
      return false;
    };
    const nodes = [...branches.byId.values()].filter((node) => !folded(node));
    const layout = root.RUN_TREE_LAYOUT?.orgLayout({ ...tree, nodes }, { viewWidth: ui.viewWidth });
    const visible = layout
      ? Object.keys(layout.boxes).map((id) => branches.byId.get(id))
      : nodes.filter((node) => node.status !== 'cancelled');
    return { branches, layout, visible, orphans: orphanTaskIds(tree) };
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

  function agentMark(agent, model, agentIcon) {
    // The caller supplies trusted logo markup. Record fields are plain text.
    const icon = agent && agentIcon?.(agent, model);
    const initial = Array.from(agent || '?')[0].toUpperCase();
    return `<span class="rt-org-logo" aria-hidden="true">${icon || esc(initial)}</span>`;
  }

  function boxStyle(box) {
    return box ? `left:${box.x}px;top:${box.y}px;width:${box.w}px;height:${box.h}px` : '';
  }

  function renderPanel(node, box, ui = {}) {
    const selected = ui.selectedId === node.id;
    const compact = !!box?.compact;
    const settled = node.status === 'done' || node.status === 'accepted';
    const tone = node.needsOperator ? 'amber' : toneClass(node.tone);
    const agent = node.agent || 'unassigned';
    const logo = agentMark(node.agent, node.model, ui.agentIcon);
    const dot = '<span class="rt-org-dot"></span>';
    const status = node.needsOperator ? 'Needs you' : node.statusLabel || node.status || 'unknown';
    const heading = (showStatus) => `<span class="rt-org-heading">${logo}<strong>${esc(agent)}</strong>` +
      `<span class="rt-org-status">${dot}${showStatus ? esc(status) : ''}</span></span>`;
    const detail = heading(true) +
      `<span class="rt-org-model">${esc(node.model || 'no model')}</span>` +
      `<span class="rt-org-title">${esc(node.title || node.id)}</span>` +
      `<span class="rt-org-meta"><span class="rt-org-cost">cost <b>${esc(branchCostLabel(node, ui.hasKids))}</b></span>` +
      `<span>${esc(formatElapsed(node.elapsedMs))}</span><b>#${esc(node.attempt)}</b></span>`;
    const title = [node.title || node.id, node.taskId, node.attemptId, ui.note].filter(Boolean).join(' · ');
    const style = boxStyle(box) + (compact ? `;--rt-pop-left:${ui.popLeft || 0}px` : '');
    const body = compact
      ? heading(false) + `<span class="rt-org-popover" aria-hidden="true">${detail}</span>`
      : detail;
    const control = ui.leaving ? `<span class="rt-org-button">${body}</span>`
      : `<button type="button" class="rt-org-button${selected ? ' is-selected' : ''}"` +
        ` data-rt-node="${esc(node.id)}" role="treeitem" aria-level="${box?.depth || 1}" aria-selected="${selected}"` +
        ` tabindex="${ui.tabbable ? '0' : '-1'}"${ui.expanded == null ? '' : ` aria-expanded="${ui.expanded}"`}` +
        ` aria-label="${esc(cardLabel(node))}" title="${esc(title)}">${body}</button>`;
    return `<div class="rt-org-panel tone-${tone}${compact ? ' is-compact' : ''}${settled ? ' is-settled' : ''}` +
      `${node.status === 'failed' ? ' is-failed' : ''}${node.needsOperator ? ' needs-you' : ''}"` +
      ` data-rt-panel="${esc(node.id)}" data-rt-task="${esc(node.taskId)}" style="${style}"` +
      `${ui.leaving ? ' inert aria-hidden="true"' : ''}>${control}${ui.toggle || ''}` +
      `${ui.effect ? `<span class="rt-org-fx" data-rt-fx="${esc(node.id)}" aria-hidden="true"></span>` : ''}</div>`;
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

  // Hermes and the decision step keep their recorded states above the chart.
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

  function renderOrchestrator(tree, ui, box, kids) {
    const { objective, orchestrator } = tree;
    const agent = orchestrator?.agent || 'Orchestrator';
    const model = orchestrator?.model || 'not recorded';
    const title = objective.title || objective.id || 'Recorded objective';
    const total = tree.summary?.cost ? costSummaryLabel(tree.summary.cost) : 'not recorded';
    const allShut = kids.length > 0 && kids.every((id) => ui.collapsed?.[id]);
    const toggle = kids.length
      ? `<button type="button" class="rt-toggle rt-root-toggle" data-rt-toggle-all="1"` +
        ` aria-label="${allShut ? `Show all ${kids.length} branches` : `Fold all ${kids.length} branches`}">` +
        `${allShut ? `+${kids.length} >` : `${kids.length} v`}</button>`
      : '';
    return `<article class="rt-org-panel rt-org-root tone-violet" data-rt-panel="orchestrator" data-rt-orch="orchestrator"` +
      ` style="${boxStyle(box)}" aria-label="Orchestrator ${esc(agent)}">` +
      `<div class="rt-org-button"><span class="rt-org-heading">${agentMark(orchestrator?.agent, orchestrator?.model, ui.agentIcon)}` +
      `<strong>${esc(agent)}</strong><span class="rt-org-status"><span class="rt-org-dot"></span>${esc(objective.state || 'Orchestrating')}</span></span>` +
      `<span class="rt-org-model">${esc(model)}</span><span class="rt-org-title">${esc(title)}</span>` +
      `<span class="rt-org-meta"><span class="rt-org-cost">cost <b>${esc(total)}</b></span></span></div>${toggle}</article>`;
  }

  function renderOrchRow(tree) {
    const panels = tree?.orchestration || {};
    const decision = panels.decision;
    const source = decision?.kind === 'ms-decision' ? 'MS Decision'
      : decision?.kind === 'decision' ? 'Decision' : 'JEV';
    const decisionPanel = {
      ...decision,
      detail: decision?.observed ? [source, decision.detail].filter(Boolean).join(' · ') : null
    };
    return `<div class="rt-orch-row" data-rt-orch-row aria-label="Orchestration">` +
      orchPanelHtml(panels.hermes, 'Hermes', 'rt-orch-hermes') +
      orchPanelHtml(decisionPanel, 'Decision step', 'rt-orch-decision') + '</div>';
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

  function linkPath(from, to) {
    const x1 = from.x + from.w / 2;
    const x2 = to.x + to.w / 2;
    const y1 = from.y + from.h;
    const y2 = to.y;
    if (x1 === x2) return `M${x1} ${y1} V${y2}`;
    const mid = (y1 + y2) / 2;
    const dx = Math.sign(x2 - x1);
    const dy = Math.sign(y2 - y1);
    const r = Math.min(8, Math.abs(mid - y1), Math.abs(x2 - x1) / 2);
    return `M${x1} ${y1} V${mid - dy * r} Q${x1} ${mid} ${x1 + dx * r} ${mid}` +
      ` H${x2 - dx * r} Q${x2} ${mid} ${x2} ${mid + dy * r} V${y2}`;
  }

  function geometry(layout) {
    return { ...layout.boxes, orchestrator: layout.root };
  }

  function renderEdges(layout, motion) {
    const boxes = geometry(layout);
    const defs = [];
    const packets = [];
    const links = [...layout.links, ...(motion?.leavingLinks || [])];
    const maskWidth = Math.max(layout.width, motion?.beforeWidth || 0) + 16;
    const maskHeight = Math.max(layout.height, motion?.beforeHeight || 0) + 16;
    const paths = links.map(({ id, from, to, kind }, index) => {
      const type = motion?.types.get(id);
      const leaving = type === 'link-leave';
      const positions = leaving ? motion.before : boxes;
      const d = linkPath(positions[from], positions[to]);
      const dashed = kind === 'retry' || kind === 'review';
      let mask = '';
      if (type === 'link-enter' || leaving) {
        const maskId = `${motion.prefix}-${index}`;
        mask = ` mask="url(#${maskId})"`;
        // A solid mask reveals either a solid or a dashed stroke by length.
        defs.push(`<mask id="${maskId}" maskUnits="userSpaceOnUse" x="${(layout.width - maskWidth) / 2}" y="-8" width="${maskWidth}" height="${maskHeight}">` +
          `<path data-rt-mask="${esc(id)}" d="${d}" pathLength="1" stroke-dasharray="1 1" stroke-dashoffset="${leaving ? 0 : 1}"/></mask>`);
      }
      if (motion && !leaving && root.RUN_TREE_LAYOUT.isActive(boxes[to].status)) {
        packets.push(`<circle data-rt-packet="${esc(id)}" class="rt-org-packet" r="3" visibility="hidden"/>`);
      }
      return `<path data-rt-edge data-rt-link="${esc(id)}" data-from="${esc(from)}" data-to="${esc(to)}" data-kind="${esc(kind)}"` +
        ` class="rt-org-link${dashed ? ' is-dashed' : ''}${kind === 'review' ? ' is-review' : ''}" d="${d}"${mask}/>`;
    });
    return `<svg class="rt-org-edges" aria-hidden="true" focusable="false">` +
      `<defs>${defs.join('')}</defs>${paths.join('')}${packets.join('')}</svg>`;
  }

  function renderTree(tree, ui = {}, chart = chartFor(tree, ui), motion = null) {
    const start = '<section class="rt" data-rt-root aria-label="Run Tree">';
    if (!chart) return start + '</section>';
    const { branches, layout, visible, orphans } = chart;
    const tabId = visible.some((node) => node.id === ui.selectedId) ? ui.selectedId : visible[0]?.id;
    const owners = new Map();
    for (const [id, task] of branches.tasks) {
      const count = hiddenCountFor(tree, id, branches);
      if (!count) continue;
      const owner = task.nodes.findLast((node) => node.status !== 'cancelled' &&
        task.children.some((child) => branches.tasks.get(child).nodes.some((n) => n.parentId === node.id))) ||
        task.nodes.findLast((node) => node.status !== 'cancelled');
      if (owner) owners.set(owner.id, { count, nodes: task.nodes });
    }
    const panels = visible.map((node) => {
      const box = layout?.boxes[node.id];
      const branch = owners.get(node.id);
      const collapsed = !!ui.collapsed?.[node.taskId];
      const fold = branch && foldLabel(node.taskId, branch.nodes, branch.count, collapsed);
      const toggle = fold ? `<button type="button" class="rt-toggle rt-org-toggle" tabindex="-1"` +
        ` data-rt-toggle="${esc(node.taskId)}" aria-expanded="${!collapsed}" aria-label="${esc(fold.label)}">${fold.text}</button>` : '';
      const retry = node.retryOf && branches.byId.get(node.retryOf);
      const note = node.reviewOf ? `reviews ${shortId(node.reviewOf)}`
        : retry ? `retry of attempt ${retry.attempt}` : orphans.has(node.taskId) ? 'parent not recorded' : '';
      const popLeft = box?.compact
        ? Math.min(Math.max(0, box.x + (box.w - root.RUN_TREE_LAYOUT.PANEL.w) / 2), layout.width - root.RUN_TREE_LAYOUT.PANEL.w) - box.x
        : 0;
      return renderPanel(node, box, {
        ...ui, hasKids: nodeHasKids(tree, node), tabbable: node.id === tabId,
        expanded: branch ? !collapsed : null, toggle, note, popLeft,
        effect: motion?.effects.has(node.id)
      });
    }).join('');
    const exits = (motion?.leaving || []).map(({ id }) =>
      renderPanel(motion.previous.branches.byId.get(id), motion.before[id], { ...ui, leaving: true })
    ).join('');
    const orch = renderOrchestrator(tree, ui, layout?.root, branches.roots);
    const attempts = `<div class="rt-org-attempts" role="tree" aria-label="Run attempts">${panels}</div>`;
    const popSpace = layout && Object.values(layout.boxes).some(box => box.compact && box.y + box.h === layout.height)
      ? root.RUN_TREE_LAYOUT.PANEL.h * layout.scale : 0;
    const exitHeight = motion?.leaving.length ? motion.beforeHeight * layout.scale : 0;
    const content = layout
      ? `<div class="rt-org-viewport" style="--rt-height:${layout.height * layout.scale}px;--rt-exit-height:${exitHeight}px;--rt-pop-space:${popSpace}px">` +
        `<div class="rt-org-chart" style="--rt-width:${layout.width}px;--rt-unscaled-height:${layout.height}px;--rt-scale:${layout.scale}">` +
        renderEdges(layout, motion) + orch + attempts + exits + '</div></div>'
      : `<div class="rt-org-static">${orch}${attempts}</div>`;
    return start + renderSummary(tree, ui) + renderObjective(tree) + renderOrchRow(tree) +
      content + renderDialog(tree, ui.dialog) +
      '<div class="rt-live sr-only" data-rt-live aria-live="polite" role="status"></div></section>';
  }

  // Attempt evidence for the existing inspector. Every line is a recorded
  // field from the model; nothing is estimated. Missing cost renders as
  // "cost not recorded", never $0.
  function attemptInspector(node, tree) {
    if (!node) return '<div class="inspector-empty">That attempt is no longer in the recorded tree.</div>';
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

  const api = {
    esc, toneClass, statusGlyph, formatElapsed, formatCost, costSummaryLabel,
    branchCostLabel, nodeHasKids, foldLabel, dialogNodes, renderDialog, renderOrchRow, orchPanelHtml,
    nodeById, nodesForTask, orphanTaskIds, hiddenCountFor, firstMatch, renderTree, renderSummary, renderObjective,
    renderPanel, renderEdges, linkPath, attemptInspector, cardLabel, createController
  };

  /* ---------- DOM controller ------------------------------------------------ */

  function reducedMotion() {
    try {
      return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch { return false; }
  }

  const LINK_TIME = .32;
  const PANEL_TIME = .65;
  const SETTLE_TIME = 1.1;
  let chartId = 0;

  // Core GSAP accepts an ease function. Resolve the CSS token once per
  // transition and invert its x curve to use the same timing as the map.
  function tokenEase(host, element, token, fallback) {
    const bezier = host.getComputedStyle?.(element).getPropertyValue(token).trim()
      .match(/^cubic-bezier\(([^)]+)\)$/);
    if (!bezier) return fallback;
    const [x1, y1, x2, y2] = bezier[1].split(',').map(Number);
    const cubic = (t, a, b) => 3 * (1 - t) ** 2 * t * a + 3 * (1 - t) * t ** 2 * b + t ** 3;
    return (x) => {
      if (x === 0 || x === 1) return x;
      let lo = 0, hi = 1;
      for (let i = 0; i < 12; i++) {
        const t = (lo + hi) / 2;
        if (cubic(t, x1, x2) < x) lo = t;
        else hi = t;
      }
      return cubic((lo + hi) / 2, y1, y2);
    };
  }

  function motionFor(previous, chart, prevTree, tree, prefix, transitions) {
    const next = chart.layout;
    const old = transitions ? previous?.layout : null;
    const changes = transitions ? root.RUN_TREE_LAYOUT.motions(old, next, prevTree, tree) : [];
    // Translate the old scene into the new scene so starting positions keep
    // their screen locations even when the chart width or fit scale changes.
    const before = Object.create(null);
    if (old) {
      const ratio = old.scale / next.scale;
      for (const [id, box] of Object.entries(geometry(old))) {
        before[id] = {
          ...box, x: (box.x - old.width / 2) * ratio + next.width / 2,
          y: box.y * ratio, w: box.w * ratio, h: box.h * ratio
        };
      }
    }
    const types = new Map(changes.filter(({ type }) => type.startsWith('link-')).map(({ id, type }) => [id, type]));
    return {
      prefix, previous, changes, before, types,
      beforeWidth: old ? old.width * old.scale / next.scale : 0,
      beforeHeight: old ? old.height * old.scale / next.scale : 0,
      effects: new Set(changes.filter(({ type }) => type === 'fail' || type === 'settle').map(({ id }) => id)),
      leaving: changes.filter(({ type }) => type === 'leave' || type === 'leave-up'),
      leavingLinks: old?.links.filter(({ id }) => types.get(id) === 'link-leave') || []
    };
  }

  function createController(opts = {}) {
    const getTree = opts.getTree || (() => null);
    const onSelect = opts.onSelect || (() => {});
    const getSelected = opts.getSelected || (() => null);
    const getCollapsed = opts.getCollapsed || (() => ({}));
    const onToggle = opts.onToggle || (() => {});
    const prefix = 'rt-org-mask-' + ++chartId;
    const state = { root: null, tree: null, tabItem: null, dialog: null, lastDialog: null };
    let painted = null;
    let paintedTree = null;
    let viewWidth = 0;
    let observer = null;
    let motionQuery = null;
    let currentPhases = new Map();
    const animations = new Map();

    function stopAnimations() {
      for (const [tween, finish] of animations) {
        tween.kill();
        finish();
      }
      animations.clear();
    }

    function playMotion(host, chart, motion) {
      const byData = (name) => {
        const key = 'rt' + name[0].toUpperCase() + name.slice(1);
        return new Map([...state.root.querySelectorAll(`[data-rt-${name}]`)].map(el => [el.dataset[key], el]));
      };
      const panels = byData('panel');
      const links = byData('link');
      const masks = byData('mask');
      const packets = byData('packet');
      const effects = byData('fx');
      const next = geometry(chart.layout);
      const ease = tokenEase(host, state.root, '--ease-out', 'power2.out');
      const spring = tokenEase(host, state.root, '--ease-spring', 'back.out(1.15)');
      const lengths = new Map();
      const previousPhases = currentPhases;
      currentPhases = new Map();

      function tween(duration, apply, { delay = 0, easing = ease, repeat = 0, finish = () => apply(1) } = {}) {
        const value = { progress: 0 };
        if (!delay) apply(0);
        const handle = host.gsap.to(value, {
          progress: 1, duration, delay, ease: easing, repeat,
          onUpdate: () => apply(value.progress),
          onComplete: () => { finish(); animations.delete(handle); }
        });
        animations.set(handle, finish);
      }

      // All moving boxes use the same clock, including the orchestrator
      // anchor. Update their connectors from the interpolated geometry.
      const positions = { ...next };
      const moving = Object.entries(next).filter(([id, to]) => {
        const from = Object.hasOwn(motion.before, id) && motion.before[id];
        return panels.has(id) && from && ['x', 'y', 'w', 'h'].some(key => from[key] !== to[key]);
      });
      if (moving.length) {
        tween(PANEL_TIME, (p) => {
          for (const [id, to] of moving) {
            const from = motion.before[id];
            const box = positions[id] = {
              x: from.x + (to.x - from.x) * p, y: from.y + (to.y - from.y) * p,
              w: from.w + (to.w - from.w) * p, h: from.h + (to.h - from.h) * p
            };
            Object.assign(panels.get(id).style, {
              left: box.x + 'px', top: box.y + 'px', width: box.w + 'px', height: box.h + 'px'
            });
          }
          for (const { id, from, to } of chart.layout.links) {
            const d = linkPath(positions[from], positions[to]);
            links.get(id)?.setAttribute('d', d);
            masks.get(id)?.setAttribute('d', d);
            if (packets.has(id) && links.get(id)?.getTotalLength) lengths.set(id, links.get(id).getTotalLength());
          }
        });
      }

      for (const [id, mask] of masks) {
        const leaving = motion.types.get(id) === 'link-leave';
        const path = links.get(id);
        tween(LINK_TIME, (p) => mask.setAttribute('stroke-dashoffset', leaving ? p : 1 - p), {
          finish: () => {
            if (leaving) path?.remove();
            else path?.removeAttribute('mask');
            mask.parentElement?.remove();
          }
        });
      }

      const enteringTargets = new Set(chart.layout.links.filter(({ id }) =>
        motion.types.get(id) === 'link-enter').map(({ to }) => to));
      const leavingTargets = new Set(motion.leavingLinks.map(({ to }) => to));
      let exiting = motion.leaving.length;
      for (const { id, type } of motion.changes) {
        const panel = panels.get(id);
        if (!panel) continue;
        if (type === 'enter') {
          const apply = (p) => {
            panel.style.transform = `translateY(${-16 * (1 - p)}px)`;
            panel.style.opacity = Math.min(1, p);
          };
          apply(0);
          tween(PANEL_TIME, apply, { delay: enteringTargets.has(id) ? LINK_TIME : 0, easing: spring });
        } else if (type === 'leave' || type === 'leave-up') {
          const lift = type === 'leave-up';
          tween(lift ? PANEL_TIME : LINK_TIME, (p) => {
            panel.style.opacity = 1 - p;
            if (lift) panel.style.transform = `translateY(${-24 * p}px)`;
          }, {
            delay: lift && leavingTargets.has(id) ? LINK_TIME : 0,
            finish: () => {
              panel.remove();
              if (--exiting === 0) state.root.querySelector('.rt-org-viewport')?.style.removeProperty('--rt-exit-height');
            }
          });
        } else if (type === 'fail' || type === 'settle') {
          const ring = effects.get(id);
          if (!ring) continue;
          const settle = type === 'settle';
          tween(settle ? SETTLE_TIME : PANEL_TIME, (p) => {
            ring.style.transform = `scale(${1 + p * (settle ? .33 : .18)})`;
            ring.style.opacity = 1 - p;
            if (settle) panel.style.setProperty('--rt-panel-opacity', 1);
          }, {
            finish: () => {
              if (settle) panel.style.setProperty('--rt-panel-opacity', .6);
              ring.remove();
            }
          });
        }
      }

      for (const [id, dot] of packets) {
        const path = links.get(id);
        if (!path?.getTotalLength || !path.getPointAtLength) continue;
        const phase = previousPhases.get(id) || 0;
        const length = lengths.get(id) ?? path.getTotalLength();
        lengths.set(id, length);
        tween(1 + Math.min(length / 500, 1) * .5, (p) => {
          const progress = (phase + p) % 1;
          currentPhases.set(id, progress);
          const point = path.getPointAtLength(progress * lengths.get(id));
          dot.setAttribute('cx', point.x);
          dot.setAttribute('cy', point.y);
          dot.setAttribute('visibility', 'visible');
        }, {
          delay: motion.types.get(id) === 'link-enter' ? LINK_TIME : 0,
          easing: 'none', repeat: -1, finish: () => dot.remove()
        });
      }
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
      const roots = branchesFor(state.tree).roots;
      const collapsed = { ...getCollapsed() };
      const allShut = roots.every((id) => collapsed[id]);
      for (const id of roots) {
        if (!!collapsed[id] === allShut) onToggle(id);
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
          const el = navigationItems().find((item) => item.dataset.rtNode === node.id);
          if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest', behavior: 'auto' });
          if (el) {
            state.tabItem = itemIdentity(el);
            syncRovingItem();
            el.focus?.({ preventScroll: true });
          }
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

    function measure() {
      const width = state.root?.clientWidth;
      return width > 0 ? Math.max(1, width - 16) : 0;
    }

    function paint(transitions = false) {
      if (!state.root) return;
      const focusSel = captureFocus();
      stopAnimations();
      const host = typeof window === 'undefined' ? root : window;
      const doc = typeof document === 'undefined' ? null : document;
      viewWidth = measure();
      const ui = { selectedId: getSelected(), collapsed: getCollapsed(), dialog: state.dialog, agentIcon: opts.agentIcon, viewWidth };
      const chart = chartFor(state.tree, ui);
      const sameObjective = paintedTree?.objective?.id === state.tree?.objective?.id &&
        paintedTree?.objective?.project === state.tree?.objective?.project;
      if (!sameObjective) currentPhases.clear();
      const motion = chart?.layout && host.gsap && !reducedMotion() && !doc?.hidden &&
        !doc?.body?.classList?.contains('motion-off')
        ? motionFor(sameObjective ? painted : null, chart, paintedTree, state.tree, prefix, transitions)
        : null;
      try {
        state.root.innerHTML = renderTree(state.tree, ui, chart, motion);
      } catch (err) {
        state.root.innerHTML = `<section class="rt" data-rt-root aria-label="Run Tree"><div class="rt-empty"><b>Run Tree failed to render</b><span>${esc(err && err.message)}</span></div></section>`;
        return;
      }
      painted = chart;
      paintedTree = state.tree;
      if (motion) playMotion(host, chart, motion);
      else currentPhases.clear();
      syncRovingItem();
      restoreFocus(focusSel);
      updateLive();
    }

    function update(nextTree) {
      state.tree = nextTree === undefined ? getTree() : nextTree;
      paint(true);
    }

    function onResize() {
      if (state.root && measure() !== viewWidth) paint();
    }

    function onMotionPreference() {
      if (state.root) paint();
    }

    function bindMount(mount) {
      state.root = mount;
      state.lastLive = null;
      if (!mount) return;
      mount.classList.add('rt-root');
      mount.addEventListener('click', onClick);
      mount.addEventListener('keydown', onKey);
      observer?.observe(mount);
    }

    function unbindMount() {
      if (!state.root) return;
      state.root.removeEventListener('click', onClick);
      state.root.removeEventListener('keydown', onKey);
      observer?.disconnect();
    }

    function mount(el) {
      destroy();
      const host = typeof window === 'undefined' ? root : window;
      if (host.ResizeObserver) observer = new host.ResizeObserver(onResize);
      motionQuery = host.matchMedia?.('(prefers-reduced-motion: reduce)');
      motionQuery?.addEventListener?.('change', onMotionPreference);
      if (typeof document !== 'undefined') document.addEventListener?.('visibilitychange', onMotionPreference);
      bindMount(el);
      update();
    }

    // Architecture can replace the mount without changing the objective.
    // Preserve the last painted layout for the next update's motion diff.
    function remount(el) {
      stopAnimations();
      unbindMount();
      bindMount(el || null);
    }

    function setSelected() {
      paintSelection();
    }

    function destroy() {
      stopAnimations();
      unbindMount();
      observer = null;
      motionQuery?.removeEventListener?.('change', onMotionPreference);
      motionQuery = null;
      if (typeof document !== 'undefined') document.removeEventListener?.('visibilitychange', onMotionPreference);
      Object.assign(state, { root: null, tree: null, tabItem: null, dialog: null, lastLive: null, lastDialog: null });
      painted = paintedTree = null;
      currentPhases.clear();
    }

    return { mount, remount, update, destroy, setSelected, goto: gotoKind, select: selectNode, toggleAll, state };
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.RUN_TREE_VIEW = api;
})(typeof window !== 'undefined' ? window : globalThis);
