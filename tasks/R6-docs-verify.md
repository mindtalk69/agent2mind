# Task: R6 — documentation and themed verification

Type: docs

## Goal
Document the Setup button, first-run flow, providers -> roles -> agents ordering, and JEV validation in GUIDE/README/HANDOFF. Verify dark/light/preset theming renders correctly.

Files:
- GUIDE.md
- README.md
- docs/HANDOFF.md

## Acceptance criteria
- [ ] docs describe the role model flow and the providers-first order
- [ ] worker agents documented as separate and per-project
- [ ] screenshots or a checklist cover dark/light/preset theming
- [ ] `npm test` and `node --check` on changed JS green

## How to verify
```bash
npm test && node --check src/provider-registry.mjs && node --check src/jev.mjs
```

## Classification
- capabilities: docs
- impact: routine
- review depth: routine
- reviewer: pending (no lane assigned)
