import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { planSummary } from '../src/plan.mjs';
import '../public/run-tree-model.js';
import '../public/run-tree-view.js';

const model = globalThis.RUN_TREE_MODEL;
const view = globalThis.RUN_TREE_VIEW;
const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const project = 'fleetless';
const recorded = {
  id: 'recorded-plan', project, objective: 'Ship from the recorded plan', state: 'ready',
  updatedAt: '2026-12-17T10:00:00.000Z',
  tasks: [
    { id: 'prepare', state: 'accepted', attempt: 1 },
    { id: 'ship', state: 'queued', dependsOn: ['prepare'], assignment: { agent: 'former-worker', model: 'recorded-model' } }
  ]
};

// Load the named app functions with the same standalone approach as the view tests.
function appFunction(name, bindings) {
  const source = app.match(new RegExp(`^(?:async )?function ${name}\\([^\\n]*\\) \\{[\\s\\S]*?^\\}`, 'm'))?.[0];
  assert.ok(source, `${name} is a named app function`);
  return Function(...Object.keys(bindings), `return (${source});`)(...Object.values(bindings));
}

function runTreeApp({ plans = [], scope = { project, scopeKind: 'project' }, selectedProject = { name: project },
  tasks = [], coordination = null, fetch, onUpdate = () => {} } = {}) {
  const RUNTREE = { plans, tree: null, error: '' };
  const ARCH_UI = { paused: false, selection: { kind: 'run-attempt', id: 'ship#1' }, runtree: { collapsed: { prepare: true } } };
  const runtreeResolveOrchestrator = appFunction('runtreeResolveOrchestrator', {});
  const build = appFunction('runtreeBuild', {
    RUNTREE, runtreeModelMod: () => model, execCurrentScope: () => scope, execStore: () => ({}),
    LIVE: { scopeTasks: () => tasks, reviewGate: () => null },
    execCoordinationSummary: () => coordination, ARCH_PROJECT: project,
    runtreeResolveOrchestrator, archProject: () => selectedProject,
    S: { roleProfiles: { orchestrator: { default: 'default', profiles: { default: { agent: 'default-orchestrator' } } } } }
  });
  const bindings = {
    RUNTREE, ARCH_UI, fetch, runtreeModelMod: () => model, archVisible: () => true, runtreeActive: () => true,
    EXEC: { mode: 'live' }, runtreeAfterPaint: () => onUpdate(build())
  };
  return { build, RUNTREE, ARCH_UI, refresh: () => appFunction('refreshRunTreePlans', bindings)() };
}

test('filters plan arrays and response bodies by project and tolerates junk', () => {
  const other = { id: 'other-plan', project: 'other' };
  const plans = [recorded, other];
  assert.deepEqual(model.runtreePlansFor(plans, project), [recorded]);
  assert.deepEqual(model.runtreePlansFor({ plans }, project), [recorded]);
  assert.deepEqual(model.runtreePlansFor({ plans }, null), plans);
  for (const junk of [null, undefined, 'plans', { plans: 'plans' }, [null, 'plan', [], {}, { id: {} }]]) {
    assert.deepEqual(model.runtreePlansFor(junk, null), []);
  }
});

test('a recorded objective and its task dependencies appear with no fleet or live rows', () => {
  const tree = runTreeApp({ plans: { plans: [planSummary(recorded)] } }).build();
  assert.equal(tree.objective?.id, recorded.id);
  assert.equal(tree.objective.title, recorded.objective);
  assert.deepEqual(tree.nodes.map((node) => node.taskId), ['prepare', 'ship']);
  assert.ok(tree.edges.some(({ kind, from, to }) => kind === 'parent' && from === 'prepare#1' && to === 'ship#1'));
});

test('a former worker and its recorded model render on the queued card after fleet removal', () => {
  const tree = runTreeApp({ plans: [planSummary(recorded)] }).build();
  const card = tree.nodes.find((node) => node.taskId === 'ship');
  assert.deepEqual([card?.agent, card?.model, card?.status], ['former-worker', 'recorded-model', 'queued']);
  assert.equal(tree.summary.running, 0);
  assert.match(view.renderTree(tree), /aria-label="[^"]*former-worker[^"]*recorded-model[^"]*Queued/);
});

