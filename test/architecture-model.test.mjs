import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/arch-model.js';

const AM = globalThis.ARCH_MODEL;
const agent = (over = {}) => ({
  id: 'codex',
  lane: 'core implementation',
  ready: true,
  dispatchable: true,
  model: { value: 'gpt-5.6-sol', source: 'provider catalog' },
  ...over
});
const strategyAgent = (over = {}) => ({
  id: 'codex',
  lane: 'core implementation',
  model: 'gpt-5.6-sol',
  enabled: true,
  ...over
});
const idleCapacity = {
  status: 'idle',
  activeRuns: 0,
  tokenHeadroom: 'ok',
  provider: 'vendor'
};

test('an enabled, ready agent with no evidence is idle and never invents progress', () => {
  const view = AM.deriveAgent({
    agent: agent(),
    strategyAgent: strategyAgent(),
    capability: { capacity: idleCapacity, health: { score: 91, dispatches: 12 } },
    health: { score: 91, dispatches: 12, lastDate: '2026-10-26', lastNote: 'merged a lane' },
    provider: 'openai'
  });
  assert.equal(view.state, 'idle');
  assert.equal(view.progress, null);
  assert.equal(view.provider, 'openai');
  assert.equal(view.model, 'gpt-5.6-sol');
  assert.equal(view.latest.text, 'merged a lane');
  assert.ok(view.metrics.some((m) => m.label === 'health' && m.value === '91'));
});

test('an unavailable agent is failed with a readable reason and no progress', () => {
  const view = AM.deriveAgent({ agent: agent({ ready: false }), strategyAgent: strategyAgent() });
  assert.equal(view.state, 'failed');
  assert.match(view.reason, /not ready/i);
  assert.equal(view.progress, null);
});

test('a dispatch-unsupported agent waits with the actual blocker', () => {
  const view = AM.deriveAgent({ agent: agent({ dispatchable: false }), strategyAgent: strategyAgent() });
  assert.equal(view.state, 'waiting');
  assert.match(view.reason, /no branch/i);
});

test('reported active capacity is running with only an indeterminate marker', () => {
  const view = AM.deriveAgent({
    agent: agent(),
    strategyAgent: strategyAgent(),
    capability: { capacity: { status: 'busy', activeRuns: 2, tokenHeadroom: 'unknown' } }
  });
  assert.equal(view.state, 'running');
  assert.equal(view.progress.kind, 'indeterminate');
  assert.equal(view.progress.percent, undefined);
  assert.match(view.task, /2 runs/);
});

test('a plan assignment is queued until the plan is applied', () => {
  const planState = {
    plan: { agents: [{ id: 'codex', model: 'gpt-5.6-sol', reason: 'project history' }] },
    applied: false
  };
  const view = AM.deriveAgent({
    agent: agent(),
    strategyAgent: strategyAgent(),
    project: { name: 'demo', stack: 'node' },
    planState,
    planEntry: { id: 'codex', reason: 'project history' }
  });
  assert.equal(view.state, 'queued');
  assert.match(view.task, /Queued by layout/);

  const applied = AM.deriveAgent({
    agent: agent(),
    strategyAgent: strategyAgent(),
    project: { name: 'demo', stack: 'node' },
    planState: { ...planState, applied: true },
    planEntry: { id: 'codex', reason: 'project history' }
  });
  assert.equal(applied.state, 'idle');
});

test('real deploy results outrank ambient capacity, success settles, failure explains', () => {
  const base = {
    agent: agent(),
    strategyAgent: strategyAgent(),
    capability: { capacity: { status: 'busy', activeRuns: 1, tokenHeadroom: 'unknown' } }
  };
  const inFlight = AM.deriveAgent({
    ...base,
    deploy: { status: 'inflight', agents: { codex: { status: 'inflight' } } }
  });
  assert.equal(inFlight.state, 'running');
  assert.match(inFlight.task, /Dispatching/);

  const ok = AM.deriveAgent({
    ...base,
    deploy: { status: 'done', agents: { codex: { status: 'ok' } } }
  });
  assert.equal(ok.state, 'completed');
  assert.equal(ok.progress.kind, 'complete');

  const failed = AM.deriveAgent({
    ...base,
    deploy: { status: 'done', agents: { codex: { status: 'failed', error: 'orca CLI missing' } } }
  });
  assert.equal(failed.state, 'failed');
  assert.match(failed.reason, /orca CLI missing/);
});

