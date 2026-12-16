import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/run-tree-model.js';
import { normalizeCoordinationEvent } from '../src/coordination.mjs';
import { normalizeDispatchTask, normalizeOrcaTask, normalizeGates } from '../src/live-state.mjs';
import { planSummary } from '../src/plan.mjs';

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
    gateQuestion: null,
    failReason: 'pricing tier assertion failed',
    branchCost: { recordedUsd: 0, attemptsWithCost: 0, attemptsTotal: 4, partial: true },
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
    gateQuestion: null,
    failReason: null,
    branchCost: { recordedUsd: 0, attemptsWithCost: 0, attemptsTotal: 3, partial: true },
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
    gateQuestion: 'Approve checkout API schema change?',
    failReason: null,
    branchCost: { recordedUsd: 0, attemptsWithCost: 0, attemptsTotal: 1, partial: true },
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
    gateQuestion: null,
    failReason: null,
    branchCost: { recordedUsd: 0, attemptsWithCost: 0, attemptsTotal: 1, partial: true },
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
    gateQuestion: null,
    failReason: null,
    branchCost: { recordedUsd: 0, attemptsWithCost: 0, attemptsTotal: 1, partial: true },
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

test('B1: omitted opts.now never falls back to Date.now(); running elapsedMs is null with warning and stable across advancing clock', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-15T10:10:00.000Z') });

  const input = {
    tasks: [
      {
        id: 't-run',
        objectiveId: 'obj-b1',
        label: 'Running without now',
        agent: 'codex',
        lifecycle: 'running',
        startedAt: '2026-12-15T10:00:00.000Z'
      },
      {
        id: 't-done',
        objectiveId: 'obj-b1',
        label: 'Finished with recorded timestamps',
        agent: 'codex',
        lifecycle: 'completed',
        startedAt: '2026-12-15T10:00:00.000Z',
        endedAt: '2026-12-15T10:03:00.000Z'
      }
    ],
    coordination: {
      handoffs: [{ id: 'h-b1', objectiveId: 'obj-b1', objective: 'Determinism', lastAt: '2026-12-15T10:03:00.000Z' }]
    },
    gates: []
  };

  const first = buildRunTree(input);
  t.mock.timers.tick(60_000);
  const second = buildRunTree(input);

  assert.deepEqual(second, first);
  const runningNode = first.nodes.find((n) => n.taskId === 't-run');
  const doneNode = first.nodes.find((n) => n.taskId === 't-done');
  assert.equal(runningNode.elapsedMs, null);
  assert.equal(doneNode.elapsedMs, 180_000);
  assert.ok(first.warnings.some((w) => /opts\.now|clock/i.test(w)));
});

test('B2: dispatch.acknowledged data.branch resolves to normalized live dispatch worktree and counts summary.running', () => {
  const plan = planSummary({
    id: 'plan-b2',
    revision: 1,
    project: 'demo',
    objective: 'Ship branch link',
    state: 'executing',
    tasks: [
      { id: 'prep', objective: 'Prepare', state: 'accepted', dependsOn: [] },
      { id: 'job', objective: 'Execute job', state: 'queued', dependsOn: ['prep'] }
    ]
  });

  const ackEv = normalizeCoordinationEvent({
    type: 'dispatch.acknowledged',
    project: 'demo',
    objectiveId: 'plan-b2',
    taskId: 'job',
    agent: 'codex',
    at: '2026-12-15T10:01:00.000Z',
    data: { branch: 'agent/codex/job' }
  }).event;

  const liveJob = normalizeDispatchTask({
    id: 'demo/agent-codex-job@2026-12-15T10:01:05.000Z',
    project: 'demo',
    worktree: 'agent-codex-job',
    agent: 'codex',
    state: 'running',
    started: '2026-12-15T10:01:05.000Z',
    log: { phase: 'agent', bytes: 120, mtime: '2026-12-15T10:02:00.000Z' }
  }, { now: new Date('2026-12-15T10:05:00.000Z') });

  const tree = buildRunTree({
    tasks: [liveJob],
    plans: [plan],
    coordination: { handoffs: [], recent: [ackEv] },
    gates: []
  }, { objectiveId: 'plan-b2', now: '2026-12-15T10:05:00.000Z' });

  assert.equal(tree.summary.running, 1);
  assert.equal(tree.nodes.length, 2);
  const liveNode = tree.nodes.find((n) => n.taskId === liveJob.id);
  assert.ok(liveNode, 'live dispatch worktree node must be present');
  assert.equal(liveNode.status, 'running');
  assert.equal(liveNode.parentId, 'prep#1');
  assert.ok(tree.edges.some((e) => e.from === 'prep#1' && e.to === liveNode.id && e.kind === 'parent'));

  // Also verify when the ONLY link between the live dispatch and the objective is data.branch (no taskId).
  const branchOnlyPlan = planSummary({
    id: 'plan-b2-only',
    revision: 1,
    project: 'demo',
    objective: 'Branch-only link',
    state: 'executing',
    tasks: []
  });
  const branchOnlyEv = normalizeCoordinationEvent({
    type: 'dispatch.acknowledged',
    project: 'demo',
    objectiveId: 'plan-b2-only',
    agent: 'codex',
    at: '2026-12-15T10:01:00.000Z',
    data: { branch: 'agent/codex/job' }
  }).event;
  const wrongProjectLive = normalizeDispatchTask({
    id: 'other/agent-codex-job@2026-12-15T10:01:05.000Z',
    project: 'other',
    worktree: 'agent-codex-job',
    agent: 'codex',
    state: 'running',
    started: '2026-12-15T10:01:05.000Z',
    log: { phase: 'agent', bytes: 10 }
  }, { now: new Date('2026-12-15T10:05:00.000Z') });

  const branchOnlyTree = buildRunTree({
    tasks: [liveJob, wrongProjectLive],
    plans: [branchOnlyPlan],
    coordination: { handoffs: [], recent: [branchOnlyEv] },
    gates: []
  }, { objectiveId: 'plan-b2-only', now: '2026-12-15T10:05:00.000Z' });

  assert.equal(branchOnlyTree.summary.running, 1);
  assert.deepEqual(branchOnlyTree.nodes.map((n) => n.taskId), [liveJob.id]);
});

