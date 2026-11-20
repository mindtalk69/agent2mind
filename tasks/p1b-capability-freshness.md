# Task: P1b — capability freshness

Type: core

## Goal
A lane can be silently overtaken by a model change. Detect that: compare the lane's configured model with the agent's live model and the lane's verification age, and refuse high-impact assignment to a stale lane until it is re-verified.

Files:
- src/plan.mjs
- src/cli.mjs
- src/capacity.mjs
- test/fleet-freshness.test.mjs

## Classification and review
- Complexity: moderate; eligibility plus a CLI surface.
- Incorrect-result impact: high — a stale lane taking high-impact work is exactly the failure this prevents.
- Review depth: high-impact; independent reviewer from a different family than codex.
- Base: `main` after P4b-ui merge

## Behavior
- A lane carries `model` and `verifiedAt` (fleet.json).
- **Stale** when any of:
  - the lane's `model` differs from the live agent model reported by the scan, or
  - `verifiedAt` is missing, or older than the freshness window (default 14 days, overridable by `policy.freshnessDays`).
- Stale effects:
  - high-impact tasks: `no-eligible-lane`-style blocking finding naming the lane and the reason
  - routine tasks: an advisory finding, assignment may proceed
- Re-verification: recording a verification updates `verifiedAt` and the observed model; it must be an explicit action, never implicit on read.

## Scope
- In scope:
  - freshness evaluation in the worker eligibility path (`fleetFor` / `workerEligible` inputs)
  - `node src/cli.mjs lane <project> --lane <name>` printing model, verifiedAt, live model, and stale reason
  - a re-verification command or flag that writes `verifiedAt` and the observed model into the project's fleet.json lane
  - tests for: same model fresh, changed model stale, expired window stale, routine advisory vs high-impact block
- Out of scope - do NOT touch:
  - providers, adapters, apply, dashboard, docs

## Acceptance criteria
- [ ] a lane whose live model differs from `lane.model` is ineligible for high-impact work until re-verified
- [ ] an expired or missing `verifiedAt` is stale
- [ ] a stale lane produces a finding naming the lane and the reason, never a silent pass
- [ ] routine tasks get an advisory and can proceed
- [ ] re-verification updates `verifiedAt` and records the observed model
- [ ] the freshness window is configurable and defaults conservatively
- [ ] Existing tests and lint still pass

## How to verify
```bash
npm test
node --check src/plan.mjs src/cli.mjs
node src/cli.mjs lane <project> --lane <name>
```

## Review evidence
- Actual test results: ...
- Known limitations to state: fleet.json is written with a 600 backup through the existing backup helper.
- Reviewers inspect the diff and surrounding context directly.

## Constraints
- No new dependencies
- Do not change the provider or adapter APIs
- Match existing style; no unrelated refactors
- If something is ambiguous, choose the simplest option and note it at the end
