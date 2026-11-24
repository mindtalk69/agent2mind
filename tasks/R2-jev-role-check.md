# Task: R2 — per-role JEV check variant

Type: core

## Goal
Add a role-assignment path to `jev_check_decision` with role-specific criteria and evidence: orchestrator (reasoning/context/tools), reviewer (code-review + independence), hermes (MCP tools/cost/reliability), planner (JSON/plan discipline). Same accept/escalate thresholds and Orchestrator-override semantics as worker routing.

Files:
- src/jev.mjs
- test/jev.test.mjs

## Acceptance criteria
- [ ] `jev_check_decision` accepts a role assignment and emits role-specific criteria
- [ ] accept/escalate uses the existing confidence/inScope thresholds
- [ ] escalate records evidence and does NOT apply
- [ ] `npm test` green

## How to verify
```bash
npm test
```

## Classification
- capabilities: core
- impact: routine
- review depth: routine
- reviewer: pending (no lane assigned)