test('B3: bare Orca dependency and gate IDs resolve within the recorded run and refuse ambiguous multi-run matches', () => {
  const t1 = normalizeOrcaTask(
    { id: 't1', title: 'Build schema', status: 'completed', deps: [], updatedAt: '2026-12-15T10:02:00.000Z' },
    { runId: 'run-1', worker: { dispatch: 'd1', agent: 'codex', startedAt: '2026-12-15T10:00:00.000Z' } }
  );
  const t2 = normalizeOrcaTask(
    { id: 't2', title: 'Deploy schema', status: 'blocked', deps: ['t1'], updatedAt: '2026-12-15T10:03:00.000Z' },
    { runId: 'run-1', worker: { dispatch: 'd2', agent: 'agy', startedAt: '2026-12-15T10:02:30.000Z' }, gate: { id: 'g1', task: 't2', status: 'open', question: 'Deploy?' } }
  );
  const gates = normalizeGates([
    { id: 'g1', task: 't2', status: 'open', question: 'Deploy?' }
  ]);

  const tree = buildRunTree({
    tasks: [
      { ...t1, objectiveId: 'obj-orca' },
      { ...t2, objectiveId: 'obj-orca' }
    ],
    coordination: {
      handoffs: [{ id: 'h-orca', objectiveId: 'obj-orca', objective: 'Orca run', lastAt: '2026-12-15T10:03:00.000Z' }],
      recent: []
    },
    gates
  }, { objectiveId: 'obj-orca', now: '2026-12-15T10:05:00.000Z' });

  const n1 = tree.nodes.find((n) => n.taskId === 'orca:run-1:t1');
  const n2 = tree.nodes.find((n) => n.taskId === 'orca:run-1:t2');
  assert.equal(n2.parentId, n1.id);
  assert.ok(tree.edges.some((e) => e.from === n1.id && e.to === n2.id && e.kind === 'parent'));
  assert.equal(n2.status, 'needs-you');
  assert.equal(n2.statusLabel, 'Needs you');
  assert.equal(n2.needsOperator, true);
  assert.equal(tree.summary.openDecisions, 1);

  // Ambiguous bare id matching more than one run: do not guess, no edge, one warning.
  const run1Shared = normalizeOrcaTask(
    { id: 'shared', title: 'Shared run 1', status: 'completed', deps: [], updatedAt: '2026-12-15T10:02:00.000Z' },
    { runId: 'run-1', worker: { dispatch: 'd1', agent: 'codex', startedAt: '2026-12-15T10:00:00.000Z' } }
  );
  const run2Shared = normalizeOrcaTask(
    { id: 'shared', title: 'Shared run 2', status: 'completed', deps: [], updatedAt: '2026-12-15T10:02:00.000Z' },
    { runId: 'run-2', worker: { dispatch: 'd2', agent: 'codex', startedAt: '2026-12-15T10:00:00.000Z' } }
  );
  const ambGates = normalizeGates([
    { id: 'g-amb', task: 'shared', status: 'open', question: 'Which run?' }
  ]);

  const ambTree = buildRunTree({
    tasks: [
      { ...run1Shared, objectiveId: 'obj-amb' },
      { ...run2Shared, objectiveId: 'obj-amb' },
      { id: 'consumer', objectiveId: 'obj-amb', label: 'Consumer', lifecycle: 'queued', dependsOn: ['shared'] }
    ],
    coordination: {
      handoffs: [{ id: 'h-amb', objectiveId: 'obj-amb', objective: 'Ambiguous Orca', lastAt: '2026-12-15T10:03:00.000Z' }],
      recent: []
    },
    gates: ambGates
  }, { objectiveId: 'obj-amb', now: '2026-12-15T10:05:00.000Z' });

  const consumer = ambTree.nodes.find((n) => n.taskId === 'consumer');
  assert.equal(consumer.parentId, 'obj-amb');
  assert.deepEqual(ambTree.edges, []);
  assert.equal(ambTree.summary.openDecisions, 0);
  const depWarnings = ambTree.warnings.filter((w) => w.includes('consumer') && w.includes('multiple Orca runs'));
  const gateWarnings = ambTree.warnings.filter((w) => w.includes('g-amb') && w.includes('multiple Orca runs'));
  assert.equal(depWarnings.length, 1);
  assert.equal(gateWarnings.length, 1);
});

