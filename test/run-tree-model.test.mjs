import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/run-tree-model.js';

const { buildRunTree, STAGES, EDGE_KINDS } = globalThis.RUN_TREE_MODEL;

export const FIXTURE_NOW = '2026-12-15T10:10:00.000Z';

/**
 * Shared RT1/RT2 fixture builder:
 * - one objective (`plan-demo-pricing`) and one recorded orchestrator (`claude` / `claude-opus-4-5`)
 * - two parallel tasks A and B with no dependency
 * - task A: attempt 1 failed, attempt 2 succeeded & accepted
 * - task B: open operator gate -> Needs you
 * - task C: depends on A, currently running
 * - task R: review task with `reviewOf` pointing to A
 */
export function buildRunTreeFixture(overrides = {}) {
  const objectiveId = overrides.objectiveId || 'plan-demo-pricing';
  const now = overrides.now || FIXTURE_NOW;

  const taskA = {
    id: 'task-a',
    objectiveId,
    project: 'demo-app',
    label: 'Build pricing table\ncomponent',
    agent: 'agy',
    model: 'gemini-4',
    lifecycle: 'completed',
    state: 'completed',
    accepted: true,
    attempt: 2,
    attemptId: 'task-a#2',
    startedAt: '2026-12-15T10:02:30.000Z',
    endedAt: '2026-12-15T10:05:30.000Z',
    dependsOn: [],
    attempts: [
      {
        n: 1,
        id: 'task-a#1',
        agent: 'codex',
        model: 'gpt-5.4',
        lifecycle: 'failed',
        state: 'failed',
        startedAt: '2026-12-15T10:00:00.000Z',
        endedAt: '2026-12-15T10:02:00.000Z',
        reason: 'pricing tier assertion failed'
      }
    ]
  };

  const taskB = {
    id: 'task-b',
    objectiveId,
    project: 'demo-app',
    label: 'Wire checkout API',
    agent: 'codex',
    model: 'gpt-5.4',
    lifecycle: 'blocked',
    state: 'waiting',
    attempt: 1,
    attemptId: 'task-b#1',
    startedAt: '2026-12-15T10:01:00.000Z',
    endedAt: null,
    dependsOn: [],
    attempts: []
  };

  const taskC = {
    id: 'task-c',
    objectiveId,
    project: 'demo-app',
    label: 'Add pricing integration tests',
    agent: 'pi',
    model: 'claude-sonnet-4-5',
    lifecycle: 'running',
    state: 'running',
    attempt: 1,
    attemptId: 'task-c#1',
    startedAt: '2026-12-15T10:06:00.000Z',
    endedAt: null,
    dependsOn: ['task-a'],
    attempts: []
  };

  const taskR = {
    id: 'task-r',
    objectiveId,
    project: 'demo-app',
    label: 'Independent review of pricing table',
    agent: 'pi',
    model: 'kimi-k2',
    lifecycle: 'verifying',
    state: 'waiting',
    attempt: 1,
    attemptId: 'task-r#1',
    startedAt: '2026-12-15T10:07:00.000Z',
    endedAt: null,
    dependsOn: [],
    reviewOf: {
      assessmentId: 'assess-a',
      taskId: 'task-a',
      attemptId: 'task-a#2',
      agent: 'pi',
      reportPath: 'tasks/reviews/task-a.md'
    },
    attempts: []
  };

  const tasks = overrides.tasks || {
    'task-a': taskA,
    'task-b': taskB,
    'task-c': taskC,
    'task-r': taskR
  };

  const gates = overrides.gates || [
    {
      id: 'gate-b-1',
      taskId: 'task-b',
      status: 'open',
      question: 'Approve checkout API schema change?'
    }
  ];

  const plans = overrides.plans || [
    {
      id: objectiveId,
      revision: 1,
      project: 'demo-app',
      objective: 'Fix the pricing page',
      state: 'executing',
      orchestrator: { agent: 'claude', model: 'claude-opus-4-5' },
      updatedAt: '2026-12-15T10:08:00.000Z',
      tasks: [
        { id: 'task-a', state: 'accepted', dependsOn: [] },
        { id: 'task-b', state: 'awaiting-human', dependsOn: [] },
        { id: 'task-c', state: 'running', dependsOn: ['task-a'] },
        { id: 'task-r', state: 'verifying', dependsOn: [], reviewOf: { taskId: 'task-a' } }
      ]
    }
  ];

  const coordination = overrides.coordination || {
    handoffs: [
      {
        id: `demo-app/${objectiveId}/corr-1`,
        objectiveId,
        project: 'demo-app',
        objective: 'Fix the pricing page',
        lastAt: '2026-12-15T10:08:00.000Z'
      }
    ],
    recent: []
  };

  return {
    input: { tasks, coordination, gates, plans },
    opts: { objectiveId, now }
  };
}

