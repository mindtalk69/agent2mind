import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import '../public/run-tree-model.js';
import '../public/run-tree-view.js';

const M = globalThis.RUN_TREE_MODEL;
const V = globalThis.RUN_TREE_VIEW;

const ROOT = path.resolve(import.meta.dirname, '..');
const app = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');
const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'public', 'style.css'), 'utf8');

/* RT1-shaped fixture: two parallel tasks, one operator gate, a failed
 * attempt then a successful retry, one review task. Built through the real
 * RT1 model (`buildRunTree` input and output shape), never hand-shaped. */
const NOW = '2026-12-15T10:10:00.000Z';
function fixtureInput() {
  return {
    tasks: {
      'task-a': {
        id: 'task-a', objectiveId: 'plan-demo-pricing', project: 'demo-app',
        label: 'Build pricing table component', agent: 'agy', model: 'gemini-4',
        lifecycle: 'completed', state: 'completed', accepted: true,
        attempt: 2, attemptId: 'task-a#2',
        startedAt: '2026-12-15T10:02:30.000Z', endedAt: '2026-12-15T10:05:30.000Z',
        dependsOn: [],
        attempts: [{
          n: 1, id: 'task-a#1', agent: 'codex', model: 'gpt-5.4',
          lifecycle: 'failed', state: 'failed',
          startedAt: '2026-12-15T10:00:00.000Z', endedAt: '2026-12-15T10:02:00.000Z',
          reason: 'pricing tier assertion failed'
        }]
      },
      'task-b': {
        id: 'task-b', objectiveId: 'plan-demo-pricing', project: 'demo-app',
        label: 'Wire checkout API', agent: 'codex', model: 'gpt-5.4',
        lifecycle: 'blocked', state: 'waiting',
        attempt: 1, attemptId: 'task-b#1',
        startedAt: '2026-12-15T10:01:00.000Z', endedAt: null,
        dependsOn: [], attempts: []
      },
      'task-c': {
        id: 'task-c', objectiveId: 'plan-demo-pricing', project: 'demo-app',
        label: 'Add pricing integration tests', agent: 'pi', model: 'claude-sonnet-4-5',
        lifecycle: 'running', state: 'running',
        attempt: 1, attemptId: 'task-c#1',
        startedAt: '2026-12-15T10:06:00.000Z', endedAt: null,
        dependsOn: ['task-a'], attempts: []
      },
      'task-r': {
        id: 'task-r', objectiveId: 'plan-demo-pricing', project: 'demo-app',
        label: 'Independent review of pricing table', agent: 'pi', model: 'kimi-k2',
        lifecycle: 'verifying', state: 'waiting',
        attempt: 1, attemptId: 'task-r#1',
        startedAt: '2026-12-15T10:07:00.000Z', endedAt: null,
        dependsOn: [],
        reviewOf: { taskId: 'task-a', attemptId: 'task-a#2' },
        attempts: []
      }
    },
    coordination: {
      handoffs: [{
        id: 'demo-app/plan-demo-pricing/corr-1', objectiveId: 'plan-demo-pricing',
        project: 'demo-app', objective: 'Fix the pricing page',
        lastAt: '2026-12-15T10:08:00.000Z'
      }],
      recent: []
    },
    gates: [{ id: 'gate-b-1', taskId: 'task-b', status: 'open', question: 'Approve checkout API schema change?' }],
    plans: [{
      id: 'plan-demo-pricing', revision: 1, project: 'demo-app',
      objective: 'Fix the pricing page', state: 'executing',
      orchestrator: { agent: 'claude', model: 'claude-opus-4-5' },
      updatedAt: '2026-12-15T10:08:00.000Z',
      tasks: [
        { id: 'task-a', state: 'accepted', dependsOn: [] },
        { id: 'task-b', state: 'awaiting-human', dependsOn: [] },
        { id: 'task-c', state: 'running', dependsOn: ['task-a'] },
        { id: 'task-r', state: 'verifying', dependsOn: [], reviewOf: { taskId: 'task-a' } }
      ]
    }]
  };
}

function fixtureTree(overrides = {}) {
  const input = fixtureInput();
  if (overrides.tasks) input.tasks = overrides.tasks;
  if (overrides.gates) input.gates = overrides.gates;
  return M.buildRunTree(input, { objectiveId: 'plan-demo-pricing', now: overrides.now || NOW });
}

test('run-tree module exposes pure helpers and a controller factory', () => {
  for (const key of ['esc', 'toneClass', 'statusGlyph', 'formatElapsed', 'formatCost',
    'costSummaryLabel', 'nodeHasKids', 'nodeById', 'nodesForTask', 'orphanTaskIds', 'columnsFor',
    'hiddenCountFor', 'visibleNodes', 'firstMatch', 'renderTree', 'renderSummary',
    'renderObjective', 'renderEdges', 'attemptInspector', 'cardLabel', 'createController']) {
    assert.equal(typeof V[key], 'function', key);
  }
});

test('two parallel branches render side by side with the decision marked Needs you', () => {
  const tree = fixtureTree();
  const laid = V.columnsFor(tree);
  assert.equal(laid.columns.length, 2, 'task-a (+child+review) and task-b are two columns');
  assert.deepEqual(laid.columns[0].tasks, ['task-a', 'task-c']);
  assert.deepEqual(laid.columns[1].tasks, ['task-b']);
  assert.deepEqual((laid.columns[0].reviews || []).map((n) => n.id), ['task-r#1']);

  const out = V.renderTree(tree, { selectedId: null, collapsed: {} });
  assert.equal((out.match(/data-rt-col=/g) || []).length, 2, 'two branch columns in the markup');
  assert.ok(out.includes('Needs you'), 'operator-decision card carries the words, not colour alone');
  assert.ok(out.includes('data-rt-node="task-b#1"'), 'decision card renders');
  assert.ok(out.includes('aria-label="Needs you:'), 'accessible name starts with "Needs you:"');
  const summary = V.renderSummary(tree);
  assert.ok(summary.includes('<b>1</b>'), 'summary counts one open decision');
  assert.equal(tree.summary.openDecisions, 1);
  assert.equal(tree.summary.running, 1);
  assert.equal(tree.summary.failed, 1);
});

test('failed attempt and retry both render, linked; selecting each opens evidence', () => {
  const tree = fixtureTree();
  const out = V.renderTree(tree, { selectedId: null, collapsed: {} });
  assert.ok(out.includes('data-rt-node="task-a#1"'), 'failed attempt stays visible');
  assert.ok(out.includes('data-rt-node="task-a#2"'), 'retry renders');
  assert.ok(out.includes('retry of attempt 1'), 'retry chip links to the failed attempt');
  assert.ok(out.includes('data-from="task-a#1" data-to="task-a#2" data-kind="retry"'), 'recorded retry edge only');

  const failed = V.nodeById(tree, 'task-a#1');
  const retry = V.nodeById(tree, 'task-a#2');
  const failedEv = V.attemptInspector(failed, tree);
  assert.ok(failedEv.includes('task-a'), 'task id recorded');
  assert.ok(failedEv.includes('task-a#1'), 'attempt id recorded');
  assert.ok(failedEv.includes('retried by'), 'failed attempt names its retry');
  assert.ok(failedEv.includes('task-a#2'), 'retry id recorded');
  assert.ok(failedEv.includes('Attempt history'), 'state history section present');
  assert.ok(failedEv.includes('cost not recorded'), 'missing cost is explicit, never $0');
  const retryEv = V.attemptInspector(retry, tree);
  assert.ok(retryEv.includes('retry of'), 'retry names what it retries');
  assert.ok(retryEv.includes('Recorded relationships'), 'relationships section present');
  assert.ok(!retryEv.includes('<img'), 'no raw markup survives into evidence');
});

test('collapsing a branch keeps summary totals identical; reopen restores history', () => {
  const tree = fixtureTree();
  const before = V.renderTree(tree, { selectedId: null, collapsed: {} });
  const collapsed = V.renderTree(tree, { selectedId: null, collapsed: { 'task-a': true } });
  assert.ok(collapsed.includes('aria-expanded="false"'), 'toggle reports the collapsed state');
  assert.ok(collapsed.includes('aria-label="Show 1 sub-agent of agy"'), 'accessible name carries the worker count and the current owner, not the retry predecessor');
  assert.ok(collapsed.includes('+1 >'), 'folded toggle reads like the reference');
  assert.ok(before.includes('1 v'), 'open toggle reads like the reference');
  assert.ok(collapsed.includes('class="rt-kids" hidden'), 'descendants hide behind the hidden container');
  assert.ok(collapsed.includes('data-rt-node="task-a#1"'), 'branch root attempts stay');
  assert.ok(collapsed.includes('data-rt-node="task-a#2"'), 'branch root attempts stay');
  // Summary tiles come from tree.summary, never the visible DOM.
  const sumOf = (out) => out.slice(out.indexOf('rt-summary'), out.indexOf('rt-objective'));
  assert.equal(sumOf(collapsed), sumOf(before), 'summary totals identical while collapsed');
  const reopened = V.renderTree(tree, { selectedId: null, collapsed: {} });
  assert.equal(reopened, before, 'reopen restores the full history');
});

test('a live update keeps the selection and the collapsed branch', () => {
  const selected = [];
  const collapsed = { 'task-a': true };
  const ctl = V.createController({
    getTree: () => fixtureTree(),
    onSelect: (node) => selected.push(node.id),
    getSelected: () => 'task-b#1',
    getCollapsed: () => collapsed,
    onToggle: (id) => { collapsed[id] = !collapsed[id]; }
  });
  ctl.mount(fakeEl());
  assert.ok(ctl.state.root.innerHTML.includes('data-rt-node="task-b#1"'), 'selection rendered');
  assert.ok(ctl.state.root.innerHTML.includes('aria-expanded="false"'), 'collapse rendered');
  // Elapsed ticks forward; the tree rebuilds from the same records.
  const later = fixtureTree({ now: '2026-12-15T10:12:00.000Z' });
  ctl.update(later);
  assert.ok(ctl.state.root.innerHTML.includes('is-selected'), 'selection survives the refresh');
  assert.ok(ctl.state.root.innerHTML.includes('aria-expanded="false"'), 'collapsed branch survives the refresh');
  assert.ok(ctl.state.root.innerHTML.includes('06:00') || ctl.state.root.innerHTML.includes('elapsed'), 'new elapsed renders');
  ctl.select(V.nodeById(later, 'task-a#2'), null);
  assert.deepEqual(selected, ['task-a#2'], 'selecting a card reports its evidence node');
  ctl.destroy();
});