test('B3: Orca task resolves bare dependency inside its recorded run before plain tasks; unscoped gates reject plain-vs-Orca and cross-objective ambiguity', () => {
  const plainPrep = {
    id: 'prep',
    objectiveId: 'obj-plain-orca',
    label: 'Plain prep',
    agent: 'codex',
    lifecycle: 'completed',
    accepted: true,
    dependsOn: []
  };
  const plainOnly = {
    id: 'plain-only',
    objectiveId: 'obj-plain-orca',
    label: 'Plain only',
    agent: 'codex',
    lifecycle: 'completed',
    accepted: true,
    dependsOn: []
  };
  const orcaPrep = normalizeOrcaTask(
    { id: 'prep', title: 'Orca prep', status: 'completed', deps: [], updatedAt: '2026-12-15T10:01:00.000Z' },
    { runId: 'run-a', worker: { dispatch: 'd1', agent: 'codex', startedAt: '2026-12-15T10:00:00.000Z' } }
  );
  const orcaDeploy = normalizeOrcaTask(
    { id: 'deploy', title: 'Orca deploy', status: 'dispatched', deps: ['prep', 'plain-only'], updatedAt: '2026-12-15T10:02:00.000Z' },
    { runId: 'run-a', worker: { dispatch: 'd2', agent: 'agy', liveness: 'live', startedAt: '2026-12-15T10:01:30.000Z' } }
  );

  const unscopedGates = normalizeGates([
    { id: 'g-prep', task: 'prep', status: 'open', question: 'Approve prep?' }
  ]);

  const tree = buildRunTree({
    tasks: [
      plainPrep,
      plainOnly,
      { ...orcaPrep, objectiveId: 'obj-plain-orca' },
      { ...orcaDeploy, objectiveId: 'obj-plain-orca' }
    ],
    coordination: {
      handoffs: [{ id: 'h-po', objectiveId: 'obj-plain-orca', objective: 'Plain vs Orca', lastAt: '2026-12-15T10:02:00.000Z' }],
      recent: []
    },
    gates: unscopedGates
  }, { objectiveId: 'obj-plain-orca', now: '2026-12-15T10:05:00.000Z' });

  const plainNode = tree.nodes.find((n) => n.taskId === 'prep');
  const orcaPrepNode = tree.nodes.find((n) => n.taskId === 'orca:run-a:prep');
  const orcaDeployNode = tree.nodes.find((n) => n.taskId === 'orca:run-a:deploy');
  const plainOnlyNode = tree.nodes.find((n) => n.taskId === 'plain-only');

  assert.equal(orcaDeployNode.parentId, orcaPrepNode.id);
  assert.ok(tree.edges.some((e) => e.from === orcaPrepNode.id && e.to === orcaDeployNode.id && e.kind === 'parent'));
  assert.ok(tree.edges.some((e) => e.from === plainOnlyNode.id && e.to === orcaDeployNode.id && e.kind === 'parent'));
  assert.ok(!tree.edges.some((e) => e.from === plainNode.id && e.to === orcaDeployNode.id));
  assert.equal(plainNode.needsOperator, false);
  assert.equal(plainNode.status, 'accepted');
  assert.equal(orcaPrepNode.needsOperator, false);
  assert.equal(tree.summary.openDecisions, 0);
  assert.ok(tree.warnings.some((w) => w.includes('g-prep') && w.includes('prep')));

  // Run-scoped gate attaches to the Orca run task first, never the plain task.
  const scopedGateTree = buildRunTree({
    tasks: [
      plainPrep,
      { ...orcaPrep, objectiveId: 'obj-plain-orca' },
      { ...orcaDeploy, objectiveId: 'obj-plain-orca' }
    ],
    coordination: {
      handoffs: [{ id: 'h-po-scoped', objectiveId: 'obj-plain-orca', objective: 'Plain vs Orca scoped', lastAt: '2026-12-15T10:02:00.000Z' }],
      recent: []
    },
    gates: [{ id: 'g-prep-scoped', taskId: 'prep', runId: 'run-a', status: 'open', question: 'Approve Orca prep?' }]
  }, { objectiveId: 'obj-plain-orca', now: '2026-12-15T10:05:00.000Z' });

  assert.equal(scopedGateTree.nodes.find((n) => n.taskId === 'prep').needsOperator, false);
  assert.equal(scopedGateTree.nodes.find((n) => n.taskId === 'orca:run-a:prep').needsOperator, true);
  assert.equal(scopedGateTree.summary.openDecisions, 1);

  // Bare gate matching prep in two Orca runs assigned to different objectives must not mark the selected objective's prep.
  const run1Prep = normalizeOrcaTask(
    { id: 'prep', title: 'Run 1 prep', status: 'dispatched', deps: [], updatedAt: '2026-12-15T10:02:00.000Z' },
    { runId: 'run-1', worker: { dispatch: 'd1', agent: 'codex', liveness: 'live', startedAt: '2026-12-15T10:00:00.000Z' } }
  );
  const run2Prep = normalizeOrcaTask(
    { id: 'prep', title: 'Run 2 prep', status: 'dispatched', deps: [], updatedAt: '2026-12-15T10:02:00.000Z' },
    { runId: 'run-2', worker: { dispatch: 'd2', agent: 'codex', liveness: 'live', startedAt: '2026-12-15T10:00:00.000Z' } }
  );
  const crossObjGates = normalizeGates([
    { id: 'g-cross', task: 'prep', status: 'open', question: 'Which objective run?' }
  ]);

  const crossObjTree = buildRunTree({
    tasks: [
      { ...run1Prep, objectiveId: 'obj-1' },
      { ...run2Prep, objectiveId: 'obj-2' }
    ],
    coordination: {
      handoffs: [
        { id: 'h-1', objectiveId: 'obj-1', objective: 'Obj 1', lastAt: '2026-12-15T10:02:00.000Z' },
        { id: 'h-2', objectiveId: 'obj-2', objective: 'Obj 2', lastAt: '2026-12-15T10:01:00.000Z' }
      ],
      recent: []
    },
    gates: crossObjGates
  }, { objectiveId: 'obj-1', now: '2026-12-15T10:05:00.000Z' });

  const selectedPrep = crossObjTree.nodes.find((n) => n.taskId === 'orca:run-1:prep');
  assert.equal(selectedPrep.needsOperator, false);
  assert.equal(selectedPrep.status, 'running');
  assert.equal(crossObjTree.summary.openDecisions, 0);
  assert.ok(crossObjTree.warnings.some((w) => w.includes('g-cross') && w.includes('multiple Orca runs')));
});

