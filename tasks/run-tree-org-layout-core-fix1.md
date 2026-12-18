# Task: RTM1 fix 1 (review B1, B2)

Type: core

Fix round for `tasks/run-tree-org-layout-core.md` on branch `agent/pi/run-tree-org-layout-core-r2`. The independent review
(kilocode, 2026-12-18) rejected it with two blocking findings. Change only what fixes them.

## Findings to fix
- **B1, `public/run-tree-layout.js` ~69 (rounding the children midpoint):** parents end up off-centre on uneven trees.
  Reproduction: nodes `n0..n6`, `parent` edges `n0>n1, n1>n2, n2>n3, n0>n4, n1>n5, n2>n6`; `n0` has centre 629 while its
  children's centres are 415 and 842 (midpoint 628.5).
  **Decision (orchestrator):** coordinates stay integers, and a parent's centre is within **0.5px** of the midpoint of its
  first and last child's centres. An odd distance between those children makes an exact integer centre impossible, so 0.5px
  is the bound. The rounding must not accumulate: no parent may drift more than 0.5px however deep the tree is.
- **B2, `public/run-tree-layout.js` ~76 (`width = 2 * top.center`):** the reported natural width is larger than the boxes, so
  `scale` shrinks a tree that already fits. Reproduction: root children `a`, `b`, edges `a>c`, `a>d`; boxes span x=0..708 but
  `width` is 830, and `viewWidth: 708` gives `scale` 0.853 instead of 1.
  Fix: compute the extent from the placed boxes and the root box. Shift every box (and the root) so the smallest x is 0;
  `width` is then the largest right edge, and `scale` uses that `width`.

## Scope
- In scope (Files:)
  - `public/run-tree-layout.js`
  - `test/run-tree-layout.test.mjs`
  - `tasks/run-tree-org-layout-core-fix1.md`
- Out of scope: every other file. Do not change the exported API, the constants, or `motions` and `isActive` behaviour.

## Acceptance
- Regression tests: the B1 tree above (every parent within 0.5px of its children's midpoint, all coordinates integers), a
  deeper uneven tree of at least 5 tiers with the same check on every parent, and the B2 tree (`width` equals the largest
  right edge, the smallest x is 0, and `viewWidth: 708` gives `scale` 1).
- A general property test over the existing fixtures: smallest x is 0 and `width` equals the largest right edge.
- All existing tests in `test/run-tree-layout.test.mjs` still pass (update the expected numbers only where they encoded the
  inflated width, and say which ones in your report); `node --check`; the full `npm test` passes.

## How to verify
```bash
node --check public/run-tree-layout.js
node --test test/run-tree-layout.test.mjs
npm test
```
