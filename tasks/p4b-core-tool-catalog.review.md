# Review: P4b-core — seeded tool catalog module

Type: review

## Goal
Independently review branch `agent/codex/p4b-core-tool-catalog` (commit `6b4329a`, merged at `bd5d0d2`) against the P4b-core brief. Report blocking findings, nonblocking suggestions, checks performed and unverified areas. Do not modify implementation files.

Base: `main` after P4a merge (`f5ca7c5`)
Head: `agent/codex/p4b-core-tool-catalog` (`6b4329a`)
Implementer: codex / gpt-6.1-sol
Reviewer: agy / gemini-4-argon (different model family)

Files:
- src/tool-catalog.mjs
- src/tooling.mjs
- test/tool-catalog.test.mjs

## What P4b-core had to deliver
- `TOOL_CATALOG` seed with exactly four entries: `rtk` (`defaultOn: true`), `jcodemunch`, `tokeneconomizer`, `skills` (`defaultOn: false`)
- entry shape: `{id, label, icon, kind, scopeDefault, defaultOn, install, verify}`
- `resolveEffective(toolId, { agentOverride, projectDefault, native }) -> {enabled, source, reason}`
  - tri-state `agentOverride` (`true | false | undefined`) where `false` wins over project `true`
  - `native` agents return `{enabled: false, source: 'native', reason: 'app-managed'}`
- `listState({ projectDefaults, agentOverrides })` returning every tool with its effective state and source
- Herdr and T3 absent from the catalog
- `src/tooling.mjs` behaviour unchanged

## How to verify
```bash
cd /home/orca/projects/.worktrees/providers-tooling-foundation
git diff f5ca7c5...6b4329a
node --test test/tool-catalog.test.mjs test/tooling.test.mjs
```

## Specific questions
1. Are `TOOL_CATALOG` and its entries frozen so callers cannot mutate catalog defaults?
2. Does `resolveEffective` validate `toolId` first (throwing on unknown tools even when `native: true`), and does explicit `false` at `agentOverride` or `projectDefault` beat a lower-precedence `true`?
3. What happens if `agentOverride` or `projectDefault` is passed as `null` instead of `undefined`? Does it coordinate cleanly with P4b-ui's `null` (inherit) representation?
4. Are Herdr and T3 completely absent, and is `src/tooling.mjs` untouched / backward-compatible?
5. Was the out-of-scope `package-lock.json` removed before merge (`6b4329a`)?

## Scope boundary
In scope: only `src/tool-catalog.mjs`, `src/tooling.mjs`, `test/tool-catalog.test.mjs`. Anything else in `f5ca7c5...6b4329a` is a scope finding.

## Acceptance criteria for the review
- [ ] Findings labelled blocking/nonblocking with file and line
- [ ] Exact test command and real output included
- [ ] Unverified areas stated
- [ ] No implementation file modified

## Constraints
- Read-only: do not edit, commit or push anything

## Recorded review outcome (2026-11-21)
- **Reviewer:** `agy` (`gemini-4-argon`, independent session)
- **Outcome:** `accept` (0 blocking findings, 3 nonblocking observations)
- **Diff verified:** `git diff --stat f5ca7c5...6b4329a` (`src/tool-catalog.mjs` +52, `test/tool-catalog.test.mjs` +66; `src/tooling.mjs` unchanged; generated `package-lock.json` dropped in `6b4329a`)
- **Tests verified:** `node --test test/tool-catalog.test.mjs test/tooling.test.mjs` (9/9 pass); full suite 270/270 pass
- **Nonblocking notes:**
  - `n1`: `resolveEffective` treats `undefined` as inherit; if `null` is passed directly (outside `POST /api/tools/override`, which deletes `null` keys), `agentOverride !== undefined` evaluates true.
  - `n2`: `listState` does not forward a `native` flag (matches brief signature).
  - `n3`: `resolveEffective('herdr', { native: true })` throws as expected because `toolId` validation precedes `if (native)`.
