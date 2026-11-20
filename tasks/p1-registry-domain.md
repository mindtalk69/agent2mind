# Task: P1 — registry domain (Target + Model + Binding)

Type: core

## Goal
Make target and model first-class registry entities and key agent bindings by `(agent, target)`, migrating the existing `strategy.agents[*].provider` entries to the default target. This unblocks every later phase: the Providers tab, the Tooling gallery, and cross-account apply. Today a binding renders into `process.env.HOME`, so a binding can only ever reach the service account.

Files:
- src/provider-registry.mjs
- src/provider-kinds.mjs
- test/provider-registry.test.mjs

## Classification and review
- Required capabilities, tools, permissions and environment: Node ≥ 20, no new runtime dependencies, `npm test` must run.
- Complexity and ambiguity: moderate; the existing strategy shape must keep working.
- Incorrect-result impact: high — a migration bug rewrites agent configs.
- Review depth: high-impact. Independent reviewer in a separate session, different model family.
- Base: current `main` of /home/mlk/agent2mind
- Head or immutable artifact: fill at review handoff

## Scope
- In scope:
  - `Target = {id, account, home, providersPath, statePath, appliesItself}`
  - `Model = {id, providerId, deployment, wireApi, source, verifiedAt}` stored alongside providers
  - `Binding = {agent, target, mode: native|provider, providerId, modelId, fallback[]}`
  - load/save for targets and bindings, with a migration that maps existing `strategy.agents` entries to the default target
  - pure resolve helpers used by the adapters in P2
- Out of scope - do NOT touch:
  - adapters, apply/verify, the dashboard, tooling, docs, provider keys

## Acceptance criteria
- [ ] A strategy without targets resolves to the default-target binding, identical to today's behaviour
- [ ] An explicit target binding round-trips through save/load
- [ ] No code path renders outside the resolved target home
- [ ] Migration from existing `strategy.agents[*].provider` is idempotent
- [ ] Existing provider tests still pass
- [ ] Existing tests and lint still pass

## How to verify
```bash
npm test
node --check src/provider-registry.mjs
```

## Review evidence
- Actual test results: ...
- Dependencies, assumptions and known limitations: the service runs as orca; targets must not assume HOME.
- Reviewers inspect the diff and surrounding context directly; report blocking findings, nonblocking suggestions, checks performed, and unverified areas. Do not modify implementation files.

## Constraints
- No new dependencies
- Do not change public APIs or function signatures unless stated above
- Match existing style; no unrelated refactors, renames or reformatting
- If something is ambiguous, choose the simplest option and note it at the end