test('B4: failed attempt with an open gate counts in both summary.failed and summary.openDecisions', () => {
  const failedLive = normalizeDispatchTask({
    id: 'demo/agent-codex-fail@2026-12-15T10:00:00.000Z',
    project: 'demo',
    worktree: 'agent-codex-fail',
    agent: 'codex',
    state: 'failed',
    exit: 1,
    started: '2026-12-15T10:00:00.000Z',
    finished: '2026-12-15T10:02:00.000Z',
    log: { phase: 'agent', bytes: 256 }
  }, { now: new Date('2026-12-15T10:05:00.000Z') });

  const tree = buildRunTree({
    tasks: [{ ...failedLive, objectiveId: 'obj-b4' }],
    coordination: {
      handoffs: [{ id: 'h-b4', objectiveId: 'obj-b4', objective: 'Failure + gate', lastAt: '2026-12-15T10:02:00.000Z' }],
      recent: []
    },
    gates: [{ id: 'g-b4', taskId: failedLive.id, status: 'open', question: 'Retry or abort?' }]
  }, { objectiveId: 'obj-b4', now: '2026-12-15T10:05:00.000Z' });

  assert.equal(tree.nodes.length, 1);
  assert.equal(tree.nodes[0].status, 'needs-you');
  assert.equal(tree.nodes[0].statusLabel, 'Needs you');
  assert.equal(tree.nodes[0].needsOperator, true);
  assert.equal(tree.summary.failed, 1);
  assert.equal(tree.summary.openDecisions, 1);
});

test('B5: object-valued cost fields are ignored; only finite numeric costUsd or cost counts', () => {
  const tree = buildRunTree({
    tasks: [
      { id: 't-usd-obj', objectiveId: 'obj-b5', label: 'Obj cost', lifecycle: 'completed', cost: { usd: 2 } },
      { id: 't-total-obj', objectiveId: 'obj-b5', label: 'Obj costUsd', lifecycle: 'completed', costUsd: { totalUsd: 3 } },
      { id: 't-bad-num', objectiveId: 'obj-b5', label: 'Bad number', lifecycle: 'completed', costUsd: Infinity },
      { id: 't-str', objectiveId: 'obj-b5', label: 'String cost', lifecycle: 'completed', cost: '1.25' }
    ],
    coordination: {
      handoffs: [{ id: 'h-b5', objectiveId: 'obj-b5', objective: 'Numeric cost', lastAt: '2026-12-15T10:00:00.000Z' }],
      recent: []
    },
    gates: []
  }, { objectiveId: 'obj-b5', now: '2026-12-15T10:05:00.000Z' });

  for (const node of tree.nodes) {
    assert.equal(node.cost, null);
  }
  assert.deepEqual(tree.summary.cost, {
    recordedUsd: 0,
    attemptsWithCost: 0,
    attemptsTotal: 4,
    partial: true
  });
});

