# Task: Run Tree org-chart view with motion (RTM2)

Type: ui

Plan: `tasks/run-tree-plan.md` revision 2 (operator, 2026-12-18), task RTM2. Depends on RTM1 (`public/run-tree-layout.js`)
being merged to `main`; branch from `main` after it is.

## Goal
Replace the Run Tree's column rendering with an org chart that moves like the Architecture project map: the orchestrator on top,
agent panels below it with their logo, lines that draw in, packets that flow on active lines, panels that drop in, settle, flash
on failure, and lift away when stopped. Same data, same rules, same picker, summary and inspector.

## Context (what already exists)
- `public/run-tree-view.js` (1,512 lines): `createController(opts)` returns `{ mount, remount, update, destroy, setSelected, goto,
  select, toggleAll, state }`; `renderSummary`, `renderOrchRow`, `renderObjective`, `attemptInspector`, `renderDialog` stay.
  `columnsFor`, `renderTaskGroup`, `renderEdges`, `routeConnector`, `gutterLanes` and the settle logic are what this replaces.
  `reducedMotion()` exists.
- `public/run-tree-layout.js` (RTM1): `orgLayout(tree, { viewWidth })`, `motions(prev, next, prevTree, nextTree)`,
  `isActive(status)`, `PANEL`, `COMPACT`.
- `public/app.js` ~5469-5660: `RUNTREE_CTRL` lifecycle; ~5575 builds the tree with `buildRunTree(...)`.
  `archProviderGlyph(card)` (~2765) renders the agent logo the project map shows; `providerOf(a, model)` (~2310) maps an agent
  and model to the logo key; `window.LOGOS` comes from `public/logos.js`.
- `public/arch-motion.js` header: the project map's timings (sender ack 320ms, packet 1000-1500ms by length, recipient 650ms,
  settle 1100ms). It uses GSAP core only; `gsap` is loaded globally (`public/index.html` line 50, CDN) and may be missing.
- `public/arch-fx.js`: the ring and ripple look on state change. Copy the look with your own classes; do not import or change it.
- Theme: `public/tokens.css` (`--dur-*`, `--ease-out`, `--ease-spring`, colour tokens) and the dot tones in `public/style.css`
  152-157. Both dark and light themes must read well.
- No browser is available to you. Say in your report that the rendered motion is unchecked.

## Scope
- In scope (Files:)
  - `public/run-tree-view.js`
  - `public/run-tree.css` (new; all new Run Tree styles go here)
  - `public/app.js` (wiring only: pass `agentIcon`, load the layout module)
  - `public/index.html` (one script tag for `run-tree-layout.js` before `run-tree-view.js`, one stylesheet link)
  - `test/run-tree-view.test.mjs`
  - `tasks/run-tree-org-motion-ui.md`
- Out of scope - do NOT touch: `public/run-tree-model.js`, `public/run-tree-layout.js`, `public/arch-*.js`, `public/style.css`,
  `public/tokens.css`, `src/**`, `data/`, other tests. If `public/style.css` holds Run Tree rules that now conflict, override them
  in `run-tree.css`; do not edit `style.css`.

## What to build
1. **Agent icon.** `createController(opts)` accepts `opts.agentIcon(agent, model) -> svg string`. In `app.js` pass
   `(agent, model) => archProviderGlyph({ id: agent, provider: providerOf(<agent record for that id or { id: agent }>, model) })`.
   Without the option the view shows the agent's first letter in a neutral circle.
2. **Panels.** Absolutely positioned at the `orgLayout` boxes inside one container scaled by `layout.scale` (CSS transform on the
   container, origin top centre). Full panel: logo, agent, model, title (one line, ellipsis), status label with the tone dot,
   elapsed (`formatElapsed`), `#<attempt>`. Compact panel (`box.compact`): logo, agent, status dot; on hover or keyboard focus
   it shows the full panel as a popover. Every panel is a button that opens the existing inspector. Needs-you panels keep their
   amber marking and remain reachable from the summary strip.
