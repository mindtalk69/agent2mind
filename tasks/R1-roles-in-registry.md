# Task: R1 — roles as first-class targets in the provider registry

Type: core

## Goal
Add a `roles` schema (id, label, required, provider, model, resolved) alongside the worker bindings in the provider registry, plus a `rolesConfigured` flag and a `resolvedProviders(role)` helper that fails closed when a role's provider has no key. This is the data foundation every other task reads.

Files:
- src/provider-registry.mjs
- src/provider-apply.mjs
- test/provider-registry.test.mjs

## Acceptance criteria
- [ ] registry stores roles with provider/model and a `rolesConfigured` boolean
- [ ] `resolvedProviders(role)` returns the provider only when it is registered AND keyed
- [ ] `rolesConfigured` is false until every required role resolves a keyed provider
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