test('B6: cost resolution across duplicate attemptIds and summation are order-independent and flag conflicts', () => {
  const dupRows = [
    { id: 't-dup-a', objectiveId: 'obj-b6', label: 'Row without cost', lifecycle: 'completed', attemptId: 'shared#1' },
    { id: 't-dup-b', objectiveId: 'obj-b6', label: 'Row with cost', lifecycle: 'completed', attemptId: 'shared#1', costUsd: 0.42 }
  ];
  const coord = {
    handoffs: [{ id: 'h-b6', objectiveId: 'obj-b6', objective: 'Cost order', lastAt: '2026-12-15T10:00:00.000Z' }],
    recent: []
  };

  const dupFwd = buildRunTree({ tasks: dupRows, coordination: coord, gates: [] }, { objectiveId: 'obj-b6', now: FIXTURE_NOW });
  const dupRev = buildRunTree({ tasks: [...dupRows].reverse(), coordination: coord, gates: [] }, { objectiveId: 'obj-b6', now: FIXTURE_NOW });

  assert.deepEqual(dupFwd.summary, {
    running: 0,
    openDecisions: 0,
    failed: 0,
    cost: { recordedUsd: 0.42, attemptsWithCost: 1, attemptsTotal: 1, partial: false }
  });
  assert.deepEqual(dupRev.summary, dupFwd.summary);
  assert.ok(dupFwd.nodes.every((n) => n.cost === 0.42));
  assert.ok(dupRev.nodes.every((n) => n.cost === 0.42));

  // Precision + order independence for 0.01 + 0.24 + 0.0000005.
  const sumRows = [
    { id: 't1', objectiveId: 'obj-b6-sum', label: 'A1', lifecycle: 'completed', attemptId: 'a1#1', costUsd: 0.01 },
    { id: 't2', objectiveId: 'obj-b6-sum', label: 'A2', lifecycle: 'completed', attemptId: 'a2#1', costUsd: 0.24 },
    { id: 't3', objectiveId: 'obj-b6-sum', label: 'A3', lifecycle: 'completed', attemptId: 'a3#1', costUsd: 0.0000005 }
  ];
  const sumCoord = {
    handoffs: [{ id: 'h-b6-s', objectiveId: 'obj-b6-sum', objective: 'Sum order', lastAt: '2026-12-15T10:00:00.000Z' }],
    recent: []
  };
  const sumFwd = buildRunTree({ tasks: sumRows, coordination: sumCoord, gates: [] }, { objectiveId: 'obj-b6-sum', now: FIXTURE_NOW });
  const sumRev = buildRunTree({ tasks: [...sumRows].reverse(), coordination: sumCoord, gates: [] }, { objectiveId: 'obj-b6-sum', now: FIXTURE_NOW });
  assert.deepEqual(sumRev.summary, sumFwd.summary);
  assert.equal(sumFwd.summary.cost.recordedUsd, 0.250001);

  // Conflicting cost values for the same attemptId resolve to null + warning.
  const conflictTree = buildRunTree({
    tasks: [
      { id: 'tc1', objectiveId: 'obj-b6-c', label: 'C1', lifecycle: 'completed', attemptId: 'c#1', costUsd: 0.42 },
      { id: 'tc2', objectiveId: 'obj-b6-c', label: 'C2', lifecycle: 'completed', attemptId: 'c#1', costUsd: 0.99 }
    ],
    coordination: { handoffs: [{ id: 'h-c', objectiveId: 'obj-b6-c', objective: 'Conflict', lastAt: '2026-12-15T10:00:00.000Z' }], recent: [] },
    gates: []
  }, { objectiveId: 'obj-b6-c', now: FIXTURE_NOW });

  assert.ok(conflictTree.nodes.every((n) => n.cost === null));
  assert.deepEqual(conflictTree.summary.cost, { recordedUsd: 0, attemptsWithCost: 0, attemptsTotal: 1, partial: true });
  assert.ok(conflictTree.warnings.some((w) => w.includes('c#1') && /conflicting/i.test(w)));
});

test('B6: multiple rows sharing the same taskId preserve the union of attempts, edges and costs in any row order', () => {
  const fullRow = {
    id: 'job',
    objectiveId: 'obj-b6-union',
    label: 'Run job',
    agent: 'agy',
    model: 'gemini-4',
    lifecycle: 'completed',
    accepted: true,
    attempt: 2,
    attemptId: 'job#2',
    costUsd: 0.42,
    startedAt: '2026-12-15T10:02:00.000Z',
    endedAt: '2026-12-15T10:05:00.000Z',
    attempts: [
      {
        n: 1,
        id: 'job#1',
        agent: 'codex',
        model: 'gpt-5.4',
        lifecycle: 'failed',
        costUsd: 0.18,
        startedAt: '2026-12-15T10:00:00.000Z',
        endedAt: '2026-12-15T10:01:30.000Z'
      }
    ]
  };
  const shortRow = {
    id: 'job',
    objectiveId: 'obj-b6-union',
    label: 'Run job',
    agent: 'agy',
    model: 'gemini-4',
    lifecycle: 'completed',
    accepted: true,
    attempt: 2,
    attemptId: 'job#2',
    costUsd: 0.42,
    startedAt: '2026-12-15T10:02:00.000Z',
    endedAt: '2026-12-15T10:05:00.000Z',
    attempts: []
  };
  const coord = {
    handoffs: [{ id: 'h-b6-union', objectiveId: 'obj-b6-union', objective: 'Row union', lastAt: '2026-12-15T10:05:00.000Z' }],
    recent: []
  };

  const fwd = buildRunTree({ tasks: [fullRow, shortRow], coordination: coord, gates: [] }, { objectiveId: 'obj-b6-union', now: FIXTURE_NOW });
  const rev = buildRunTree({ tasks: [shortRow, fullRow], coordination: coord, gates: [] }, { objectiveId: 'obj-b6-union', now: FIXTURE_NOW });

  assert.deepEqual(rev.nodes, fwd.nodes);
  assert.deepEqual(rev.edges, fwd.edges);
  assert.deepEqual(rev.summary, fwd.summary);
  assert.deepEqual(rev.warnings, fwd.warnings);

  assert.deepEqual(fwd.nodes.map((n) => n.id), ['job#1', 'job#2']);
  assert.equal(fwd.nodes[0].status, 'failed');
  assert.equal(fwd.nodes[0].cost, 0.18);
  assert.equal(fwd.nodes[1].status, 'accepted');
  assert.equal(fwd.nodes[1].cost, 0.42);
  assert.equal(fwd.nodes[1].retryOf, 'job#1');
  assert.deepEqual(fwd.edges, [{ from: 'job#1', to: 'job#2', kind: 'retry' }]);
  assert.deepEqual(fwd.summary, {
    running: 0,
    openDecisions: 0,
    failed: 1,
    cost: {
      recordedUsd: 0.6,
      attemptsWithCost: 2,
      attemptsTotal: 2,
      partial: false
    }
  });

  // Conflicting cost for job#2 across rows sharing taskId sets job#2 cost to null + warning while keeping job#1 cost.
  const conflictingShort = { ...shortRow, costUsd: 0.55 };
  const cFwd = buildRunTree({ tasks: [fullRow, conflictingShort], coordination: coord, gates: [] }, { objectiveId: 'obj-b6-union', now: FIXTURE_NOW });
  const cRev = buildRunTree({ tasks: [conflictingShort, fullRow], coordination: coord, gates: [] }, { objectiveId: 'obj-b6-union', now: FIXTURE_NOW });

  assert.deepEqual(cRev, cFwd);
  assert.equal(cFwd.nodes.find((n) => n.id === 'job#1').cost, 0.18);
  assert.equal(cFwd.nodes.find((n) => n.id === 'job#2').cost, null);
  assert.deepEqual(cFwd.summary.cost, {
    recordedUsd: 0.18,
    attemptsWithCost: 1,
    attemptsTotal: 2,
    partial: true
  });
  assert.ok(cFwd.warnings.some((w) => w.includes('job#2') && /conflicting/i.test(w)));
});

