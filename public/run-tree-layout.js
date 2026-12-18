/* Pure Run Tree geometry and transitions. All coordinates are unscaled. */
(function (root) {
  'use strict';

  const PANEL = Object.freeze({ w: 220, h: 92 });
  const COMPACT = Object.freeze({ w: 120, h: 40 });
  const GAP_X = 24;
  const GAP_Y = 56;
  const COMPACT_AFTER = 6;

  function hierarchy(tree) {
    const top = { id: 'orchestrator', children: [] };
    const items = new Map();
    for (const node of tree?.nodes || []) {
      items.set(node.id, { id: node.id, node, children: [] });
    }
    for (const edge of tree?.edges || []) {
      const child = items.get(edge.to);
      if (child && !child.edge) child.edge = edge;
    }

    // Resolve each parent chain once. Break a cycle at the first repeated
    // item, then bypass cancelled ancestors on the way back down.
    for (const item of items.values()) {
      const path = [];
      let cursor = item;
      while (cursor && !cursor.parent && !cursor.visiting) {
        cursor.visiting = true;
        path.push(cursor);
        cursor = items.get(cursor.edge?.from);
      }
      if (cursor?.visiting) cursor.parent = top;
      while (path.length) {
        const child = path.pop();
        child.visiting = false;
        const parent = items.get(child.edge?.from);
        child.parent ||= parent?.node.status === 'cancelled' ? parent.parent : parent || top;
      }
    }
    for (const item of items.values()) {
      if (item.node.status !== 'cancelled') item.parent.children.push(item);
    }
    return top;
  }

  function orgLayout(tree, opts = {}) {
    const top = hierarchy(tree);
    const tiers = [];
    let height = 0;
    for (let row = [top]; row.length; row = row.flatMap(item => item.children)) {
      const compact = row.length > COMPACT_AFTER;
      const { w, h } = compact ? COMPACT : PANEL;
      const y = tiers.length ? height + GAP_Y : 0;
      tiers.push({ row, compact, w, h, y });
      height = y + h;
    }

    // Measure each subtree to the left and right of its panel centre.
    // Pack child spans, then make their offsets relative to the parent.
    for (let depth = tiers.length - 1; depth >= 0; depth--) {
      const { row, w } = tiers[depth];
      for (const item of row) {
        const kids = item.children;
        let end = 0;
        for (const kid of kids) {
          kid.offset = end + kid.left;
          end = kid.offset + kid.right + GAP_X;
        }
        // Round locally: ancestor translations move parent and children together,
        // so the midpoint error stays at most half a pixel at every depth.
        const mid = kids.length ? Math.round((kids[0].offset + kids.at(-1).offset) / 2) : 0;
        for (const kid of kids) kid.offset -= mid;
        item.left = Math.max(w / 2, mid);
        item.right = Math.max(w / 2, end - GAP_X - mid);
      }
    }

    top.center = 0;
    const root = { id: top.id, x: top.center - PANEL.w / 2, y: 0, ...PANEL, depth: 0 };
    let left = root.x, right = root.x + root.w;
    const boxes = new Map();
    const links = [];
    for (let depth = 1; depth < tiers.length; depth++) {
      const { row, compact, w, h, y } = tiers[depth];
      for (const item of row) {
        const { id, parent, node } = item;
        const parentId = parent.id;
        item.center = parent.center + item.offset;
        const x = item.center - w / 2;
        left = Math.min(left, x);
        right = Math.max(right, x + w);
        boxes.set(id, { id, x, y, w, h, depth, compact, parentId,
          status: node.status, tone: node.tone });
        links.push({ id: parentId + '>' + id, from: parentId, to: id, kind: parent === top ? 'root' : item.edge.kind });
      }
    }
    root.x -= left;
    for (const box of boxes.values()) box.x -= left;
    const width = right - left;
    const { viewWidth } = opts;
    const scale = typeof viewWidth === 'number' && viewWidth > 0 ? Math.min(1, viewWidth / width) : 1;
    return { width, height, scale, root, boxes: Object.fromEntries(boxes), links };
  }

  function motions(prev, next, prevTree, nextTree) {
    const before = prev?.boxes || {};
    const after = next?.boxes || {};
    const cancelled = new Set(nextTree?.nodes?.filter(n => n.status === 'cancelled').map(n => n.id));
    const leaves = [], moves = [], enters = [], changes = [], links = [];
    const ids = new Set([...Object.keys(before), ...Object.keys(after)]);
    for (const id of [...ids].sort()) {
      const from = Object.hasOwn(before, id) ? before[id] : null;
      const to = Object.hasOwn(after, id) ? after[id] : null;
      if (!to) leaves.push({ id, type: cancelled.has(id) ? 'leave-up' : 'leave', from, to });
      else if (!from) enters.push({ id, type: 'enter', from, to });
      else {
        if (from.x !== to.x || from.y !== to.y || from.w !== to.w || from.h !== to.h) {
          moves.push({ id, type: 'move', from, to });
        }
        if (from.status !== to.status) {
          if (to.status === 'failed') changes.push({ id, type: 'fail', from, to });
          if (to.status === 'done' || to.status === 'accepted') changes.push({ id, type: 'settle', from, to });
        }
      }
    }
    const oldLinks = new Set(prev?.links.map(link => link.id));
    const newLinks = new Set(next?.links.map(link => link.id));
    for (const id of [...new Set([...oldLinks, ...newLinks])].sort()) {
      if (oldLinks.has(id) === newLinks.has(id)) continue;
      links.push({ id, type: newLinks.has(id) ? 'link-enter' : 'link-leave', from: null, to: null });
    }
    return [...leaves, ...moves, ...enters, ...changes, ...links];
  }

  function isActive(status) {
    return status === 'running' || status === 'in-review' || status === 'orchestrator-deciding';
  }

  const api = { PANEL, COMPACT, GAP_X, GAP_Y, COMPACT_AFTER, orgLayout, motions, isActive };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.RUN_TREE_LAYOUT = api;
})(typeof window !== 'undefined' ? window : globalThis);