test('shared fixture builds exact objective, orchestrator, nodes, edges and summary', () => {
  const { input, opts } = buildRunTreeFixture();
  const tree = buildRunTree(input, opts);

  assert.deepEqual(tree.objective, {
    id: 'plan-demo-pricing',
    title: 'Fix the pricing page',
    project: 'demo-app',
    state: 'executing'
  });
  assert.deepEqual(tree.orchestrator, {
    agent: 'claude',
    model: 'claude-opus-4-5'
  });

  assert.equal(tree.nodes.length, 5);
  const byId = Object.fromEntries(tree.nodes.map((n) => [n.id, n]));

  // Task A attempt 1 (failed, kept)
  assert.deepEqual(byId['task-a#1'], {
    id: 'task-a#1',
    taskId: 'task-a',
    attemptId: 'task-a#1',
    attempt: 1,
    agent: 'codex',
    model: 'gpt-5.4',
    title: 'Build pricing table component',
    stage: 'execution',
    status: 'failed',
    statusLabel: 'Failed',
    tone: 'coral',
    needsOperator: false,
    startedAt: '2026-12-15T10:00:00.000Z',
    endedAt: '2026-12-15T10:02:00.000Z',
    elapsedMs: 120000,
    cost: null,
    parentId: 'plan-demo-pricing',
    retryOf: null,
    reviewOf: null
  });

  // Task A attempt 2 (succeeded & accepted, retry of task-a#1)
  assert.deepEqual(byId['task-a#2'], {
    id: 'task-a#2',
    taskId: 'task-a',
    attemptId: 'task-a#2',
    attempt: 2,
    agent: 'agy',
    model: 'gemini-4',
    title: 'Build pricing table component',
    stage: 'acceptance',
    status: 'accepted',
    statusLabel: 'Accepted',
    tone: 'mint',
    needsOperator: false,
    startedAt: '2026-12-15T10:02:30.000Z',
    endedAt: '2026-12-15T10:05:30.000Z',
    elapsedMs: 180000,
    cost: null,
    parentId: 'plan-demo-pricing',
    retryOf: 'task-a#1',
    reviewOf: null
  });

  // Task B (parallel to A, open operator gate -> Needs you)
  assert.deepEqual(byId['task-b#1'], {
    id: 'task-b#1',
    taskId: 'task-b',
    attemptId: 'task-b#1',
    attempt: 1,
    agent: 'codex',
    model: 'gpt-5.4',
    title: 'Wire checkout API',
    stage: 'execution',
    status: 'needs-you',
    statusLabel: 'Needs you',
    tone: 'amber',
    needsOperator: true,
    startedAt: '2026-12-15T10:01:00.000Z',
    endedAt: null,
    elapsedMs: 540000,
    cost: null,
    parentId: 'plan-demo-pricing',
    retryOf: null,
    reviewOf: null
  });

  // Task C (depends on A, running)
  assert.deepEqual(byId['task-c#1'], {
    id: 'task-c#1',
    taskId: 'task-c',
    attemptId: 'task-c#1',
    attempt: 1,
    agent: 'pi',
    model: 'claude-sonnet-4-5',
    title: 'Add pricing integration tests',
    stage: 'execution',
    status: 'running',
    statusLabel: 'Running',
    tone: 'cyan',
    needsOperator: false,
    startedAt: '2026-12-15T10:06:00.000Z',
    endedAt: null,
    elapsedMs: 240000,
    cost: null,
    parentId: 'task-a#2',
    retryOf: null,
    reviewOf: null
  });

  // Task R (review task with reviewOf)
  assert.deepEqual(byId['task-r#1'], {
    id: 'task-r#1',
    taskId: 'task-r',
    attemptId: 'task-r#1',
    attempt: 1,
    agent: 'pi',
    model: 'kimi-k2',
    title: 'Independent review of pricing table',
    stage: 'review',
    status: 'in-review',
    statusLabel: 'In review',
    tone: 'cyan',
    needsOperator: false,
    startedAt: '2026-12-15T10:07:00.000Z',
    endedAt: null,
    elapsedMs: 180000,
    cost: null,
    parentId: null,
    retryOf: null,
    reviewOf: 'task-a#2'
  });

  assert.deepEqual(tree.edges, [
    { from: 'task-a#1', to: 'task-a#2', kind: 'retry' },
    { from: 'task-a#2', to: 'task-c#1', kind: 'parent' },
    { from: 'task-a#2', to: 'task-r#1', kind: 'review' }
  ]);

  assert.deepEqual(tree.summary, {
    running: 1,
    openDecisions: 1,
    failed: 1,
    cost: {
      recordedUsd: 0,
      attemptsWithCost: 0,
      attemptsTotal: 5,
      partial: true
    }
  });
});

