# Task: JV1 — why JEV never accepts codex: measure what JEV reads and how its answer is classified

Type: research

## Goal
JEV (`src/jev.mjs`, TypeSafe systemone `jev-latest`) is the routing check before every dispatch. On
2026-12-03/04 it accepted **0 of 42** codex checks (median probability 0.43, confidence **0.05**, inScope 0.54)
while codex delivered every task it was given (SL1, RG4, RG4b, OV2, OV2b, SL2, SL2b, RG6, RG6b). Over the same
window it accepted **21 of 23** codebuddy checks (confidence 0.71), while codebuddy's model returned HTTP 400 on
every call. So the check is not measuring capability. Every high-impact core task therefore goes to the
operator. Find out why, with evidence, and recommend a fix. **No production code changes in this task.**

Source of the numbers: `jev.check.completed` events in `~/.config/agent2mind/coordination.jsonl`
(fields `agent`, `data.verdict`, `data.probability`, `data.confidence`, `data.inScope`, `data.level`).

Files:
- docs/research/2026-12-04-jev-codex-scoring.md (new)
- scripts/jev-input-probe.mjs (new)

## Hypotheses to test (report each as confirmed / refuted / inconclusive, with evidence)
1. **Truncation.** systemone may read only the first part of `state`. The related Laya API documents about
   512 tokens in English. The state is built in `src/assessment.mjs` ~1404: the task text (`interpretationText`)
   first, then the decision, then candidates, then an evidence block that includes `agents: caps.agents`, the whole
   capability matrix. If the window is small, the facts about the proposed agent are never read.
   Measure: rebuild the exact `checkDecision` input for 3 recent codex jobs and 3 codebuddy jobs. Use
   `scripts/jev-input-probe.mjs`, which calls the assessor with a stub `checkDecision` that captures its input
   (see `overrides.jev` in `createAssessor`, ~1042). Report the size of each section in characters and in
   approximate tokens. Then look up the documented systemone input limit (TypeSafe docs, Context7 or the web;
   cite the URL and when you fetched it).
2. **Task-type confound.** codebuddy gets only review tasks, and codex gets high-impact core tasks. Split the
   Dec 3-4 events by `taskType` and `impactLevel` (join on `taskId`/`correlationId` with the assessment store or
   the request event) and show acceptance per agent within the same task type.
3. **Classification artifact.** `src/assessment.mjs` ~1418 calls a result `objects` when JEV does not rank the pick
   best or plausible **and** (`confidence >= 0.4` **or** `inScope < 0.5`). Count how many Dec 3-4 `objects`
   came only from `inScope` in 0.4-0.5 with `confidence < 0.2`.
4. **Ordering or evidence quality.** With at most **12 live JEV calls in total**, run the same codex decision
   three ways: (a) as today; (b) with the decision and the proposed agent's facts first and the task text
   trimmed to 1,500 characters; (c) with `agents` reduced to the shortlist only. Report probability, confidence,
   inScope and level for each. Use the real key path (`/etc/jev/api-key`); never print the key.

## Deliverable
`docs/research/2026-12-04-jev-codex-scoring.md`, with:
- the evidence table for each hypothesis;
- a recommendation as concrete code changes (file, function, what changes), for example reordering or trimming
  the state, a stricter `objects` rule, or a per-task-type policy. Rank them by expected effect, and cite the
  probe runs that support each;
- risks: what a looser check could let through.

`scripts/jev-input-probe.mjs`: reads the store and the coordination log, rebuilds inputs, prints section sizes,
and with `--live <variant>` makes one JEV call. Keep it read-only apart from those calls. It must not write to the
assessment store or the coordination log; pass `recordOptions` or a stubbed recorder so `checkDecision` does not
log probe calls as real routing checks.

## Acceptance criteria
- [ ] Every hypothesis marked confirmed, refuted or inconclusive, with numbers and their source.
- [ ] Live JEV calls ≤ 12, each listed with its variant and result.
- [ ] No change to any file outside Files; `npm test` still green.
- [ ] No secret in the report or the script output.

## How to verify
```bash
node --check scripts/jev-input-probe.mjs
node scripts/jev-input-probe.mjs --sizes | head -40
npm test
```

## Constraints
- No new dependencies. Do not edit `src/`. Do not change JEV policy or thresholds; recommend only.
