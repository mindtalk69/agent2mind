# Task: DSH1c fix round 2: plan-level secret assertion for the probe-failure test (DSH1c-fix2)

Type: tests

## Goal
Branch `agent/opencode/provider-env-skipped-bindings-fix-rcb79a22be680622f` (head 7ea7bac). Re-reviews: grok accept
(N1 dashboard, deferred), kimi accept with **S1 (should-fix)** (`agent/kimi/review-provider-env-skipped-bindings-r2-b`):
the `probeEnv` secret test (`test/provider-apply.test.mjs` ~536) checks `skipped` and env.sh but never builds,
redacts or serializes a plan, so the fix brief's requirement "no `secret-xyz` anywhere in the plan" has no plan-level
assertion. Only the unknown-kind test has one.

Files:
- test/provider-apply.test.mjs

## Spec
1. In the probe-failure secret test, also build the plan with `buildPlan` (the same way the unknown-kind test does) and
   assert that neither `JSON.stringify(plan)` nor `JSON.stringify(redactPlan(plan))` contains `secret-xyz`, and that
   `plan.warnings` names the skipped binding with `(probe-failed)`.
2. No source change. No other test change.

## Acceptance criteria
- [ ] The extended test passes on 7ea7bac; if the plan-level assertions are applied to f8d752b's source, they fail
      (`secret-xyz` present), which proves they guard the fix.
- [ ] `npm test` green.

## How to verify
```bash
node --test test/provider-apply.test.mjs && npm test
```

## Constraints
- Only the file above. No new dependency. Tests use temp dirs; do not read `~/.config/agent2mind/` or `~/.dsh/`.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
