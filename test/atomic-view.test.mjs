import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/atomic-view.js';

const A = globalThis.ATOMIC_VIEW;

test('atomic module exposes pure helpers and a controller factory', () => {
  for (const key of ['hashStr', 'homePhase', 'orbitFor', 'ringCountFor', 'ringPeriodMs',
    'orbitParams', 'orbitAngle', 'nodePos', 'nucleusPos', 'accentFor', 'travelDuration',
    'routeKind', 'dedupeKey', 'groupNodes', 'maxVisibleFor', 'createController',
    'labelHalf', 'fitScale', 'separateAngles']) {
    assert.equal(typeof A[key], 'function', key);
  }
});

test('home sectors are stable per identity', () => {
  assert.equal(A.homePhase('codex'), A.homePhase('codex'));
  assert.equal(A.orbitFor('codex', 3), A.orbitFor('codex', 3));
  assert.notEqual(A.homePhase('codex'), A.homePhase('pi'));
});

test('all atomic motion revolves a full 360 degrees', () => {
  for (const ring of [0, 1, 2]) {
    const period = A.ringPeriodMs(ring);
    assert.ok(period >= 60000, `ring ${ring} period ${period}ms is a slow pace`);
    const a0 = A.orbitAngle(1.1, 0, period, 1);
    const a1 = A.orbitAngle(1.1, period, period, 1);
    assert.ok(Math.abs((a1 - a0) - 2 * Math.PI) < 1e-9, `ring ${ring} completes one revolution per period`);
    const half = A.orbitAngle(1.1, period / 2, period, 1);
    assert.ok(Math.abs((half - a0) - Math.PI) < 1e-9, `ring ${ring} reaches halfway at half period`);
  }
  // Role satellites share the same full-revolution pacing shape.
  const r0 = A.orbitAngle(0, 0, 60000, 1);
  const r1 = A.orbitAngle(0, 60000, 60000, 1);
  assert.ok(Math.abs((r1 - r0) - 2 * Math.PI) < 1e-9);
});

test('orbits stay bounded and nucleus adapts to narrow panels', () => {
  for (const ring of [0, 1, 2]) {
    const p = A.orbitParams(ring, 1120, 700);
    assert.ok(p.rx > 0 && p.ry > 0);
    assert.ok(p.rx <= 1120 / 2 && p.ry <= 700 / 2, `ring ${ring} fits the canvas`);
  }
  const wide = A.nucleusPos(1120, 700);
  const narrow = A.nucleusPos(560, 700);
  assert.equal(wide.x, 560);
  assert.ok(narrow.y < wide.y / 700 * 700 + 1 && narrow.y < 700 * 0.4, 'nucleus sits higher in a narrow panel');
  const pos = A.nodePos(A.orbitParams(0, 1120, 700), 0.7, wide.x, wide.y, 0);
  assert.ok(pos.x >= 0 && pos.x <= 1120 && pos.y >= 0 && pos.y <= 700);
  const tucked = A.nodePos(A.orbitParams(0, 1120, 700), 0.7, wide.x, wide.y, 1);
  const dHome = Math.hypot(pos.x - wide.x, pos.y - wide.y);
  const dTuck = Math.hypot(tucked.x - wide.x, tucked.y - wide.y);
  assert.ok(dTuck < dHome, 'working nodes glide inward');
});

test('travel time is readable and scales with the speed control', () => {
  const t1 = A.travelDuration(400, 1);
  assert.ok(t1 >= 1500 && t1 <= 2000, `t1=${t1}`);
  assert.equal(A.travelDuration(400, 2), Math.round(t1 / 2));
  assert.equal(A.travelDuration(400, 0.5), t1 * 2);
  assert.ok(A.travelDuration(5000, 1) <= 2000);
});