3. **Lines.** One SVG layer under the panels. Each link is an orthogonal path with rounded corners from the parent's bottom
   centre to the child's top centre. Retry and review links are dashed; `root` and `parent` are solid.
4. **Motion** (play the `motions(...)` list on every `update`; skip all of it, and render the final state directly, when
   `reducedMotion()` is true, the tab is hidden, or `window.gsap` is absent):
   - `enter`: the panel drops 16px and fades in over 650ms (`--ease-spring`), after its link draws down over 320ms.
   - `move`: glides to the new box over 650ms (`--ease-out`).
   - `leave-up`: lifts 24px and fades out over 650ms, then is removed; its link retracts first.
   - `leave`: fades out over 320ms.
   - `fail`: one coral flash and ring on the panel (about 650ms), then the failed style stays.
   - `settle`: a ripple from the panel over 1100ms, then the panel dims (opacity about 0.6) and stays.
   - **Packets:** a small glowing dot travels each link whose child `isActive(status)`, from parent to child, 1000-1500ms by
     link length, looping while active, at most one packet per link at a time. Stop all loops in `destroy`.
   A new `update` during a running animation finishes or kills the old tweens for the same ids (no stacked tweens, no leaked
   elements). Animation never changes data or the DOM text the model provides.
5. **Fit.** Recompute `viewWidth` from the container on mount and on resize (one `ResizeObserver`, removed in `destroy`).

## Acceptance
- `test/run-tree-view.test.mjs` is updated: tests for removed column functions are replaced, not skipped; new tests cover the
  panel HTML (full and compact, with and without `agentIcon`, escaping of agent, model and title), link path generation for
  root, parent, retry and review, the reduced-motion path rendering the final state with no animation calls, and that
  `destroy` stops packets and disconnects the observer (with a stub `gsap` and stub `ResizeObserver`).
- Picker, summary, inspector, Needs-you navigation and keyboard handling still work: their existing tests pass unchanged.
- `node --check` on `public/run-tree-view.js` and `public/app.js`; the full `npm test` passes; no dependency added.
- The report says plainly that nothing was seen in a browser, in either theme.

## How to verify
```bash
node --check public/run-tree-view.js && node --check public/app.js
node --test test/run-tree-view.test.mjs test/run-tree-layout.test.mjs test/run-tree-model.test.mjs test/run-tree-plans.test.mjs
npm test
git diff --stat main...HEAD -- public/run-tree-model.js public/run-tree-layout.js public/arch-motion.js public/arch-fx.js public/style.css public/tokens.css src data | tail -1
```
The last command must print nothing.

## RTM2 worker report

The Run Tree now uses RTM1's fitted org-chart layout, Architecture provider logos, full and
compact attempt buttons, and rounded links. A compact button exposes its full panel on hover
or focus. The picker, summary, inspector, Needs-you dialog, and manual branch controls use the
existing data. Reviewers remain reachable when a worker branch is folded. Run Tree fits its own
viewport, so Architecture camera controls are hidden in this view.

GSAP draws and retracts links, drops and moves panels, flashes failures, settles completed
attempts in place, and lifts stopped attempts. Active links carry one packet each. Updates
clear prior tweens and retain packet progress on links that stay active. Reduced motion,
hidden tabs, and missing GSAP use the final static state. The controller refits on resize and
disconnects its observer and stops packet loops on destroy.

- Both requested syntax checks passed.
- The four focused suites passed all 87 tests.
- The full `npm test` passed all 3,070 tests with localhost access. The restricted run hit
  sandbox denials on loopback and subprocess tests.
- `git diff --check` passed. The requested excluded-path diff was empty, and the working
  tree has no edits to those paths. No dependency was added.

Nothing was seen in a browser. Rendered layout and motion are unchecked in both dark and light themes.