test('B3: unscoped consumer rejects plain-plus-multi-Orca and plain-plus-single-Orca bare dependency ambiguity', () => {
  const plainPrep = {
    id: 'prep',
    objectiveId: 'obj-b3-ambig',
    label: 'Plain prep',
    agent: 'codex',
    lifecycle: 'completed',
    accepted: true,
    dependsOn: []
  };
  const runAPrep = normalizeOrcaTask(
    { id: 'prep', title: 'Run A prep', status: 'completed', deps: [], updatedAt: '2026-12-15T10:01:00.000Z' },
    { runId: 'run-a', worker: { dispatch: 'd1', agent: 'codex', startedAt: '2026-12-15T10:00:00.000Z' } }
  );
  const runBPrep = normalizeOrcaTask(
    { id: 'prep', title: 'Run B prep', status: 'completed', deps: [], updatedAt: '2026-12-15T10:01:00.000Z' },
    { runId: 'run-b', worker: { dispatch: 'd2', agent: 'codex', startedAt: '2026-12-15T10:00:00.000Z' } }
  );
  const plainConsumer = {
    id: 'consumer',
    objectiveId: 'obj-b3-ambig',
    label: 'Plain consumer',
    agent: 'agy',
    lifecycle: 'queued',
    dependsOn: ['prep']
  };

  // Probe: plain prep + orca:run-a:prep + orca:run-b:prep + plain consumer (no recorded run).
  const multiTree = buildRunTree({
    tasks: [
      plainPrep,
      { ...runAPrep, objectiveId: 'obj-b3-ambig' },
      { ...runBPrep, objectiveId: 'obj-b3-ambig' },
      plainConsumer
    ],
    coordination: {
      handoffs: [{ id: 'h-b3-m', objectiveId: 'obj-b3-ambig', objective: 'Plain + multi Orca', lastAt: '2026-12-15T10:02:00.000Z' }],
      recent: []
    },
    gates: []
  }, { objectiveId: 'obj-b3-ambig', now: FIXTURE_NOW });

  const multiConsumer = multiTree.nodes.find((n) => n.taskId === 'consumer');
  assert.equal(multiConsumer.parentId, 'obj-b3-ambig');
  assert.deepEqual(multiTree.edges.filter((e) => e.to === multiConsumer.id), []);
  assert.ok(multiTree.warnings.some((w) => w.includes('consumer') && w.includes('multiple Orca runs (run-a, run-b)')));

  // Plain prep + single Orca run + plain consumer also counts as ambiguous.
  const singleTree = buildRunTree({
    tasks: [
      plainPrep,
      { ...runAPrep, objectiveId: 'obj-b3-ambig' },
      plainConsumer
    ],
    coordination: {
      handoffs: [{ id: 'h-b3-s', objectiveId: 'obj-b3-ambig', objective: 'Plain + single Orca', lastAt: '2026-12-15T10:02:00.000Z' }],
      recent: []
    },
    gates: []
  }, { objectiveId: 'obj-b3-ambig', now: FIXTURE_NOW });

  const singleConsumer = singleTree.nodes.find((n) => n.taskId === 'consumer');
  assert.equal(singleConsumer.parentId, 'obj-b3-ambig');
  assert.deepEqual(singleTree.edges.filter((e) => e.to === singleConsumer.id), []);
  assert.ok(singleTree.warnings.some((w) => w.includes('consumer') && w.includes('multiple tasks') && w.includes('prep') && w.includes('orca:run-a:prep')));

  // Without plain prep, existing multi-Orca warning behaviour stays identical.
  const noPlainTree = buildRunTree({
    tasks: [
      { ...runAPrep, objectiveId: 'obj-b3-ambig' },
      { ...runBPrep, objectiveId: 'obj-b3-ambig' },
      plainConsumer
    ],
    coordination: {
      handoffs: [{ id: 'h-b3-np', objectiveId: 'obj-b3-ambig', objective: 'No plain prep', lastAt: '2026-12-15T10:02:00.000Z' }],
      recent: []
    },
    gates: []
  }, { objectiveId: 'obj-b3-ambig', now: FIXTURE_NOW });

  const noPlainConsumer = noPlainTree.nodes.find((n) => n.taskId === 'consumer');
  assert.equal(noPlainConsumer.parentId, 'obj-b3-ambig');
  assert.deepEqual(noPlainTree.edges.filter((e) => e.to === noPlainConsumer.id), []);
  assert.ok(noPlainTree.warnings.some((w) => w.includes('consumer') && w.includes('multiple Orca runs (run-a, run-b)')));
});

