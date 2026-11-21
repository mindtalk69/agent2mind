# Review: P2 — adapter contract (pure render, managed flag, model wireApi)

Type: review

## Goal
Independently review branch `agent/codex/p2-adapter-contract` against the P2 brief. Report blocking findings, nonblocking suggestions, checks performed and unverified areas. Do not modify implementation files.

Base: `main` (b6e0828)
Head: `agent/codex/p2-adapter-contract`
Implementer: codex / gpt-6.1-sol
Reviewer: agy / gemini-3.8-flash-high (different model family)

Files:
- src/provider-adapters.mjs
- src/provider-kinds.mjs
- src/provider-registry.mjs
- test/provider-adapters.test.mjs
- test/provider-registry.test.mjs

## What P2 had to deliver
- `render({provider, model, target}) -> Change[]` with no filesystem writes
- `managed: false` for app-managed/env-only adapters, returning `[]` plus a reason
- model-level `wireApi` overriding provider-level (Azure chat vs responses)
- one shared legacy deployment-model shim used by `resolveProvider` and `resolveBindingRecords`
- `normalizeBinding` exported and tested
- existing tests pass

## How to verify
```bash
cd /home/mlk/agent2mind
git diff main...agent/codex/p2-adapter-contract
cd /home/mlk/.worktrees/agent2mind/agent-codex-p2-adapter-contract && npm test
```
The orchestrator ran the suite: 611 tests, 611 pass, 0 fail. Re-run it yourself and quote the real counts.

## Specific questions to answer
1. Does `render()` really perform no writes? Is the injected `fs` used for every read, and does any helper still call the global `fs` on a write path?
2. Is the model-level `wireApi` override applied through `effective`, and does the opencode renderer actually emit `@ai-sdk/openai` for responses?
3. `clineConfig` no longer writes `updatedAt`. Is that intended by the brief, covered by a test, and safe for Cline?
4. `adapter.managed` is hardcoded as `id !== 'qwen'`. Is that a capability fact that belongs in adapter metadata instead?
5. The change `hash` is computed over `change.before`. Is that the right side for drift detection?
6. Are the native/unmanaged paths returning a reason without inventing a change?

## Scope boundary
In scope: the files listed above. Anything else changed is a scope finding — including a generated package-lock.json (the orchestrator already removed it in the branch; confirm the final diff is clean).

## Acceptance criteria for the review
- [ ] Every finding is labelled blocking or nonblocking, with file and line
- [ ] Checks performed include the exact test command and its real output
- [ ] Unverified areas are stated
- [ ] No implementation file is modified

## Constraints
- Read-only: do not edit, commit or push anything

## Recorded review outcome (2026-11-21)
- **Reviewer:** `agy` (`gemini-3.8-flash-high`, `agent/agy/p2-adapter-contract-review`)
- **Outcome:** `accept` (0 blocking findings, 4 nonblocking observations)
- **Diff verified:** `git diff --stat b6e0828...9cb1843` (`src/provider-adapters.mjs`, `src/provider-registry.mjs`, `test/provider-adapters.test.mjs`, `test/provider-registry.test.mjs`; generated `package-lock.json` dropped in `9cb1843`)
- **Tests verified:** `npm test` 611/611 pass