test('the app fetches and passes current-scope plans, then silently clears them on failure', async () => {
  const other = { ...recorded, id: 'other-plan', project: 'other', updatedAt: '2026-12-17T11:00:00.000Z' };
  const updates = [];
  let ok = true;
  const dashboard = runTreeApp({
    fetch: async (url) => {
      assert.equal(url, '/api/plans');
      return { ok, json: async () => ({ plans: [planSummary(recorded), planSummary(other)] }) };
    },
    onUpdate: (tree) => updates.push(tree.objective?.id ?? null)
  });
  const { selection, runtree } = dashboard.ARCH_UI;
  await dashboard.refresh();
  assert.deepEqual(updates, [recorded.id]);
  assert.equal(dashboard.ARCH_UI.selection, selection);
  assert.equal(dashboard.ARCH_UI.runtree, runtree);
  const orca = runTreeApp({ plans: dashboard.RUNTREE.plans, scope: { project: null, scopeKind: 'run' } });
  assert.equal(orca.build().objective?.id, other.id);
  ok = false;
  await dashboard.refresh();
  assert.deepEqual(updates, [recorded.id, null]);
  assert.equal(dashboard.RUNTREE.error, '');
});

test('a null orchestrator still renders an objective with the not-recorded label', () => {
  const tree = model.buildRunTree({ plans: [planSummary(recorded)], orchestrator: null });
  assert.equal(tree.objective.id, recorded.id);
  assert.equal(tree.orchestrator, null);
  assert.match(view.renderObjective(tree), /orchestrator not recorded/);
});

test('a plan task without an attempt cannot become a running card from its plan state alone', () => {
  const plan = planSummary({ ...recorded, tasks: [{ ...recorded.tasks[1], state: 'running' }] });
  const tree = model.buildRunTree({ plans: [plan] });
  assert.equal(tree.nodes[0].status, 'queued');
});

test('an empty fleet keeps coordination and live history available', () => {
  const coordination = { plan: { ...recorded, tasks: [{ id: 'ship', state: 'queued', agent: 'coordination-worker', model: 'coordination-model' }] } };
  const selectedProject = { name: project, fleet: { lanes: [] } };
  const recordedTree = runTreeApp({ selectedProject, coordination }).build();
  assert.deepEqual([recordedTree.nodes[0].agent, recordedTree.nodes[0].model], ['coordination-worker', 'coordination-model']);
  const tasks = [{ id: 'ship', planId: recorded.id, agent: 'historical-worker', model: 'historical-model', state: 'running', attempt: 1 }];
  const tree = runTreeApp({ selectedProject, coordination, tasks }).build();
  assert.equal(tree.objective.id, recorded.id);
  assert.deepEqual([tree.nodes[0].agent, tree.nodes[0].model, tree.nodes[0].status], ['historical-worker', 'historical-model', 'running']);
});

test('plan ordering uses the stored update time and a fleetless project keeps the default orchestrator profile', () => {
  const older = { ...recorded, id: 'a-older', updatedAt: '2026-12-17T09:00:00.000Z' };
  const tree = runTreeApp({ plans: [planSummary(older), planSummary(recorded)] }).build();
  assert.equal(tree.objective?.id, recorded.id);
  assert.deepEqual(tree.orchestrator, { agent: 'default-orchestrator', model: null });
  const run = runTreeApp({ plans: [planSummary(recorded)], scope: { project: null, scopeKind: 'run' }, selectedProject: null }).build();
  assert.deepEqual(run.orchestrator, { agent: 'default-orchestrator', model: null });
  const resolve = appFunction('runtreeResolveOrchestrator', {});
  const roleProfiles = { orchestrator: { default: 'default', profiles: { default: { agent: 'default-orchestrator', model: 'default-model' } } } };
  const expected = { agent: 'default-orchestrator', model: 'default-model' };
  assert.deepEqual(resolve({ name: project }, roleProfiles), expected);
  assert.deepEqual(resolve(null, roleProfiles), expected);
  assert.equal(resolve({ name: project, fleet: { policy: { orchestrator: 'missing-profile' } } }, roleProfiles), null);
  assert.equal(resolve({ name: project }, null), null);
});

test('the Architecture activity poll refreshes plans without a project selection', async () => {
  let refreshes = 0;
  const poll = appFunction('pollArchActivity', {
    archVisible: () => true, ARCH_PROJECT: '', ARCH_UI: { paused: false, activity: { name: '' } },
    refreshRunTreePlans: () => { refreshes++; },
    fetch: () => assert.fail('project activity requires a project selection')
  });
  await poll('', true);
  assert.equal(refreshes, 1);
});
