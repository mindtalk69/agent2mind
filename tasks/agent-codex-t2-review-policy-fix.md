# Task: T2 review fixes - a new attempt always needs a fresh review (round 2)

Type: core

## Goal
Round 1 of `agent/codex/t2-review-policy` (head e1d1332) was accepted by dsh and codebuddy. dsh S1 (should-fix, in
scope under T29): `markDispatched` (src/plan.mjs ~:966-967) says "A new attempt needs a fresh review" but clears
`task.reviewer` and adds the `review:<id>` task only when `task.impact === 'high'`. Under the operator's
`mandatory` policy (every task reviewed), a routine task reviewed in attempt 1, failed, and re-dispatched as
attempt 2 keeps the old accept and can be accepted without reviewing attempt 2. Also: README/GUIDE still say
`mandatory` requires human approval (dsh N1), and the CLI fallback for an unreadable/corrupt roles.json has no test
(codebuddy N1).

Files:
- src/plan.mjs
- src/cli.mjs
- src/assessment.mjs
- test/reviewer-gate.test.mjs
- README.md
- GUIDE.md

## Scope
- In scope:
  1. `markDispatched(plan, { ..., reviewerPolicy = 'automatic' })`: on every dispatch clear `task.reviewer`
     (an old review never carries over to a new attempt). Add the `review:<id>` reviewer-gate task when the same
     rule as `reviewError` requires a review (automatic: high or security; mandatory: every task; never for a
     reviewer task itself) - reuse one helper for both, do not duplicate the rule.
  2. Callers pass the configured policy: src/cli.mjs ~:650 `workplan` dispatch (same read as validate/accept-task -
     factor the three reads into one small helper in cli.mjs); src/assessment.mjs ~:891 passes
     `roleConfig(roles.roles || roles, 'reviewer').reviewerPolicy` the way ~:1171-1172 already reads it (only the
     argument; no other assessment change).
  3. Tests: routine task under mandatory - reviewed, re-dispatched → reviewer cleared, `review:<id>` present,
     `markTaskAccepted` → `review-required`; under automatic a routine re-dispatch adds no reviewer task; CLI with a
     corrupt roles.json (invalid JSON) falls back to automatic and does not crash (`workplan validate` exits as for a
     missing file). Keep the CLI test cheap: one extra spawn at most.
  4. README.md:786 and GUIDE.md:449-450: `mandatory` = every implementation task needs an accepted independent
     review; a clean verdict accepts (operator decision 2026-11-29); human approval stays for plans marked
     `humanApprovalRequired` and for merging/pushing main.
- Out of scope - do NOT touch: anything else in assessment.mjs, review-*.mjs, role-config.mjs, data/.

## Acceptance criteria
- [ ] New tests pass; existing tests pass.
- [ ] `grep -n "requires human approval" README.md GUIDE.md` no longer describes the reviewer policy.
- [ ] `npm test` green; `node --check` on changed JS.

## How to verify
```bash
node --check src/plan.mjs && node --check src/cli.mjs && node --check src/assessment.mjs
node --test test/reviewer-gate.test.mjs test/plan.test.mjs
npm test
```

## Constraints
No new dependencies. Do not start servers on 7317/7417. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
Reviewers: dsh + codebuddy.
