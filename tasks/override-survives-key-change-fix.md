# Task: OV1 fix — carry an override only while the fleet assignment is unchanged; record its source key

Type: core

## Goal
codebuddy and opencode both accepted OV1 (branch `agent/codex/override-survives-key-change-run-4`) with
one should-fix each. Read both reports on their review branches:
- `agent/codebuddy/review-06d7b47943f71b41-codebuddy` (S1)
- `agent/opencode/review-06d7b47943f71b41-opencode-run-2` (S1, N1)

Files:
- src/assessment.mjs
- test/assessment-override-carry.test.mjs

## Classification and review
- Incorrect-result impact: high (decision authority path).
- Review depth: re-review by the same two reviewers.
- Base: agent/codex/override-survives-key-change-run-4 (your OV1 commit).

## Scope (finding → change)
- **opencode S1:** the run-path carry (the `priorVerification?.via === 'orchestrator-override'` branch
  in the JEV step) fires on any key change, including a fleet-assignment change. The tick path refuses
  that on purpose ("Fleet assignment is not availability: that reassessment asks JEV again"). Make both
  paths follow one rule:
  1. `decide authorize` stores `fleetHash: job.steps.local?.fleetHash ?? null` on the override.
  2. `carriedVerification` carries only when `override.fleetHash` is set and equals the current
     `local.fleetHash`. Otherwise it returns null, so JEV is asked again. A carried verification keeps
     `fleetHash`.
  3. The tick-path `carry` object copies `fleetHash` from the override (the availability-only rule stays as is).
- **codebuddy S1 / opencode N1:** the tick-path `carry` object omits the original key, so a
  verification carried from it has `carriedFromKey: undefined`. Copy `key: override.key` into the
  carry object (and `carriedFromKey` stays `override.key` in `carriedVerification`).

## Acceptance criteria
- [ ] Test: authorize → caps hash changes (fleet same) → same agent/model → carried, `carriedFromKey` set, `fleetHash` kept.
- [ ] Test (opencode's probe): authorize → fleet hash changes with identical agent/model → JEV asked again, job held.
- [ ] Test: availability reassessment via tick → carried verification has `carriedFromKey` equal to the original key.
- [ ] Test: an override recorded without `fleetHash` (pre-fix record) is not carried.
- [ ] Existing tests pass; `npm test` green.

## How to verify
```bash
node --check src/assessment.mjs
node --test test/assessment-override-carry.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1; same worker (codex).

## Constraints
- No new dependencies. No changes outside Files.
