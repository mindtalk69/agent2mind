# Task: P-L4 — generators and operator docs for lane resolution

Type: docs

## Goal
Update the generators (`src/orchestrator.mjs`, `src/context.mjs`) and operator documentation (`README.md`, `GUIDE.md`, `docs/HANDOFF.md`), and regenerate `AGENTS.md` and `CLAUDE.md` from their templates (never hand-editing generated marker blocks), so lane capabilities / generalist opt-in (`P-L1`), configurable `policy.coordinators` (`P-L2`), and model pin reconciliation with `Apply` (`P-L3`) are documented and tested in `test/context.test.mjs`.

Files:
- src/context.mjs
- src/orchestrator.mjs
- AGENTS.md
- CLAUDE.md
- README.md
- GUIDE.md
- docs/HANDOFF.md
- test/context.test.mjs

## Classification and review
- Complexity: bounded template update + doc regeneration + tests.
- Incorrect-result impact: routine.
- Base: `main` after P-L3 merge

## Scope
- In scope:
  - `src/orchestrator.mjs` & `src/context.mjs`:
    - Update the generated orchestrator contract / schema templates to state:
      1. Each lane in `docs/agents/fleet.json` must declare `capabilities` (array of task capabilities) or an explicit `generalist: true` opt-in; an undeclared non-generalist lane is ineligible for typed tasks.
      2. Coordinator exclusion lives in `policy.coordinators` (default `['claude', 'hermes', 'jev']`): a project that removes `claude` from `policy.coordinators` may assign `claude` a worker lane, whereas `hermes` and `jev` are never eligible workers.
      3. A lane's pinned `model` is reconciled against the live agent model and `verifiedAt`: changing a pinned model via `Apply` marks affected lanes stale until re-verified (`node src/cli.mjs lane <project> --lane <name> --reverify`), blocking high-impact assignments while allowing routine work with an advisory.
  - Regenerate `AGENTS.md` and `CLAUDE.md` using the generator functions (`replaceOrchestratorBlock` / `src/orchestrator.mjs`) so the marker blocks match `orchestratorBlock()` byte-for-byte without hand-editing inside the markers.
  - Update `README.md`, `GUIDE.md`, and `docs/HANDOFF.md` (including noting which scanned projects on disk still need `capabilities` declared in their `fleet.json`).
  - Add regression assertions in `test/context.test.mjs` verifying that generating/refreshing `AGENTS.md` and `CLAUDE.md` produces the lane-capability, `policy.coordinators`, and model-reconciliation rules and that root `AGENTS.md` / `CLAUDE.md` match `orchestratorBlock()`.

## Acceptance criteria
- [ ] regenerating `AGENTS.md` and `CLAUDE.md` produces the lane capability, coordinator policy, and model reconciliation rules
- [ ] the generated blocks in `AGENTS.md` and `CLAUDE.md` match `orchestratorBlock()` (not edited by hand)
- [ ] `README.md`, `GUIDE.md`, and `docs/HANDOFF.md` describe the rules and record projects that still need capabilities declared
- [ ] `test/context.test.mjs` and full `npm test` pass

## How to verify
```bash
node --test test/context.test.mjs
npm test
```

## Constraints
- Never hand-edit inside `<!-- agent2mind:orchestrator:start -->` ... `<!-- agent2mind:orchestrator:end -->`; regenerate from `src/orchestrator.mjs`.
- Do not commit `package-lock.json`.
