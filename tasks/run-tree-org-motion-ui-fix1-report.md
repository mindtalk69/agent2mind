# RTM2 fix 1 — Run Tree revision 2

Six tests added; no existing assertions or production files changed. The base file actually executes 38 tests (35 top-level declarations plus three generated cases), verified by running the HEAD source via stdin. The new file executes 44.

**Gap for the lead:** `public/run-tree.css` has no `prefers-reduced-motion: reduce` block. A direct media-block assertion against that file failed (`# fail 1`), so the requested combined stylesheet test is omitted. A separate test checks rendered tone classes and token use, and the reviewer test exercises the controller's reduced-motion path. Neither substitutes for a CSS media block. The model's total is `summary.cost.attemptsTotal`; `summary.running` is expected to change.

## Mutation checks

Each test ran alone with a one-line mutation in memory (module source via data URL or substituted stylesheet text via stdin). Each reported `# fail 1`; the mutations expired with their processes. No writes under `public/`.

- **a failed panel stays when its retry appears** — `public/run-tree-view.js`: force the `is-failed` condition false; failed panel no longer matched `tone-coral … is-failed … data-rt-panel="task-a#1"`.
- **settling preserves node, failed and attempt totals** — `public/run-tree-model.js`: set `attemptsTotal: running ? attemptsTotal : 0`; actual totals `[2, 0, 0]`, expected `[2, 0, 2]`.
- **selection follows a panel when a parent appears above it** — `public/run-tree-view.js`: paint with `selectedId: transitions ? null : getSelected()`; updated `task-k#1` lost `aria-selected="true"`.
- **reduced motion keeps the hidden worker’s reviewer tabbable and linked** — `public/run-tree-view.js`: require `ui.tabbable && !node.reviewOf` for the tab stop; no `task-r#1` button matched `tabindex="0"`.
- **org panel tones use theme tokens without standalone colour literals** — `public/run-tree.css`: replace the first `color: var(--ink)` with the literal `#261938` from `public/style.css`; the forbidden-colour regex matched.
- **a refresh mid-settle keeps the dimmed panel without replaying the effect** — `public/run-tree-view.js`: change `ring.remove()` to `if (!settle) ring.remove()`; `assert.ok(settle.killed && ring.removed)` failed.

## Removed tests (4aaf1aad^ → 4aaf1aad)

1. `two parallel branches render side by side with the decision marked Needs you` — covered by RTM2's `parallel root attempts share a tier below the orchestrator and Needs you is marked`.
2. `B2: collapsed cards hide inside the counted container` — obsolete by design: collapse removes counted worker panels and links rather than hiding a container.
3. `B3: recorded connectors detour around unrelated cards` — obsolete by design: RTM1 org links replace connector detours.
4. `B3: connector layout uses tree-local coordinates at every camera scale` — obsolete by design: the fitted chart shares coordinates with its links.
5. `RT4b fix3 S2: a leaf retry predecessor carries no child-connector dot` — obsolete by design: org links replace the old child dots.
6. `RT4b: settle folds a finished branch on its own; totals, history and selection survive` — obsolete by design: Q8 keeps finished panels; totals and selection are now tested separately.
7. `RT4b: settle is immediate and animation-free under reduced motion` — covered by RTM2's `updates render the final state with animation disabled by reduced`.
8. `RT4b: a branch containing a Failed attempt never auto-folds` — obsolete by design: no branch auto-folds; `a failed panel stays when its retry appears` checks retention.
9. `RT4b fix B1: settle folds through runtreeAfterRender across an Architecture repaint` — obsolete by design: repaint must not trigger a fold.
10. `RT4b fix B1: settle folds at once through the app wiring under reduced motion` — obsolete by design: reduced motion skips animation, not panel retention.
11. `RT4b fix3 S1: a live tick mid-fade does not cancel the settle fold` — obsolete by design: no pending fold; `a refresh mid-settle keeps the dimmed panel without replaying the effect` checks the replacement.
12. `RT4b fix2: fold membership and the +N count are workers only` — covered by RTM2's `collapse removes exactly the counted worker panels and their links`.
13. `RT4b fix2: a reviewer of a folded worker stays visible in the owner strip` — obsolete by design: the strip is gone; `reduced motion keeps the hidden worker’s reviewer tabbable and linked` checks the reviewer panel.
14. `RT4b fix2: settle through the app wiring leaves the reviewer rendered, focusable and selectable` — obsolete by design: settle no longer folds workers; explicit collapse is covered by `reduced motion keeps the hidden worker’s reviewer tabbable and linked`.
15. `RT4b fix2: settle at once through the app wiring under reduced motion` — obsolete by design: there is no instant settle-fold under reduced motion.
16. `RT4b: equal widths — first level sits side by side from 560px` — obsolete by design: RTM1 fits the org chart and compacts wide tiers instead of switching columns at 560px.

## Verification

- `node --check test/run-tree-view.test.mjs`: exit 0.
- `node --test test/run-tree-view.test.mjs`: `# tests 44`, `# pass 44`, `# fail 0`.
- `npm test`: `# tests 3076`, `# pass 3076`, `# fail 0`, `# skipped 0`.
- `git diff --stat agent/codex/run-tree-org-motion-ui...HEAD`: empty before automatic commit (both refs at `ca89e4f2`). Working changes are limited to the test and this report.