test('B6: tied snapshots of the same attempt produce identical output across all six permutations', () => {
  const parentA = {
    id: 'parent-a',
    objectiveId: 'obj-b6-tied',
    label: 'Parent A',
    agent: 'codex',
    lifecycle: 'completed',
    accepted: true,
    dependsOn: []
  };
  const parentB = {
    id: 'parent-b',
    objectiveId: 'obj-b6-tied',
    label: 'Parent B',
    agent: 'codex',
    lifecycle: 'completed',
    accepted: true,
    dependsOn: []
  };
  const jobAttempt1 = {
    id: 'job',
    objectiveId: 'obj-b6-tied',
    label: 'Run job',
    agent: 'codex',
    model: 'gpt-5.4',
    lifecycle: 'failed',
    attempt: 1,
    attemptId: 'job#1',
    costUsd: 0.18,
    startedAt: '2026-12-15T10:00:00.000Z',
    endedAt: '2026-12-15T10:01:00.000Z'
  };
  const jobAttempt2A = {
    id: 'job',
    objectiveId: 'obj-b6-tied',
    label: 'Run job',
    agent: 'agy',
    model: 'gemini-4',
    lifecycle: 'blocked',
    attempt: 2,
    attemptId: 'job#2',
    dependsOn: ['parent-a'],
    review: { state: 'awaiting-human' },
    costUsd: 0.42,
    startedAt: '2026-12-15T10:02:00.000Z',
    updatedAt: '2026-12-15T10:03:00.000Z'
  };
  const jobAttempt2B = {
    id: 'job',
    objectiveId: 'obj-b6-tied',
    label: 'Run job',
    agent: 'agy',
    model: 'gemini-4',
    lifecycle: 'blocked',
    attempt: 2,
    attemptId: 'job#2',
    dependsOn: ['parent-b'],
    review: { state: 'awaiting-orchestrator' },
    costUsd: 0.55,
    startedAt: '2026-12-15T10:02:00.000Z',
    updatedAt: '2026-12-15T10:03:00.000Z'
  };

  const coord = {
    handoffs: [{ id: 'h-b6-tied', objectiveId: 'obj-b6-tied', objective: 'Tied snapshots', lastAt: '2026-12-15T10:03:00.000Z' }],
    recent: []
  };

  const jobRows = [jobAttempt1, jobAttempt2A, jobAttempt2B];
  const permutations = [
    [0, 1, 2],
    [0, 2, 1],
    [1, 0, 2],
    [1, 2, 0],
    [2, 0, 1],
    [2, 1, 0]
  ];

  const trees = permutations.map((perm) => buildRunTree({
    tasks: [parentA, parentB, ...perm.map((idx) => jobRows[idx])],
    coordination: coord,
    gates: []
  }, { objectiveId: 'obj-b6-tied', now: FIXTURE_NOW }));

  const baseline = trees[0];
  for (let i = 1; i < trees.length; i++) {
    assert.deepEqual(trees[i], baseline, `permutation ${i} (${permutations[i].join(',')}) must match baseline`);
  }

  const job1 = baseline.nodes.find((n) => n.id === 'job#1');
  const job2 = baseline.nodes.find((n) => n.id === 'job#2');
  assert.equal(job1.status, 'failed');
  assert.equal(job1.cost, 0.18);
  assert.equal(job2.cost, null);
  assert.equal(job2.retryOf, 'job#1');
  assert.equal(job2.parentId, 'parent-a#1');
  assert.equal(job2.status, 'needs-you');
  assert.equal(job2.statusLabel, 'Needs you');
  assert.equal(job2.needsOperator, true);
  assert.ok(baseline.edges.some((e) => e.from === 'job#1' && e.to === 'job#2' && e.kind === 'retry'));
  assert.ok(baseline.edges.some((e) => e.from === 'parent-a#1' && e.to === 'job#1' && e.kind === 'parent'));
  assert.ok(baseline.edges.some((e) => e.from === 'parent-b#1' && e.to === 'job#1' && e.kind === 'parent'));
  assert.deepEqual(baseline.summary, {
    running: 0,
    openDecisions: 1,
    failed: 1,
    cost: {
      recordedUsd: 0.18,
      attemptsWithCost: 1,
      attemptsTotal: 4,
      partial: true
    }
  });
  assert.ok(baseline.warnings.some((w) => w.includes('job#2') && /conflicting/i.test(w)));
});

