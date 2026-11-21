# Review: P-L3 — lane model reconciliation with Apply

Type: review

## Goal
Independently review branch `agent/codex/p-l3-model-reconciliation` against the P-L3 brief. Report blocking findings, nonblocking suggestions, checks performed and unverified areas. Do not modify implementation files.

Base: `main` after P-L2 merge
Head: `agent/codex/p-l3-model-reconciliation`
Implementer: codex / gpt-6.1-sol
Reviewer: agy / gemini-4-argon (different model family)

Files:
- src/plan.mjs
- src/strategy.mjs
- src/cli.mjs
- test/lane-model-reconciliation.test.mjs

## What P-L3 had to deliver
- A lane whose live model differs from `lane.model` is ineligible for high-impact work until re-verified
- An Apply (`mergeFleet`) that changes a pinned model clears `verifiedAt` and marks the affected lane stale
- Routine tasks proceed with an advisory instead of blocking
- `node src/cli.mjs lane` shows `model`, `verifiedAt`, and the mismatch reason

## Specific questions
1. Does `mergeFleet` in `src/strategy.mjs` clear `verifiedAt` and mark the lane stale when `l.model` changes from `prev.model`, while preserving `prev.verifiedAt` when `l.model === prev.model`?
2. Does a model mismatch block high-impact tasks while allowing routine tasks with a `lane-stale` advisory?
3. Does `node src/cli.mjs lane` surface `model`, `verifiedAt`, `liveModel`, and the mismatch reason, and does `--reverify` clear `staleReason`?
4. Are all touched files within the allowed `Files:` scope?

## Constraints
- Read-only: do not edit, commit or push anything

## Recorded review outcome (2026-11-21)
- **Reviewer:** `agy` (`gemini-4-argon`, independent session)
- **Outcome:** `accept` (0 blocking findings, 1 nonblocking observation)
- **Diff verified:** `git diff --stat main...agent/codex/p-l3-model-reconciliation` (`src/cli.mjs` +5/-1, `src/plan.mjs` +2/-2, `src/strategy.mjs` +12, `test/lane-model-reconciliation.test.mjs` +120)
- **Tests verified:** `node --test test/lane-model-reconciliation.test.mjs test/fleet-freshness.test.mjs test/plan.test.mjs` (28/28 pass); full `npm test` 804/804 pass
- **Nonblocking notes:**
  - `n1`: `staleReason` in `src/cli.mjs` formats `freshness.reasons` (`verifiedAt is missing`), while `validatePlan` appends `worker.staleReason` (`model changed from X to Y; reverify required`).
