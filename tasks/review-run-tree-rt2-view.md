# Review (read-only): Run Tree view (RT2)

Range: `8add1aa..f3e41a0` on `agent/muse/run-tree-rt2-view`. Brief: `tasks/run-tree-rt2-view.md`; design: `tasks/run-tree-design-handoff.md`. Do NOT edit implementation files; write one verdict JSON under `tasks/reviews/`.

Files: tasks/reviews/

Check, with evidence (the view needs no browser for most of this; say what needs one):
1. Reuse: one `data-arch-view="runtree"` button next to the other four; the existing inspector and selection path; the existing refresh path; no second poller or data source; no change to `public/run-tree-model.js` or `src/`. The other four views still pass their tests.
2. Honesty: connectors only for recorded links (no invented parent for an orphan); "Needs you" only for an operator decision; cost shown as "not recorded" when none, with the partial label otherwise; execution, review and acceptance look distinct; a failed card is kept and linked to its retry.
3. Totals and state: the summary comes from the model's `summary`, never the visible DOM, so collapsing a branch never changes it (mutate: compute it from visible cards and show which test fails); selection and collapsed branches survive a live update.
4. Safety: every record-derived string is escaped before `innerHTML` (try `<img onerror>` in a title, task id, agent and model); the render-failure fallback does not echo raw error text unescaped.
5. Layout and accessibility from the handoff: cards are keyboard-focusable buttons (Enter/Space), collapse toggles are buttons with `aria-expanded`, status is text as well as colour, the narrow layout (<= 640 px) stacks without overlap. Say which of these you could only read in CSS and not see.
6. Scope: only `public/run-tree-view.js`, `public/style.css`, `public/app.js`, `public/index.html`, `test/run-tree-view.test.mjs`, `tasks/reports/run-tree-rt2.md`.

Verify: `node --check public/run-tree-view.js && node --check public/app.js && node --test test/run-tree-view.test.mjs test/architecture-view.test.mjs test/atomic-view.test.mjs test/neural-view.test.mjs && bash -lc 'npm test'` (orchestrator saw 87 targeted pass, 2835 total, 0 fail after rebasing on main). Say what you could not check.