test('RT4b: branchCost rolls recorded branch totals up to parents; leaves carry their own', () => {
  const { input, opts } = buildRunTreeFixture();
  input.tasks['task-a'].costUsd = 0.10;
  input.tasks['task-a'].attempts[0].costUsd = 0.05;
  input.tasks['task-c'].costUsd = 0.04;
  // task-b and task-r record no cost: their branches stay partial.
  const tree = buildRunTree(input, opts);
  const byId = Object.fromEntries(tree.nodes.map((n) => [n.id, n]));

  // A retry chain rolls together with its descendants: #1 + #2 + task-c + review.
  assert.deepEqual(byId['task-a#1'].branchCost, {
    recordedUsd: 0.19, attemptsWithCost: 3, attemptsTotal: 4, partial: true
  });
  // #2 sees itself, the child and the review — not its failed predecessor.
  assert.deepEqual(byId['task-a#2'].branchCost, {
    recordedUsd: 0.14, attemptsWithCost: 2, attemptsTotal: 3, partial: true
  });
  assert.deepEqual(byId['task-c#1'].branchCost, {
    recordedUsd: 0.04, attemptsWithCost: 1, attemptsTotal: 1, partial: false
  });
  assert.deepEqual(byId['task-b#1'].branchCost, {
    recordedUsd: 0, attemptsWithCost: 0, attemptsTotal: 1, partial: true
  });
  assert.deepEqual(byId['task-r#1'].branchCost, {
    recordedUsd: 0, attemptsWithCost: 0, attemptsTotal: 1, partial: true
  });
  // The header summary still counts every recorded attempt exactly once.
  assert.deepEqual(tree.summary.cost, {
    recordedUsd: 0.19, attemptsWithCost: 3, attemptsTotal: 5, partial: true
  });
});

test('RT4b: branchCost is not partial when every branch member records a cost', () => {
  const { input, opts } = buildRunTreeFixture();
  for (const task of Object.values(input.tasks)) {
    task.costUsd = 0.02;
    for (const attempt of (task.attempts || [])) attempt.costUsd = 0.01;
  }
  const tree = buildRunTree(input, opts);
  const byId = Object.fromEntries(tree.nodes.map((n) => [n.id, n]));
  assert.equal(byId['task-a#1'].branchCost.partial, false);
  assert.equal(byId['task-a#1'].branchCost.recordedUsd, 0.07);
  assert.equal(byId['task-a#1'].branchCost.attemptsWithCost, 4);
  assert.equal(byId['task-a#1'].branchCost.attemptsTotal, 4);
  assert.equal(byId['task-a#2'].branchCost.partial, false);
  assert.equal(byId['task-a#2'].branchCost.recordedUsd, 0.06);
});

test('RT4b: gateQuestion carries the open gate question; failReason carries the recorded failure reason', () => {
  const { input, opts } = buildRunTreeFixture();
  const tree = buildRunTree(input, opts);
  const byId = Object.fromEntries(tree.nodes.map((n) => [n.id, n]));
  assert.equal(byId['task-b#1'].gateQuestion, 'Approve checkout API schema change?');
  assert.equal(byId['task-a#1'].gateQuestion, null);
  assert.equal(byId['task-a#2'].gateQuestion, null);
  assert.equal(byId['task-a#1'].failReason, 'pricing tier assertion failed');
  assert.equal(byId['task-a#2'].failReason, null);
  assert.equal(byId['task-c#1'].failReason, null);
});

test('RT4b: orchestration reflects recorded Hermes and JEV, else not observed without guessing', () => {
  const { input, opts } = buildRunTreeFixture();
  input.coordination.hermes = {
    observed: true, state: 'running', stateLabel: 'Dispatched', tone: 'cyan',
    active: true, detail: 'Fix the pricing page', handoffId: 'h-1', requires: []
  };
  input.coordination.jev = {
    observed: true, state: 'completed', stateLabel: 'JEV returned: accept', tone: 'mint',
    active: false, detail: 'verdict accept · probability 0.82', requires: []
  };
  const observed = buildRunTree(input, opts);
  assert.deepEqual(observed.orchestration, {
    hermes: {
      observed: true, kind: 'hermes', state: 'running', stateLabel: 'Dispatched',
      tone: 'cyan', active: true, detail: 'Fix the pricing page'
    },
    decision: {
      observed: true, kind: 'jev', state: 'completed', stateLabel: 'JEV returned: accept',
      tone: 'mint', active: false, detail: 'verdict accept · probability 0.82'
    }
  });

  const { input: bareInput, opts: bareOpts } = buildRunTreeFixture();
  const bare = buildRunTree(bareInput, bareOpts);
  assert.deepEqual(bare.orchestration, {
    hermes: {
      observed: false, kind: 'hermes', state: 'unknown', stateLabel: 'Not observed',
      tone: 'idle', active: false, detail: null
    },
    decision: {
      observed: false, kind: null, state: 'unknown', stateLabel: 'Not observed',
      tone: 'idle', active: false, detail: null
    }
  });
  // Existing outputs keep their shape: orchestrator, nodes, edges, summary all present.
  assert.ok(bare.orchestrator, 'orchestrator still present');
  assert.equal(bare.nodes.length, 5);
  assert.equal(bare.edges.length, 3);
  assert.ok(bare.summary, 'summary still present');
});
