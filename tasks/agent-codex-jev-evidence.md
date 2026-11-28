# Task: JEV sees the evidence it is asked to judge (PRD T23)

Type: core

## Goal
JEV's accept rate fell from 74% (2026-11-11) to ~0 since 2026-11-21; average confidence 0.76 -> 0.1-0.3. Root cause
found by the lead:
1. `src/jev.mjs` (since 34f89d1, 2026-11-21): when the evidence has `lanes` or `taskType`, `snapshotOnly` is false and
   `decisionEvidence(evidence)` keeps only taskType/capabilities/lanes. The production callers (`src/assessment.mjs`
   ~681 and ~880) pass BOTH `jevEvidence(...)` (capabilitySnapshot + candidates with modelMatch, canRunConfiguredModel,
   ready, facts, catalogFacts, conflictingFacts, loggedOutcomes, catalogChecks) AND lanes/taskType, so every candidate fact
   is dropped while the `best` instructions still tell JEV to judge from those facts.
2. `decisionEvidence` matches history with `r.lane === lane.lane`, but ROUTING-LOG lane values are types (`core`,
   `review`, `ui`...) and fleet lane names are `core implementation`, `review & second opinion`..., so
   `dispatchOutcomes` is always `unavailable`. Lane rows also omit the lane's declared `capabilities` and pinned `model`.

Files:
- src/jev.mjs
- test/jev-evidence.test.mjs

## Classification and review
- Capabilities: core. Impact: moderate-high (the routing gate). Reviewer: codebuddy + muse (decision gate). Base: fe39487

## Scope
- In scope:
  1. Send both: the lane summary AND the registry candidates/capabilitySnapshot when present (keep the 12k-char budget;
     trim least useful fields first, never drop canRunConfiguredModel/ready/modelMatch).
  2. Lane rows include `capabilities` and the pinned `model` next to the live model.
  3. History matches by agent and by lane TYPE: use `canonicalTypes` from src/ladder.mjs (or the same mapping) so
     `core implementation` matches routing rows `core`, `core fix`, `core (roster)`; `review & second opinion` matches `review`.
  4. Do NOT change thresholds, verdict rules, the endpoint or the questions' wording beyond pointing at fields that now exist.
- Out of scope - do NOT touch: src/assessment.mjs, thresholds, UI, other modules.

## Acceptance criteria
- [ ] Unit tests: production-shaped evidence (registry + lanes) reaches the payload with candidates intact; history rows
      match by type; capabilities/pin present; budget respected. Red on base, green after.
- [ ] Replay: for 3 fixed decisions from `tasks/ROUTING-LOG.md` today (codex/core, codebuddy/review, qwen/docs), build the
      payload before/after and report its size and which facts are present. Do NOT call the JEV API (paid); the lead will
      run the live before/after comparison.
- [ ] `npm test` green; `node --check src/jev.mjs`.

## How to verify
```bash
node --check src/jev.mjs
node --test test/jev-evidence.test.mjs
npm test
```

## Constraints
No new dependencies. Follow `.agents/skills/karpathy-guidelines/SKILL.md`. Budget: project default.

<!-- agent2mind: agent=codex branch=agent/codex/jev-evidence base=fe39487 -->
