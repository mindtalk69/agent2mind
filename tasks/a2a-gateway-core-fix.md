# Task: GW1 fix — gateway events are registered and their write failures are visible

Type: core

## Goal
codebuddy rejected GW1 (B1) and opencode accepted it with the same finding as a should-fix.
`recordCoordination` (src/coordination.mjs) refuses event types missing from `EVENT_TYPES`, so the
gateway's `objective.proposed` and `objective.cancel.requested` are dropped while intake reports success.
The tests passed because they inject a permissive fake recorder. This gap is the Orchestrator's: the
GW1 Files list left out src/coordination.mjs. Read both reports on their review branches:
- `agent/codebuddy/review-7993dab673ea88af-codebuddy-run-2` (B1, S1, N1, N2)
- `agent/opencode/review-7993dab673ea88af-opencode-run-2` (S1, N1-N4)

Files:
- src/a2a-gateway.mjs
- test/a2a-gateway.test.mjs
- src/coordination.mjs
- test/coordination.test.mjs

## Classification and review
- Incorrect-result impact: high (trust boundary; Orchestrator never learns of a proposal).
- Review depth: re-review by the same two reviewers.
- Base: agent/codex/a2a-gateway-core (your GW1 commit).

## Scope (finding → change)
- **B1:** add `objective.proposed`, `objective.proposal.decided` and `objective.cancel.requested` to
  `EVENT_TYPES` in src/coordination.mjs. No other coordination behavior changes (derive/flags unchanged).
- **S1:** `emit()` checks the recorder result. On `ok:false` (including coordination switched off), the
  proposal stays recorded and the call still succeeds for the caller. Set `notified: false` and
  `notifyError: <short reason>` on the proposal, and write one line to stderr without the request text.
  On success set `notified: true`.
- **N1 (codebuddy):** coordinators come from the project's `policy.coordinators` only; the default
  `['claude','hermes','jev']` applies when that field is absent. No hard-coded list beyond that default.
- **N4 (opencode):** an `authenticate` result whose `projects` is neither `'*'` nor an array of strings
  is treated as a denied request (HTTP 401), not as an empty set.
- **N2 (codebuddy):** add one test that uses the real `recordCoordination` writing to a temp file
  (`file`/`shared` options) and asserts that `objective.proposed` lands with no request text in it.
- Out of scope (notes only): opencode N1 (receipt after failed intake), N2 (card version header), N3 (re-read cost).

## Acceptance criteria
- [ ] Real-recorder test: `objective.proposed` written; record contains taskId/project/caller and no request text.
- [ ] Recorder `ok:false` → SendMessage still returns SUBMITTED; proposal has `notified:false` and `notifyError`.
- [ ] Project with `policy.coordinators: ['claude','hermes','jev','qwen']` → no `qwen`-only skill; without the field → default list.
- [ ] `projects: 'agent2mind'` (a string) → 401.
- [ ] Existing tests pass; `npm test` green.

## How to verify
```bash
node --check src/a2a-gateway.mjs && node --check src/coordination.mjs
node --test test/a2a-gateway.test.mjs test/coordination.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1; same worker (codex).

## Constraints
- No new dependencies. No changes outside Files.