test('an orphan task groups under the objective with no connector invented', () => {
  const input = fixtureInput();
  input.tasks['task-o'] = {
    id: 'task-o', objectiveId: 'plan-demo-pricing', project: 'demo-app',
    label: 'Unparented follow-up', agent: 'dsh', model: 'deepseek-flash',
    lifecycle: 'running', state: 'running',
    attempt: 1, attemptId: 'task-o#1',
    startedAt: '2026-12-15T10:09:00.000Z', endedAt: null,
    dependsOn: [], attempts: []
  };
  const tree = M.buildRunTree(input, { objectiveId: 'plan-demo-pricing', now: NOW });
  const orphan = tree.nodes.find((n) => n.taskId === 'task-o');
  assert.ok(orphan, 'orphan attempt is in the tree');
  assert.equal(orphan.parentId, 'plan-demo-pricing', 'attached straight to the objective');
  assert.ok(V.orphanTaskIds(tree).has('task-o'), 'model warning marks it parent-not-recorded');
  const out = V.renderTree(tree, { selectedId: null, collapsed: {} });
  assert.ok(out.includes('data-rt-col="task-o"'), 'orphan gets its own column under the objective');
  assert.ok(out.includes('parent not recorded'), 'orphan label shown, lineage never guessed');
  const orphanEdges = (tree.edges || []).filter((e) => e.from === 'task-o#1' || e.to === 'task-o#1');
  assert.deepEqual(orphanEdges, [], 'no connector invented for the orphan');
});

test('record text is escaped and missing cost stays explicit', () => {
  const input = fixtureInput();
  input.tasks['task-b'].label = '<img src=x onerror=alert(1)> checkout';
  const tree = M.buildRunTree(input, { objectiveId: 'plan-demo-pricing', now: NOW });
  const out = V.renderTree(tree, { selectedId: null, collapsed: {} });
  assert.ok(!out.includes('<img'), 'markup in a title is escaped');
  assert.ok(out.includes('&lt;img'), 'escaped form renders instead');
  assert.ok(out.includes('cost <b>not recorded</b>'), 'cards say cost not recorded, bold like the reference footer');
  assert.ok(out.includes('not recorded (0 of 5 attempts)'), 'summary partial label with zero coverage');
  assert.equal(V.costSummaryLabel(tree.summary.cost), 'not recorded (0 of 5 attempts)');
  assert.equal(V.formatElapsed(null), '—', 'missing elapsed is a dash, never 0:00');
  assert.equal(V.formatElapsed(252000), '04:12');
  assert.equal(V.formatCost(null), 'not recorded');
  assert.equal(V.statusGlyph('needs-you'), '▲', 'status has a text glyph, never colour alone');
});

test('the switcher accepts runtree and the other four views keep working', () => {
  assert.match(html, /data-arch-view="runtree"/, 'switcher gains the Run Tree button');
  for (const v of ['cards', 'characters', 'atomic', 'neural']) {
    assert.ok(html.includes(`data-arch-view="${v}"`), `switch keeps ${v}`);
  }
  assert.ok(html.includes('/run-tree-view.js'), 'view script loads like atomic/neural');
  assert.ok(html.includes('/run-tree-model.js'), 'model script loads before the view');
  assert.match(app, /view === 'runtree' \? 'runtree'/, 'setFleetView accepts runtree');
  assert.match(app, /savedView === 'runtree'/, 'persisted view accepts runtree');
  assert.match(app, /function runtreeAfterRender\(\)/, 'render path mounts the tree');
  assert.match(app, /function runtreeAfterPaint\(\)/, 'live ticks refresh the tree, no new poller');
  assert.match(app, /kind === 'run-attempt'/, 'selection path knows run attempts');
  assert.match(app, /function runtreeInspectorHtml\(\)/, 'inspector reuses the attempt-evidence section');
  assert.match(app, /data-rt-node/, 'click delegation selects cards');
  assert.match(app, /data-rt-toggle/, 'click delegation collapses branches');
  for (const v of ['cards', 'characters', 'atomic', 'neural']) {
    assert.ok(app.includes(`'${v}'`), `${v} still a fleet view`);
  }
  assert.match(css, /#arch-world\[data-fleet-view="runtree"\]/, 'runtree hides the agent grid');
  assert.match(css, /\.rt-card/, 'attempt cards styled');
  assert.match(css, /@media \(max-width:559px\)/, 'narrow layout stacks below 560px');
  assert.match(css, /prefers-reduced-motion/, 'reduced motion respected');
});

/* Minimal stub DOM: the controller only needs innerHTML, classList, dataset
 * and listener registration. Querying returns nothing, so connector layout
 * is skipped and the recorded edges still render as data elements. */
function fakeClassList() {
  const set = new Set();
  return {
    add: (c) => set.add(c),
    remove: (c) => set.delete(c),
    toggle: (c, force) => {
      if (force === undefined) { if (set.has(c)) set.delete(c); else set.add(c); }
      else if (force) set.add(c); else set.delete(c);
    },
    contains: (c) => set.has(c)
  };
}

function fakeEl() {
  const el = {
    dataset: {},
    style: {},
    className: '',
    innerHTML: '',
    textContent: '',
    classList: fakeClassList(),
    handlers: {},
    setAttribute: () => {},
    getAttribute: () => null,
    appendChild: (c) => c,
    removeChild: (c) => c,
    addEventListener: (t, h) => { el.handlers[t] = h; },
    removeEventListener: (t) => { delete el.handlers[t]; },
    querySelector: () => null,
    querySelectorAll: () => [],
    getBoundingClientRect: () => ({ width: 0, height: 0, left: 0, top: 0 }),
    focus: () => {},
    scrollIntoView: () => {}
  };
  return el;
}

/* RT2 fix round: each finding below ships a test that fails on the
 * 70d7214 head and passes with the fix. Production browser behaviour is
 * exercised through the real controller plus the real app.js functions
 * (evaluated standalone from source, the same pattern the
 * onProjectRoleChange comment documents). No browser is available here,
 * so computed layout is asserted through the pure geometry helpers. */

function extractFn(src, name) {
  const start = src.indexOf('function ' + name + '(');
  assert.ok(start >= 0, name + ' is a named production function');
  let i = src.indexOf('{', start);
  assert.ok(i >= 0, name + ' has a body');
  let depth = 0;
  for (; i < src.length; i++) {
    const c = src[i];
    if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (!depth) break;
    }
  }
  assert.ok(depth === 0, name + ' body balances');
  return src.slice(start, i + 1);
}

// NOTE: keep the eval() calls below direct (never hide them in a helper):
// in a module, only a direct eval closes over the test's stub consts, so
// the evaluated production function sees the stubbed globals.
function fnExpr(fnSrc) {
  return '(' + fnSrc.replace(/^function\s+[A-Za-z_$][\w$]*/, 'function') + ')';
}

// Balanced-<div> scan: returns the full element starting at `openIdx`.
function divBlock(html, openIdx) {
  const re = /<\/?div\b[^>]*>/g;
  re.lastIndex = openIdx;
  let depth = 0;
  let m;
  while ((m = re.exec(html))) {
    depth += m[0][1] === '/' ? -1 : 1;
    if (depth === 0) return html.slice(openIdx, re.lastIndex);
  }
  assert.fail('unbalanced div block');
  return '';
}

function hiddenKidsBlock(collapsedHtml) {
  const openIdx = collapsedHtml.indexOf('<div class="rt-kids" hidden>');
  assert.ok(openIdx >= 0, 'collapsed markup keeps a hidden kids container');
  return divBlock(collapsedHtml, openIdx);
}

// Text of one branch's own fold toggle (not the root fold-all control,
// which carries data-rt-toggle-all and its own count).
function taskToggleText(html, taskId) {
  const m = html.match(new RegExp(`data-rt-toggle="${taskId}"[^>]*>([^<]*)<`));
  assert.ok(m, `branch toggle for ${taskId} renders`);
  return m[1];
}

// B1: one native activation (click, Space, Enter all deliver a single click
// on a native button) travels through BOTH production handlers — the mount
// click handler and the Architecture document click handler — and must flip
// the collapse exactly once. The mount owns in-mount clicks (like
// Atomic/Neural own theirs); the document handler defers to it.
test('B1: one activation through both production handlers toggles exactly once', () => {
  const collapsed = {};
  let mountCalls = 0;
  let docCalls = 0;
  const tree = fixtureTree();
  const ctl = V.createController({
    getTree: () => tree,
    onSelect: () => {},
    getSelected: () => null,
    getCollapsed: () => collapsed,
    onToggle: (id) => { mountCalls++; collapsed[id] = !collapsed[id]; }
  });
  const mountEl = fakeEl();
  ctl.mount(mountEl);
  const mountClick = mountEl.handlers.click;
  assert.equal(typeof mountClick, 'function', 'mount owns a click handler');

  const runtreeToggle = (id) => { docCalls++; collapsed[id] = !collapsed[id]; };
  const RUNTREE_CTRL = null;
  const RUNTREE = { tree: null };
  const runtreeSelectNode = () => { assert.fail('no card select on a toggle click'); };
  const runtreeDocumentClick = eval(fnExpr(extractFn(app, 'runtreeDocumentClick')));

  const toggleBtn = {
    dataset: { rtToggle: 'task-a' },
    closest: (sel) => {
      if (sel === '[data-rt-toggle]') return toggleBtn;
      if (sel === '#arch-runtree') return mountEl;
      return null;
    }
  };
  const stopped = [];
  const nativeClick = () => ({ target: toggleBtn, stopPropagation: () => stopped.push(1) });

  // One activation: mount first (innermost), then the bubbled document pass.
  for (const kind of ['click', 'Space', 'Enter']) {
    const before = mountCalls + docCalls;
    mountClick(nativeClick());
    assert.equal(runtreeDocumentClick(toggleBtn), false, kind + ': document defers to the mount');
    assert.equal(mountCalls + docCalls - before, 1, kind + ': exactly one toggle, got mount=' + mountCalls + ' doc=' + docCalls);
  }
  assert.equal(mountCalls, 3, 'all three activations owned by the mount');
  assert.equal(docCalls, 0, 'document handler never double-fires');
  ctl.destroy();

  // Collapsing once flips the toggle; the next activation expands it again.
  const once = V.renderTree(tree, { selectedId: null, collapsed: {} });
  assert.ok(once.includes('aria-expanded="true"'), 'open branch reports expanded');
  const shut = V.renderTree(tree, { selectedId: null, collapsed: { 'task-a': true } });
  assert.ok(shut.includes('aria-expanded="false"'), 'one collapse flips to collapsed');
});

// B2: the author display:flex rule beats the [hidden] attribute, and every
// counted card must sit inside the hidden container. Reviewers are never
// counted and never hide: they render at column level outside every
// collapsible container, so no counted card may sit outside the hidden
// block and no reviewer may sit inside it.
test('B2: collapsed cards hide inside the counted container', () => {
  assert.match(css, /\.rt-kids\[hidden\]\s*\{[^}]*display\s*:\s*none/, 'hidden kids leave layout');
  const tree = fixtureTree();
  const count = V.hiddenCountFor(tree, 'task-a');
  assert.equal(count, 1, 'toggle counts worker children only, never reviewers');
  const shut = V.renderTree(tree, { selectedId: null, collapsed: { 'task-a': true } });
  const label = shut.match(/aria-label="Show (\d+) sub-agents? of [^"]+"/);
  assert.ok(label, 'toggle names its worker count');
  assert.equal(Number(label[1]), count, 'toggle count equals hidden cards');
  const block = hiddenKidsBlock(shut);
  const inBlock = block.match(/data-rt-node="[^"]+"/g) || [];
  assert.equal(inBlock.length, count, 'every counted card sits inside the hidden container');
  assert.ok(block.includes('data-rt-node="task-c#1"'), 'child attempt hides with the branch');
  assert.ok(!block.includes('data-rt-node="task-r#1"'), 'reviewer never hides with the branch');
  assert.ok(shut.includes('data-rt-node="task-r#1"'), 'reviewer stays rendered while the branch folds');
  assert.ok(shut.includes('reviews task-a#2'), 'reviewer keeps its recorded target link');
});

