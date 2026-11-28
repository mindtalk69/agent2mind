import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/neural-view.js';

const N = globalThis.NEURAL_VIEW;

test('neural module exposes pure helpers and a controller factory', () => {
  for (const key of ['hashStr', 'accentFor', 'semanticColor', 'edgeCategory', 'categoryTone',
    'packetDuration', 'anchorFor', 'graphStep', 'dedupeKey', 'normalizeEvent',
    'telemetryFor', 'filterGraph', 'createController', 'clampSpeed']) {
    assert.equal(typeof N[key], 'function', key);
  }
});

test('orchestrator stays central while roles hold separate regions', () => {
  const c = N.anchorFor('orchestrator', 1120, 700);
  assert.ok(Math.abs(c.x - 560) < 5 && Math.abs(c.y - 336) < 40);
  const h = N.anchorFor('hermes', 1120, 700);
  const j = N.anchorFor('jev', 1120, 700);
  const r = N.anchorFor('reviewer', 1120, 700);
  assert.ok(h.x < 400 && j.x > 700 && r.x > 700, 'roles occupy separate regions');
  assert.ok(Math.hypot(h.x - j.x, h.y - j.y) > 200, 'hermes and jev separated');
});

test('packet travel is cinematic and speed-scaled; default speed is 0.75x', () => {
  const t1 = N.packetDuration(400, 1);
  assert.ok(t1 >= 1800 && t1 <= 3500, `t1=${t1}`);
  assert.equal(N.packetDuration(400, 2), Math.round(t1 / 2));
  assert.ok(N.packetDuration(400, 0.75) > t1);
  assert.equal(N.clampSpeed(undefined), 0.75);
  assert.equal(N.clampSpeed(3), 2);
  assert.ok(N.SPEEDS.includes(0.75));
});

test('event normalization covers dispatch, collaboration, result, review and revision', () => {
  assert.deepEqual(
    ((p) => ({ from: p.from, to: p.to, cat: p.cat }))(N.normalizeEvent({ kind: 'task.assigned', agent: 'codex', taskId: 'T1' })),
    { from: 'hermes', to: 'codex', cat: 'dispatch' });
  const col = N.normalizeEvent({ kind: 'handoff', fromAgent: 'codex', agent: 'pi', taskId: 'T1' });
  assert.equal(col.cat, 'collaboration');
  const res = N.normalizeEvent({ kind: 'task.completed', agent: 'codex', taskId: 'T1' });
  assert.equal(res.to, 'reviewer');
  assert.equal(res.cat, 'result');
  const rev = N.normalizeEvent({ kind: 'review.rejected', taskId: 'T1' });
  assert.equal(rev.cat, 'revision');
  const ok = N.normalizeEvent({ kind: 'review.approved', taskId: 'T1' });
  assert.equal(ok.cat, 'review');
  const dec = N.normalizeEvent({ kind: 'orchestrator.dispatch', to: 'jev', taskId: 'T9' });
  assert.equal(dec.cat, 'decision');
  assert.equal(N.normalizeEvent({ kind: 'output', taskId: 'T1' }), null);
});

test('graph step attracts, repels and never teleports', () => {
  const nodes = [
    { id: 'hermes', x: 100, y: 100, vx: 0, vy: 0, ax: 100, ay: 100, pull: 0, role: true, mass: 2, pinned: false },
    { id: 'codex', x: 500, y: 400, vx: 0, vy: 0, ax: 480, ay: 380, pull: 1, role: false, mass: 1, pinned: false }
  ];
  const before = Math.hypot(500 - 480, 400 - 380);
  N.graphStep(nodes, [{ a: 'hermes', b: 'codex', weight: 1 }], {});
  const after = Math.hypot(nodes[1].x - 480, nodes[1].y - 380);
  assert.ok(after < before, 'task attraction pulls the agent toward its cluster');
  for (const n of nodes) assert.ok(Math.hypot(n.vx, n.vy) <= 3.3, 'velocity bounded');
  const pinned = [{ id: 'p', x: 10, y: 10, vx: 5, vy: 5, ax: 900, ay: 900, pull: 0, role: false, mass: 1, pinned: true }];
  N.graphStep(pinned, [], {});
  assert.equal(pinned[0].x, 10, 'pinned nodes never move');
});

test('hasNoticeAlert marks alerted agents without prototype collisions', () => {
  assert.equal(typeof N.hasNoticeAlert, 'function');
  const alerts = new Set(['codex']);
  assert.ok(N.hasNoticeAlert('codex', alerts), 'alerted agent rings');
  assert.ok(!N.hasNoticeAlert('pi', alerts), 'quiet agent has no ring');
  assert.ok(!N.hasNoticeAlert('codex', new Set()), 'empty set rings nothing');
  assert.ok(N.hasNoticeAlert('codex', { codex: { count: 1 } }), 'id-keyed maps work');
  assert.ok(N.hasNoticeAlert('__proto__', ['__proto__']), 'prototype-named ids ring');
  assert.ok(!N.hasNoticeAlert('constructor', []), 'unlisted prototype names stay quiet');
  assert.ok(!N.hasNoticeAlert('toString', {}), 'plain-object maps do not inherit Object.prototype');
  assert.ok(!N.hasNoticeAlert(null, alerts), 'missing id never rings');
});

test('telemetry never invents values and filter modes only dim', () => {
  const t = N.telemetryFor({ id: 'T1', label: 'work', agent: 'codex', stage: 'running', state: 'running' });
  assert.equal(t.inTokens, 'unavailable');
  assert.equal(t.duration, 'unavailable');
  assert.equal(t.revisions, 0);
  const state = {
    nodes: new Map([['orchestrator', 1], ['codex', 1], ['idle-x', 1]].map(([id]) => [id, {}])),
    tasks: new Map([['T1', { agents: new Set(['codex']), active: true }]])
  };
  assert.equal(N.filterGraph(state, 'fleet', null).dim.size, 0);
  const dim = N.filterGraph(state, 'lifecycle', { taskId: 'T9' }).dim;
  assert.equal(dim.size, 0, 'unknown lifecycle selection dims nothing');
  const dim2 = N.filterGraph(state, 'lifecycle', { taskId: 'T1' }).dim;
  assert.ok(dim2.has('idle-x') && !dim2.has('codex'), 'lifecycle keeps the task journey, dims the rest');
});
