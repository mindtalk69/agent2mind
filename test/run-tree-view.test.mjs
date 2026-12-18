import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import '../public/run-tree-model.js';
import '../public/run-tree-layout.js';
import '../public/run-tree-view.js';

const M = globalThis.RUN_TREE_MODEL;
const V = globalThis.RUN_TREE_VIEW;
const L = globalThis.RUN_TREE_LAYOUT;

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
    'costSummaryLabel', 'nodeHasKids', 'nodeById', 'nodesForTask', 'orphanTaskIds', 'renderPanel', 'linkPath',
    'hiddenCountFor', 'firstMatch', 'renderTree', 'renderSummary',
    'renderObjective', 'renderEdges', 'attemptInspector', 'cardLabel', 'createController']) {
    assert.equal(typeof V[key], 'function', key);
  }
});

test('parallel root attempts share a tier below the orchestrator and Needs you is marked', () => {
  const tree = fixtureTree();
  const layout = L.orgLayout(tree);
  assert.equal(layout.boxes['task-a#1'].y, layout.boxes['task-b#1'].y);
  assert.ok(layout.boxes['task-a#1'].y > layout.root.y);
  const out = V.renderTree(tree, { selectedId: null, collapsed: {} });
  assert.match(out, /data-rt-orch="orchestrator"/);
  assert.match(out, /data-rt-panel="task-b#1"/);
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
  assert.ok(!collapsed.includes('data-rt-node="task-c#1"'), 'collapsed descendants leave layout');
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
  assert.ok(out.includes('data-from="orchestrator" data-to="task-o#1" data-kind="root"'), 'orphan hangs directly under the objective');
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
  assert.match(css, /@media \(max-width:559px\)/, 'shared narrow layout rules remain');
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
test('collapse removes exactly the counted worker panels and their links', () => {
  const tree = fixtureTree();
  const count = V.hiddenCountFor(tree, 'task-a');
  assert.equal(count, 1, 'toggle counts worker children only');
  const open = V.renderTree(tree);
  const shut = V.renderTree(tree, { collapsed: { 'task-a': true } });
  const panels = (markup) => [...markup.matchAll(/data-rt-node="([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(panels(open).filter((id) => !panels(shut).includes(id)), ['task-c#1']);
  assert.ok(!shut.includes('data-to="task-c#1"'));
  assert.ok(shut.includes('reviews task-a#2'), 'reviewer keeps its recorded target link');
});

test('root, parent, retry and review links connect panel centers with rounded orthogonal paths', () => {
  const layout = L.orgLayout(fixtureTree());
  const markup = V.renderEdges(layout);
  const paths = [...markup.matchAll(/data-from="([^"]+)" data-to="([^"]+)" data-kind="([^"]+)" class="([^"]+)" d="([^"]+)"/g)];
  const kinds = new Set();
  for (const [, from, to, kind, classes, d] of paths) {
    const a = from === 'orchestrator' ? layout.root : layout.boxes[from];
    const b = layout.boxes[to];
    kinds.add(kind);
    assert.ok(d.startsWith(`M${a.x + a.w / 2} ${a.y + a.h} `), d);
    assert.ok(d.endsWith(` V${b.y}`), d);
    if (a.x + a.w / 2 !== b.x + b.w / 2) assert.ok(d.includes(` ${b.x + b.w / 2} `), d);
    assert.equal(d.includes(' Q'), a.x + a.w / 2 !== b.x + b.w / 2);
    assert.equal(classes.includes('is-dashed'), kind === 'retry' || kind === 'review');
  }
  assert.deepEqual(kinds, new Set(['root', 'parent', 'retry', 'review']));
  assert.equal(V.linkPath({ x: 0, y: 0, w: 20, h: 20 }, { x: 0, y: 60, w: 20, h: 20 }), 'M10 20 V60');
});

test('full and compact panels render a logo, escaped text and full details on focus or hover', () => {
  const node = { ...fixtureTree().nodes[0], agent: 'a<&', model: 'm<&', title: 't<&', elapsedMs: 252000 };
  const box = { x: 0, y: 0, depth: 1, ...L.PANEL };
  const calls = [];
  const agentIcon = (agent, model) => {
    calls.push([agent, model]);
    return '<svg data-test-logo></svg>';
  };
  for (const compact of [false, true]) {
    for (const icon of [undefined, agentIcon]) {
      const markup = V.renderPanel(node, { ...box, compact }, { agentIcon: icon });
      assert.match(markup, /<button[^>]+data-rt-node=/);
      assert.match(markup, /a&lt;&amp;/);
      assert.match(markup, /m&lt;&amp;/);
      assert.match(markup, /t&lt;&amp;/);
      assert.match(markup, /04:12/);
      assert.match(markup, new RegExp(`#${node.attempt}<`));
      assert.match(markup, /rt-org-dot/);
      assert.doesNotMatch(markup, /[amt]<&/);
      assert.equal(markup.includes('rt-org-popover'), compact);
      assert.equal(markup.includes('data-test-logo'), !!icon);
      assert.equal(markup.includes('>A</span>'), !icon);
    }
  }
  assert.ok(calls.length >= 2);
  assert.ok(calls.every(([agent, model]) => agent === node.agent && model === node.model));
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

function motionHarness(t, { reduced = false, hidden = false, missing = false } = {}) {
  const tweens = [];
  const observers = [];
  const oldWindow = globalThis.window;
  const oldDocument = globalThis.document;
  globalThis.document = { hidden };
  globalThis.window = {
    matchMedia: () => ({ matches: reduced }),
    gsap: missing ? undefined : {
      to(value, vars) {
        const tween = {
          vars, killed: false,
          kill() { this.killed = true; },
          advance(progress) {
            value.progress = progress;
            vars.onUpdate();
            if (progress === 1 && vars.repeat !== -1) vars.onComplete?.();
          }
        };
        tweens.push(tween);
        return tween;
      }
    },
    ResizeObserver: class {
      constructor(callback) { this.callback = callback; observers.push(this); }
      observe(el) { this.el = el; }
      disconnect() { this.disconnected = true; }
    }
  };
  t.after(() => {
    if (oldWindow === undefined) delete globalThis.window;
    else globalThis.window = oldWindow;
    if (oldDocument === undefined) delete globalThis.document;
    else globalThis.document = oldDocument;
  });
  return { tweens, observers };
}

function motionMount() {
  const root = fakeEl();
  const elements = new Map();
  Object.defineProperty(root, 'innerHTML', {
    get() { return this.markup; },
    set(markup) {
      this.markup = markup;
      elements.clear();
      for (const [, name, encoded] of markup.matchAll(/data-rt-(panel|link|mask|packet|fx)="([^"]+)"/g)) {
        const id = encoded.replaceAll('&gt;', '>').replaceAll('&amp;', '&');
        const el = fakeEl();
        el.parentElement = { remove: () => el.remove() };
        el.style.setProperty = (key, value) => { el.style[key] = value; };
        el.attributes = {};
        el.setAttribute = (key, value) => { el.attributes[key] = value; };
        el.removeAttribute = (key) => { delete el.attributes[key]; };
        el.remove = () => { el.removed = true; };
        el.getTotalLength = () => 120;
        el.getPointAtLength = (x) => ({ x, y: 10 });
        el.dataset = { ['rt' + name[0].toUpperCase() + name.slice(1)]: id };
        elements.set(name + ':' + id, el);
      }
    }
  });
  root.querySelectorAll = (sel) => [...elements].filter(([name]) => sel === '[data-rt-' + name.split(':')[0] + ']')
    .map(([, el]) => el);
  return { root, elements };
}

const settleTree = (lifecycle, state) => M.buildRunTree(settleInput(lifecycle, state), { objectiveId: 'o-settle', now: NOW });

for (const mode of ['reduced', 'hidden', 'missing']) {
  test(`updates render the final state with animation disabled by ${mode}`, (t) => {
    const { tweens } = motionHarness(t, { [mode]: true });
    const running = settleTree('running', 'running');
    const done = settleTree('completed', 'completed');
    const { root } = motionMount();
    const ctl = V.createController({ getTree: () => running, onToggle: () => assert.fail('settle keeps the branch in place') });
    ctl.mount(root);
    ctl.update(done);
    assert.match(root.innerHTML, /is-settled[^>]*data-rt-panel="task-k#1"/);
    ctl.update({ ...done, nodes: done.nodes.map((n) => n.id === 'task-k#1' ? { ...n, status: 'cancelled' } : n) });
    assert.doesNotMatch(root.innerHTML, /data-rt-(panel|node)="task-k#1"/);
    assert.equal(tweens.length, 0);
    ctl.destroy();
  });
}

test('active links keep one packet, resize refits, and destroy kills the loops and disconnects', (t) => {
  const { tweens, observers } = motionHarness(t);
  const tree = fixtureTree();
  const { root, elements } = motionMount();
  root.clientWidth = 180;
  const ctl = V.createController({ getTree: () => tree });
  ctl.mount(root);
  assert.match(root.innerHTML, /--rt-scale:0\./);
  assert.equal(observers.length, 1);
  assert.equal(observers[0].el, root);
  const active = L.orgLayout(tree).links.filter(({ to }) => L.isActive(V.nodeById(tree, to).status));
  const packets = () => tweens.filter((tween) => tween.vars.repeat === -1 && !tween.killed);
  const first = packets();
  assert.equal(first.length, active.length);
  assert.equal([...elements.keys()].filter((key) => key.startsWith('packet:')).length, active.length);
  first[0].advance(.5);
  assert.equal(elements.get('packet:' + active[0].id).attributes.cx, 60);
  assert.ok(first.every(({ vars }) => vars.duration >= 1 && vars.duration <= 1.5));
  ctl.update(tree);
  assert.ok(first.every((tween) => tween.killed));
  assert.equal(packets().length, active.length);
  assert.equal(elements.get('packet:' + active[0].id).attributes.cx, 60, 'a refresh keeps packet progress');
  root.clientWidth = 3000;
  observers[0].callback();
  assert.match(root.innerHTML, /--rt-scale:1[;"]/);
  assert.equal(packets().length, active.length);
  ctl.destroy();
  assert.equal(packets().length, 0);
  assert.equal(observers[0].disconnected, true);
});

test('link draw precedes the drop, settle dims in place, and failure flashes once', (t) => {
  const { tweens } = motionHarness(t);
  const running = settleTree('running', 'running');
  const done = settleTree('completed', 'completed');
  const child = 'task-k#1';
  const withoutChild = { ...running, nodes: running.nodes.filter((n) => n.id !== child) };
  const { root, elements } = motionMount();
  const ctl = V.createController({ getTree: () => withoutChild });
  ctl.mount(root);
  let start = tweens.length;
  ctl.update(running);
  const draw = tweens.slice(start).find(({ vars }) => vars.duration === .32);
  const drop = tweens.slice(start).find(({ vars }) => vars.duration === .65 && vars.delay === .32);
  assert.ok(draw && drop);
  const edgeId = 'task-p#1>' + child;
  assert.equal(elements.get('mask:' + edgeId).attributes['stroke-dashoffset'], 1);
  assert.equal(elements.get('panel:' + child).style.transform, 'translateY(-16px)');
  draw.advance(1);
  drop.advance(1);
  assert.ok(elements.get('mask:' + edgeId).removed);
  assert.equal(elements.get('panel:' + child).style.opacity, 1);

  start = tweens.length;
  ctl.update(done);
  const settle = tweens.slice(start).find(({ vars }) => vars.duration === 1.1);
  assert.ok(settle);
  assert.equal(elements.get('panel:' + child).style['--rt-panel-opacity'], 1);
  settle.advance(1);
  assert.equal(elements.get('panel:' + child).style['--rt-panel-opacity'], .6);
  assert.equal(elements.get('fx:' + child).removed, true);
  assert.match(root.innerHTML, /data-rt-node="task-k#1"/);

  const failed = { ...running, nodes: running.nodes.map((n) => n.id === child
    ? { ...n, status: 'failed', tone: 'coral', statusLabel: 'Failed' } : n) };
  start = tweens.length;
  ctl.update(failed);
  const flash = tweens.slice(start).find(({ vars }) => vars.duration === .65);
  assert.ok(flash);
  assert.match(root.innerHTML, /tone-coral is-failed[^>]*data-rt-panel="task-k#1"/);
  const ring = elements.get('fx:' + child);
  ctl.update(failed);
  assert.ok(flash.killed && ring.removed, 'refresh clears the old effect');
  assert.ok(!elements.has('fx:' + child), 'unchanged status does not flash again');
  ctl.destroy();
});

function finishTransitions(tweens) {
  for (const tween of tweens) {
    if (!tween.killed && tween.vars.repeat !== -1) tween.advance(1);
  }
}

test('a failed panel stays when its retry appears', (t) => {
  const { tweens } = motionHarness(t);
  const retry = fixtureTree();
  const failed = { ...retry, nodes: [V.nodeById(retry, 'task-a#1')], edges: [] };
  const { root, elements } = motionMount();
  const ctl = V.createController({ getTree: () => failed });
  ctl.mount(root);
  assert.match(root.innerHTML, /data-rt-node="task-a#1"/);
  assert.doesNotMatch(root.innerHTML, /data-rt-node="task-a#2"/);
  ctl.update(retry);
  finishTransitions(tweens);
  assert.match(root.innerHTML, /tone-coral[^>]*is-failed[^>]*data-rt-panel="task-a#1"/);
  assert.match(root.innerHTML, /data-rt-node="task-a#1"/);
  assert.match(root.innerHTML, /data-rt-node="task-a#2"/);
  assert.ok(!elements.get('panel:task-a#1').removed);
  ctl.destroy();
});

test('settling preserves node, failed and attempt totals', (t) => {
  const { tweens } = motionHarness(t);
  const running = settleTree('running', 'running');
  const done = settleTree('completed', 'completed');
  const { root, elements } = motionMount();
  const ctl = V.createController({ getTree: () => running });
  ctl.mount(root);
  const totals = (tree) => [tree.nodes.length, tree.summary.failed, tree.summary.cost.attemptsTotal];
  const before = totals(running);
  const beforeSummary = V.renderSummary(running);
  assert.deepEqual(before, [2, 0, 2]);
  ctl.update(done);
  finishTransitions(tweens);
  assert.deepEqual(totals(done), before);
  for (const summary of [beforeSummary, V.renderSummary(done)]) {
    assert.match(summary, /<b>2<\/b><span>Agents · 2 attempts<\/span>/);
    assert.match(summary, /<b>0<\/b><span>Failed<\/span>/);
    assert.match(summary, /\b0 of 2 attempts\)/);
  }
  assert.match(root.innerHTML, /is-settled[^>]*data-rt-panel="task-k#1"/);
  assert.match(root.innerHTML, /data-rt-node="task-k#1"/);
  assert.ok(!elements.get('panel:task-k#1').removed);
  ctl.destroy();
});

test('selection follows a panel when a parent appears above it', (t) => {
  const { tweens } = motionHarness(t);
  const tree = settleTree('running', 'running');
  const child = 'task-k#1';
  const alone = { ...tree, nodes: [V.nodeById(tree, child)], edges: [] };
  const { root } = motionMount();
  const ctl = V.createController({ getTree: () => alone, getSelected: () => child });
  ctl.mount(root);
  const selected = /data-rt-node="task-k#1"[^>]*aria-selected="true"/;
  assert.match(root.innerHTML, selected);
  assert.ok(L.orgLayout(tree).boxes[child].y > L.orgLayout(alone).boxes[child].y);
  ctl.update(tree);
  finishTransitions(tweens);
  assert.match(root.innerHTML, /data-rt-node="task-p#1"[^>]*aria-selected="false"/);
  assert.match(root.innerHTML, selected);
  ctl.destroy();
});

test('reduced motion keeps the hidden worker’s reviewer tabbable and linked', (t) => {
  const { tweens } = motionHarness(t, { reduced: true });
  const { tasks } = fixtureInput();
  tasks['task-r'].reviewOf = { taskId: 'task-c', attemptId: 'task-c#1' };
  const tree = fixtureTree({ tasks });
  const collapsed = {};
  const { root } = motionMount();
  const ctl = V.createController({ getTree: () => tree, getCollapsed: () => collapsed, getSelected: () => 'task-r#1' });
  ctl.mount(root);
  assert.match(root.innerHTML, /data-rt-node="task-c#1"/);
  collapsed['task-a'] = true;
  ctl.update(tree);
  assert.doesNotMatch(root.innerHTML, /data-rt-node="task-c#1"/);
  assert.match(root.innerHTML, /<button[^>]*data-rt-node="task-r#1"[^>]*tabindex="0"/);
  assert.match(V.attemptInspector(V.nodeById(tree, 'task-r#1'), tree), /<span>reviews<\/span><b[^>]*>task-c#1<\/b>/);
  assert.equal(tweens.length, 0);
  ctl.destroy();
});

test('org agent logos use model tile theme tokens', () => {
  const sheet = fs.readFileSync(path.join(ROOT, 'public', 'run-tree.css'), 'utf8');
  const rule = sheet.match(/^\.rt-org-logo\s*\{([^}]*)\}/m)?.[1];
  assert.ok(rule, 'org agent logo rule exists');
  assert.match(rule, /^\s*background:\s*var\(--model-tile-bg\);/m);
  assert.match(rule, /^\s*border:\s*1px solid var\(--model-tile-border\);/m);
  assert.match(rule, /^\s*color:\s*var\(--model-tile-color\);/m);
  assert.doesNotMatch(rule, /--surface-raised/);
});

test('org panel tones use theme tokens without standalone colour literals', () => {
  const sheet = fs.readFileSync(path.join(ROOT, 'public', 'run-tree.css'), 'utf8');
  for (const node of fixtureTree().nodes) {
    const [, tone] = V.renderPanel(node).match(/rt-org-panel (tone-[\w-]+)/);
    assert.match(sheet, new RegExp(String.raw`\.rt-org-panel\.${tone}\s*\{[^}]*--rt-tone:\s*var\(--`));
  }
  const outsideFallbacks = sheet.replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/var\(\s*--[\w-]+\s*,(?:[^()]|\([^()]*\))*\)/gi, '');
  assert.doesNotMatch(outsideFallbacks, /#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})\b|\b(?:rgb|hsl)a?\(/i);
});

test('a refresh mid-settle keeps the dimmed panel without replaying the effect', (t) => {
  const { tweens } = motionHarness(t);
  const running = settleTree('running', 'running');
  const done = settleTree('completed', 'completed');
  const { root, elements } = motionMount();
  const ctl = V.createController({ getTree: () => running });
  ctl.mount(root);
  const start = tweens.length;
  ctl.update(done);
  const ring = elements.get('fx:task-k#1');
  const settle = tweens.slice(start).find(({ vars }) => vars.repeat !== -1);
  settle.advance(.5);
  ctl.update(done);
  assert.ok(settle.killed && ring.removed);
  assert.ok(!elements.has('fx:task-k#1'));
  assert.match(root.innerHTML, /is-settled[^>]*data-rt-panel="task-k#1"/);
  ctl.destroy();
});

test('a stopped panel lifts after its link retracts and remaining panels glide', (t) => {
  const { tweens } = motionHarness(t);
  const running = fixtureTree();
  const child = 'task-b#1';
  const cancelled = { ...running, nodes: running.nodes.map(n => n.id === child ? { ...n, status: 'cancelled' } : n) };
  const { root, elements } = motionMount();
  const ctl = V.createController({ getTree: () => running });
  ctl.mount(root);
  const start = tweens.length;
  ctl.update(cancelled);
  const fresh = tweens.slice(start);
  const retract = fresh.find(({ vars }) => vars.duration === .32 && !vars.delay);
  const lift = fresh.find(({ vars }) => vars.duration === .65 && vars.delay === .32);
  const glide = fresh.find(({ vars }) => vars.duration === .65 && !vars.delay);
  assert.ok(retract && lift && glide);
  const exit = elements.get('panel:' + child);
  const path = elements.get('link:orchestrator>' + child);
  const neighbour = elements.get('panel:task-a#1');
  const oldLeft = neighbour.style.left;
  assert.ok(path && exit);
  assert.doesNotMatch(root.innerHTML, /data-rt-node="task-b#1"/, 'exit is outside keyboard navigation');
  retract.advance(1);
  assert.equal(path.removed, true);
  glide.advance(1);
  assert.notEqual(neighbour.style.left, oldLeft);
  lift.advance(.5);
  assert.equal(exit.style.transform, 'translateY(-12px)');
  assert.equal(exit.style.opacity, .5);
  lift.advance(1);
  assert.equal(exit.removed, true);
  ctl.destroy();
});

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
function rt4bFixWiring() {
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
  const S = { scan: { agents: [{ id: 'agy' }] } };
  const providerOf = (agent, model) => agent.id === 'agy' ? model : 'fallback';
  const archProviderGlyph = ({ id, provider }) => `<svg data-test-agent="${id}" data-test-provider="${provider}"></svg>`;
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
  const window = { RUN_TREE_VIEW: V, RUN_TREE_MODEL: M, matchMedia: () => ({ matches: false }) };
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

test('app wiring keeps the controller and agent logo across an Architecture repaint', () => {
  const w = rt4bFixWiring();
  w.harness.snap = rt4bFixSnap(true);
  w.render();
  const first = w.ctrl;
  assert.ok(first, 'app wiring mounts a controller');
  assert.match(first.state.root.innerHTML, /data-test-agent="agy" data-test-provider="gemini-4"/);
  w.repaint();
  w.harness.snap = rt4bFixSnap(false);
  w.render();
  assert.equal(w.ctrl, first);
  assert.deepEqual(w.ARCH_UI.runtree.collapsed, {});
  assert.equal(taskToggleText(w.ctrl.state.root.innerHTML, 'task-a'), '1 v');
  assert.match(w.ctrl.state.root.innerHTML, /is-settled[^>]*data-rt-panel="task-a#2"/);
  w.afterPaint();
  assert.match(w.ctrl.state.root.innerHTML, /data-rt-node="task-c#1"/);
  w.ctrl.destroy();
});

test('a reviewer of a folded child stays visible and its inspector retains the recorded target', () => {
  const input = fixtureInput();
  input.tasks['task-r'].reviewOf = { taskId: 'task-c', attemptId: 'task-c#1' };
  const tree = M.buildRunTree(input, { objectiveId: 'plan-demo-pricing', now: NOW });
  assert.equal(V.hiddenCountFor(tree, 'task-a'), 1);
  const shut = V.renderTree(tree, { collapsed: { 'task-a': true } });
  assert.equal(taskToggleText(shut, 'task-a'), '+1 >');
  assert.match(shut, /<button[^>]*data-rt-node="task-r#1"[^>]*tabindex="-?\d"/);
  assert.ok(!shut.includes('data-rt-node="task-c#1"'));
  const evidence = V.attemptInspector(V.nodeById(tree, 'task-r#1'), tree);
  assert.ok(evidence.includes('reviews') && evidence.includes('task-c#1'));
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
  const orchRow = shut.slice(shut.indexOf('data-rt-orch-row'), shut.indexOf('rt-org-viewport'));
  assert.ok(!orchRow.includes('data-rt-toggle="'), 'no branch fold control touches the orchestration row');
  assert.ok(!orchRow.includes(' hidden'), 'orchestration panels are never hidden');
  assert.ok(!orchRow.includes('is-settling'), 'orchestration panels never settle away');

  const bare = V.renderTree(fixtureTree(), { selectedId: null, collapsed: {} });
  assert.ok(bare.includes('Not observed'), 'unobserved panels stay honest, never guessed');
  assert.ok(bare.includes('aria-label="Decision step:'), 'unobserved decision keeps the same role label');
  assert.ok(bare.includes('not recorded'), 'missing orchestrator model stays honest');
});

test('wide tiers use compact panels and a single fitted chart', () => {
  const tree = fixtureTree();
  tree.edges = [];
  tree.nodes = Array.from({ length: 7 }, (_, i) => ({ ...tree.nodes[0], id: `attempt-${i}`, taskId: `task-${i}` }));
  const out = V.renderTree(tree, { viewWidth: 420 });
  assert.equal((out.match(/is-compact/g) || []).length, 7);
  assert.equal((out.match(/class="rt-org-chart"/g) || []).length, 1);
  assert.match(out, /--rt-scale:0\./);
  assert.ok(html.indexOf('/run-tree-layout.js') < html.indexOf('/run-tree-view.js'));
  assert.match(html, /href="\/run-tree\.css"/);
});
