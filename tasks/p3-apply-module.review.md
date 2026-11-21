# Review: P3 — plan / apply / verify module

Type: review

## Goal
Independently review branch `agent/codex/p3-apply-module`. Report blocking findings, nonblocking suggestions, checks performed and unverified areas. Do not modify implementation files.

Base: `main` (P2 merged)
Head: `agent/codex/p3-apply-module`
Implementer: codex / gpt-6.1-sol
Reviewer: agy / gemini-3.8-flash-high (different model family)

Files:
- src/provider-apply.mjs (new)
- src/strategy.mjs
- test/provider-apply.test.mjs

## What P3 had to deliver
- `plan({targets, agents}) -> {targets:[{target, changes[], skipped[]}], pending[], findings[]}` — pure, no writes
- `apply(plan, {yes, force})` — the only writer; 600-mode backups; pending for targets this process does not own; drift refused unless forced
- `verify(agent, target)` — never invents success
- `strategy.mjs` delegates and keeps its public behaviour

## How to verify
```bash
cd /home/mlk/agent2mind
git diff main...agent/codex/p3-apply-module
cd /home/mlk/.worktrees/agent2mind/agent-codex-p3-apply-module && npm test
```
The orchestrator ran it: 616 tests, 616 pass, 0 fail. Re-run and quote the real counts.

## Specific questions
1. Is `plan()` genuinely side-effect free, and does any path reach a write?
2. Is the ownership rule right — `account === current user && appliesItself !== false` — and does an unowned target write nothing even with `yes: true`?
3. Drift: `change.hash` is the pre-change digest from P2. Is the comparison in `apply()` correct, and is `force` scoped to drift only (not to ownership)?
4. Backups: `backupFile(file, stamp)` returns null when the file does not exist. Are new-file writes and backup failures handled honestly?
5. Target file mode: `writeFileSync(..., {mode: 0o600})` only applies on create. Is forcing 600 right for an existing agent config owned by the same account?
6. `strategy.mjs` delegation: is the single-default-target behaviour identical to before, and can a change be applied twice when both the legacy loop and the new plan emit the same file?
7. `verify()`: does every failure path return an explicit error/skip rather than an empty success?
8. The final branch diff should not contain package-lock.json (the orchestrator removed it).

## Acceptance criteria for the review
- [ ] Findings labelled blocking/nonblocking with file and line
- [ ] Exact test command and real output included
- [ ] Unverified areas stated
- [ ] No implementation file modified

## Constraints
- Read-only: do not edit, commit or push anything

## Recorded review outcome (2026-11-21)
- **Reviewer:** `agy` (`gemini-3.8-flash-high`, `agent/agy/p3-apply-module-review`)
- **Outcome:** `accept` (0 blocking findings, 3 nonblocking observations)
- **Diff verified:** `git diff --stat f99ed28...f2ddd24` (`src/provider-apply.mjs`, `src/strategy.mjs`, `test/provider-apply.test.mjs`; generated `package-lock.json` dropped in `f2ddd24`)
- **Tests verified:** `npm test` 616/616 pass
