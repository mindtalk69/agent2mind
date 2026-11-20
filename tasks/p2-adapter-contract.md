# Task: P2 — adapter contract (pure render, managed flag, model wireApi)

Type: core

## Goal
Turn the agent adapters into pure renderers: they return changes, never write to disk, and they take the target home from the resolved binding instead of `process.env.HOME`. Add a `managed` flag so an app-managed agent returns no changes with a reason, and let a model's own `wireApi` override the provider's. Also fix the shim that P1's review found: `resolveBindingRecords` must resolve migrated legacy deployment ids instead of throwing.

Files:
- src/provider-adapters.mjs
- src/provider-kinds.mjs
- src/provider-registry.mjs
- test/provider-adapters.test.mjs
- test/provider-registry.test.mjs

## Classification and review
- Complexity: moderate; several adapters share helpers.
- Incorrect-result impact: high — a renderer bug writes a wrong config for every agent.
- Review depth: high-impact, independent reviewer from a different model family than codex.
- Base: `main` after P1 merge (b6e0828)

## Scope
- In scope:
  - `render({provider, model, target}) -> Change[]` for every adapter, with no `fs` writes
  - `Change = {file, before, after, kind}` (or the existing change shape) and a hash for drift
  - `managed: false` for adapters that cannot write config (env-only/native), returning `[]` plus a reason
  - model-level `wireApi` overrides provider-level, so Azure chat vs responses is per model
  - extract the legacy deployment-model shim into one helper used by both `resolveProvider` and `resolveBindingRecords`
  - export `normalizeBinding`
- Out of scope - do NOT touch:
  - apply/verify, drift, the dashboard, tooling, docs

## Acceptance criteria
- [ ] `render()` performs no filesystem writes; a test injects a mock fs and asserts zero write calls
- [ ] a model with `wireApi: 'responses'` renders the responses client for opencode even when the provider says `chat`
- [ ] an unmanaged adapter returns an empty change list and a reason
- [ ] `resolveBindingRecords` resolves a migrated legacy deployment id instead of throwing
- [ ] `normalizeBinding` is exported and tested
- [ ] Existing tests and lint still pass

## How to verify
```bash
npm test
node --check src/provider-adapters.mjs src/provider-registry.mjs
```

## Review evidence
- Actual test results: ...
- Dependencies, assumptions and known limitations: P1's bindings are in `main`; adapters must not assume HOME.
- Reviewers inspect the diff and surrounding context directly; report blocking findings, nonblocking suggestions, checks performed, and unverified areas. Do not modify implementation files.

## Constraints
- No new dependencies
- Do not change public APIs beyond `render`/`managed` and the exports named above
- Match existing style; no unrelated refactors
- If something is ambiguous, choose the simplest option and note it at the end
