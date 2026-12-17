import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/run-tree-layout.js';

const { orgLayout, motions, isActive, PANEL, COMPACT, GAP_X, GAP_Y } = globalThis.RUN_TREE_LAYOUT;
const node = (id, status = 'running') => ({ id, status, tone: 'neutral' });
const edge = (from, to, kind = 'parent') => ({ from, to, kind });
const center = box => box.x + box.w / 2;

test('empty trees contain only the orchestrator', () => {
  for (const tree of [null, {}, { nodes: [], edges: [] }]) {
    assert.deepEqual(orgLayout(tree), {
      width: 220, height: 92, scale: 1,
      root: { id: 'orchestrator', x: 0, y: 0, w: 220, h: 92, depth: 0 }, boxes: {}, links: []
    });
  }
});

test('one root attempt keeps its status, tone and natural size', () => {
  const { boxes, links, height } = orgLayout({ nodes: [node('a')] });
  assert.deepEqual(boxes.a, { ...node('a'), x: 0, y: 148, ...PANEL, depth: 1, compact: false, parentId: 'orchestrator' });
  assert.equal(height, 240);
  assert.deepEqual(links, [{ id: 'orchestrator>a', ...edge('orchestrator', 'a', 'root') }]);
});

test('parallel tasks keep input order and scale only shrinks the viewport', () => {
  const tree = { nodes: [node('z'), node('a')] };
  const layout = orgLayout(tree);
  assert.equal(layout.width, 464);
  assert.equal(layout.boxes.z.x, 0);
  assert.equal(layout.boxes.a.x, PANEL.w + GAP_X);
  assert.equal(center(layout.root), layout.width / 2);
  assert.equal(layout.scale, 1);
  for (const viewWidth of [0, -10, '232', 800]) assert.deepEqual(orgLayout(tree, { viewWidth }), layout);
  assert.deepEqual(orgLayout(tree, { viewWidth: 232 }), { ...layout, scale: 0.5 });
});

test('first incoming edge determines retry and review lineage', () => {
  const tree = {
    nodes: [node('r', 'in-review'), node('b'), node('a', 'failed')],
    edges: [edge('a', 'b', 'retry'), edge('b', 'r', 'review'), edge('a', 'r')]
  };
  const { boxes, links } = orgLayout(tree);
  assert.equal(boxes.b.depth, 2);
  assert.equal(boxes.r.depth, 3);
  assert.deepEqual(links.slice(1), [
    { id: 'a>b', ...edge('a', 'b', 'retry') }, { id: 'b>r', ...edge('b', 'r', 'review') }
  ]);
});

test('cancelled chains are bypassed up to a visible ancestor or the root', () => {
  const tree = {
    nodes: [node('d'), node('c', 'cancelled'), node('b', 'cancelled'), node('a')],
    edges: [edge('a', 'b'), edge('b', 'c'), edge('c', 'd', 'review')]
  };
  const { boxes, links } = orgLayout(tree);
  assert.deepEqual(Object.keys(boxes), ['a', 'd']);
  assert.equal(boxes.d.parentId, 'a');
  assert.deepEqual(links[1], { id: 'a>d', ...edge('a', 'd', 'review') });
  assert.equal(orgLayout({ ...tree, edges: tree.edges.slice(1) }).boxes.d.parentId, 'orchestrator');
});

test('cycles and self edges place each node once', () => {
  const tree = { nodes: [node('a'), node('b'), node('c')], edges: [edge('b', 'a'), edge('a', 'b'), edge('c', 'c')] };
  const { boxes, links } = orgLayout(tree);
  assert.deepEqual(links.map(l => l.to).sort(), ['a', 'b', 'c']);
  assert.equal(boxes.a.parentId, 'orchestrator');
  assert.equal(boxes.b.parentId, 'a');
  assert.equal(boxes.c.parentId, 'orchestrator');
});

test('uneven fan-out: integer, bounded, disjoint panels centred over children', () => {
  const { root, boxes, width, height } = orgLayout({
    nodes: [...'abcdefghijk'].map(id => node(id)),
    edges: [edge('a', 'c'), edge('a', 'd'), edge('b', 'e'), edge('c', 'f'), edge('c', 'g'),
      edge('c', 'h'), edge('d', 'i'), edge('e', 'j'), edge('e', 'k')]
  });
  const all = [root, ...Object.values(boxes)];
  assert.equal(all.length, 12);
  assert.equal(center(root), width / 2);
  for (const [i, box] of all.entries()) {
    assert.ok(Number.isInteger(box.x) && Number.isInteger(box.y));
    assert.ok(box.x >= 0 && box.x + box.w <= width && box.y >= 0 && box.y + box.h <= height);
    for (const other of all.slice(i + 1)) {
      assert.ok(box.x + box.w <= other.x || other.x + other.w <= box.x ||
        box.y + box.h <= other.y || other.y + other.h <= box.y);
    }
    const kids = all.filter(k => k.parentId === box.id);
    if (!kids.length) continue;
    assert.equal(center(box), (center(kids[0]) + center(kids.at(-1))) / 2);
    for (const kid of kids) assert.equal(kid.y, box.y + box.h + GAP_Y);
  }
});

test('compact sizing applies to the entire seven-node tier but not a tier of six', () => {
  const parents = [...'abcdef'];
  const children = [...'ghijklm'];
  const { boxes } = orgLayout({ nodes: [...parents, ...children].map(id => node(id)),
    edges: children.map((id, i) => edge(parents[i % 6], id)) });
  for (const { w, h, compact, depth } of Object.values(boxes)) {
    assert.equal(compact, depth === 2);
    assert.deepEqual({ w, h }, compact ? COMPACT : PANEL);
  }
});

test('motions group and sort by id, including simultaneous move and status changes', () => {
  const before = { nodes: [...'zycba'].map(id => node(id)) };
  const after = { nodes: [node('c', 'accepted'), node('b', 'done'), node('a', 'failed'), node('f'), node('d'), node('z', 'cancelled')] };
  const prev = orgLayout(before), next = orgLayout(after);
  const events = motions(prev, next, before, after);
  assert.deepEqual(events.map(e => `${e.type}:${e.id}`), [
    'leave:y', 'leave-up:z', 'move:a', 'move:b', 'move:c', 'enter:d', 'enter:f',
    'fail:a', 'settle:b', 'settle:c', 'link-enter:orchestrator>d', 'link-enter:orchestrator>f',
    'link-leave:orchestrator>y', 'link-leave:orchestrator>z'
  ]);
  for (const event of events) {
    assert.equal(event.from, prev.boxes[event.id] ?? null);
    assert.equal(event.to, next.boxes[event.id] ?? null);
  }
  assert.deepEqual(motions(next, next, after, after), []);
});

test('null layouts enter and leave without status motions', () => {
  const tree = { nodes: [node('b', 'failed'), node('a')] };
  const layout = orgLayout(tree);
  assert.deepEqual(motions(null, layout, null, tree).map(e => e.type), ['enter', 'enter', 'link-enter', 'link-enter']);
  assert.deepEqual(motions(layout, null, tree, null).map(e => e.type), ['leave', 'leave', 'link-leave', 'link-leave']);
  assert.deepEqual(motions(null, null, null, null), []);
});

test('only working statuses are active', () => {
  for (const status of ['running', 'in-review', 'orchestrator-deciding']) assert.equal(isActive(status), true);
  for (const status of ['queued', 'needs-you', 'done', 'accepted', 'failed', 'cancelled', undefined]) {
    assert.equal(isActive(status), false);
  }
});
