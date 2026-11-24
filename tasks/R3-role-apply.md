# Task: R3 — route role models to their config targets

Type: core

## Goal
Route each role's provider+model to its target with backup + drift readback: orchestrator/assistant -> ~/.claude/settings.json, hermes -> ~/.hermes/config.yaml, planner -> A2M_PLANNER_MODEL, reviewer -> default task.reviewer. Apply only after a JEV accept (or a recorded Orchestrator override). Never write a secret into a log.

Files:
- src/provider-apply.mjs
- src/provider-apply.test.mjs

## Acceptance criteria
- [ ] apply writes only after JEV accept or recorded Orchestrator override
- [ ] each write backs up the target file (mode 600) and reports drift on readback
- [ ] no secret in any log or plan output
- [ ] `npm test` green

## How to verify
```bash
npm test
```

## Classification
- capabilities: core
- impact: moderate (writes user config files)
- review depth: moderate
- reviewer: pending (no lane assigned)
