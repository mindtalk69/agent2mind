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

test('a recorded plan drives preparation labels instead of pretending a worker is running', () => {
  const base = { observed: true, revision: 3, ageMs: 0, blocking: [], tasks: [], counts: { tasks: 0 } };
  const planning = AM.deriveStage(null, { ...base, state: 'planning', stateLabel: 'Planning', tone: 'amber' });
  assert.equal(planning.label, 'Preparing plan');
  assert.equal(planning.active, true);
  const draft = AM.deriveStage(null, { ...base, state: 'draft', stateLabel: 'Draft', tone: 'idle' });
  assert.equal(draft.label, 'Plan saved — not submitted');
  assert.equal(draft.active, false);
  const revision = AM.deriveStage(null, { ...base, state: 'needs-revision', stateLabel: 'Needs revision', tone: 'coral' });
  assert.equal(revision.label, 'Resolving plan findings');
  assert.equal(revision.error, true);
  const ready = AM.deriveStage(null, { ...base, state: 'ready', stateLabel: 'Ready for execution', tone: 'violet' });
  assert.equal(ready.label, 'Ready for execution');
  const executing = AM.deriveStage(null, { ...base, state: 'executing', stateLabel: 'Executing', tone: 'cyan' });
  assert.equal(executing.key, 'execute');
  const accepted = AM.deriveStage(null, { ...base, state: 'accepted', stateLabel: 'Accepted', tone: 'mint' });
  assert.equal(accepted.key, 'plan');
  assert.equal(accepted.active, false);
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

test('the Orchestrator exception banner follows the recorded gate decision', () => {
  const now = Date.parse('2026-11-08T10:00:00.000Z');
  const open = {
    at: '2026-11-08T09:50:00.000Z', type: 'exception', taskId: 'T-1',
    display: 'Orchestrator implementing — exception', reason: 'no worker has deploy access'
  };
  const view = AM.deriveOrchestrator({ assignments: [open], now });
  assert.equal(view.exception.active, true);
  assert.equal(view.exception.label, 'Orchestrator implementing — exception');
  assert.equal(view.exception.reason, 'no worker has deploy access');
  assert.equal(view.exception.taskId, 'T-1');

  const closed = AM.deriveOrchestrator({
    assignments: [open, { at: '2026-11-08T09:55:00.000Z', type: 'exception-closed', taskId: 'T-1', status: 'closed' }],
    now
  });
  assert.equal(closed.exception.active, false);

  const stale = AM.deriveOrchestrator({ assignments: [{ ...open, at: '2026-11-07T09:50:00.000Z' }], now });
  assert.equal(stale.exception.active, false);
  assert.equal(stale.exception.stale, true);

  const plain = AM.deriveOrchestrator({ assignments: [{ type: 'assignment', decision: 'delegate', at: '2026-11-08T09:59:00.000Z' }], now });
  assert.equal(plain.exception.active, false);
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

test('agent cards retain their live capability task vocabulary', () => {
  const view = AM.deriveAgent({
    agent: agent(),
    strategyAgent: strategyAgent(),
    capability: { capacity: idleCapacity, tasks: ['core', 'tests'] }
  });
  assert.deepEqual(view.taskIds, ['core', 'tests']);
});

test('Hermes derives assignments, plan order, managed tasks and recorded returns', () => {
  const cards = [
    { id: 'codex', lane: 'core implementation', model: 'gpt-5.6-sol', state: 'queued', stateLabel: 'Queued', tone: 'violet', taskIds: ['core', 'tests'], planned: true, latest: { date: '2026-11-05', text: 'merged core', tone: 'mint' } },
    { id: 'agy', lane: 'UI & frontend', model: 'gemini-3.8-flash-high', state: 'idle', stateLabel: 'Idle', tone: 'idle', taskIds: ['ui'], planned: false, latest: null }
  ];
  const planState = {
    plan: { agents: [{ id: 'agy', reason: 'UI lane' }, { id: 'codex', reason: 'core lane' }] },
    applied: false,
    deployed: [{ agent: 'codex', ok: true }, { agent: 'agy', ok: false, skipped: true }]
  };
  const hermes = AM.deriveHermes({
    cards,
    planState,
    stage: AM.deriveStage(planState),
    taskIndex: [
      { id: 'core', available: 1, busy: 1, agents: [{ id: 'codex', ready: true, dispatchable: true, enabled: true }, { id: 'agy', ready: true, dispatchable: true, enabled: true }] }
    ]
  });
  assert.equal(hermes.role, 'Agent Coordinator');
  assert.equal(hermes.assignedCount, 2);
  assert.equal(hermes.plannedCount, 2);
  assert.deepEqual(hermes.order.map((row) => row.id), ['agy', 'codex']);
  assert.equal(hermes.orderSource, 'plan');
  assert.equal(hermes.orderLabel, 'Plan order');
  assert.equal(hermes.tasks[0].id, 'core');
  assert.equal(hermes.tasks[0].available, 1);
  assert.equal(hermes.returns.length, 2);
  const mapOrder = AM.deriveHermes({ cards, planState: null });
  assert.equal(mapOrder.orderSource, 'map');
  assert.equal(mapOrder.orderLabel, 'Map order');
  assert.equal(hermes.returns[0].tone, 'mint');
  assert.equal(hermes.returns[1].tone, 'amber');
  assert.match(hermes.dispatchNote, /operator-triggered/);
});

test('Hermes states follow real coordination activity and never invent progress', () => {
  const base = { cards: [], taskIndex: [] };
  const active = AM.deriveHermes({ ...base, planState: { deploying: true }, stage: AM.deriveStage({ deploying: true }) });
  assert.equal(active.state, 'running');
  assert.equal(active.stateLabel, 'Dispatching');
  assert.equal(active.active, true);
  const applying = AM.deriveHermes({ ...base, planState: { applying: true }, stage: AM.deriveStage({ applying: true }) });
  assert.equal(applying.stateLabel, 'Applying');

  const review = AM.deriveHermes({ ...base, planState: { plan: { agents: [] }, applied: false } });
  assert.equal(review.state, 'waiting');
  assert.equal(review.stateLabel, 'Awaiting apply');

  const blocked = AM.deriveHermes({ ...base, planState: { error: 'planner failed' } });
  assert.equal(blocked.state, 'failed');
  assert.equal(blocked.stateLabel, 'Blocked');

  const dispatched = AM.deriveHermes({ ...base, planState: { deployed: [{ ok: true }, { ok: true }] } });
  assert.equal(dispatched.state, 'completed');
  assert.equal(dispatched.active, false);
  assert.match(dispatched.detail, /2\/2/);
  const skipped = AM.deriveHermes({ ...base, planState: { deployed: [{ ok: true, skipped: true }] } });
  assert.equal(skipped.state, 'waiting');
  assert.equal(skipped.stateLabel, 'Returns partial');
});

test('JEV stays an on-demand partner with no invented live activity', () => {
  const jev = AM.deriveJev({ planState: { plan: { agents: [] }, applied: false } });
  assert.equal(jev.role, 'Orchestration Partner');
  assert.equal(jev.state, 'unknown');
  assert.equal(jev.stateLabel, 'Not observed');
  assert.equal(jev.active, false);
  assert.equal(jev.hasLiveActivity, false);
  assert.match(jev.roleDetail, /does not dispatch, supervise or approve every task/);
  assert.match(jev.detail, /JEV status is unknown|No JEV check is recorded/);
});

test('JEV shows as active while workers run, but only once a check is recorded', () => {
  const running = [{ id: 'codex', state: 'running' }];
  const idle = [{ id: 'codex', state: 'idle' }];
  const observed = { jev: { observed: true, state: 'accepted', stateLabel: 'Accepted', tone: 'ok', active: false } };
  assert.equal(AM.deriveJev({ coordination: observed, cards: running }).active, true);
  assert.equal(AM.deriveJev({ coordination: observed, cards: idle }).active, false);
  // No recorded check: workers running must not make JEV look busy.
  assert.equal(AM.deriveJev({ coordination: null, cards: running }).active, false);
  assert.equal(AM.deriveJev({ coordination: null, cards: running }).hasLiveActivity, false);
});

test('the shared Orchestrator exposes its two cooperating roles and a static collaboration link', () => {
  const view = AM.deriveOrchestrator({
    project: { name: 'demo', stack: 'node' },
    planState: null,
    cards: [{ id: 'codex', lane: 'core', state: 'idle', stateLabel: 'Idle', tone: 'idle', taskIds: ['core'] }],
    taskIndex: [],
    controller: 'opus',
    summary: { ready: 1, agents: 1, dispatches: 3, projects: 1, applied: 1 }
  });
  assert.equal(view.coordination.hermes.role, 'Agent Coordinator');
  assert.equal(view.coordination.jev.role, 'Orchestration Partner');
  assert.equal(view.coordination.collaboration.live, false);
  assert.equal(view.coordination.collaboration.direction, 'bidirectional');
  assert.match(view.coordination.summary, /Hermes ready · JEV not observed/);
});

test('layout candidates: grid is today\'s 1000px three-up, wide is one row, auto never exceeds the panel count', () => {
  assert.deepEqual(AM.layoutCandidates('grid', 9), [{ cols: 3, width: 1000 }]);
  assert.equal(AM.layoutCandidates('wide', 5)[0].cols, 5);
  assert.equal(AM.layoutCandidates('wide', 12)[0].cols, 6);
  assert.equal(AM.layoutCandidates('column', 9)[0].cols, 2);
  assert.equal(AM.layoutCandidates('column', 1)[0].cols, 1);
  assert.deepEqual(AM.layoutCandidates('auto', 3).map((c) => c.cols), [2, 3]);
  assert.deepEqual(AM.layoutCandidates('auto', 40).map((c) => c.cols), [2, 3, 4, 5, 6]);
});

test('chooseLayout picks the largest fit and keeps fewer columns on a tie', () => {
  // A simple world: each row of cards is 200px tall plus a 400px header.
  const measure = (n) => (c) => ({ width: c.width, height: 400 + Math.ceil(n / c.cols) * 200 });
  const wide = AM.chooseLayout(AM.layoutCandidates('auto', 9), measure(9), { width: 1800, height: 900 });
  const tall = AM.chooseLayout(AM.layoutCandidates('auto', 9), measure(9), { width: 760, height: 1600 });
  assert.ok(wide.cols >= 4, 'a wide screen spreads agents across');
  assert.equal(tall.cols, 2, 'a tall narrow screen stacks them');
  const roomy = AM.chooseLayout(AM.layoutCandidates('auto', 4), measure(4), { width: 4000, height: 4000 });
  assert.equal(roomy.cols, 2, 'when everything fits at 100%, more columns buy nothing');
  assert.equal(AM.chooseLayout([], measure(1), { width: 100, height: 100 }), null);
});

test('chooseReadableLayout picks the widest columns that fit at full size, ignoring height', () => {
  // A tall world: height must not push the choice toward more columns.
  const measure = (c) => ({ width: c.width, height: 4000 + Math.ceil(11 / c.cols) * 200 });
  const wide = AM.chooseReadableLayout(AM.layoutCandidates('auto', 11), measure, { width: 1800, height: 700 });
  assert.equal(wide.cols, 5, 'a wide screen spreads to the widest fitting columns');
  const laptop = AM.chooseReadableLayout(AM.layoutCandidates('auto', 11), measure, { width: 1216, height: 700 });
  assert.equal(laptop.cols, 3, 'a laptop keeps three readable columns instead of shrinking');
  const short = AM.chooseReadableLayout(AM.layoutCandidates('auto', 11), measure, { width: 1800, height: 300 });
  assert.equal(short.cols, 5, 'a short viewport does not change the columns');
  const narrow = AM.chooseReadableLayout(AM.layoutCandidates('auto', 11), measure, { width: 500, height: 900 });
  assert.equal(narrow.cols, 2, 'when nothing fits, the narrowest candidate keeps the scale largest');
  assert.equal(AM.chooseReadableLayout([], measure, { width: 1800, height: 700 }), null);
});

test('edgeScale keeps strokes legible when zoomed out, capped at 2x', () => {
  assert.equal(AM.edgeScale(1), 1);
  assert.equal(AM.edgeScale(1.6), 1);
  assert.equal(AM.edgeScale(0.5), 2);
  assert.equal(AM.edgeScale(0.25), 2);
  assert.ok(Math.abs(AM.edgeScale(0.8) - 1.25) < 1e-9);
});

test('hash routing gives the simulator a stable address and keeps Live the default', () => {
  assert.deepEqual(AM.parseArchHash('#architecture'), { tab: 'architecture', mode: 'live' });
  assert.deepEqual(AM.parseArchHash('#architecture/live'), { tab: 'architecture', mode: 'live' });
  assert.deepEqual(AM.parseArchHash('#architecture/simulator'), { tab: 'architecture', mode: 'sim' });
  assert.deepEqual(AM.parseArchHash('#architecture/sim'), { tab: 'architecture', mode: 'sim' });
  assert.deepEqual(AM.parseArchHash('#simulator'), { tab: 'architecture', mode: 'sim' });
  assert.deepEqual(AM.parseArchHash('#projects'), { tab: 'projects', mode: '' });
  assert.deepEqual(AM.parseArchHash(''), { tab: 'fleet', mode: '' });
  assert.deepEqual(AM.parseArchHash('#unknown'), { tab: 'fleet', mode: '' });
});

test('fleet-wide capacity evidence is labelled on project maps, plain on fleet overview', () => {
  const busy = { status: 'busy', activeRuns: 2, tokenHeadroom: 'unknown' };
  const scoped = AM.deriveAgent({
    agent: agent(),
    strategyAgent: strategyAgent(),
    capability: { capacity: busy },
    project: { name: 'demo', stack: 'node' }
  });
  assert.equal(scoped.state, 'running');
  assert.equal(scoped.capacityGuess, true);
  assert.match(scoped.task, /2 runs · fleet-wide/);
  assert.match(scoped.progress.label, /Fleet-wide activity/);
  const metric = scoped.metrics.find((m) => m.label === 'active');
  assert.equal(metric.value, '2');
  assert.match(metric.hint, /fleet-wide/);

  const fleet = AM.deriveAgent({
    agent: agent(),
    strategyAgent: strategyAgent(),
    capability: { capacity: busy }
  });
  assert.equal(fleet.task, 'Active capacity · 2 runs');
  assert.equal(fleet.progress.label, 'Active; task detail not exposed');
  assert.equal(fleet.metrics.find((m) => m.label === 'active').hint, '');
});