test('rule 1: task lacking a parent attaches to objective, creates no parent edge, and warns "parent not recorded"', () => {
  const tree = buildRunTree({
    tasks: {
      orphan: {
        id: 'orphan',
        objectiveId: 'obj-1',
        label: 'Unparented task',
        agent: 'codex',
        lifecycle: 'running',
        startedAt: '2026-12-15T09:00:00.000Z'
      }
    },
    coordination: {
      recent: [
        { id: 'ev-1', type: 'objective.submitted', objectiveId: 'obj-1', objective: 'Ship orphan', project: 'p1', at: '2026-12-15T08:59:00.000Z' }
      ]
    },
    gates: []
  }, { now: '2026-12-15T09:05:00.000Z' });

  assert.equal(tree.objective.id, 'obj-1');
  assert.equal(tree.nodes.length, 1);
  assert.equal(tree.nodes[0].parentId, 'obj-1');
  assert.deepEqual(tree.edges, []);
  assert.ok(tree.warnings.some((w) => w.includes('orphan') && /parent not recorded/i.test(w)));
  assert.ok(tree.warnings.some((w) => /orchestrator/i.test(w)));
  assert.equal(tree.orchestrator, null);
});

test('rule 1: task with two parents sets first parentId and keeps both as parent edges', () => {
  const tree = buildRunTree({
    tasks: [
      { id: 'p1', objectiveId: 'obj-2', label: 'Parent 1', lifecycle: 'completed', accepted: true, dependsOn: [] },
      { id: 'p2', objectiveId: 'obj-2', label: 'Parent 2', lifecycle: 'completed', accepted: true, dependsOn: [] },
      { id: 'child', objectiveId: 'obj-2', label: 'Join task', lifecycle: 'queued', dependsOn: ['p1', 'p2'] }
    ],
    coordination: { handoffs: [{ id: 'h1', objectiveId: 'obj-2', objective: 'Multi-parent', lastAt: '2026-12-15T09:00:00.000Z' }] },
    gates: []
  }, { now: '2026-12-15T09:05:00.000Z' });

  const child = tree.nodes.find((n) => n.taskId === 'child');
  assert.equal(child.parentId, 'p1#1');
  const parentEdges = tree.edges.filter((e) => e.to === 'child#1' && e.kind === 'parent');
  assert.deepEqual(parentEdges, [
    { from: 'p1#1', to: 'child#1', kind: 'parent' },
    { from: 'p2#1', to: 'child#1', kind: 'parent' }
  ]);
});

