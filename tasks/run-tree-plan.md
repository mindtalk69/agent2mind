# Plan: "Run Tree" view in the Architecture dashboard (operator prompt, 2026-12-15)

Status: draft, not dispatched. Operator's prompt is quoted in `tasks/run-tree-rt2-view.md` § Requirements. The attached recording did not reach the orchestrator, so no visual reference was used; the layout is taken from the written prompt only. If the operator wants pixel-level fidelity, the recording must be supplied to the UI worker.

## Findings that shape the plan (read from the repo, 2026-12-15)
| finding | consequence |
|---|---|
| The Architecture switcher is `data-arch-view` buttons (`public/index.html` 517-520) and `ARCH_UI.fleetView` accepts `cards|characters|atomic|neural` (`public/app.js` ~37, ~44, `setFleetView` ~5219, click handler ~9187). | Run Tree is a fifth value; reuse, do not fork, the switcher and the selection/inspector path (`archInspectorHead`, `data-inspect`). |
| Live state already carries tasks with `attempt` and an `attempts[]` history (`public/live-store.js` ~165-187), `coordination.recent` events with `objectiveId`/`taskId`/`attemptId`/`agent` (`src/coordination.mjs` ~380-401), and `gates` (operator decision gates). Plan tasks carry `dependsOn` (`src/plan.mjs`). | Parent-child lines can be drawn from `dependsOn` plus objective membership only. A task with an objective but no recorded parent hangs directly under the objective. |
| **No actual cost is recorded anywhere.** `costUsd` appears only as a policy limit in `src/delegation.mjs` and in the orchestrator text. | The view must show "cost not recorded" per attempt and a summary of `0 of N attempts have a recorded cost`. It must never estimate. If the operator wants real cost, that is a separate recording task (new records), not part of this read-only view. **Operator decision needed: add cost recording, or ship with the honest "not recorded" state.** |
| "Needs you" must mean an outstanding operator decision: `awaiting-human` task/plan states (`src/plan.mjs` 43, 890, 1124) and open `gates`. `awaiting-orchestrator` is for the orchestrator, not the operator. | Distinct label, distinct colour plus text. |

## Task DAG
| id | lane | files | depends on |
|---|---|---|---|
| RT1 model | core (pure JS, no DOM) | `public/run-tree-model.js`, `test/run-tree-model.test.mjs` | none |
| RT1r review | review (pi or opencode, not the author) | `tasks/reviews/` | RT1 |
| RT2 view | ui | `public/run-tree-view.js`, `public/style.css`, `public/app.js`, `public/index.html`, `test/run-tree-view.test.mjs` | RT1 merged |
| RT2r review | review | `tasks/reviews/` | RT2 |
| RT3 verify | orchestrator | none (evidence only) | RT2 |

RT1 and RT2 share no file. `public/app.js` is shared with T20c-adjacent work only through `public/roles.js`, so no overlap.

## Acceptance for the whole feature (the operator's verification run)
A fixture run with two parallel tasks, one operator decision, and a failed attempt followed by a successful retry: the operator can find the decision (summary count plus a card marked "Needs you"), open both attempts in the inspector, and collapse and reopen a branch with the history and totals unchanged. Desktop and narrow widths checked (no browser in this environment: layout is verified by the stub-DOM tests and by the operator's own look; say so).

## Not in scope
Dispatching from the view (Hermes owns dispatch), editing records, new record kinds, cost estimation.

## Revision 2: org-chart motion (operator, 2026-12-18)
The operator found the column view "not what I expected". The Architecture project map already has the wanted feel
(orchestrator core, agent panels with logos, GSAP packet lines, state-driven rings and ripples). Decided in a grilling round:

1. **No wayfinder map.** This revision of the plan is the spec; the RT1 model stays as it is.
2. **Org chart.** The orchestrator panel on top; under it one panel per root attempt (no incoming edge); under each panel the
   attempts the model links to it (`parent`, `retry`, `review` edges). Nothing is shown that the model did not record, so
   sub-agents a worker starts inside its own session do not appear.
3. **Lifecycle.** A new panel drops in while its line draws down from its parent. Running: packets flow on its line. Done or
   accepted: settles with a ripple, then dims in place and stays until the objective closes. Failed: flashes coral and stays.
   Cancelled (stopped): lifts up and fades out, and its neighbours glide into the gap; on a fresh mount it is not drawn.
4. **Tempo.** The project map's timings (`arch-motion.js`: 320ms ack, 1000-1500ms packet, 650ms arrive, 1100ms settle), GSAP
   core (already loaded), theme tokens only, nothing under reduced motion.
5. **Panel.** Agent logo (the same glyph the project map shows), agent, model, task title, status, elapsed, attempt number;
   click keeps the existing inspector.
6. **In place.** The Run Tree rendering is replaced; the objective picker, Needs-you summary, inspector and the no-guessing and
   no-fake-values rules stay.
7. **One objective** at a time (existing picker).
8. **Wide trees.** More than 6 panels in a tier switch that tier to compact panels (logo, agent, status dot); the full panel
   shows on hover or focus. The tree scales to fit the width; no sideways scroll.

| id | lane | files | depends on |
|---|---|---|---|
| RTM1 layout + motion model | core (pure JS, no DOM) | `public/run-tree-layout.js`, `test/run-tree-layout.test.mjs` | none |
| RTM2 org view | ui | `public/run-tree-view.js`, `public/run-tree.css`, `public/app.js`, `public/index.html`, `test/run-tree-view.test.mjs` | RTM1 merged |
| reviews | review (not the author) | `tasks/reviews/` | each |

Briefs: `tasks/run-tree-org-layout-core.md`, `tasks/run-tree-org-motion-ui.md`. The look and tempo are checked by the operator
in a browser after RTM2 merges; no agent here can see the rendered motion.
