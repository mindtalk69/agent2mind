# Task: one meaning of the reviewer policy in the plan gate (PRD T2, folds in T18 L-B1)

Type: core

## Goal
The Hermes loop (`src/assessment.mjs` ~1172-1177, merged T27) reads `roles.json` reviewer `reviewerPolicy` and gates
`mandatory` = every implementation task, `automatic` = high impact or `security` capability. The plan gate in
`src/plan.mjs` disagrees: `reviewError` (~line 532) returns null for every non-high task (routine work is accepted
without review, T18 L-B1), and `mandatory` adds a human-approval requirement. The CLI never passes the configured
policy at all (`src/cli.mjs` ~588 `validatePlan`, ~672 `markTaskAccepted` use the default `'automatic'`).

Operator decision 2026-11-29: **mandatory = every implementation task needs an accepted independent review; a clean
verdict is enough to accept** (R4). Human approval stays only where it already lives elsewhere
(`plan.humanApprovalRequired` at authorization, ~line 754/775) and for merging/pushing main.

Files:
- src/plan.mjs
- src/cli.mjs
- test/plan.test.mjs
- test/reviewer-gate.test.mjs

## Scope
- In scope:
  1. `reviewError(task, policy)` in src/plan.mjs, same rule as assessment.mjs:1175-1176:
     - `disabled` / `advisory` → null (but `effectiveReviewPolicy` keeps upgrading high impact to `automatic`, unchanged);
     - `automatic` → review required when `task.impact === 'high'` or `task.capabilities` includes `'security'`;
     - `mandatory` → review required for every task;
     - never for reviewer tasks themselves (`task.origin === 'reviewer-gate'` or `task.taskType === 'review'`);
     - when required: the existing checks (reviewer present, independent of `task.dispatch.agent`, outcome accept,
       no unresolved blocking finding). Remove the `human-approval-required` return from `reviewError` and update the
       comment above `effectiveReviewPolicy`.
  2. src/cli.mjs `workplan validate` and `workplan accept-task`: pass
     `reviewerPolicy: roleConfig(loadRoles().roles || {}, 'reviewer').reviewerPolicy` (from `src/role-config.mjs`;
     check how `loadRoles` returns, `assessment.mjs:1171-1172` shows the same read). A roles file that cannot be read
     falls back to `'automatic'` as today, never to `disabled`.
  3. Tests: routine task under `mandatory` without review → `review-required`; with an independent accept → ok (no
     human approval needed); routine under `automatic` → no review needed; `security` capability under `automatic` →
     review required; reviewer-gate task under `mandatory` → no review needed; high impact under `advisory` → still
     required. Update the two existing `human-approval-required` assertions (test/reviewer-gate.test.mjs:80 is about
     reviewError and changes; test/plan.test.mjs:185 is the plan-level `humanApprovalRequired` at authorize - check it,
     it should stay) and say in the report which you changed and why.
- Out of scope - do NOT touch: src/assessment.mjs, src/review-*.mjs, src/role-config.mjs, data/roles.json, the
  authorize/human-approval path (~754-790), any other file.

## Acceptance criteria
- [ ] The rule table above holds in tests for both `validatePlan` and `markTaskAccepted`.
- [ ] `grep -n "human-approval-required" src/plan.mjs` shows only the authorize path.
- [ ] `node src/cli.mjs workplan --help` (or the nearest existing usage) still works; the CLI passes the configured policy.
- [ ] `npm test` green; `node --check` on changed files.

## How to verify
```bash
node --check src/plan.mjs && node --check src/cli.mjs
node --test test/plan.test.mjs test/reviewer-gate.test.mjs
grep -n "human-approval-required" src/plan.mjs
npm test
```

## Constraints
No new dependencies. Do not start servers on 7317/7417; tests that spawn `src/server.mjs` pass `A2M_FLEET_AUDIT: 'off'`.
Follow `.agents/skills/karpathy-guidelines/SKILL.md`. Budget: project default. Reviewers: dsh + codebuddy.