test('each task keeps one accent across its journey', () => {
  assert.equal(A.accentFor('T1'), A.accentFor('T1'));
  assert.ok(/^#[0-9A-Fa-f]{6}$/.test(A.accentFor('T1')));
});

test('route kinds cover the full send-and-return journey', () => {
  assert.equal(A.routeKind({ kind: 'assign', from: 'hermes', to: 'codex' }), 'dispatch');
  assert.equal(A.routeKind({ kind: 'return', to: 'reviewer' }), 'review');
  assert.equal(A.routeKind({ kind: 'return', to: 'hermes' }), 'return-hermes');
  assert.equal(A.routeKind({ kind: 'task.failed', agent: 'pi' }), 'failure');
  assert.equal(A.routeKind({ kind: 'handoff', from: 'sim-a', to: 'sim-b' }), 'peer');
  assert.equal(A.routeKind({ kind: 'collab', from: 'jev' }), 'collab');
});

test('dedupe keys are stable so refreshes never replay traffic', () => {
  const ev = { id: 'x:1', type: 'task.assigned' };
  assert.equal(A.dedupeKey(ev), A.dedupeKey({ ...ev }));
  assert.notEqual(A.dedupeKey(ev), A.dedupeKey({ id: 'x:2', type: 'task.assigned' }));
  assert.ok(A.dedupeKey({ type: 'x', taskId: 'T1' }));
});

test('narrow panels group excess idle nodes and prioritize active work', () => {
  const nodes = [
    { id: 'a', active: false }, { id: 'b', active: true }, { id: 'c', active: false },
    { id: 'd', active: false }, { id: 'e', active: false }, { id: 'f', active: false }
  ];
  const { visible, overflow } = A.groupNodes(nodes, 5);
  assert.equal(visible.length, 5);
  assert.equal(overflow.length, 1);
  assert.ok(visible.some((n) => n.id === 'b'), 'active worker stays visible');
  assert.ok(overflow.every((n) => !n.active), 'only idle nodes overflow');
  assert.equal(A.maxVisibleFor(1120, 12), 12);
  assert.ok(A.maxVisibleFor(560, 12) < 12);
  assert.ok(A.maxVisibleFor(400, 12) <= A.maxVisibleFor(560, 12));
});

test('twelve workers use three tilted orbits', () => {
  assert.equal(A.ringCountFor(12), 3);
  assert.equal(A.ringCountFor(6), 2);
  const rings = new Set(Array.from({ length: 12 }, (_, i) => A.orbitFor('worker-' + i, 3)));
  assert.ok(rings.size > 1, 'workers spread across orbits');
});

test('orbits spread wide on desktop and taller in narrow panels', () => {
  const wide = [0, 1, 2].map((r) => A.orbitParams(r, 1120, 700));
  // Outer orbit claims most of the available half-width (labels + margin).
  assert.ok(wide[2].rx > 400, `outer rx=${wide[2].rx} uses desktop width`);
  assert.ok(wide[2].rx <= 1120 / 2 - 56 + 1, 'outer orbit respects the edge margin');
  // Vertical span fits above and below the nucleus with label room.
  const n = A.nucleusPos(1120, 700);
  assert.ok(n.y - wide[2].ry > 0, 'lowest top arc stays on canvas');
  assert.ok(n.y + wide[2].ry + 56 <= 700, 'lowest agents stay visible');
  const narrow = [0, 1, 2].map((r) => A.orbitParams(r, 560, 600));
  const nn = A.nucleusPos(560, 600);
  for (const p of narrow) {
    assert.ok(p.rx <= 560 / 2 - 56 + 1, 'narrow orbits respect the edge margin');
    assert.ok(nn.y + p.ry + 56 <= 600, 'narrow lowest agents stay visible');
  }
  // Taller arrangement: narrow outer ry reaches deeper relative to width.
  assert.ok(narrow[2].ry / narrow[2].rx > wide[2].ry / wide[2].rx * 0.9, 'narrow orbits read taller');
});

test('hasNoticeAlert marks alerted agents without prototype collisions', () => {
  assert.equal(typeof A.hasNoticeAlert, 'function');
  const alerts = new Set(['codex']);
  assert.ok(A.hasNoticeAlert('codex', alerts), 'alerted agent rings');
  assert.ok(!A.hasNoticeAlert('pi', alerts), 'quiet agent has no ring');
  assert.ok(!A.hasNoticeAlert('codex', new Set()), 'empty set rings nothing');
  assert.ok(A.hasNoticeAlert('codex', ['codex']), 'array alert sets work');
  assert.ok(A.hasNoticeAlert('__proto__', ['__proto__']), 'prototype-named ids ring');
  assert.ok(!A.hasNoticeAlert('constructor', []), 'unlisted prototype names stay quiet');
  assert.ok(!A.hasNoticeAlert('toString', {}), 'plain-object maps do not inherit Object.prototype');
  assert.ok(!A.hasNoticeAlert('', alerts), 'empty id never rings');
});

test('labelHalf, fitScale and separateAngles keep labels readable', () => {
  assert.ok(A.labelHalf('a-much-longer-agent-name') > A.labelHalf('pi'), 'wider labels need more room');
  assert.equal(A.fitScale(400, 300, 1120, 700), 1.12, 'small fleets may grow slightly');
  const shrink = A.fitScale(2400, 1600, 1120, 700);
  assert.ok(shrink < 1 && shrink >= 0.3, `large fleets shrink into view (${shrink})`);
  const crowded = [
    { id: 'a', angle: 0, half: 30 },
    { id: 'b', angle: 0.05, half: 30 },
    { id: 'far', angle: 3.0, half: 30 }
  ];
  const sep = A.separateAngles(crowded, 300);
  assert.ok(sep.has('a') && sep.has('b'), 'crowded neighbors separate');
  assert.ok(!sep.has('far'), 'distant nodes are untouched');
  assert.ok(Math.abs(sep.get('a') + sep.get('b')) < 1e-9, 'separation is symmetric');
  const held = A.separateAngles([
    { id: 'a', angle: 0, half: 30, steady: true },
    { id: 'b', angle: 0.05, half: 30 }
  ], 300);
  assert.ok(!held.has('a'), 'the selected node holds its angle');
  assert.ok(held.has('b'), 'movers absorb the shift');
});