test('rule 2: capped attempts[] keeps available attempts and emits a capped warning', () => {
  const tree = buildRunTree({
    tasks: {
      t1: {
        id: 't1',
        objectiveId: 'obj-cap',
        label: 'Retried task',
        agent: 'agy',
        lifecycle: 'running',
        attempt: 4,
        attemptId: 't1#4',
        startedAt: '2026-12-15T09:30:00.000Z',
        attempts: [
          { n: 3, id: 't1#3', agent: 'codex', lifecycle: 'failed', startedAt: '2026-12-15T09:20:00.000Z', endedAt: '2026-12-15T09:25:00.000Z' }
        ]
      }
    },
    coordination: { handoffs: [{ id: 'h1', objectiveId: 'obj-cap', objective: 'Capped test', lastAt: '2026-12-15T09:30:00.000Z' }] },
    gates: []
  }, { now: '2026-12-15T09:35:00.000Z' });

  assert.deepEqual(tree.nodes.map((n) => n.id), ['t1#3', 't1#4']);
  assert.equal(tree.nodes[0].status, 'failed');
  assert.equal(tree.nodes[0].retryOf, null);
  assert.equal(tree.nodes[1].retryOf, 't1#3');
  assert.deepEqual(tree.edges, [{ from: 't1#3', to: 't1#4', kind: 'retry' }]);
  assert.ok(tree.warnings.some((w) => w.includes('t1') && /capped/i.test(w)));
});

test('rule 3: execution, review and acceptance stay distinct; finished worker is done, not accepted', () => {
  const tree = buildRunTree({
    tasks: [
      { id: 't-queued', objectiveId: 'o1', label: 'Queued', lifecycle: 'queued', dependsOn: [] },
      { id: 't-running', objectiveId: 'o1', label: 'Running', lifecycle: 'running', startedAt: '2026-12-15T09:00:00.000Z', dependsOn: [] },
      { id: 't-done', objectiveId: 'o1', label: 'Finished worker', lifecycle: 'completed', accepted: false, startedAt: '2026-12-15T09:00:00.000Z', endedAt: '2026-12-15T09:01:00.000Z', dependsOn: [] },
      { id: 't-review', objectiveId: 'o1', label: 'Verifying', lifecycle: 'awaiting_review', startedAt: '2026-12-15T09:00:00.000Z', dependsOn: ['t-done'] },
      { id: 't-accepted', objectiveId: 'o1', label: 'Accepted', lifecycle: 'completed', accepted: true, startedAt: '2026-12-15T09:00:00.000Z', endedAt: '2026-12-15T09:02:00.000Z', dependsOn: ['t-done'] },
      { id: 't-blocked', objectiveId: 'o1', label: 'Blocked', lifecycle: 'blocked', dependsOn: ['t-done'] },
      { id: 't-failed', objectiveId: 'o1', label: 'Failed', lifecycle: 'failed', startedAt: '2026-12-15T09:00:00.000Z', endedAt: '2026-12-15T09:01:00.000Z', dependsOn: [] }
    ],
    coordination: { handoffs: [{ id: 'h1', objectiveId: 'o1', objective: 'Stages', lastAt: '2026-12-15T09:02:00.000Z' }] },
    gates: []
  }, { now: '2026-12-15T09:03:00.000Z' });

  const byTask = Object.fromEntries(tree.nodes.map((n) => [n.taskId, n]));
  assert.ok(STAGES.includes(byTask['t-done'].stage));
  assert.equal(byTask['t-queued'].stage, 'execution');
  assert.equal(byTask['t-queued'].status, 'queued');
  assert.equal(byTask['t-running'].stage, 'execution');
  assert.equal(byTask['t-running'].status, 'running');

  // Finished worker without acceptance is "done", stage "execution", never "accepted".
  assert.equal(byTask['t-done'].stage, 'execution');
  assert.equal(byTask['t-done'].status, 'done');
  assert.equal(byTask['t-done'].statusLabel, 'Done');

  assert.equal(byTask['t-review'].stage, 'review');
  assert.equal(byTask['t-review'].status, 'in-review');
  assert.equal(byTask['t-review'].statusLabel, 'In review');

  assert.equal(byTask['t-accepted'].stage, 'acceptance');
  assert.equal(byTask['t-accepted'].status, 'accepted');
  assert.equal(byTask['t-accepted'].statusLabel, 'Accepted');

  assert.equal(byTask['t-blocked'].status, 'blocked');
  assert.equal(byTask['t-failed'].status, 'failed');
});