// B3: the recorded review edge task-a#2 -> task-r#1 crosses task-c#1 at
// desktop width. Connectors must route through the column gutters (or
// around any card the straight elbow would cross). Boxes below mirror the
// fixture at 1200px: two 240px columns, 16px gutter, 120px cards.
test('B3: recorded connectors detour around unrelated cards', () => {
  assert.equal(typeof V.routeConnector, 'function', 'pure edge router exists');
  assert.equal(typeof V.sampleEdgePath, 'function', 'path sampler exists');
  const boxes = [
    { id: 'task-a#1', left: 24, top: 80, right: 264, bottom: 200 },
    { id: 'task-a#2', left: 24, top: 208, right: 264, bottom: 328 },
    { id: 'task-c#1', left: 24, top: 336, right: 264, bottom: 456 },
    { id: 'task-r#1', left: 24, top: 464, right: 264, bottom: 584 },
    { id: 'task-b#1', left: 280, top: 80, right: 520, bottom: 200 }
  ];
  const from = { id: 'task-a#2', x: 144, bottom: 328 };
  const to = { id: 'task-r#1', x: 144, top: 464 };
  const d = V.routeConnector(from, to, boxes, { width: 1200 });
  assert.ok(/^M-?\d+ -?\d+/.test(d), 'router returns a path, got ' + d);
  const pts = V.sampleEdgePath(d, 4);
  assert.ok(pts.length > 2, 'path samples densely');
  for (const p of pts) {
    for (const b of boxes) {
      if (b.id === from.id || b.id === to.id) continue;
      const inside = p.x > b.left + 1 && p.x < b.right - 1 && p.y > b.top + 1 && p.y < b.bottom - 1;
      assert.ok(!inside, 'path stays out of ' + b.id + ' at (' + Math.round(p.x) + ',' + Math.round(p.y) + ')');
    }
  }
  // An edge with a clear lane keeps the simple two-bend elbow.
  const clear = V.routeConnector(
    { id: 'task-b#1', x: 400, bottom: 200 },
    { id: 'task-z', x: 400, top: 320 },
    boxes, { width: 1200 });
  assert.equal(clear, 'M400 200 L400 260 L400 260 L400 320', 'clear lane keeps the straight elbow');
});

test('B3: connector layout uses tree-local coordinates at every camera scale', () => {
  const tree = fixtureTree();
  const boxes = [
    { id: 'task-a#1', left: 20, top: 100, right: 260, bottom: 210 },
    { id: 'task-a#2', left: 20, top: 230, right: 260, bottom: 320 },
    { id: 'task-c#1', left: 20, top: 340, right: 260, bottom: 430 },
    { id: 'task-r#1', left: 276, top: 340, right: 516, bottom: 430 },
    { id: 'task-b#1', left: 532, top: 100, right: 772, bottom: 190 }
  ];

  for (const { scale, width } of [{ scale: 1, width: 1200 }, { scale: 0.63, width: 1200 }, { scale: 0.63, width: 680 }]) {
    const cards = boxes.map((b) => ({
      dataset: { rtNode: b.id },
      getBoundingClientRect: () => ({
        left: b.left * scale, top: b.top * scale,
        width: (b.right - b.left) * scale, height: (b.bottom - b.top) * scale
      })
    }));
    const paths = (tree.edges || []).map((edge) => ({
      dataset: { from: edge.from, to: edge.to },
      setAttribute: function (name, value) { this[name] = value; }
    }));
    const svg = {
      querySelectorAll: () => paths,
      setAttribute: function (name, value) { this[name] = value; }
    };
    const root = fakeEl();
    root.offsetWidth = width;
    root.offsetHeight = 600;
    root.getBoundingClientRect = () => ({
      left: 0, top: 0, width: width * scale, height: 600 * scale
    });
    root.querySelectorAll = (sel) => sel === '[data-rt-node]' ? cards : [];
    root.querySelector = (sel) => sel === '.rt-edges' ? svg : null;

    const ctl = V.createController({ getTree: () => tree });
    ctl.mount(root);
    for (const [from, to] of [['task-a#2', 'task-r#1'], ['task-a#2', 'task-c#1']]) {
      const path = paths.find((p) => p.dataset.from === from && p.dataset.to === to);
      assert.ok(path && path.d, `${from} -> ${to} path is laid out at scale ${scale}`);
      for (const point of V.sampleEdgePath(path.d, 0.25)) {
        const collision = boxes.find((b) => ![from, to].includes(b.id) &&
          point.x > b.left + 1 && point.x < b.right - 1 &&
          point.y > b.top + 1 && point.y < b.bottom - 1);
        assert.ok(!collision, `${from} -> ${to} crosses ${collision && collision.id} at scale ${scale}`);
      }
    }
    assert.equal(svg.viewBox, `0 0 ${width} 600`);
    if (width === 680) assert.ok(!paths.find((p) => p.dataset.from === 'task-a#2' && p.dataset.to === 'task-r#1').d.startsWith('M12 '),
      '680px local container stays on desktop SVG routing despite the scaled screen width');
    ctl.destroy();
  }
});

// B4: the objective header must read the selected project's applied
// orchestrator profile (fleet.json policy + role profiles) instead of
// always rendering "orchestrator not recorded".
test('B4: header shows the applied orchestrator profile, fallback stays honest', () => {
  const runtreeResolveOrchestrator = eval(fnExpr(extractFn(app, 'runtreeResolveOrchestrator')));
  const project = { name: 'demo-app', fleet: { policy: { orchestrator: 'default' } } };
  const roleProfiles = { orchestrator: { profiles: { default: { agent: 'claude', model: 'claude-opus-4-5' } }, default: 'default' } };
  assert.deepEqual(
    runtreeResolveOrchestrator(project, roleProfiles),
    { agent: 'claude', model: 'claude-opus-4-5' },
    'applied profile resolves to its agent and model');
  assert.equal(runtreeResolveOrchestrator(project, null), null, 'no profiles means no orchestrator');
  assert.deepEqual(runtreeResolveOrchestrator({ name: 'demo-app', fleet: { policy: {} } }, roleProfiles),
    { agent: 'claude', model: 'claude-opus-4-5' }, 'empty policy falls back to the default profile');
  const tree = fixtureTree();
  const headed = V.renderObjective({ ...tree, orchestrator: { agent: 'claude', model: 'claude-opus-4-5' } });
  assert.match(headed, /orchestrator: claude/, 'header names the applied orchestrator');
  const bare = V.renderObjective({ ...tree, orchestrator: null });
  assert.match(bare, /orchestrator not recorded/, 'honest fallback without a profile');
  assert.match(app, /buildRunTree\(\{[^}]*orchestrator/, 'runtreeBuild passes the resolved orchestrator');
});

// S1: a repaint replaces the focused button, dropping focus to BODY and
// detaching the inspector's saved opener. Focus must return to the same
// stable card id; a detached opener must re-point at the live card so
// drawer close lands back on it.
test('S1: repaint restores focus and refreshes a detached opener', () => {
  const tree = fixtureTree();
  const focused = [];
  const btnFor = (id) => ({
    dataset: { rtNode: id },
    getAttribute: (name) => name === 'data-rt-node' ? id : null,
    setAttribute: () => {},
    focus: () => focused.push(id)
  });
  const buttons = [btnFor('task-a#1'), btnFor('task-a#2'), btnFor('task-b#1')];
  const root = fakeEl();
  root.querySelectorAll = (sel) => (sel.includes('[data-rt-node]') ? buttons : []);
  root.querySelector = (sel) => {
    if (sel === '[data-rt-live]') return null;
    const m = /\[data-rt-node="([^"]+)"\]/.exec(sel);
    return m ? buttons.find((b) => b.dataset.rtNode === m[1]) || null : null;
  };
  root.contains = (el) => buttons.includes(el);
  const ctl = V.createController({
    getTree: () => tree,
    onSelect: () => {},
    getSelected: () => 'task-a#2',
    getCollapsed: () => ({}),
    onToggle: () => {}
  });
  ctl.mount(root);
  const savedDoc = globalThis.document;
  globalThis.document = { activeElement: buttons[1] };
  try {
    ctl.update(fixtureTree({ now: '2026-12-15T10:12:00.000Z' }));
  } finally {
    if (savedDoc === undefined) delete globalThis.document;
    else globalThis.document = savedDoc;
  }
  assert.deepEqual(focused, ['task-a#2'], 'same card id focused after repaint');
  ctl.destroy();

  // Drawer side: a repaint detaches ARCH_UI.drawerOpener; the sync must
  // re-point it at the live card for the same run-attempt selection.
  const fresh = {
    dataset: { rtNode: 'task-a#2' },
    getAttribute: (name) => name === 'data-rt-node' ? 'task-a#2' : null
  };
  const ARCH_UI = { selection: { kind: 'run-attempt', id: 'task-a#2' }, drawerOpener: { isConnected: false } };
  const RUNTREE_CTRL = { setSelected: () => {}, state: {} };
  const document = { querySelectorAll: () => [fresh] };
  const runtreeSyncSelection = eval(fnExpr(extractFn(app, 'runtreeSyncSelection')));
  runtreeSyncSelection();
  assert.equal(ARCH_UI.drawerOpener, fresh, 'detached opener re-points at the live card');
});

test('S1: repaint preserves quoted attempt ids', () => {
  const input = fixtureInput();
  input.tasks['task-b'].attemptId = 'task"b#1';
  const tree = M.buildRunTree(input, { objectiveId: 'plan-demo-pricing', now: NOW });
  const id = 'task"b#1';
  const focused = [];
  const button = {
    dataset: { rtNode: id },
    getAttribute: (name) => name === 'data-rt-node' ? id : null,
    setAttribute: () => {},
    focus: () => focused.push(id)
  };
  const root = fakeEl();
  root.querySelectorAll = (sel) => sel.includes('data-rt-node') ? [button] : [];
  root.querySelector = (sel) => {
    const match = /^\[data-rt-node="([^"]+)"\]$/.exec(sel);
    return match && match[1] === id ? button : null;
  };
  root.contains = (el) => el === button;
  const ctl = V.createController({
    getTree: () => tree,
    getSelected: () => id,
    getCollapsed: () => ({})
  });
  ctl.mount(root);
  const savedDoc = globalThis.document;
  globalThis.document = { activeElement: button };
  try {
    ctl.update(M.buildRunTree(input, { objectiveId: 'plan-demo-pricing', now: '2026-12-15T10:12:00.000Z' }));
  } finally {
    if (savedDoc === undefined) delete globalThis.document;
    else globalThis.document = savedDoc;
  }
  assert.deepEqual(focused, [id], 'exact quoted id is restored after repaint');
  ctl.destroy();
});

