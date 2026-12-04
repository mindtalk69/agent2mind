# Task: JEV-P2 — a moderate task JEV ranks best is not held for being more confident

Type: core

## Goal
The unsure policy (`jev-unsure-policy/2026-12-01`, src/assessment.mjs ~1462-1474) lets a **moderate** `unsure`
escalation proceed only when `confidence < unsurePolicy.moderateMaxConfidence` (0.4). The idea was that a
low-confidence escalation means JEV is unsure, while a confident escalation means JEV has a reason to object.

That reading is wrong when JEV **agrees** (level `best` or `plausible`): then higher confidence is more support,
not less. On 2026-12-04 JE3 removed false catalog flags and reviewer confidence rose. The JE4 gate reviewers were
then held although JEV ranked both `best`:
- opencode: p 0.59, confidence 0.45, inScope 0.67;
- muse: p 0.64, confidence 0.48, inScope 0.52.

Earlier the same day, the same reviewers at confidence ≤ 0.4 were let through. The operator authorized both by
hand and approved this fix.

Files:
- src/assessment.mjs
- test/assessment-jev-policy.test.mjs

## Classification and review
- Incorrect-result impact: high. It changes when assignments dispatch without the Orchestrator. Two independent
  reviewers.
- Base: main.

## Scope
1. For `impactLevel === 'moderate'` and `jevClass === 'unsure'`, `canProceed` becomes:
   `confidence < moderateMaxConfidence` **or** (`level` is `best` or `plausible` **and** `inScope >= moderateMinInScopeWhenAgrees`).
   Add `moderateMinInScopeWhenAgrees: 0.5` to `UNSURE_POLICY_DEFAULTS`; it can be overridden through
   `config.assessor.unsurePolicy` like the other keys. `inScope` null means do not proceed by this branch.
2. `high` stays `hold`, and `low` stays as configured. `objects` never proceeds (unchanged).
3. Bump `UNSURE_POLICY_REF` to `jev-unsure-policy/2026-12-04`, so records show which rule let an assignment
   through. The `assignment.verified` detail already prints level and inScope.
4. Find the policy description in `src/policy.mjs` or `docs/orchestration-policy.md`. If either describes the
   0.4 rule in words, that file is outside Files: list the line in your report instead of editing it.

## Acceptance criteria (each a test)
- [ ] moderate, unsure, level best, confidence 0.48, inScope 0.52 → proceeds with `via: 'policy-unsure'` and the
      new policyRef.
- [ ] moderate, unsure, level best, confidence 0.48, inScope 0.45 → held.
- [ ] moderate, unsure, level best, confidence 0.48, inScope null → held.
- [ ] moderate, unsure, confidence 0.2 (any level that is not `objects`) → proceeds (regression).
- [ ] high, unsure, level best, confidence 0.9, inScope 0.69 → held (regression).
- [ ] `objects` → held (regression).
- [ ] An override `unsurePolicy.moderateMinInScopeWhenAgrees: 0.6` holds the inScope 0.52 case.
- [ ] `npm test` green.

## How to verify
```bash
node --check src/assessment.mjs
npm test
```

## Out of scope
- JEV accept thresholds (`src/jev.mjs`), the objects rule, high-impact handling, AGENTS rule 14.

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files.