test('latest project activity is preferred over the global health note', () => {
  const view = AM.deriveAgent({
    agent: agent(),
    strategyAgent: strategyAgent(),
    project: { name: 'demo' },
    activity: { dispatches: [{ date: '2026-11-01', agent: 'codex', lane: 'core', result: 'merged', note: 'project-specific result' }] },
    health: { lastDate: '2026-10-01', lastNote: 'global result' }
  });
  assert.equal(view.latest.source, 'project');
  assert.equal(view.latest.text, 'project-specific result');
  assert.equal(view.latest.tone, 'mint');
});

test('blockers name only real failing, waiting or unchecked conditions', () => {
  const cards = [
    AM.deriveAgent({ agent: agent({ id: 'codex' }), strategyAgent: strategyAgent({ id: 'codex' }) }),
    AM.deriveAgent({ agent: agent({ id: 'broke', ready: false }), strategyAgent: strategyAgent({ id: 'broke' }) }),
    AM.deriveAgent({ agent: agent({ id: 'held', dispatchable: false }), strategyAgent: strategyAgent({ id: 'held' }) })
  ];
  const blockers = AM.deriveBlockers({
    cards,
    project: { name: 'demo' },
    projectChecked: false,
    lanes: [],
    drift: []
  });
  const text = blockers.map((b) => b.text).join(' | ');
  assert.match(text, /broke/);
  assert.match(text, /held/);
  assert.match(text, /not checked in Projects/);
  assert.doesNotMatch(text, /codex ·/);
});

test('availability counts the rendered states separately', () => {
  const cards = [
    { state: 'idle', ready: true, dispatchable: true, enabled: true },
    { state: 'running', ready: true, dispatchable: true, enabled: true },
    { state: 'waiting', ready: true, dispatchable: false, enabled: true },
    { state: 'failed', ready: false, dispatchable: true, enabled: true }
  ];
  assert.deepEqual(AM.deriveAvailability(cards), {
    total: 4,
    idle: 1,
    queued: 0,
    running: 1,
    waiting: 1,
    completed: 0,
    failed: 1,
    ready: 2
  });
});

test('task index counts only currently available agents', () => {
  const rows = AM.deriveTaskIndex({
    agents: [
      { id: 'a', ready: true, dispatchable: true, enabled: true, tasks: ['core', 'tests'], capacity: { status: 'idle' } },
      { id: 'b', ready: true, dispatchable: true, enabled: true, tasks: ['core'], capacity: { status: 'busy' } },
      { id: 'c', ready: false, dispatchable: true, enabled: true, tasks: ['core'], capacity: { status: 'idle' } }
    ]
  });
  const core = rows.find((r) => r.id === 'core');
  assert.equal(core.agents.length, 3);
  assert.equal(core.available, 1);
  assert.equal(core.busy, 1);
  assert.equal(rows[0].id, 'core');
});

test('stage transitions follow real plan activity, not timers', () => {
  assert.equal(AM.deriveStage(null).key, 'observe');
  assert.equal(AM.deriveStage({ loading: true, mode: 'generator' }).label, 'Analyzing codebase');
  assert.equal(AM.deriveStage({ loading: true, mode: 'layout' }).label, 'Coordinating plan');
  assert.equal(AM.deriveStage({ applying: true }).key, 'execute');
  assert.equal(AM.deriveStage({ deploying: true }).label, 'Dispatching workers');
  assert.equal(AM.deriveStage({ plan: { agents: [] }, applied: false }).label, 'Plan ready · review');
  assert.equal(AM.deriveStage({ plan: { agents: [] }, applied: true }).label, 'Plan applied');
  assert.equal(AM.deriveStage({ error: 'boom' }).label, 'Blocked');
  assert.equal(AM.deriveStage(null).active, false);
});

