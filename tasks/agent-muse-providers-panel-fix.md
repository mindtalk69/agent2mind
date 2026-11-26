# Fix: providers-panel-polish P1 — blocking review finding B1

Type: ui fix
Base: `agent/muse/providers-panel-polish-p1` (your branch, head f5d2ce6). Work in a fix worktree; commit on top of it.
Review: tasks/providers-panel-polish.review.md on branch `agent/codebuddy/providers-panel-polish-p2` (read it for the full context; the verdict is REJECT with 1 blocking).

## B1 (blocking) — tooltips are clipped in the Cards view
`public/style.css:526` `.card{overflow:hidden}` clips the tooltip bubble: the actions row is pinned to the card bottom (`style.css:4275`) and the tooltip opens below the button (`style.css:4307-4315`), so only a ~6px sliver is visible.

Fix (narrowest correct):
- Let the provider fleet card stop clipping CHILD tooltips while keeping rounded corners/tints: apply `overflow:visible` to the provider card class actually used by the catalog cards (verify the exact selector in the rendered markup — `.provider-fleet-card` per the review, or whatever app.js emits) and compensate for any layout that relied on clipping (background, border-radius).
- Raise stacking on the hovered/focused card (`:hover`/`:focus-within` → `z-index` above siblings) so the bubble paints over neighbours.
- Keep the existing tooltip clamp helper and Escape behavior; do not change copy, hooks or routes.
- If a bubble still cannot fit below, the clamp helper must flip it above the button — verify the helper's behavior and extend it only if it does not already flip.

## Nonblocking (fix if trivial, else note why not)
- N1: `data-tip` values are inserted unescaped (check the template for `data-tip="${...}"` — escape consistently with the file's `esc()`).
- N2: tooltip text is CSS-generated only; ensure the accessible name still comes from the button label/aria (no regression).
- N3: test gap — add an assertion that the card/tooltip CSS does not clip (e.g. rule presence) and/or the data-tip escaping.

## Verify
```bash
PATH=/usr/bin:/bin node --test test/providers-panel-polish.test.mjs test/architecture-view.test.mjs
git diff --check
PATH=/usr/bin:/bin npm test
```
Record actual counts. Known: architecture-view:432 may cancel under load (separate root-cause fix queued); report if it reproduces.

## Delivery
Work only in your fix worktree. No push, merge, restart. Report changed files, test outputs, diff reference. No autonomous retry (budget 0).
Placement: this machine (local), this project's current execution host.
