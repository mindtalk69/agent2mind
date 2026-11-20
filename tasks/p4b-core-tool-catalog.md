# Task: P4b-core — seeded tool catalog module

Type: core

## Goal
Add a seeded tool catalog with a single resolved-state function. RTK is on by default; jCodeMunch, TokenEconomizer and Skills are opt-in. Precedence is agent override → project default → catalog default, with a tri-state override so "off" is expressible. Native agents are never attached.

Files:
- src/tool-catalog.mjs
- src/tooling.mjs
- test/tool-catalog.test.mjs

## Classification and review
- Complexity: moderate; pure resolution logic plus seed data.
- Incorrect-result impact: high — a precedence bug silently enables or disables tools across projects.
- Review depth: high-impact; independent reviewer from a different family than codex.
- Base: `main` after P4a merge

## Scope
- In scope:
  - `TOOL_CATALOG` seed with exactly four entries: `rtk` (defaultOn true), `jcodemunch`, `tokeneconomizer`, `skills` (defaultOn false)
  - entry shape: `{id, label, icon, kind, scopeDefault, defaultOn, install, verify}`
    - `scopeDefault`: `'project' | 'agent' | 'user'`
    - `install`: a copyable command or a documented manual step
    - `verify`: how to prove it is active (never a guess)
  - `resolveEffective(toolId, { agentOverride, projectDefault, native }) -> {enabled, source, reason}`
    - `agentOverride` is `true | false | undefined` (tri-state); `false` must win over a project `true`
    - `native` agents return `enabled: false, source: 'native', reason: 'app-managed'` and are never attached
  - `listState({ projectDefaults, agentOverrides })` returning every tool with its effective state and source
  - `src/tooling.mjs` keeps its existing exports and may use the catalog for naming, but must not change behaviour
- Out of scope - do NOT touch:
  - UI, server routes, provider registry/apply, docs, Herdr or T3 (explicitly absent from the catalog)

## Acceptance criteria
- [ ] RTK resolves enabled for a fresh project and reports `source: 'catalog-default'`
- [ ] an agent-level `false` beats a project-level `true`
- [ ] `undefined` falls through to the project default, then the catalog default
- [ ] a native agent resolves disabled with source `native` and is never attached
- [ ] Herdr and T3 are absent from the catalog
- [ ] `src/tooling.mjs` behaviour is unchanged (its existing tests still pass)
- [ ] Existing tests and lint still pass

## How to verify
```bash
npm test
node --check src/tool-catalog.mjs
```

## Review evidence
- Actual test results: ...
- Known limitations to state: the catalog only resolves state; installing and attaching tools is P4b-ui/apply work.
- Reviewers inspect the diff and surrounding context directly.

## Constraints
- No new dependencies
- No UI or route changes in this task
- Match existing style; no unrelated refactors
- If something is ambiguous, choose the simplest option and note it at the end
