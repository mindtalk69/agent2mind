# Task: T21 — model-neutral orchestrator contract (generator + agent2mind docs)

Type: core

## Goal
PRD `docs/prd/2026-11-27-autonomous-loop.md` T21. `src/orchestrator.mjs` `orchestratorBlock()` writes the
contract block (`<!-- agent2mind:orchestrator:start/end -->`) into project `CLAUDE.md` and `AGENTS.md`. It
hard-codes Claude as the lead and Opus/Sonnet as the two thinking models, while the orchestrator role is
configurable (`data/roles.json` role `orchestrator`; AGENTS.md rule 12).

Change in `src/orchestrator.mjs` (text only; `upsertOrchestrator` unchanged):
1. "You are **Claude, the lead**" → "You are **the orchestrator, the lead** (the `orchestrator` role in
   `data/roles.json`; default Claude Opus)". Keep "Claude" only where it names a client or tool namespace
   (Claude Code, `mcp__agent2mind__*`), not the role.
2. Section "1. Choose the right thinking model first": replace the Opus/Sonnet table with quality classes:
   `difficult` → **high** class ("the orchestrator's model or another model of the same class; default
   Claude Opus") and `moderate` → **standard** class ("default Claude Sonnet"). The sentence "Do not silently
   downgrade a difficult task to Sonnet" becomes "... to the standard class".
3. Handoff format line `model:       Opus | Sonnet` → `model:       high | standard`.
4. Other "Claude" role mentions in the block (for example "Claude retains approval", "keep it with Claude")
   → "the orchestrator".
5. Regenerate this repository's blocks only: apply `upsertOrchestrator` to `CLAUDE.md` and `AGENTS.md` in
   the repo root (no other project).
6. In `CLAUDE.md` outside the block: replace the sentence at ~line 38 "It does not run the dispatch queue;
   the Architecture **Deploy** action explicitly starts Orca onboarding workers." with "Its assessment
   supervisor dispatches authorized task packages through Hermes (PRD T9); the Architecture **Deploy**
   action starts Orca onboarding workers." and drop the now-wrong caveat sentence at ~lines 9-10 ('The
   "does not run the dispatch queue" line below is out of date: ...').

Files:
- src/orchestrator.mjs
- test/orchestrator.test.mjs
- CLAUDE.md
- AGENTS.md

## Classification and review
- Incorrect-result impact: moderate (policy text every agent reads; no runtime behavior). Base: main.
- The block is generated: never hand-edit inside the markers; regenerate.

## Acceptance criteria
- [ ] test/orchestrator.test.mjs: the needle list asserts `the orchestrator, the lead`, `**high**`,
      `**standard**`, `model:       high | standard`, and that the block contains neither `Claude, the lead`
      nor `**Opus**`/`**Sonnet**`; all other existing needles kept.
- [ ] `CLAUDE.md` and `AGENTS.md` blocks equal `orchestratorBlock()` output (a test or the verify command
      below proves it).
- [ ] `grep -c "does not run the dispatch queue" CLAUDE.md` is 0.
- [ ] `npm test` green.

## How to verify
```bash
node --check src/orchestrator.mjs
node --test test/orchestrator.test.mjs test/orchestration-policy.test.mjs
node --input-type=module -e 'import fs from "node:fs";import {upsertOrchestrator} from "./src/orchestrator.mjs";for(const f of ["CLAUDE.md","AGENTS.md"]){const s=fs.readFileSync(f,"utf8");if(upsertOrchestrator(s)!==s){console.error(f+" block stale");process.exit(1)}}console.log("blocks current")'
grep -c "does not run the dispatch queue" CLAUDE.md || true
npm test
```

## Out of scope
- Other projects' docs (regenerating them is the operator's call), role profiles (T22), `data/roles.json`,
  the lanes block, Hermes/JEV logic.

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files. No network.
