# Review: P-L1 — lane capabilities & generalist opt-in

Type: review

## Goal
Independently review branch `agent/codex/p-l1-lane-capabilities` against the P-L1 brief. Report blocking findings, nonblocking suggestions, checks performed and unverified areas. Do not modify implementation files.

Base: `main` (`e287065`)
Head: `agent/codex/p-l1-lane-capabilities`
Implementer: codex / gpt-6.1-sol
Reviewer: agy / gemini-4-argon (different model family)

Files:
- src/plan.mjs
- src/lane.mjs
- src/cli.mjs
- test/lane-capabilities.test.mjs
- test/fleet-freshness.test.mjs

## What P-L1 had to deliver
- A lane with no `capabilities` and no `generalist: true` flag is ineligible for any typed task
- A project whose lanes miss a task capability gets a blocking `no-eligible-lane` finding naming the capability
- `node src/cli.mjs lane` prints per-capability coverage for the project and shows explicit generalist opt-in
- Existing tests pass

## Specific questions
1. Does `workerEligible` reject a worker whose `capabilities` array is empty/missing unless `worker.generalist === true`?
2. Does `validatePlan` overlay `capabilities` and `generalist` from `fleet.lanes` when `fleet` is supplied, and does the blocking finding name the missing capability?
3. Does `laneCoverage` in `src/lane.mjs` accurately compute per-capability coverage across active lanes and identify undeclared vs generalist lanes?
4. Does `node src/cli.mjs lane` expose `capabilities`, `generalist`, and `coverage` in both text and `--json` output?
5. Are all touched files within the allowed `Files:` scope (no stray `package-lock.json`)?

## Constraints
- Read-only: do not edit, commit or push anything

## Recorded review outcome (2026-11-21)
- **Reviewer:** `agy` (`gemini-4-argon`, independent session)
- **Outcome:** `accept` (0 blocking findings, 2 nonblocking observations)
- **Diff verified:** `git diff --stat e287065..agent/codex/p-l1-lane-capabilities` (`src/cli.mjs` +7, `src/lane.mjs` +21/-1, `src/plan.mjs` +6/-3, `test/fleet-freshness.test.mjs` +3/-3, `test/lane-capabilities.test.mjs` +97)
- **Tests verified:** `node --test test/lane-capabilities.test.mjs test/fleet-freshness.test.mjs test/plan.test.mjs` (28/28 pass); full `npm test` 794/794 pass
- **Nonblocking notes:**
  - `n1`: `src/lane.mjs` checks `Array.isArray(lane.capabilities)` directly without trimming/filtering empty strings like `list()` in `src/plan.mjs`.
  - `n2`: `undeclared` check in `validatePlan` (`src/plan.mjs:604`) inspects all entries in `fleet?.lanes || workers` rather than filtering to active lanes first.