test('S1: detached opener lookup matches quoted attempt ids', () => {
  const id = 'task"b#1';
  const fresh = { getAttribute: (name) => name === 'data-rt-node' ? id : null };
  const ARCH_UI = { selection: { kind: 'run-attempt', id }, drawerOpener: { isConnected: false } };
  const RUNTREE_CTRL = { setSelected: () => {}, state: {} };
  const document = { querySelectorAll: () => [fresh], querySelector: () => null };
  const runtreeSyncSelection = eval(fnExpr(extractFn(app, 'runtreeSyncSelection')));
  runtreeSyncSelection();
  assert.equal(ARCH_UI.drawerOpener, fresh, 'detached opener matches the exact quoted id');
});

// S2: handoff tree semantics — role=tree/treeitem with level and selection,
// a single roving tab stop, Arrow/Home/End movement, and a polite live
// region that only announces running/decisions changes.
test('S2: tree semantics, roving keys and a quiet live region', () => {
  const tree = fixtureTree();
  const out = V.renderTree(tree, { selectedId: 'task-a#2', collapsed: {} });
  assert.match(out, /role="tree"/, 'columns read as a tree');
  assert.match(out, /role="treeitem"/, 'cards read as tree items');
  assert.match(out, /aria-level="1"/, 'branch depth is exposed');
  assert.match(out, /aria-selected="true"/, 'selection is exposed, not colour alone');
  assert.match(out, /aria-live="polite"/, 'summary changes are announced politely');
  assert.match(out, /data-rt-live/, 'live region exists');
  assert.equal((out.match(/tabindex="0"/g) || []).length, 1, 'exactly one roving tab stop');

  const order = ['task-a#1', 'task-a#2', 'task-b#1'];
  const buttons = order.map((id) => ({
    dataset: { rtNode: id },
    tabIndex: id === 'task-a#2' ? '0' : '-1',
    focused: false,
    setAttribute: function (k, v) { if (k === 'tabindex') this.tabIndex = v; },
    focus: function () { this.focused = true; },
    closest: function (sel) { return sel === '[data-rt-node],[data-rt-toggle]' ? this : null; }
  }));
  const live = { textContent: '' };
  let writes = 0;
  Object.defineProperty(live, 'textContent', {
    get: function () { return this._text || ''; },
    set: function (v) { writes++; this._text = v; }
  });
  // The stub DOM mirrors the real header: dialog tiles and the fold-all
  // control exist alongside the cards, but only cards/toggles answer the
  // roving selector, so the tree stop never lands on the header.
  const headerBtn = (dataset) => ({
    dataset,
    stamped: [],
    setAttribute: function (k, v) { this.stamped.push([k, v]); },
    getAttribute: () => null,
    focus: () => {},
    closest: function (sel) {
      if (sel === '[data-rt-dialog]' && this.dataset.rtDialog) return this;
      if (sel === '[data-rt-toggle-all]' && this.dataset.rtToggleAll) return this;
      return null;
    }
  });
  const header = [
    headerBtn({ rtDialog: 'decisions' }),
    headerBtn({ rtDialog: 'failed' }),
    headerBtn({ rtToggleAll: '1' })
  ];
  const root = fakeEl();
  root.querySelectorAll = (sel) => {
    if (sel === '[data-rt-node],[data-rt-toggle]' || sel === '[data-rt-node]') return buttons;
    if (sel === '[data-rt-dialog]') return header.slice(0, 2);
    if (sel === '[data-rt-toggle-all]') return header.slice(2);
    return [];
  };
  root.querySelector = (sel) => (sel === '[data-rt-live]' ? live : null);
  const ctl = V.createController({
    getTree: () => tree,
    onSelect: () => {},
    getSelected: () => 'task-a#2',
    getCollapsed: () => ({}),
    onToggle: () => {}
  });
  ctl.mount(root);
  assert.equal(typeof root.handlers.keydown, 'function', 'tree owns arrow keys');
  const press = (key, target) => {
    let prevented = false;
    root.handlers.keydown({ key, target, preventDefault: () => { prevented = true; } });
    return prevented;
  };
  assert.ok(press('ArrowDown', buttons[1]), 'ArrowDown handled');
  assert.ok(buttons[2].focused, 'ArrowDown moves to the next card');
  assert.equal(buttons[2].tabIndex, '0', 'roving stop follows focus');
  assert.equal(buttons[1].tabIndex, '-1', 'old stop leaves the tab order');
  buttons.forEach((b) => { b.focused = false; });
  assert.ok(press('Home', buttons[2]), 'Home handled');
  assert.ok(buttons[0].focused, 'Home jumps to the first card');
  buttons.forEach((b) => { b.focused = false; });
  assert.ok(press('End', buttons[0]), 'End handled');
  assert.ok(buttons[2].focused, 'End jumps to the last card');
  assert.ok(!press('x', buttons[2]), 'other keys are ignored');
  assert.deepEqual(header.flatMap((h) => h.stamped), [], 'header buttons keep native tab order, never a roving stop');
  assert.ok(!press('ArrowDown', header[0]), 'arrows on a header tile are ignored by the tree');

  // Live region: mount baselines silently; only real changes announce.
  assert.equal(writes, 0, 'mount does not announce the baseline');
  ctl.update({ ...tree, summary: { ...tree.summary, running: 2 } });
  assert.equal(writes, 1, 'changed totals announce once');
  assert.match(live.textContent, /2 running/, 'announcement carries the running total');
  ctl.update({ ...tree, summary: { ...tree.summary, running: 2 } });
  assert.equal(writes, 1, 'identical totals stay quiet');
  ctl.destroy();
});

test('B1: fresh mount tabs through header buttons first, one tree stop on the first card', () => {
  const tree = fixtureTree();
  const out = V.renderTree(tree, { selectedId: null, collapsed: {} });
  const at = (attr) => out.indexOf(attr);
  assert.ok(at('data-rt-dialog="decisions"') >= 0, 'Needs you tile renders');
  assert.ok(at('data-rt-dialog="failed"') > at('data-rt-dialog="decisions"'), 'Failed follows Needs you');
  assert.ok(at('data-rt-toggle-all') > at('data-rt-dialog="failed"'), 'fold-all follows the dialog tiles');
  assert.ok(at('data-rt-node=') > at('data-rt-toggle-all'), 'first card follows fold-all in tab order');
  assert.equal((out.match(/tabindex="0"/g) || []).length, 1, 'exactly one roving tab stop');
  const firstCard = out.indexOf('data-rt-node=');
  const firstBtn = out.slice(out.lastIndexOf('<button', firstCard), out.indexOf('>', firstCard));
  assert.ok(firstBtn.includes('tabindex="0"'), 'the first tree node holds the stop on mount');
  for (const attr of ['data-rt-dialog="decisions"', 'data-rt-dialog="failed"', 'data-rt-toggle-all']) {
    const i = out.indexOf(attr);
    const tag = out.slice(out.lastIndexOf('<button', i), out.indexOf('>', i));
    assert.ok(!tag.includes('tabindex'), `${attr} stays an ordinary tabbable button`);
  }

  // Arrows move within the cards on a fresh mount. The stub below answers
  // compound selectors like a real DOM (any comma-separated part matches),
  // so on the old head the roving stop lands on the Needs-you tile and the
  // header buttons get stamped with roving tabindex values.
  const headerStub = (dataset) => ({
    dataset,
    stamped: [],
    setAttribute: function (k, v) { this.stamped.push([k, v]); },
    getAttribute: () => null,
    focus: function () { this.focused = true; },
    focused: false,
    closest: function (sel) {
      if (sel === '[hidden]') return null;
      return String(sel).split(',').some((p) => {
        const m = p.match(/\[data-rt-([a-z-]+)\]/);
        if (!m) return false;
        const key = 'rt' + m[1].split('-').map((s) => s[0].toUpperCase() + s.slice(1)).join('');
        return this.dataset[key] != null;
      }) ? this : null;
    }
  });
  const headerStubs = [
    headerStub({ rtDialog: 'decisions' }),
    headerStub({ rtDialog: 'failed' }),
    headerStub({ rtToggleAll: '1' })
  ];
  const ids = ['task-a#1', 'task-a#2', 'task-b#1'];
  const cards = ids.map((id) => ({
    dataset: { rtNode: id },
    tabIndex: '-1',
    focused: false,
    setAttribute: function (k, v) { if (k === 'tabindex') this.tabIndex = v; },
    focus: function () { this.focused = true; },
    closest: function (sel) {
      if (sel === '[hidden]') return null;
      return sel === '[data-rt-node],[data-rt-toggle]' ? this : null;
    }
  }));
  const fresh = fakeEl();
  fresh.querySelectorAll = (sel) => [...headerStubs, ...cards].filter((el) => {
    try { return !!el.closest(sel); } catch { return false; }
  });
  fresh.querySelector = () => null;
  const ctl = V.createController({
    getTree: () => tree,
    onSelect: () => {},
    getSelected: () => null,
    getCollapsed: () => ({}),
    onToggle: () => {}
  });
  ctl.mount(fresh);
  assert.deepEqual(headerStubs.flatMap((h) => h.stamped), [], 'header buttons keep native tab order, never a roving stop');
  assert.equal(cards[0].tabIndex, '0', 'first card holds the stop with no selection');
  let prevented = false;
  fresh.handlers.keydown({ key: 'ArrowDown', target: cards[0], preventDefault: () => { prevented = true; } });
  assert.ok(prevented, 'ArrowDown moves within the cards');
  assert.ok(cards[1].focused, 'ArrowDown reaches the second card');
  assert.equal(cards[1].tabIndex, '0', 'roving stop follows');
  ctl.destroy();
});

test('S2: branch owner treeitem exposes expanded state', () => {
  const tree = fixtureTree();
  for (const collapsed of [{}, { 'task-a': true }]) {
    const htmlOut = V.renderTree(tree, { selectedId: 'task-a#2', collapsed });
    const parentState = collapsed['task-a'] ? 'false' : 'true';
    assert.match(htmlOut, new RegExp(`<button[^>]*data-rt-node="task-a#2"[^>]*aria-expanded="${parentState}"`),
      'branch owner treeitem exposes its expansion state');
  }
});