test('orchestrator exposes the plan gate and only real action availability', () => {
  const planState = {
    plan: { rationale: 'Use the observed project history.', agents: [{ id: 'codex' }] },
    routing: { ok: false, errors: ['model not available'] }
  };
  const view = AM.deriveOrchestrator({
    project: { name: 'demo', stack: 'node' },
    planState,
    projectChecked: true,
    controller: 'opus',
    cards: [],
    taskIndex: [],
    summary: { ready: 3, agents: 4, dispatches: 7, projects: 2, applied: 1 },
    gate: { runs: 10, accept: 8 },
    blockers: [],
    handoffs: []
  });
  assert.equal(view.objective, 'Use the observed project history.');
  assert.equal(view.can.apply, false);
  assert.equal(view.can.deploy, false);
  assert.equal(view.blocked, true);
  assert.match(view.summaryText, /gate 8\/10 accept/);
});

test('overall status distinguishes an active run, a review, waiting and readiness', () => {
  assert.equal(AM.deriveOverall({ planState: { loading: true }, summary: { ready: 2, agents: 2 } }).label, 'Coordinating plan');
  assert.equal(AM.deriveOverall({ planState: { plan: { agents: [] }, applied: false }, summary: { ready: 2, agents: 2 } }).label, 'Review plan');
  assert.equal(AM.deriveOverall({ cards: [{ state: 'waiting' }], summary: { ready: 1, agents: 2 } }).label, 'Attention');
  assert.equal(AM.deriveOverall({ planState: { error: 'no key' }, summary: { ready: 2, agents: 2 } }).label, 'Blocked');
  assert.equal(AM.deriveOverall({ cards: [{ state: 'idle', ready: true, dispatchable: true, enabled: true }], summary: { ready: 1, agents: 1 } }).label, 'Ready');
});

test('rounded orthogonal routes start and end at the requested anchors', () => {
  const d = AM.routePath([
    { x: 500, y: 320 },
    { x: 500, y: 350 },
    { x: 120, y: 350 },
    { x: 120, y: 430 },
    { x: 300, y: 430 }
  ], 12);
  assert.match(d, /^M 500 320/);
  assert.match(d, /L 300 430$/);
  assert.match(d, /Q /);
  assert.doesNotMatch(d, /NaN|Infinity/);
  assert.equal(AM.routePath([]), '');
});

test('a deployed stage counts only successful worker starts', () => {
  const partial = AM.deriveStage({
    deployed: [{ agent: 'codex', ok: true }, { agent: 'pi', ok: false, skipped: true }],
    applied: true
  });
  assert.equal(partial.label, 'Dispatched 1/2');
  assert.equal(partial.tone, 'amber');
  assert.equal(partial.step, 3);
  const failed = AM.deriveStage({
    deployed: [{ agent: 'codex', ok: true }, { agent: 'pi', ok: false, error: 'failed' }]
  });
  assert.equal(failed.label, 'Dispatched 1/2');
  assert.equal(failed.tone, 'coral');
  const all = AM.deriveStage({ deployed: [{ ok: true }, { ok: true }] });
  assert.equal(all.label, 'Dispatched 2/2');
  assert.equal(all.tone, 'mint');
});

test('the ready detail is map-local, not a stale fleet-wide count', () => {
  const status = AM.deriveOverall({
    cards: [
      { state: 'idle', ready: true, dispatchable: true, enabled: true },
      { state: 'idle', ready: true, dispatchable: true, enabled: true }
    ],
    summary: { ready: 8, agents: 9 }
  });
  assert.equal(status.label, 'Ready');
  assert.match(status.detail, /^2\/2 dispatchable$/);
});
