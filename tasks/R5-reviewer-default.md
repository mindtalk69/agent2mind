# Task: R5 — global default reviewer model

Type: core

## Goal
Source the default reviewer from `roles.reviewer` when a plan task does not pin one; keep per-task override and the independence check (reviewer != implementer).

Files:
- src/plan.mjs
- test/plan.test.mjs

## Acceptance criteria
- [ ] a task without a pinned reviewer falls back to the global default
- [ ] per-task reviewer still overrides the default
- [ ] reviewer-not-independent is still refused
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
