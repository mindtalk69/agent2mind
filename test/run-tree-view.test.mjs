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
          startedAt: '2026-12-15T10:00:00.000Z', endedAt: '2026-12-15T10:02:00.000Z'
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
    'costSummaryLabel', 'nodeById', 'nodesForTask', 'orphanTaskIds', 'columnsFor',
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
  assert.ok(/aria-label="Expand branch[^"]*2 child attempts"/.test(collapsed), 'accessible name carries the child count');
  assert.ok(collapsed.includes('+2'), 'visible child count while collapsed');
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
  assert.ok(out.includes('cost not recorded'), 'cards say cost not recorded');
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
  assert.match(css, /@media \(max-width:640px\)/, 'narrow layout exists');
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
