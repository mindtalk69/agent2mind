# Task: CR1 fix round: update the old high-impact expectation the operator decision changes (CR1-fix)

Type: core

## Goal
Branch `agent/codex/credit-failure-forward` (head be9af91). `npm test` has one failure:
`test/assessment.test.mjs:1029` "no pre-authorization, or high impact: Hermes recommends and waits". Its second half
submits a **high-impact** task with `maxAttempts: 2`, fails it with `402` and asserts `recommendation.auto === false`.
CR1 deliberately changes that (operator decision 2026-12-02: credit failures are forwarded at any impact). The lead's
brief left this test file out of `Files:`.

Files:
- test/assessment.test.mjs

## Spec
1. Keep the first half (no pre-authorization → waits) unchanged.
2. Change the second half to the new rule: a high-impact task with `maxAttempts: 2` failing with `402` → `auto === true`
   and the task is reassigned to another lane. Add, in the same test, a high-impact task failing with a `task`-class
   error (e.g. a failing test summary) → `auto === false`, `awaiting-orchestrator` (high impact still never auto-recovers
   for other classes). Rename the test to say both.
3. No source change, no other test change.

## Acceptance criteria
- [ ] `node --test test/assessment.test.mjs` passes; `npm test` shows `# fail 0`.

## How to verify
```bash
node --test test/assessment.test.mjs test/assessment-recovery-budget.test.mjs && npm test
```

## Constraints
- Only the file above. No new dependency.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