test('S2: collapsed descendants stay out of roving navigation and repaint keeps End stop', () => {
  const tree = fixtureTree();
  const collapsed = {};
  const group = {
    dataset: { rtTask: 'task-a' },
    querySelector: (sel) => sel === '[data-rt-toggle]' ? items.find((item) => item.dataset.rtToggle === 'task-a') : null
  };
  const makeItem = (data, insideCollapsed = false) => ({
    dataset: data,
    tabIndex: '-1',
    focused: false,
    setAttribute: function (name, value) { if (name === 'tabindex') this.tabIndex = value; },
    getAttribute: function (name) { return name === 'data-rt-node' ? this.dataset.rtNode || null : null; },
    focus: function () { this.focused = true; },
    closest: function (sel) {
      if (sel === '[data-rt-node],[data-rt-toggle]') return this;
      if (sel === '[data-rt-task]' && (this.dataset.rtNode || this.dataset.rtToggle === 'task-a')) return group;
      if (sel === '[hidden]' && insideCollapsed && collapsed['task-a']) return {};
      return null;
    }
  });
  const items = [
    makeItem({ rtNode: 'task-a#1' }),
    makeItem({ rtNode: 'task-a#2' }),
    makeItem({ rtToggle: 'task-a' }),
    makeItem({ rtNode: 'task-c#1' }, true),
    makeItem({ rtNode: 'task-r#1' }),
    makeItem({ rtNode: 'task-b#1' })
  ];
  const root = fakeEl();
  // Selector-aware like the real DOM: the roving selector answers cards and
  // toggles only, while the header buttons answer their own selectors.
  const headerStub = (dataset) => ({
    dataset,
    stamped: [],
    setAttribute: function (name, value) { this.stamped.push([name, value]); },
    closest: function (sel) {
      if (sel === '[data-rt-dialog]' && this.dataset.rtDialog) return this;
      if (sel === '[data-rt-toggle-all]' && this.dataset.rtToggleAll) return this;
      return null;
    }
  });
  const headerStubs = [headerStub({ rtDialog: 'decisions' }), headerStub({ rtToggleAll: '1' })];
  root.querySelectorAll = (sel) => {
    if (sel === '[data-rt-node],[data-rt-toggle]') return items;
    if (sel === '[data-rt-dialog]') return [headerStubs[0]];
    if (sel === '[data-rt-toggle-all]') return [headerStubs[1]];
    return [];
  };
  root.querySelector = () => null;
  let markup = '';
  Object.defineProperty(root, 'innerHTML', {
    get: () => markup,
    set: (html) => {
      markup = html;
      for (const item of items) {
        const attr = item.dataset.rtNode != null ? 'data-rt-node' : 'data-rt-toggle';
        const value = item.dataset.rtNode != null ? item.dataset.rtNode : item.dataset.rtToggle;
        const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const match = new RegExp(`<button[^>]*${attr}="${escaped}"[^>]*tabindex="([^"]+)"`).exec(html);
        item.tabIndex = match ? match[1] : '-1';
        item.focused = false;
      }
    }
  });
  const ctl = V.createController({
    getTree: () => tree,
    getSelected: () => 'task-a#2',
    getCollapsed: () => collapsed,
    onToggle: (id) => { collapsed[id] = !collapsed[id]; }
  });
  ctl.mount(root);
  const press = (key, target) => root.handlers.keydown({
    key, target, preventDefault: () => {}
  });
  const visible = (item) => !item.closest('[hidden]');
  const assertSingleVisibleStop = (label) => {
    const stops = items.filter((item) => item.tabIndex === '0');
    assert.equal(stops.length, 1, `${label}: exactly one tab stop`);
    assert.ok(visible(stops[0]), `${label}: tab stop is visible`);
  };

  press('ArrowLeft', items[1]);
  assert.equal(collapsed['task-a'], true, 'ArrowLeft collapses the branch');
  press('ArrowDown', items[1]);
  assert.equal(items[2].tabIndex, '0', 'first ArrowDown reaches the visible toggle');
  assertSingleVisibleStop('after first ArrowDown');
  press('ArrowDown', items[2]);
  assert.equal(items[4].tabIndex, '0', 'second ArrowDown reaches the reviewer, which stays visible');
  assertSingleVisibleStop('after second ArrowDown');
  press('ArrowDown', items[4]);
  assert.equal(items[5].tabIndex, '0', 'third ArrowDown skips only the hidden child');
  assertSingleVisibleStop('after third ArrowDown');
  press('End', items[2]);
  assert.equal(items[5].tabIndex, '0', 'End reaches the last visible card');
  ctl.update(fixtureTree({ now: '2026-12-15T10:12:00.000Z' }));
  assert.equal(items[5].tabIndex, '0', 'repaint retains the current roving item');
  assertSingleVisibleStop('after repaint');
  assert.deepEqual(headerStubs.flatMap((h) => h.stamped), [], 'header buttons stay out of the roving order');
  ctl.destroy();
});

/* RT4b: the tree follows the Agent Tree reference — orchestrator root card,
   branch roll-ups, header dialog, settle animation, permanent orchestration
   panels, equal widths. */

function rt4bCostInput() {
  const input = fixtureInput();
  input.tasks['task-a'].costUsd = 0.10;
  input.tasks['task-a'].attempts[0].costUsd = 0.05;
  input.tasks['task-c'].costUsd = 0.04;
  return input;
}

test('RT4b: parents show the branch total with a partial label; leaves show their own cost', () => {
  const tree = M.buildRunTree(rt4bCostInput(), { objectiveId: 'plan-demo-pricing', now: NOW });
  assert.equal(V.nodeHasKids(tree, V.nodeById(tree, 'task-a#1')), false, 'a retry predecessor is a leaf card');
  assert.equal(V.nodeHasKids(tree, V.nodeById(tree, 'task-a#2')), true, 'the retry successor owns the child task');
  const out = V.renderTree(tree, { selectedId: null, collapsed: {} });
  assert.ok(out.includes('$0.14 branch partial (2 of 3)'), 'parent card rolls up its branch with a partial label');
  assert.ok(out.includes('cost <b>$0.04</b>'), 'leaf card shows its own cost');
  assert.ok(out.includes('cost <b>not recorded</b>'), 'a leaf without cost stays explicit');
  assert.ok(out.includes('cost <b>$0.05</b>'), 'the retry-chain leaf shows its own cost, never the branch roll-up');
  assert.ok(!out.includes('$0.19 branch partial (3 of 4)'), 'no leaf card carries branch wording');

  const bare = V.renderTree(fixtureTree(), { selectedId: null, collapsed: {} });
  assert.ok(bare.includes('cost <b>branch not recorded</b>'), 'a parent with no recorded costs says so');
});

test('RT4b fix3 S2: a leaf retry predecessor carries no child-connector dot', () => {
  const tree = fixtureTree();
  assert.equal(V.nodeHasKids(tree, V.nodeById(tree, 'task-a#1')), false, 'the failed retry predecessor is a leaf card');
  assert.equal(V.nodeHasKids(tree, V.nodeById(tree, 'task-a#2')), true, 'the retry successor owns the child task');
  const out = V.renderTree(tree, { selectedId: null, collapsed: {} });
  const btnTag = (id) => {
    const i = out.indexOf(`data-rt-node="${id}"`);
    assert.ok(i >= 0, `${id} renders`);
    return out.slice(out.lastIndexOf('<button', i), out.indexOf('>', i));
  };
  assert.ok(!btnTag('task-a#1').includes('has-kids'), 'leaf retry predecessor has no child dot');
  assert.ok(btnTag('task-a#2').includes('has-kids'), 'the branch owner keeps the child dot');
  assert.ok(btnTag('task-c#1').includes('has-kids') === false, 'the childless leaf has no child dot');
});

test('RT4b fix3 S3: empty states render only the bare root, no placeholder copy', () => {
  const forbidden = ['No objective recorded', 'Run Tree follows the recorded plans',
    'No recorded objective found', 'No tasks recorded', 'rt-empty'];
  for (const empty of [null, undefined, { nodes: [], warnings: ['No recorded objective found'] }]) {
    const out = V.renderTree(empty, { selectedId: null, collapsed: {} });
    assert.equal(out, '<section class="rt" data-rt-root aria-label="Run Tree"></section>', 'empty state is the bare root');
    for (const s of forbidden) assert.ok(!out.includes(s), `empty root carries no "${s}"`);
  }
  // Warnings stay in the model output; the view just does not print them.
  const bare = M.buildRunTree({ tasks: {}, coordination: null, gates: [], plans: [] }, {});
  assert.ok((bare.warnings || []).includes('No recorded objective found'), 'the model keeps the warning');
  assert.equal(V.renderTree(bare, { selectedId: null, collapsed: {} }),
    '<section class="rt" data-rt-root aria-label="Run Tree"></section>', 'the warning never prints');
});

test('RT4b fix3 S3: an objective with 0 attempts renders the card and summary, no placeholder', () => {
  const input = {
    tasks: {},
    coordination: { handoffs: [], recent: [] },
    gates: [],
    plans: [{
      id: 'o-empty', revision: 1, project: 'demo-app', objective: 'Empty objective',
      state: 'executing', orchestrator: { agent: 'claude', model: 'claude-opus-4-5' },
      updatedAt: NOW, tasks: []
    }]
  };
  const tree = M.buildRunTree(input, { objectiveId: 'o-empty', now: NOW });
  assert.ok(tree.objective, 'the objective is recorded');
  assert.equal((tree.nodes || []).length, 0, 'zero attempts');
  const out = V.renderTree(tree, { selectedId: null, collapsed: {} });
  for (const s of ['No objective recorded', 'Run Tree follows the recorded plans',
    'No recorded objective found', 'No tasks recorded', 'rt-empty']) {
    assert.ok(!out.includes(s), `objective-only state carries no "${s}"`);
  }
  assert.ok(out.includes('Empty objective'), 'the objective card renders');
  assert.ok(out.includes('data-rt-objective'), 'the objective card renders');
  assert.ok(out.includes('rt-summary'), 'the summary strip renders');
});

test('RT4b fix3 S3: a later render with an objective fills the same mounted root', () => {
  const ctl = V.createController({
    getTree: () => null,
    onSelect: () => {},
    getSelected: () => null,
    getCollapsed: () => ({}),
    onToggle: () => {}
  });
  const root = fakeEl();
  ctl.mount(root);
  assert.equal(root.innerHTML, '<section class="rt" data-rt-root aria-label="Run Tree"></section>', 'empty root mounts');
  ctl.update(fixtureTree());
  assert.ok(root.innerHTML.includes('data-rt-node="task-a#1"'), 'cards fill the same root after the objective lands');
  assert.ok(root.innerHTML.includes('data-rt-objective'), 'the objective card fills the same root');
  ctl.destroy();
});

test('RT4b fix3: the fold toggle uses the singular for one sub-agent', () => {
  const tree = fixtureTree();
  const list = V.nodesForTask(tree, 'task-a');
  assert.equal(V.foldLabel('task-a', list, 1, true).label, 'Show 1 sub-agent of agy', 'singular for one');
  assert.equal(V.foldLabel('task-a', list, 2, true).label, 'Show 2 sub-agents of agy', 'plural otherwise');
  assert.equal(V.foldLabel('task-a', list, 2, false).label, 'Hide 2 sub-agents of agy', 'plural on Hide too');
});