test('rule 4: awaiting-human and open gates produce Needs you; closed gates and awaiting-orchestrator do not', () => {
  const tree = buildRunTree({
    tasks: [
      { id: 't-human', objectiveId: 'o2', label: 'Human state', lifecycle: 'awaiting_human', dependsOn: [] },
      { id: 't-gate-open', objectiveId: 'o2', label: 'Open gate', lifecycle: 'waiting', dependsOn: [] },
      { id: 't-gate-closed', objectiveId: 'o2', label: 'Closed gate', lifecycle: 'running', startedAt: '2026-12-15T09:00:00.000Z', dependsOn: [] },
      { id: 't-orch', objectiveId: 'o2', label: 'Orch state', lifecycle: 'awaiting_orchestrator', dependsOn: [] }
    ],
    coordination: { handoffs: [{ id: 'h2', objectiveId: 'o2', objective: 'Decisions', lastAt: '2026-12-15T09:05:00.000Z' }] },
    gates: [
      { id: 'g1', taskId: 't-gate-open', status: 'open', question: 'Deploy?' },
      { id: 'g2', taskId: 't-gate-closed', status: 'resolved', question: 'Already answered' }
    ]
  }, { now: '2026-12-15T09:05:00.000Z' });

  const byTask = Object.fromEntries(tree.nodes.map((n) => [n.taskId, n]));
  assert.equal(byTask['t-human'].needsOperator, true);
  assert.equal(byTask['t-human'].statusLabel, 'Needs you');
  assert.equal(byTask['t-human'].tone, 'amber');

  assert.equal(byTask['t-gate-open'].needsOperator, true);
  assert.equal(byTask['t-gate-open'].statusLabel, 'Needs you');
  assert.equal(byTask['t-gate-open'].tone, 'amber');

  assert.equal(byTask['t-gate-closed'].needsOperator, false);
  assert.equal(byTask['t-gate-closed'].status, 'running');

  assert.equal(byTask['t-orch'].needsOperator, false);
  assert.equal(byTask['t-orch'].statusLabel, 'Orchestrator deciding');
  assert.equal(byTask['t-orch'].tone, 'orchestrator');
  assert.notEqual(byTask['t-orch'].tone, byTask['t-human'].tone);

  assert.equal(tree.summary.openDecisions, 2);
});

