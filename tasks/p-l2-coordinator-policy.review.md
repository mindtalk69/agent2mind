# Review: P-L2 — coordinator policy

Type: review

## Goal
Independently review branch `agent/codex/p-l2-coordinator-policy` against the P-L2 brief. Report blocking findings, nonblocking suggestions, checks performed and unverified areas. Do not modify implementation files.

Base: `main` after P-L1 merge
Head: `agent/codex/p-l2-coordinator-policy`
Implementer: codex / gpt-6.1-sol
Reviewer: agy / gemini-4-argon (different model family)

Files:
- src/plan.mjs
- src/strategy.mjs
- src/cli.mjs
- test/coordinator-policy.test.mjs

## What P-L2 had to deliver
- Default behaviour (`['claude', 'hermes', 'jev']` excluded) unchanged for existing projects
- Removing `claude` from `policy.coordinators` allows `claude` to take a lane
- `hermes` and `jev` are never eligible under any `policy.coordinators` configuration
- Invalid `policy.coordinators` values are reported as blocking findings

## Specific questions
1. Does `workerEligible` still exclude `claude`, `hermes`, and `jev` when no `policy.coordinators` is provided?
2. When `policy.coordinators` is `['hermes', 'jev']`, is `claude` eligible when assigned a valid lane with matching capabilities?
3. Can `hermes` or `jev` ever pass `workerEligible` even if `policy.coordinators` is `[]`?
4. Does `validatePlan` report a blocking finding when `policy.coordinators` is malformed or attempts to allow `hermes`/`jev`?
5. Are all touched files within the allowed `Files:` scope?

## Constraints
- Read-only: do not edit, commit or push anything

## Recorded review outcome (2026-11-21)
- **Reviewer:** `agy` (`gemini-4-argon`, independent session)
- **Outcome:** `accept` (0 blocking findings, 1 nonblocking observation)
- **Diff verified:** `git diff --stat main...agent/codex/p-l2-coordinator-policy` (`src/cli.mjs` +5/-5, `src/plan.mjs` +30/-6, `src/strategy.mjs` +13/-1, `test/coordinator-policy.test.mjs` +90)
- **Tests verified:** `node --test test/coordinator-policy.test.mjs test/plan.test.mjs` (21/21 pass); full `npm test` 799/799 pass
- **Nonblocking notes:**
  - `n1`: `workerEligible` checks `resolved.error` even when `options.coordinators` is pre-resolved (safe fail-closed behavior).
