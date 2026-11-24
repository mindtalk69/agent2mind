# Task: Fleet Map — the provider reply flies as a shooting star, and local setup never draws a model call

Type: ui

## Goal
On the Fleet Map the inference request (worker → provider) is a shooting star but the reply
(provider → worker) is a small comet, and a local `dependency setup` step draws a violet request to the
provider although no model was called. Make the reply a shooting star like the request, and stop local
work from drawing a model call. Design and reasoning: `docs/geo-inference-pairing.md` (phase 1 only —
do not build phase 2).

<!-- gate-push reads the bullets under "Files:" to prove the diff stayed in scope.
     The label must sit at column 0, and no comment may sit between it and the bullets. -->
Files:
- public/geo-map.js
- public/exec-model.js
- public/live-store.js
- public/app.js

## Classification and review
- Required capabilities, tools, permissions and environment: ui; node only; no network.
- Complexity and ambiguity: low. Four small edits; acceptance tests already written.
- Incorrect-result impact: low (decorative map; no data or control path).
- Review depth: routine.
- Independent reviewer: the lead reads the full diff against this brief; no separate reviewer session (low impact).
- Base: main (the commit that adds this brief and the three failing tests).
- Head or immutable artifact: filled at review handoff.

## Context (read first)
- Acceptance tests, already written and currently failing — read them before editing:
  - `test/geo-map-activity.test.mjs` — last test, "the provider reply flies as a shooting star too…"
  - `test/exec-model.test.mjs` — last test, "the dependency-setup tool event is flagged local…"
  - `test/live-store.test.mjs` — last test, "a local tool effect is flagged; a model-driven one is not"
- Existing shooting-star code to reuse: `TRAIL_STYLES` and `trailStyleFor` near the top of
  `public/geo-map.js`; `drawShot` and the `state.drains` loop use it; `launchTransfer(opts)` builds each
  transfer object `tr` and pushes it to `state.transfers`; the `kind === 'response'` branch of
  `handleEvent` has `fireReturn` (provider → worker) and `finishAtWorkerOrCoord` (worker → coordinator).

## Scope
- In scope:
  - `public/geo-map.js`
    - `trailStyleFor` takes the transfer, not the stage: `trailStyleFor(tr)` returns
      `TRAIL_STYLES[tr.trail]` when `tr.trail` is `'star'` or `'comet'`, else star for stage
      `inference` and comet for everything else. Update both callers (`drawShot` and the drain loop,
      which now pass `tr` / `d.tr`).
    - `launchTransfer` accepts `opts.trail` and stores it on `tr` as `tr.trail`.
    - In the `response` branch, the provider → worker `launchTransfer` inside `fireReturn` passes
      `trail: 'star'`. The worker → coordinator hop in `finishAtWorkerOrCoord` is NOT changed.
  - `public/exec-model.js`
    - `snapshotEvents`: the `tool.started` pushed for `phase === 'setup'` gets `local: true`.
    - `applyEvent`, case `'tool.started'`: the pushed effect becomes
      `{ kind: 'tool', agent, taskId: task.id, label: task.tool.label, local: ev.local === true }`.
  - `public/live-store.js`
    - `applyLocalEvent`, `tool.started`: the pushed effect gets `local: event.local === true`.
  - `public/app.js`
    - `geoLiveEffects`: the branch `fx.kind === 'tool' && agent` becomes
      `fx.kind === 'tool' && agent && !fx.local`. Do not touch the `execFlash(... 'exec-tool-flash' ...)`
      branch near line 6183: the run panel keeps flashing for setup.
- Out of scope — do NOT touch:
  - `test/` (the tests are the contract; if one looks wrong, say so at the end instead of editing it)
  - `src/`, `docs/`, `data/`, `public/style.css`, `public/index.html`
  - breathing glow, `queueBehindInflight`, aggregation, stagger, speed control, simulation timings
  - phase 2 (`model.request` / `model.reply`) — design only, not part of this task

## Acceptance criteria
- [ ] The three tests named above pass.
- [ ] `node --test test/fleetgeo.test.mjs test/geo*.test.mjs` passes (all geo tests, nothing skipped).
- [ ] `node --check` passes on the four changed files.
- [ ] No test file is modified. Request shots and dispatch/collab comets look and time exactly as before.

## How to verify
```bash
node --test test/geo-map-activity.test.mjs test/exec-model.test.mjs test/live-store.test.mjs
node --test test/fleetgeo.test.mjs test/geo*.test.mjs
node --check public/geo-map.js && node --check public/exec-model.js && node --check public/live-store.js && node --check public/app.js
```
Full suite: `npm test`. One known, unrelated cancellation exists (`architecture-view.test.mjs`,
"provider setup and apply share authorization…", a 60 s timeout). Do not try to fix it.

## Review evidence
- Actual test results: filled at handoff.
- Dependencies, assumptions and known limitations: phase 1 only; per-model-call pairing needs a signal
  the dispatcher does not emit yet (see the design doc).

## Recovery
- Budget: project default from `docs/agents/fleet.json` policy.recovery.
- Unknown cause with no commits: reassign (project default).

## Constraints
- No new dependencies; no new public API beyond `opts.trail`; no unrelated refactors, renames or reformatting.
- Match the existing style. If something is ambiguous, choose the simplest option and say so at the end.

<!-- Orchestrator only: agent=muse branch=agent/muse/inference-pairing base=main -->
