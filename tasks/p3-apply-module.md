# Task: P3 — plan / apply / verify module

Type: core

## Goal
Extract planning, applying and verifying provider changes into one module so every caller (CLI, dashboard, MCP) goes through the same two calls. `plan()` is pure and returns changes per target; `apply()` is the only writer and backs up with mode 600; cross-account targets return a pending plan and write nothing; unmanaged drift is refused unless forced.

Files:
- src/provider-apply.mjs
- src/strategy.mjs
- test/provider-apply.test.mjs

## Classification and review
- Complexity: moderate-high; this is the module that writes agent configs.
- Incorrect-result impact: high — a bug rewrites configs or loses a backup.
- Review depth: high-impact, independent reviewer from a different family than codex.
- Base: `main` after P2 merge

## Inputs from P1/P2
- `resolveBinding` / `resolveBindingRecords` from provider-registry (target-aware)
- `ADAPTERS[*].render({provider, model, target})` returns `Change[]`; `Change = {file, before, after, kind, hash}`
  - `hash` is the digest of `before` (pre-change content) — use it for drift detection, do not assume it is the output digest
  - an unmanaged adapter returns `[]` with a non-enumerable `reason`; read it directly and copy it into the plan explicitly
- provider vault: `providerKeyFile`, `readProviderKey`

## Scope
- In scope:
  - `plan({targets, agents, file}) -> {targets: [{target, changes[], skipped[]}], pending[], findings[]}` — pure, no writes
  - `apply(plan, {yes, force}) -> {written[], backups[], pending[], refused[], errors[]}`
  - `verify(agent, target) -> probe result` (credential present + endpoint reachable or a documented skip)
  - drift: compare current file content with the recorded pre-change hash; refuse to overwrite an unmanaged change unless `force`
  - ownership: a target whose `account` is not the current user, or whose `appliesItself` is false, is `pending` — never written
  - `strategy.mjs` delegates to the new module and keeps its public behaviour
- Out of scope - do NOT touch:
  - adapters, registry, dashboard, tooling, docs, provider keys

## Acceptance criteria
- [ ] `plan()` performs no writes; a test asserts the filesystem is unchanged after planning
- [ ] `apply()` writes each change through a 600-mode backup and reports the backup path
- [ ] a target that this process does not own returns a pending plan and writes nothing
- [ ] an externally modified file is refused as drift unless `force` is set
- [ ] `verify()` never invents a success: a missing credential or unreachable endpoint is reported as such
- [ ] `strategy.mjs` callers behave exactly as before when there is a single default target
- [ ] Existing tests and lint still pass

## How to verify
```bash
npm test
node --check src/provider-apply.mjs src/strategy.mjs
```

## Review evidence
- Actual test results: ...
- Known limitations to state: no remote targets; the hash is a pre-change digest (rename deferred); unmanaged reason is non-enumerable in the adapter contract.
- Reviewers inspect the diff and surrounding context directly.

## Constraints
- No new dependencies
- Do not change the adapter or registry public APIs; consume them as they are
- Match existing style; no unrelated refactors
- If something is ambiguous, choose the simplest option and note it at the end
