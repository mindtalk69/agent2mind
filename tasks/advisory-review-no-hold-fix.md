# Task: AR6-fix — only gate-created advisory reviews skip the JEV hold

Type: core

## Goal
Orchestrator review of AR6 (branch `agent/codex/advisory-review-no-hold`): `isAdvisory`
(`src/assessment.mjs`, in `run`, ~line 1365) is
`advisoryReview(job) && t.taskType === 'review' && !t.planId`. `reviewOf` (including `advisory: true`) is
taken from the package by `normalizeTaskPackage`, and `submit` does not strip it on untrusted channels
(`mcp`, `coordination`, …). So an externally submitted package can mark itself advisory and skip the JEV
hold that AR6 removes for advisory reviews. Gate-created reviews are submitted by `submitGateReview` with
`channel: 'local'` (~line 1302).

Change:
1. `isAdvisory` also requires `t.channel === 'local'`.
2. Apply the same condition where AR6 cancels on a dispatch failure, which uses the same `isAdvisory`. Keep
   the single definition.
3. Nothing else changes; AR6's other behavior stays as merged on this branch.

Files:
- src/assessment.mjs
- test/review-gate-advisory.test.mjs

## Classification and review
- Incorrect-result impact: high (JEV bypass from an untrusted channel). Two reviewers.
- Base: agent/codex/advisory-review-no-hold.

## Acceptance criteria (tests in test/review-gate-advisory.test.mjs)
- [ ] A package submitted with `channel: 'mcp'` (and one via a coordination event) carrying
      `reviewOf.advisory: true` and taskType `review` is held `awaiting-orchestrator` on JEV `unsure`, the same
      as a blocking review. It does not get `via: 'advisory-review'`.
- [ ] The gate-created advisory review (local channel) still proceeds on JEV `unsure`, as in AR6's tests.
- [ ] All AR6 tests keep passing; `npm test` green.

## How to verify
```bash
node --check src/assessment.mjs
node --test test/review-gate-advisory.test.mjs
npm test
```

## Out of scope
- Stripping `reviewOf` at the boundary in general, other channels' trust rules, AR6's other paths.

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files. Temp state only in tests; no network.
