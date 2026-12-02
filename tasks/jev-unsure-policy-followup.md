# Task: JEV-P1 follow-up: strict provider check, explicit high impactLevel, two run-level tests (JEV-P1b)

Type: core

## Goal
JEV-P1 (merged 756cd54) was accepted by codebuddy and muse with notes
(`tasks/reviews/jev-unsure-policy-review-a-2026-12-02.md`, `...-review-b-2026-12-02.md` on main). Three should be
closed so the unsure policy fails closed at its edges:

- **muse B2:** the policy path is entered when `verification.provider === 'jev' || verification.provider == null`
  (`src/assessment.mjs` ~951). A missing provider should not qualify.
- **codebuddy N1:** `normalizeTaskPackage` (~88) derives `impactLevel` only from `impact`; a package with
  `impact: 'routine'` and an explicit `impactLevel: 'high'` becomes `moderate` and can proceed.
- **codebuddy N3 / muse B3:** no run-level test for a task linked to a high-impact plan task (must hold) or for an
  already-low task re-normalized on reassess (stays low).

Files:
- src/assessment.mjs
- test/assessment-jev-policy.test.mjs

## Spec
1. Enter the unsure-policy path only when `verification.provider === 'jev'`.
2. In `normalizeTaskPackage`, an explicit `impactLevel` of `low`, `moderate` or `high` wins over the value derived from
   `impact`, except that `impact: 'high'` always gives `high`. Keep `impact`/`routine` and `taskRevision` unchanged for
   packages without an explicit `impactLevel`.
3. Add the tests below. No other change (objection thresholds and the operator table stay as they are).

## Acceptance criteria
- [ ] Test (fails on main): JEV escalate that is unsure but has no `provider` → held, `via` not `policy-unsure`.
- [ ] Test (fails on main): package `impact: 'routine'`, `impactLevel: 'high'`, JEV unsure (level best, conf 0.2) → held.
- [ ] Test: low-impact package linked to a plan task with `impact: 'high'`, JEV unsure → held with `impactLevel: 'high'`.
- [ ] Test: a low-impact package reassessed (resubmitted through the store) keeps `impactLevel: 'low'` and still proceeds when unsure.
- [ ] Existing tests pass; `node --check src/assessment.mjs`; `npm test` green.

## How to verify
```bash
node --test test/assessment-jev-policy.test.mjs test/assessment-supervisor.test.mjs && npm test
```

## Constraints
- Only the files above. No new dependency. Do not read `~/.config/agent2mind/`.
- Authorization code: two reviewers.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
