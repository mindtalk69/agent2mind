# Task: reviewer role falls back to its fallback models in order (plan role-effort-fallback R4)

Type: core

## Goal
The reviewer role in Settings now has an ordered fallback list (`role.fallback`, entries `{provider, model}`,
max 3; see `fallbackList` / `roleConfig` in `src/role-config.mjs`). Today `reviewersFor` only looks for a lane
running the role's primary model. Make it walk the fallback list in order when no usable primary lane exists,
so the operator's fallback choice decides which reviewer lane goes first.

Files:
- src/review-gate.mjs
- test/review-gate.test.mjs

## Classification and review
- Required capabilities, tools, permissions and environment: core; node 22; no network.
- Complexity and ambiguity: low; one function, interfaces fixed.
- Incorrect-result impact: moderate - the wrong first reviewer is picked; the review itself still runs.
- Review depth: moderate.
- Independent reviewer: dsh (RV1) and codebuddy (RV2), separate sessions, after all plan tasks.
- Base: branch claude/role-effort-fallback at dispatch (exact sha in /srv/orca/briefs/agent2mind/<dispatch>.base)
- Head or immutable artifact: fill at review handoff

## Scope
- In scope:
  - `reviewersFor(job, { lanes = [], roles = {} })` in `src/review-gate.mjs` (line ~27). Current logic:
    `role = roleConfig(roles.roles || roles, 'reviewer')`; `preferred = lanes.find(lane.model === role.model &&
    (!lane.provider || lane.provider === role.provider))`; passes `reviewerRole: preferred?.agent` to `pickReviewers`.
  - New logic: candidates = primary `{provider: role.provider, model: role.model}` followed by `role.fallback` in
    order. For each candidate, take the first lane whose `model` equals the candidate model, whose provider
    matches when the lane has one, and whose `agent` is not the implementer (`job.steps?.dispatch?.agent`).
    The first candidate with such a lane supplies `reviewerRole`. No match: `reviewerRole` undefined (unchanged).
- Out of scope - do NOT touch:
  - `src/review-policy.mjs` (`pickReviewers`), `src/role-config.mjs`, any other file.
  - Reviewer effort flags (not wired; separate task).

## Acceptance criteria
- [ ] A lane running the primary model wins when present and not the implementer
- [ ] Otherwise the first fallback entry (in list order) that has a matching lane wins
- [ ] A lane belonging to the implementer is skipped for every candidate
- [ ] Provider is compared only when the lane declares one
- [ ] New tests in `test/review-gate.test.mjs` cover the four cases above; existing tests pass unchanged

## How to verify
```bash
node --test test/review-gate.test.mjs test/review-policy.test.mjs
npm test
```

## Review evidence
- Actual test results: paste the pass/fail counts.
- Reviewers inspect the diff and surrounding context directly; report blocking findings, nonblocking
  suggestions, checks performed, and unverified areas. Do not modify implementation files.

## Recovery
- Budget: project default (docs/agents/fleet.json policy.recovery).
- Unknown cause with no commits: reassign (project default).

## Constraints
- No new dependencies
- Do not change public APIs or function signatures
- Match existing style; no unrelated refactors, renames or reformatting
- If something is ambiguous, choose the simplest option and note it at the end

<!-- agent2mind: agent=qwen branch=agent/qwen/role-reviewer-fallback base=claude/role-effort-fallback -->