test('rule 5: cost ignores policy limits.costUsd, dedupes by attemptId, and marks partial accurately', () => {
  const none = buildRunTree({
    tasks: [
      { id: 't1', objectiveId: 'o-cost', label: 'Policy limit only', lifecycle: 'running', limits: { costUsd: 5 } }
    ],
    coordination: { handoffs: [{ id: 'h', objectiveId: 'o-cost', objective: 'Cost check', lastAt: '2026-12-15T09:00:00.000Z' }] },
    gates: []
  }, { now: '2026-12-15T09:01:00.000Z' });

  assert.equal(none.nodes[0].cost, null);
  assert.deepEqual(none.summary.cost, { recordedUsd: 0, attemptsWithCost: 0, attemptsTotal: 1, partial: true });

  const partial = buildRunTree({
    tasks: [
      {
        id: 't1',
        objectiveId: 'o-cost',
        label: 'Partial cost',
        lifecycle: 'completed',
        attempt: 2,
        attemptId: 't1#2',
        costUsd: 0.42,
        attempts: [
          { n: 1, id: 't1#1', lifecycle: 'failed', costUsd: 0.18 },
          // Duplicate attemptId in attempts[] must never double-count
          { n: 2, id: 't1#2', lifecycle: 'completed', costUsd: 0.42 }
        ]
      },
      { id: 't2', objectiveId: 'o-cost', label: 'Unpriced task', lifecycle: 'running', attemptId: 't2#1' }
    ],
    coordination: { handoffs: [{ id: 'h', objectiveId: 'o-cost', objective: 'Cost check', lastAt: '2026-12-15T09:00:00.000Z' }] },
    gates: []
  }, { now: '2026-12-15T09:01:00.000Z' });

  assert.deepEqual(partial.summary.cost, {
    recordedUsd: 0.6,
    attemptsWithCost: 2,
    attemptsTotal: 3,
    partial: true
  });

  const complete = buildRunTree({
    tasks: [
      { id: 't1', objectiveId: 'o-cost', label: 'Priced', lifecycle: 'completed', attemptId: 't1#1', costUsd: 0.25 }
    ],
    coordination: { handoffs: [{ id: 'h', objectiveId: 'o-cost', objective: 'Full cost', lastAt: '2026-12-15T09:00:00.000Z' }] },
    gates: []
  }, { now: '2026-12-15T09:01:00.000Z' });

  assert.deepEqual(complete.summary.cost, {
    recordedUsd: 0.25,
    attemptsWithCost: 1,
    attemptsTotal: 1,
    partial: false
  });
});

test('rule 6: missing startedAt leaves elapsedMs null even when running or ended', () => {
  const tree = buildRunTree({
    tasks: [
      { id: 'no-start-run', objectiveId: 'o-time', label: 'Running no start', lifecycle: 'running', startedAt: null },
      { id: 'no-start-done', objectiveId: 'o-time', label: 'Done no start', lifecycle: 'completed', endedAt: '2026-12-15T09:05:00.000Z' }
    ],
    coordination: { handoffs: [{ id: 'h', objectiveId: 'o-time', objective: 'Elapsed', lastAt: '2026-12-15T09:05:00.000Z' }] },
    gates: []
  }, { now: '2026-12-15T09:10:00.000Z' });

  assert.equal(tree.nodes[0].startedAt, null);
  assert.equal(tree.nodes[0].elapsedMs, null);
  assert.equal(tree.nodes[1].startedAt, null);
  assert.equal(tree.nodes[1].elapsedMs, null);
});

test('rule 7: deterministic output and stable ids across refreshes; collapse never affects summary', () => {
  const a = buildRunTreeFixture();
  const b = buildRunTreeFixture({ now: '2026-12-15T10:15:00.000Z' });

  const tree1 = buildRunTree(a.input, a.opts);
  const tree1Repeat = buildRunTree(a.input, a.opts);
  assert.deepEqual(tree1, tree1Repeat);

  const tree2 = buildRunTree(b.input, b.opts);
  assert.deepEqual(tree2.nodes.map((n) => n.id), tree1.nodes.map((n) => n.id));
  assert.deepEqual(tree2.edges, tree1.edges);
  assert.ok(tree2.nodes.find((n) => n.id === 'task-c#1').elapsedMs > tree1.nodes.find((n) => n.id === 'task-c#1').elapsedMs);

  // Collapse is a view concern, never a model input: extra collapse flags leave summary unchanged.
  const withCollapseFlag = buildRunTree(a.input, { ...a.opts, collapsed: ['task-a#2'] });
  assert.deepEqual(withCollapseFlag.summary, tree1.summary);
});

