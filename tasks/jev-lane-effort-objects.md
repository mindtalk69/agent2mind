# Task: JE1 — routing reads a lane's declared reasoning effort; "objects" needs a real low-scope signal

Type: core

## Goal
JV1 (`docs/research/2026-12-04-jev-codex-scoring.md`, merged df05581) found that JEV ranks codex `best` in 29 of 42
checks but escalates on confidence ~0.05. Every one of the 52 codex jobs since 2026-12-01 carries the single
uncertainty "artificial-analysis matched gpt-6-2-sol but the reasoning configuration is not declared". Artificial Analysis
lists each reasoning level as its own entry (`gpt-6-2-sol-high`, `-medium`, `-xhigh` …), and codex runs `high` from
`~/.codex/config.toml`, but nothing tells the router that.

The capability registry already reads a lane's declared effort
(`src/capability-registry.mjs:132`: `lane.effort || reasoningFromFlags(lane.flags)`). The router's shortlist does not:
`src/assessment.mjs:875` uses `reasoningFromFlags(lane.flags)` only. So a lane `effort` in `fleet.json` never reaches
the AA lookup.

Second part, from JV1 H3: `src/assessment.mjs` ~1420 classifies an escalation as `objects` when JEV does not rank the pick
best/plausible **and** (`confidence >= 0.4` **or** `inScope < 0.5`). An inScope of 0.45 with confidence 0.05 therefore
holds a task as an objection. 3 of 34 codex jobs on Dec 3–4 were `objects` only because of that band.

Files:
- src/assessment.mjs
- test/assessment.test.mjs
- test/assessment-jev-policy.test.mjs

## Scope
1. `src/assessment.mjs` shortlist (~875): `reasoning: lane.effort || reasoningFromFlags(lane.flags) || null`, the same
   precedence as `capability-registry.mjs:132`. Nothing else about the lane changes. (`effort` is descriptive for
   codex: `src/agents.mjs` defines no effort flag for codex, so `src/strategy.mjs:229` adds no CLI flag.)
2. `objects` rule (~1420): `objects = !agrees && (confidence >= 0.4 || (inScope != null && inScope < 0.4))`.
   This lowers the inScope cut from 0.5 to 0.4. Do **not** change the accept rule in `src/jev.mjs`, the unsure policy, or
   anything else about JEV.
3. Keep `policyKey` as is. It already includes `reasoning`, so cached policies keyed without effort simply stop
   matching, which is intended.

## Acceptance criteria (each a test)
- [ ] A lane with `effort: 'high'` and flags without a reasoning setting → shortlist `reasoning === 'high'`, and
      `gatherEvidence` with a catalog holding `gpt-6-2-sol-high` returns AA status `matched` (not `config-unverified`).
      No "reasoning configuration is not declared" uncertainty.
- [ ] Flags that declare a reasoning setting are still read when there is no `effort`.
- [ ] `effort` wins over flags when both are present (same as the registry).
- [ ] JEV escalate, level `risky`, confidence 0.05, inScope 0.45 → `jevClass === 'unsure'`.
- [ ] Same with inScope 0.35 → `objects`. Confidence 0.45, inScope 0.8, level `risky` → `objects`.
- [ ] `npm test` green.

## How to verify
```bash
node --check src/assessment.mjs
node --test test/assessment.test.mjs test/assessment-jev-policy.test.mjs
npm test
```

## Out of scope
- Editing `docs/agents/fleet.json` (the lead adds codex `effort: "high"` after merge).
- Reading reasoning from agent config files automatically.

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files.
