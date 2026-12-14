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