test('auto-selects most recent objective with any task or event, skipping newer empty plans', () => {
  const tree = buildRunTree({
    tasks: [
      { id: 't-old', objectiveId: 'plan-old', label: 'Old task', lifecycle: 'completed', updatedAt: '2026-12-15T08:00:00.000Z' },
      { id: 't-mid', objectiveId: 'plan-mid', label: 'Active task', lifecycle: 'running', startedAt: '2026-12-15T09:00:00.000Z', updatedAt: '2026-12-15T09:30:00.000Z' }
    ],
    plans: [
      { id: 'plan-old', objective: 'Old work', state: 'accepted', updatedAt: '2026-12-15T08:00:00.000Z', tasks: [{ id: 't-old' }] },
      { id: 'plan-mid', objective: 'Current work', state: 'executing', updatedAt: '2026-12-15T09:30:00.000Z', tasks: [{ id: 't-mid' }] },
      { id: 'plan-empty-new', objective: 'Empty draft', state: 'draft', updatedAt: '2026-12-15T10:00:00.000Z', tasks: [] }
    ],
    coordination: null,
    gates: []
  }, { now: '2026-12-15T10:05:00.000Z' });

  assert.equal(tree.objective.id, 'plan-mid');
  assert.equal(tree.nodes.length, 1);
  assert.equal(tree.nodes[0].taskId, 't-mid');
});

test('links live tasks without objectiveId via plan.tasks and coordination.handoffs, and counts plan-level awaiting-human', () => {
  const tree = buildRunTree({
    tasks: {
      't-live': {
        id: 't-live',
        label: 'Live task linked by plan',
        agent: 'codex',
        lifecycle: 'running',
        attempt: 1,
        attemptId: 't-live#1',
        startedAt: '2026-12-15T09:00:00.000Z',
        dependsOn: [],
        attempts: []
      },
      't-other': {
        id: 't-other',
        label: 'Unrelated session task',
        agent: 'claude',
        lifecycle: 'running',
        startedAt: '2026-12-15T09:00:00.000Z',
        dependsOn: []
      }
    },
    coordination: {
      handoffs: [
        {
          id: 'proj/plan-live/corr-1',
          objectiveId: 'plan-live',
          project: 'proj',
          objective: 'Live plan objective',
          taskId: 't-live',
          lastAt: '2026-12-15T09:01:00.000Z'
        }
      ],
      plan: {
        observed: true,
        id: 'plan-live',
        project: 'proj',
        objective: 'Live plan objective',
        state: 'awaiting-human',
        lastAt: '2026-12-15T09:02:00.000Z',
        tasks: [{ id: 't-live', state: 'running' }]
      },
      recent: []
    },
    gates: []
  }, { now: '2026-12-15T09:05:00.000Z' });

  assert.equal(tree.objective.id, 'plan-live');
  assert.equal(tree.objective.state, 'awaiting-human');
  assert.deepEqual(tree.nodes.map((n) => n.taskId), ['t-live']);
  assert.equal(tree.summary.openDecisions, 1);
});

test('empty or null input returns empty tree and warning instead of throwing', () => {
  for (const empty of [null, undefined, {}, { tasks: {}, coordination: null, gates: [], plans: [] }]) {
    const tree = buildRunTree(empty, { now: FIXTURE_NOW });
    assert.equal(tree.objective, null);
    assert.equal(tree.orchestrator, null);
    assert.deepEqual(tree.nodes, []);
    assert.deepEqual(tree.edges, []);
    assert.deepEqual(tree.summary, {
      running: 0,
      openDecisions: 0,
      failed: 0,
      cost: { recordedUsd: 0, attemptsWithCost: 0, attemptsTotal: 0, partial: false }
    });
    assert.ok(tree.warnings.length > 0);
  }
  assert.deepEqual(EDGE_KINDS, ['parent', 'retry', 'review']);
});
