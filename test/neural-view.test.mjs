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

/* Stub-DOM tests: the alert ring lives in the rendered node markup, so these
 * drive the real mount/sync path with minimal fake elements. Removing the
 * class toggle in paintNode or the def update in syncAlerts fails them. */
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
    offsetWidth: 0,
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
    addEventListener: (t, h) => { (el.__handlers[t] = el.__handlers[t] || []).push(h); },
    removeEventListener: () => {},
    querySelector: () => fakeEl(),
    querySelectorAll: () => [],
    getBoundingClientRect: () => ({ width: 1120, height: 700 }),
    focus: () => {},
    fire: (t, ev) => { for (const h of el.__handlers[t] || []) h(ev || {}); }
  };
  el.__handlers = {};
  return el;
}

function withStubDom(fn) {
  const prev = {
    document: globalThis.document,
    window: globalThis.window,
    raf: globalThis.requestAnimationFrame,
    caf: globalThis.cancelAnimationFrame
  };
  globalThis.document = {
    createElement: () => fakeEl(),
    createElementNS: () => fakeEl(),
    body: fakeEl()
  };
  globalThis.window = { addEventListener: () => {} };
  globalThis.requestAnimationFrame = () => 0;
  globalThis.cancelAnimationFrame = () => {};
  try {
    fn();
  } finally {
    if (prev.document === undefined) delete globalThis.document;
    else globalThis.document = prev.document;
    if (prev.window === undefined) delete globalThis.window;
    else globalThis.window = prev.window;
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
    const ctl = N.createController({
      getAgents: () => agents,
      getTasks: () => [],
      getOrch: () => ({}),
      onSelect: () => {}
    });
    ctl.mount(fakeEl());
    ctl.sync();
    const ring = (id) => ctl.state.nodes.get(id).btn.classList.contains('has-notice-alert');
    assert.ok(ring('codex'), 'alerted agent node carries the ring class');
    assert.ok(!ring('pi'), 'quiet agent node carries no ring');
    ctl.destroy();
  });
});

test('syncAlerts keeps the cached def in agreement so later paints keep the ring', () => {
  withStubDom(() => {
    // The poll path refreshes alerts without a full sync; a later paintNode
    // (pin, labels, drag) must not clear the live ring.
    const ctl = N.createController({
      getAgents: () => [
        { id: 'codex', label: 'codex' },
        { id: 'pi', label: 'pi' }
      ],
      getTasks: () => [],
      getOrch: () => ({}),
      onSelect: () => {}
    });
    ctl.mount(fakeEl());
    ctl.sync();
    const ring = (id) => ctl.state.nodes.get(id).btn.classList.contains('has-notice-alert');
    assert.ok(!ring('pi'), 'no ring before the live update');
    ctl.syncAlerts(new Set(['pi']));
    assert.ok(ring('pi'), 'live update paints the ring through paintNode');
    assert.equal(ctl.state.nodes.get('pi').def.alert, true, 'the cached def agrees with the ring');
    ctl.syncAlerts(new Set());
    assert.ok(!ring('pi'), 'a cleared alert drops the ring');
    assert.equal(ctl.state.nodes.get('pi').def.alert, false, 'the cached def agrees with the removal');
    ctl.destroy();
  });
});

test('syncAlerts keeps role-node rings through a repaint', () => {
  withStubDom(() => {
    // The dashboard marks role nodes (hermes, jev) too; a pin repaint
    // re-derives the ring from the cached def, so the def must agree.
    const ctl = N.createController({
      getAgents: () => [{ id: 'codex', label: 'codex' }],
      getTasks: () => [],
      getOrch: () => ({}),
      onSelect: () => {}
    });
    ctl.mount(fakeEl());
    ctl.sync();
    const ring = (id) => ctl.state.nodes.get(id).btn.classList.contains('has-notice-alert');
    assert.ok(!ring('hermes'), 'no ring before the live update');
    ctl.syncAlerts(new Set(['hermes']));
    assert.ok(ring('hermes'), 'live update rings the role node');
    assert.equal(ctl.state.nodes.get('hermes').def.alert, true, 'the cached role def agrees with the ring');
    ctl.state.nodes.get('hermes').btn.fire('keydown', { key: 'p', preventDefault: () => {} });
    assert.ok(ring('hermes'), 'a pin repaint keeps the role-node ring');
    ctl.syncAlerts(new Set());
    assert.ok(!ring('hermes'), 'a cleared alert drops the role-node ring');
    ctl.destroy();
  });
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
