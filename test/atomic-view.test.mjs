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

/* Stub-DOM tests: the alert ring lives in the rendered node markup, so these
 * drive the real mount/sync path with minimal fake elements. Removing the
 * class toggle in sync() or renderOverflow() fails them. */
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

function fakeStyle() {
  return { setProperty: () => {} };
}

function fakeEl() {
  const kids = [];
  const el = {
    children: kids,
    firstChild: null,
    dataset: {},
    style: fakeStyle(),
    className: '',
    textContent: '',
    title: '',
    value: '',
    hidden: false,
    parentNode: null,
    type: '',
    clientWidth: 1120,
    clientHeight: 700,
    classList: fakeClassList(),
    setAttribute: () => {},
    getAttribute: () => null,
    appendChild: (c) => { c.parentNode = el; kids.push(c); el.firstChild = kids[0]; return c; },
    removeChild: (c) => {
      const i = kids.indexOf(c);
      if (i >= 0) kids.splice(i, 1);
      if (c.parentNode === el) c.parentNode = null;
      el.firstChild = kids[0] || null;
      return c;
    },
    addEventListener: () => {},
    removeEventListener: () => {},
    querySelector: () => fakeEl(),
    querySelectorAll: () => [],
    getBoundingClientRect: () => ({ width: 1120, height: 700 }),
    focus: () => {}
  };
  return el;
}

function withStubDom(fn) {
  const prev = {
    document: globalThis.document,
    raf: globalThis.requestAnimationFrame,
    caf: globalThis.cancelAnimationFrame
  };
  globalThis.document = {
    createElement: () => fakeEl(),
    createElementNS: () => fakeEl(),
    body: fakeEl()
  };
  globalThis.requestAnimationFrame = () => 0;
  globalThis.cancelAnimationFrame = () => {};
  try {
    fn();
  } finally {
    if (prev.document === undefined) delete globalThis.document;
    else globalThis.document = prev.document;
    if (prev.raf === undefined) delete globalThis.requestAnimationFrame;
    else globalThis.requestAnimationFrame = prev.raf;
    if (prev.caf === undefined) delete globalThis.cancelAnimationFrame;
    else globalThis.cancelAnimationFrame = prev.caf;
  }
}

test('sync paints the alert ring on the rendered node markup', () => {
  withStubDom(() => {
    const agents = [
      { id: 'codex', label: 'codex', alert: true },
      { id: 'pi', label: 'pi' }
    ];
    const ctl = A.createController({ getAgents: () => agents });
    ctl.mount(fakeEl());
    ctl.sync();
    const ring = (id) => ctl.state.nodes.get(id).btn.classList.contains('has-notice-alert');
    assert.ok(ring('codex'), 'alerted agent node carries the ring class');
    assert.ok(!ring('pi'), 'quiet agent node carries no ring');
    ctl.destroy();
  });
});

test('a folded alerted agent rings the overflow button and names its ids', () => {
  withStubDom(() => {
    // Six idle agents in a 560 px panel: maxVisibleFor folds the last one.
    const agents = [
      { id: 'a', label: 'a' },
      { id: 'b', label: 'b' },
      { id: 'c', label: 'c' },
      { id: 'd', label: 'd' },
      { id: 'e', label: 'e' },
      { id: 'f', label: 'f', alert: true }
    ];
    const ctl = A.createController({ getAgents: () => agents });
    const root = fakeEl();
    root.getBoundingClientRect = () => ({ width: 560, height: 600 });
    root.clientWidth = 560;
    root.clientHeight = 600;
    ctl.mount(root);
    ctl.sync();
    assert.ok(!ctl.state.nodes.has('f'), 'the sixth idle agent folds into the overflow');
    const over = ctl.state.overflowBtn;
    assert.ok(over, 'a narrow panel shows the overflow button');
    assert.ok(over.classList.contains('has-notice-alert'), 'overflow rings for a hidden alerted agent');
    assert.equal(over.title, '1 idle agents grouped — activate to inspect — notice alert for f', 'overflow title names the exact alerted id');
    assert.equal(over.dataset.overflowIds, 'f', 'hidden ids are stored for live updates');
    ctl.destroy();
  });
});

test('the overflow button stays quiet when no hidden agent is alerted', () => {
  withStubDom(() => {
    const agents = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => ({ id, label: id }));
    const ctl = A.createController({ getAgents: () => agents });
    const root = fakeEl();
    root.getBoundingClientRect = () => ({ width: 560, height: 600 });
    ctl.mount(root);
    ctl.sync();
    const over = ctl.state.overflowBtn;
    assert.ok(over, 'a narrow panel shows the overflow button');
    assert.ok(!over.classList.contains('has-notice-alert'), 'no hidden alert means no ring');
    assert.ok(!String(over.title).includes('notice alert'), 'no hidden alert means no alert title');
    ctl.destroy();
  });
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