test('RT4b: header gains an agents tile; Needs-you and Failed are dialog buttons', () => {
  const tree = fixtureTree();
  const out = V.renderTree(tree, { selectedId: null, collapsed: {} });
  assert.ok(out.includes('data-rt-goto="agents"'), 'agents tile jumps to the first attempt');
  assert.ok(out.includes('Agents · 5 attempts'), 'agents tile is labelled with its count');
  assert.ok(out.includes('5 attempts'), 'agents tile counts attempts');
  assert.ok(out.includes('data-rt-dialog="decisions"'), 'Needs you opens a dialog');
  assert.ok(out.includes('data-rt-dialog="failed"'), 'Failed opens a dialog');
  assert.ok(out.includes('aria-haspopup="dialog"'), 'dialog buttons advertise the dialog');
  assert.ok(out.includes('aria-expanded="false"'), 'dialog buttons report their state');
  assert.ok(!out.includes('data-rt-goto="decisions"'), 'Needs you no longer jumps');
  assert.ok(!out.includes('data-rt-goto="failed"'), 'Failed no longer jumps');
});

test('RT4b: dialogs carry the recorded question or reason and no action buttons', () => {
  const tree = fixtureTree();
  const needs = V.renderDialog(tree, 'decisions');
  assert.ok(needs.includes('role="dialog"'), 'dialog role');
  assert.ok(needs.includes('Approve checkout API schema change?'), 'recorded gate question');
  assert.ok(needs.includes('Show in inspector'), 'inspector link per card');
  const failed = V.renderDialog(tree, 'failed');
  assert.ok(failed.includes('pricing tier assertion failed'), 'recorded failure reason');
  for (const html of [needs, failed]) {
    const buttons = [...html.matchAll(/<button[^>]*>([^<]*)</g)].map((m) => m[1]);
    assert.ok(buttons.length > 0, 'dialog offers controls');
    for (const label of buttons) {
      assert.ok(['Close', 'Show in inspector'].includes(label), `dialog button is read-only, got "${label}"`);
    }
  }
  assert.equal(V.renderDialog(tree, 'running'), '', 'other kinds render nothing');
});

test('RT4b: dialog opens, Esc closes it, and the inspector link selects the card', () => {
  const selected = [];
  const focused = [];
  const tree = fixtureTree();
  const collapsed = {};
  const ctl = V.createController({
    getTree: () => tree,
    onSelect: (node) => selected.push(node.id),
    getSelected: () => null,
    getCollapsed: () => collapsed,
    onToggle: () => {}
  });
  const root = fakeEl();
  root.querySelector = (sel) => {
    if (sel === '[data-rt-dialog-close]') return { focus: () => focused.push('close') };
    if (sel === '[data-rt-dialog="decisions"]') return { focus: () => focused.push('tile') };
    return null;
  };
  ctl.mount(root);
  const tile = { dataset: { rtDialog: 'decisions' }, focus: () => focused.push('tile') };
  const click = (target) => root.handlers.click({
    target: { closest: (s) => (s === '[data-rt-dialog]' ? tile : null) },
    stopPropagation: () => {}
  });
  tile.closest = (s) => (s === '[data-rt-dialog]' ? tile : null);
  click(tile);
  assert.ok(root.innerHTML.includes('data-rt-dialog-open="decisions"'), 'dialog opens');
  assert.ok(root.innerHTML.includes('aria-expanded="true"'), 'tile reports the open dialog');
  assert.deepEqual(focused, ['close'], 'first control focused on open');

  const inspectBtn = { dataset: { rtInspect: 'task-b#1' } };
  root.handlers.click({
    target: { closest: (s) => (s === '[data-rt-inspect]' ? inspectBtn : null) },
    stopPropagation: () => {}
  });
  assert.deepEqual(selected, ['task-b#1'], 'inspector link selects the card');
  assert.ok(!root.innerHTML.includes('data-rt-dialog-open'), 'dialog closes after choosing');

  click(tile);
  assert.ok(root.innerHTML.includes('data-rt-dialog-open="decisions"'), 'dialog reopens');
  root.handlers.keydown({
    key: 'Escape',
    target: { closest: (s) => (s === '[data-rt-dialog-open]' ? {} : null) },
    preventDefault: () => {}, stopPropagation: () => {}
  });
  assert.ok(!root.innerHTML.includes('data-rt-dialog-open'), 'Esc closes the dialog');
  assert.deepEqual(focused.slice(-1), ['tile'], 'focus returns to the invoking tile');
  ctl.destroy();
});

function settleInput(childLifecycle, childState) {
  const at = (t) => `2026-12-15T${t}.000Z`;
  const tasks = {
    'task-p': {
      id: 'task-p', objectiveId: 'o-settle', project: 'demo-app', label: 'Parent work',
      agent: 'codex', model: 'gpt-5.4', lifecycle: 'completed', state: 'completed', accepted: true,
      attempt: 1, attemptId: 'task-p#1', startedAt: at('10:00:00'), endedAt: at('10:04:00'),
      dependsOn: [], attempts: []
    },
    'task-k': {
      id: 'task-k', objectiveId: 'o-settle', project: 'demo-app', label: 'Child work',
      agent: 'pi', model: 'm', lifecycle: childLifecycle, state: childState,
      attempt: 1, attemptId: 'task-k#1', startedAt: at('10:01:00'),
      endedAt: childLifecycle === 'completed' ? at('10:05:00') : null,
      dependsOn: ['task-p'], attempts: []
    }
  };
  return {
    tasks,
    coordination: { handoffs: [{ id: 'h', objectiveId: 'o-settle', project: 'demo-app', objective: 'Settle loop', lastAt: at('10:06:00') }], recent: [] },
    gates: [],
    plans: [{
      id: 'o-settle', revision: 1, project: 'demo-app', objective: 'Settle loop', state: 'executing',
      orchestrator: { agent: 'claude', model: 'claude-opus-4-5' }, updatedAt: at('10:06:00'),
      tasks: [
        { id: 'task-p', state: 'accepted', dependsOn: [] },
        { id: 'task-k', state: childState, dependsOn: ['task-p'] }
      ]
    }]
  };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('RT4b: settle folds a finished branch on its own; totals, history and selection survive', async () => {
  const running = M.buildRunTree(settleInput('running', 'running'), { objectiveId: 'o-settle', now: '2026-12-15T10:06:00.000Z' });
  const done = M.buildRunTree(settleInput('completed', 'completed'), { objectiveId: 'o-settle', now: '2026-12-15T10:06:00.000Z' });
  assert.deepEqual(V.settleCandidates(running, done), ['task-p'], 'pure detection names the finished branch');
  assert.deepEqual(V.settleCandidates(done, done), [], 'no transition means no settle');

  const collapsed = {};
  let current = running;
  const ctl = V.createController({
    getTree: () => current,
    onSelect: () => {},
    getSelected: () => 'task-k#1',
    getCollapsed: () => collapsed,
    onToggle: (id) => { collapsed[id] = !collapsed[id]; },
    settleMs: 5
  });
  ctl.mount(fakeEl());
  ctl.update(running);
  assert.ok(!ctl.state.root.innerHTML.includes('is-settling'), 'nothing settles on first paint');
  current = done;
  ctl.update(done);
  assert.ok(ctl.state.root.innerHTML.includes('is-settling'), 'cards fade while the connector retracts');
  await sleep(30);
  assert.equal(collapsed['task-p'], true, 'branch folds on its own after the fade');
  const html = ctl.state.root.innerHTML;
  assert.ok(html.includes('aria-expanded="false"'), 'toggle reports the fold');
  assert.ok(html.includes('+1 >'), 'folded toggle reads like the reference');
  assert.ok(html.includes('data-rt-node="task-p#1"'), 'branch root stays in history');
  assert.ok(html.includes('data-rt-node="task-k#1"') || html.includes('rt-kids" hidden'), 'child history is kept, hidden');
  assert.ok(html.includes('is-selected'), 'selection survives the settle');
  const sum = (h) => h.slice(h.indexOf('rt-summary'), h.indexOf('rt-objective'));
  assert.equal(sum(html), sum(V.renderTree(done, { selectedId: 'task-k#1', collapsed: {} })), 'summary totals never come from the visible DOM');
  ctl.destroy();
});

test('RT4b: settle is immediate and animation-free under reduced motion', async () => {
  const running = M.buildRunTree(settleInput('running', 'running'), { objectiveId: 'o-settle', now: '2026-12-15T10:06:00.000Z' });
  const done = M.buildRunTree(settleInput('completed', 'completed'), { objectiveId: 'o-settle', now: '2026-12-15T10:06:00.000Z' });
  const savedWindow = globalThis.window;
  globalThis.window = { matchMedia: () => ({ matches: true }) };
  try {
    const collapsed = {};
    const ctl = V.createController({
      getTree: () => done,
      onSelect: () => {},
      getSelected: () => null,
      getCollapsed: () => collapsed,
      onToggle: (id) => { collapsed[id] = !collapsed[id]; },
      settleMs: 5000
    });
    ctl.mount(fakeEl());
    ctl.update(running);
    ctl.update(done);
    assert.equal(collapsed['task-p'], true, 'same end state, folded at once');
    assert.ok(!ctl.state.root.innerHTML.includes('is-settling'), 'no animation markup under reduced motion');
    ctl.destroy();
  } finally {
    if (savedWindow === undefined) delete globalThis.window;
    else globalThis.window = savedWindow;
  }
});

test('RT4b: a branch containing a Failed attempt never auto-folds', async () => {
  const tree = fixtureTree();
  const finished = M.buildRunTree((() => {
    const input = fixtureInput();
    input.tasks['task-c'].lifecycle = 'completed';
    input.tasks['task-c'].state = 'completed';
    input.tasks['task-c'].endedAt = '2026-12-15T10:09:00.000Z';
    input.tasks['task-r'].lifecycle = 'completed';
    input.tasks['task-r'].state = 'completed';
    input.tasks['task-r'].endedAt = '2026-12-15T10:09:30.000Z';
    return input;
  })(), { objectiveId: 'plan-demo-pricing', now: NOW });
  assert.deepEqual(V.settleCandidates(tree, finished), [], 'failed task-a#1 keeps the branch open');
  const collapsed = {};
  const ctl = V.createController({
    getTree: () => finished,
    onSelect: () => {},
    getSelected: () => null,
    getCollapsed: () => collapsed,
    onToggle: (id) => { collapsed[id] = !collapsed[id]; },
    settleMs: 5
  });
  ctl.mount(fakeEl());
  ctl.update(tree);
  ctl.update(finished);
  await sleep(30);
  assert.deepEqual(collapsed, {}, 'no auto-fold while a Failed attempt sits in the branch');
  ctl.destroy();
});

/* RT4b fix B1: the settle fold never fired in the real app. The pure
 * detection works (settleCandidates names the branch), but the app wiring
 * lost the diff two ways: runtreeAfterRender destroyed the controller on
 * every Architecture repaint (world.innerHTML detaches the mount, so the
 * previous painted tree was lost), and mount() followed by update(tree)
 * diffed the new tree against itself. Both compared a tree with itself, so
 * the fold never fired outside stub-driven controller tests. This test goes
 * through the real app functions (runtreeBuild + runtreeAfterRender,
 * evaluated standalone from source) with the exact repro snapshots:
 * snapshot 1 has task-a running with child task-c and reviewer task-r,
 * snapshot 2 turns task-a accepted. */

// Repro-shaped snapshots (tasks/reports/run-tree-rt4b-repro/settle.mjs):
// arrays, no plans, coordination with recorded Hermes/JEV.
function rt4bFixSnap(aRun) {
  return {
    tasks: [
      { id: 'task-a', objectiveId: 'plan-demo-pricing', project: 'demo-app', label: 'Build pricing table component', agent: 'agy', model: 'gemini-4', lifecycle: aRun ? 'running' : 'completed', state: aRun ? 'running' : 'completed', accepted: !aRun, attempt: 2, attemptId: 'task-a#2', startedAt: '2026-12-15T10:02:30.000Z', endedAt: aRun ? null : '2026-12-15T10:05:30.000Z', dependsOn: [], attempts: [] },
      { id: 'task-c', objectiveId: 'plan-demo-pricing', project: 'demo-app', label: 'Add pricing integration tests', agent: 'pi', model: 'claude-sonnet-4-5', lifecycle: 'completed', state: 'completed', attempt: 1, attemptId: 'task-c#1', startedAt: '2026-12-15T10:06:00.000Z', endedAt: '2026-12-15T10:09:00.000Z', dependsOn: ['task-a'], attempts: [] },
      { id: 'task-r', objectiveId: 'plan-demo-pricing', project: 'demo-app', label: 'Independent review of pricing table', agent: 'pi', model: 'kimi-k2', lifecycle: 'completed', state: 'completed', attempt: 1, attemptId: 'task-r#1', startedAt: '2026-12-15T10:07:00.000Z', endedAt: '2026-12-15T10:09:30.000Z', dependsOn: [], reviewOf: { taskId: 'task-a', attemptId: 'task-a#2' }, attempts: [] }
    ],
    gates: [],
    coordination: {
      handoffs: [{ id: 'demo-app/plan-demo-pricing/corr-1', objectiveId: 'plan-demo-pricing', project: 'demo-app', objective: 'Fix the pricing page', lastAt: '2026-12-15T10:08:00.000Z' }],
      recent: [],
      hermes: { observed: true, state: 'active', stateLabel: 'Coordinating', tone: 'ok', detail: 'recorded' },
      jev: { observed: true, state: 'accepted', stateLabel: 'Accepted', tone: 'ok', detail: 'recorded check' }
    }
  };
}

// The real app functions with a stub browser/store surface. world.repaint()
// mirrors renderArchitecture(): it replaces world.innerHTML, detaching the
// previous mount. NOTE: the eval() calls below are direct calls in this same
// scope (never aliased or wrapped): only a direct eval closes over these
// stub consts, so the evaluated production functions see the stubbed globals.
function rt4bFixWiring(opts = {}) {
  const harness = { snap: null };
  const LIVE = {
    scopeTasks: () => harness.snap.tasks,
    reviewGate: () => ({ gates: [] })
  };
  const execStore = () => ({});
  const execCurrentScope = () => 'demo-app/plan-demo-pricing';
  const execCoordinationSummary = () => harness.snap.coordination;
  const archProject = () => null;
  const ARCH_PROJECT = null;
  const S = {};
  const archSaveView = () => {};
  const selectArchNode = () => { throw new Error('no selection expected'); };
  const archOpenDrawer = () => { throw new Error('no drawer expected'); };
  const esc = (s) => String(s == null ? '' : s);
  const ARCH_UI = { fleetView: 'runtree', viewKey: 'rt4b-fix', runtree: { collapsed: {} }, selection: null, drawerOpener: null };
  const RUNTREE = { tree: null, error: '' };
  let RUNTREE_CTRL = null;
  const world = {
    dataset: {},
    mount: null,
    querySelector: (sel) => (sel === '#arch-runtree' ? world.mount : null),
    appendChild: (c) => { world.mount = c; c.isConnected = true; return c; },
    repaint: () => { if (world.mount) world.mount.isConnected = false; world.mount = null; }
  };
  const rootEl = fakeEl();
  const document = {
    activeElement: null,
    querySelector: (sel) => (sel === '#arch-world' ? world : sel === '#arch-root' ? rootEl : null),
    createElement: () => { const el = fakeEl(); el.isConnected = true; return el; }
  };
  const window = { RUN_TREE_VIEW: V, RUN_TREE_MODEL: M, matchMedia: () => ({ matches: !!opts.reducedMotion }) };
  const runtreeMod = eval(fnExpr(extractFn(app, 'runtreeMod')));
  const runtreeModelMod = eval(fnExpr(extractFn(app, 'runtreeModelMod')));
  const runtreeResolveOrchestrator = eval(fnExpr(extractFn(app, 'runtreeResolveOrchestrator')));
  const runtreeBuild = eval(fnExpr(extractFn(app, 'runtreeBuild')));
  const runtreeSelectedNode = eval(fnExpr(extractFn(app, 'runtreeSelectedNode')));
  const runtreeSelectNode = eval(fnExpr(extractFn(app, 'runtreeSelectNode')));
  const runtreeToggle = eval(fnExpr(extractFn(app, 'runtreeToggle')));
  const runtreeGetCollapsed = eval(fnExpr(extractFn(app, 'runtreeGetCollapsed')));
  const runtreeGetSelected = eval(fnExpr(extractFn(app, 'runtreeGetSelected')));
  const runtreeSyncSelection = eval(fnExpr(extractFn(app, 'runtreeSyncSelection')));
  const runtreeAfterRender = eval(fnExpr(extractFn(app, 'runtreeAfterRender')));
  const runtreeActive = eval(fnExpr(extractFn(app, 'runtreeActive')));
  const runtreeAfterPaint = eval(fnExpr(extractFn(app, 'runtreeAfterPaint')));
  const execRerenderInspector = () => {};
  void runtreeSelectNode;
  void runtreeActive;
  void execRerenderInspector;
  return {
    harness,
    ARCH_UI,
    get ctrl() { return RUNTREE_CTRL; },
    render() { runtreeAfterRender(); },
    repaint() { world.repaint(); },
    afterPaint() { runtreeAfterPaint(); }
  };
}

test('RT4b fix B1: settle folds through runtreeAfterRender across an Architecture repaint', async () => {
  const w = rt4bFixWiring();
  w.harness.snap = rt4bFixSnap(true);
  w.render();
  assert.ok(w.ctrl, 'app wiring mounts a controller');
  assert.deepEqual(w.ctrl.state.settling, [], 'first paint never settles');
  assert.deepEqual(
    w.ctrl.state.tree.nodes.map((n) => n.id + '=' + n.status).sort(),
    ['task-a#2=running', 'task-c#1=done', 'task-r#1=done'],
    'repro snapshot 1 statuses');
  assert.equal(taskToggleText(w.ctrl.state.root.innerHTML, 'task-a'), '1 v', 'branch open while the owner runs');
  const first = w.ctrl;
  // renderArchitecture() rebuilds #arch-world between the snapshots.
  w.repaint();
  w.harness.snap = rt4bFixSnap(false);
  w.render();
  assert.equal(w.ctrl, first, 'the live controller survives the repaint with its previous tree');
  assert.deepEqual(
    w.ctrl.state.tree.nodes.map((n) => n.id + '=' + n.status).sort(),
    ['task-a#2=accepted', 'task-c#1=done', 'task-r#1=done'],
    'repro snapshot 2 statuses');
  assert.deepEqual(w.ctrl.state.settling, ['task-a'], 'the app diff names the finished branch');
  assert.ok(w.ctrl.state.root.innerHTML.includes('is-settling'), 'cards fade while the connector retracts');
  assert.equal(taskToggleText(w.ctrl.state.root.innerHTML, 'task-a'), '1 v', 'toggle still open during the fade');
  await sleep(700);
  assert.equal(w.ARCH_UI.runtree.collapsed['task-a'], true, 'branch folds on its own after the fade');
  const html = w.ctrl.state.root.innerHTML;
  assert.equal(taskToggleText(html, 'task-a'), '+1 >', 'folded toggle counts workers only');
  assert.ok(html.includes('data-rt-node="task-r#1"'), 'reviewer card stays in the tree');
  const block = hiddenKidsBlock(html);
  assert.ok(block.includes('data-rt-node="task-c#1"'), 'child hides with the folded branch');
  assert.ok(!block.includes('data-rt-node="task-r#1"'), 'reviewer stays outside the hidden container');
  const sum = (h) => h.slice(h.indexOf('rt-summary'), h.indexOf('rt-objective'));
  assert.equal(sum(html), sum(V.renderTree(w.ctrl.state.tree, { selectedId: null, collapsed: {} })), 'summary totals never come from the visible DOM');
  w.ctrl.destroy();
});

test('RT4b fix B1: settle folds at once through the app wiring under reduced motion', () => {
  const savedWindow = globalThis.window;
  globalThis.window = { matchMedia: () => ({ matches: true }) };
  try {
    const w = rt4bFixWiring({ reducedMotion: true });
    w.harness.snap = rt4bFixSnap(true);
    w.render();
    w.repaint();
    w.harness.snap = rt4bFixSnap(false);
    w.render();
    assert.equal(w.ARCH_UI.runtree.collapsed['task-a'], true, 'same end state, folded at once');
    assert.ok(!w.ctrl.state.root.innerHTML.includes('is-settling'), 'no animation markup under reduced motion');
    assert.equal(taskToggleText(w.ctrl.state.root.innerHTML, 'task-a'), '+1 >', 'folded toggle counts workers only');
    assert.ok(w.ctrl.state.root.innerHTML.includes('data-rt-node="task-r#1"'), 'reviewer card stays in the tree');
    w.ctrl.destroy();
  } finally {
    if (savedWindow === undefined) delete globalThis.window;
    else globalThis.window = savedWindow;
  }
});

test('RT4b fix3 S1: a live tick mid-fade does not cancel the settle fold', async () => {
  const w = rt4bFixWiring();
  w.harness.snap = rt4bFixSnap(true);
  w.render();
  w.repaint();
  w.harness.snap = rt4bFixSnap(false);
  w.render();
  assert.deepEqual(w.ctrl.state.settling, ['task-a'], 'the app diff names the finished branch');
  assert.ok(w.ctrl.state.root.innerHTML.includes('is-settling'), 'cards fade while the connector retracts');
  await sleep(100);
  // A live tick lands 100 ms into the 450 ms fade with no new transition.
  w.afterPaint();
  assert.deepEqual(w.ctrl.state.settling, ['task-a'], 'the in-flight branch survives the intermediate update');
  assert.ok(w.ctrl.state.root.innerHTML.includes('is-settling'), 'the fade continues after the tick');
  assert.equal(taskToggleText(w.ctrl.state.root.innerHTML, 'task-a'), '1 v', 'no snap back to the open toggle');
  await sleep(600);
  assert.equal(w.ARCH_UI.runtree.collapsed['task-a'], true, 'the branch still ends folded');
  assert.equal(taskToggleText(w.ctrl.state.root.innerHTML, 'task-a'), '+1 >', 'folded toggle counts workers only');
  assert.ok(w.ctrl.state.root.innerHTML.includes('data-rt-node="task-c#1"') || w.ctrl.state.root.innerHTML.includes('rt-kids" hidden'), 'child history is kept, hidden');
  w.ctrl.destroy();
});

/* RT4b fix 2 (operator rule, 2026-12-16): only worker attempt cards move.
 * The reviewer stays visible, selectable, focusable and in the roving tab
 * order while its owner's branch folds, and the `+N` toggle counts workers
 * only. A reviewer whose target is itself a folded worker stays visible in
 * the owner's review strip instead of hiding with the child. */

test('RT4b fix2: fold membership and the +N count are workers only', () => {
  const tree = fixtureTree();
  assert.deepEqual(
    V.branchMemberIds(tree, 'task-a').sort(),
    ['task-a#1', 'task-a#2', 'task-c#1'],
    'branch members exclude the reviewer');
  assert.equal(V.hiddenCountFor(tree, 'task-a'), 1, 'the +N count excludes the reviewer');
  const shut = V.renderTree(tree, { selectedId: null, collapsed: { 'task-a': true } });
  assert.equal(taskToggleText(shut, 'task-a'), '+1 >', 'folded toggle counts the worker child only');
  assert.ok(shut.includes('aria-label="Show 1 sub-agent of agy"'), 'accessible name counts the worker child only');
  const block = hiddenKidsBlock(shut);
  assert.ok(block.includes('data-rt-node="task-c#1"'), 'worker child hides with the branch');
  assert.ok(!block.includes('data-rt-node="task-r#1"'), 'reviewer never hides with the branch');
  assert.ok(shut.includes('data-rt-node="task-r#1"'), 'reviewer stays rendered while the branch folds');
  assert.ok(shut.includes('reviews task-a#2'), 'reviewer keeps its recorded target link');
  const visible = V.visibleNodes(tree, { 'task-a': true }).map((e) => e.node.id);
  assert.ok(visible.includes('task-r#1'), 'reviewer stays in the roving order while the branch folds');
  assert.ok(!visible.includes('task-c#1'), 'the folded worker leaves the roving order');
});

test('RT4b fix2: a reviewer of a folded worker stays visible in the owner strip', () => {
  const input = fixtureInput();
  input.tasks['task-r'].reviewOf = { taskId: 'task-c', attemptId: 'task-c#1' };
  const tree = M.buildRunTree(input, { objectiveId: 'plan-demo-pricing', now: NOW });
  assert.equal(V.hiddenCountFor(tree, 'task-a'), 1, 'the +N count still excludes the reviewer');
  const shut = V.renderTree(tree, { selectedId: null, collapsed: { 'task-a': true } });
  assert.equal(taskToggleText(shut, 'task-a'), '+1 >', 'folded toggle still counts the worker child only');
  assert.ok(shut.includes('data-rt-node="task-r#1"'), 'reviewer of the folded child stays rendered');
  assert.ok(shut.includes('reviews task-c#1'), 'reviewer keeps its link to the folded child');
  assert.ok(!hiddenKidsBlock(shut).includes('data-rt-node="task-r#1"'), 'reviewer stays outside the hidden container');
  const visible = V.visibleNodes(tree, { 'task-a': true }).map((e) => e.node.id);
  assert.deepEqual(visible, ['task-a#1', 'task-a#2', 'task-r#1', 'task-b#1'], 'reviewer keeps its roving stop');
});

test('RT4b fix2: settle through the app wiring leaves the reviewer rendered, focusable and selectable', async () => {
  const w = rt4bFixWiring();
  w.harness.snap = rt4bFixSnap(true);
  w.render();
  w.repaint();
  w.harness.snap = rt4bFixSnap(false);
  w.render();
  assert.deepEqual(w.ctrl.state.settling, ['task-a'], 'the app diff still names the finished worker branch');
  await sleep(700);
  assert.equal(w.ARCH_UI.runtree.collapsed['task-a'], true, 'branch folds on its own after the fade');
  const html = w.ctrl.state.root.innerHTML;
  const tree = w.ctrl.state.tree;
  const collapsed = w.ARCH_UI.runtree.collapsed;
  assert.ok(html.includes('data-rt-node="task-a#2"'), 'owner attempt stays visible');
  assert.ok(html.includes('data-rt-node="task-r#1"'), 'reviewer stays rendered after the settle pass');
  assert.ok(!hiddenKidsBlock(html).includes('data-rt-node="task-r#1"'), 'reviewer stays outside the hidden container');
  assert.equal(taskToggleText(html, 'task-a'), '+1 >', 'toggle counts the worker child only');
  assert.equal(V.hiddenCountFor(tree, 'task-a'), 1, 'count excludes the reviewer through the same wiring');
  const order = V.visibleNodes(tree, collapsed).map((e) => e.node.id);
  assert.ok(order.includes('task-a#2') && order.includes('task-r#1'), 'owner and reviewer share the roving list, got ' + order.join(','));
  assert.ok(!order.includes('task-c#1'), 'the folded worker leaves the roving list');
  const reviewerBtn = new RegExp('<button[^>]*data-rt-node="task-r#1"[^>]*>');
  const btnMatch = html.match(reviewerBtn);
  assert.ok(btnMatch, 'reviewer renders as a card button');
  assert.match(btnMatch[0], /tabindex="-?\d"/, 'reviewer card stays focusable');
  const reviewer = V.nodeById(tree, 'task-r#1');
  assert.ok(reviewer, 'reviewer stays selectable from the recorded tree');
  const evidence = V.attemptInspector(reviewer, tree);
  assert.ok(evidence.includes('reviews') && evidence.includes('task-a#2'), 'inspector still links the reviewer to its target');
  const sum = (h) => h.slice(h.indexOf('rt-summary'), h.indexOf('rt-objective'));
  assert.equal(sum(html), sum(V.renderTree(tree, { selectedId: null, collapsed: {} })), 'summary totals never come from the visible DOM');
  w.ctrl.destroy();
});

test('RT4b fix2: settle at once through the app wiring under reduced motion', () => {
  const savedWindow = globalThis.window;
  globalThis.window = { matchMedia: () => ({ matches: true }) };
  try {
    const w = rt4bFixWiring({ reducedMotion: true });
    w.harness.snap = rt4bFixSnap(true);
    w.render();
    w.repaint();
    w.harness.snap = rt4bFixSnap(false);
    w.render();
    assert.equal(w.ARCH_UI.runtree.collapsed['task-a'], true, 'same end state, folded at once');
    const html = w.ctrl.state.root.innerHTML;
    assert.ok(!html.includes('is-settling'), 'no animation markup under reduced motion');
    assert.ok(html.includes('data-rt-node="task-a#2"'), 'owner attempt stays visible');
    assert.ok(html.includes('data-rt-node="task-r#1"'), 'reviewer stays visible with no animation');
    assert.ok(!hiddenKidsBlock(html).includes('data-rt-node="task-r#1"'), 'reviewer stays outside the hidden container');
    assert.equal(taskToggleText(html, 'task-a'), '+1 >', 'toggle counts the worker child only');
    w.ctrl.destroy();
  } finally {
    if (savedWindow === undefined) delete globalThis.window;
    else globalThis.window = savedWindow;
  }
});

test('RT4b: orchestration panels never fold or leave while workers do', () => {
  const tree = M.buildRunTree((() => {
    const input = fixtureInput();
    input.coordination.hermes = {
      observed: true, state: 'running', stateLabel: 'Dispatched', tone: 'cyan',
      active: true, detail: 'Fix the pricing page', handoffId: 'h-1', requires: []
    };
    input.coordination.jev = {
      observed: true, state: 'completed', stateLabel: 'JEV returned: accept', tone: 'mint',
      active: false, detail: 'verdict accept', requires: []
    };
    return input;
  })(), { objectiveId: 'plan-demo-pricing', now: NOW });
  for (const ui of [{ selectedId: null, collapsed: {} }, { selectedId: null, collapsed: { 'task-a': true } }]) {
    const out = V.renderTree(tree, ui);
    assert.ok(out.includes('data-rt-orch="orchestrator"'), 'orchestrator root card renders');
    assert.ok(out.includes('>claude<'), 'orchestrator names the applied agent');
    assert.ok(out.includes('claude-opus-4-5'), 'orchestrator names the applied model');
    assert.ok(out.includes('data-rt-orch="rt-orch-hermes"'), 'Hermes panel renders');
    assert.ok(out.includes('Dispatched'), 'Hermes shows its recorded state');
    assert.ok(out.includes('data-rt-orch="rt-orch-decision"'), 'decision panel renders');
    assert.ok(out.includes('JEV returned: accept'), 'decision shows its recorded state');
    assert.ok(out.includes('aria-label="Decision step:'), 'decision panel keeps one role label');
    assert.ok(out.includes('JEV · verdict accept'), 'the recorded source moves into the detail line');
    assert.ok(!out.includes('>JEV<'), 'the panel name never switches to the recorded source');
    assert.ok(out.includes('reviews task-a#2'), 'reviewer stays linked in the tree');
  }
  const shut = V.renderTree(tree, { selectedId: null, collapsed: { 'task-a': true, 'task-b': true } });
  const orchRow = shut.slice(shut.indexOf('data-rt-orch-row'), shut.indexOf('rt-cols'));
  assert.ok(!orchRow.includes('data-rt-toggle="'), 'no branch fold control touches the orchestration row');
  assert.ok(!orchRow.includes(' hidden'), 'orchestration panels are never hidden');
  assert.ok(!orchRow.includes('is-settling'), 'orchestration panels never settle away');

  const bare = V.renderTree(fixtureTree(), { selectedId: null, collapsed: {} });
  assert.ok(bare.includes('Not observed'), 'unobserved panels stay honest, never guessed');
  assert.ok(bare.includes('aria-label="Decision step:'), 'unobserved decision keeps the same role label');
  assert.ok(bare.includes('not recorded'), 'missing orchestrator model stays honest');
});

test('RT4b: equal widths — first level sits side by side from 560px', () => {
  const tree = fixtureTree();
  const laid = V.columnsFor(tree);
  assert.equal(laid.columns.length, 2, 'two first-level branches, side by side');
  assert.deepEqual(V.rootTaskIds(tree), ['task-a', 'task-b']);
  const out = V.renderTree(tree, { selectedId: null, collapsed: {} });
  assert.equal((out.match(/data-rt-col=/g) || []).length, 2, 'one column per first-level task');
  assert.match(css, /grid-auto-columns:minmax\(240px,1fr\)/, 'columns share equal widths');
  assert.match(css, /\.rt-card\{[^}]*width:100%/, 'cards fill their equal columns');
  assert.match(css, /\.rt-orch-row\{[^}]*grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/, 'orchestration row is three equal cards');
  assert.match(css, /\.rt-orch \.rt-row1\{[^}]*flex-wrap:wrap/, 'status chip wraps below the agent name instead of overlapping it');
  assert.match(css, /@media \(max-width:559px\)/, 'a single indented column below 560px');
});
