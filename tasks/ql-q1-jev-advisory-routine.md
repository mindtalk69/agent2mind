# Task: JEV is advisory for routine and moderate work (quality-ladder Q1)

Type: core

## Goal
Plan `quality-ladder` revision 1, task Q1 (`tasks/quality-ladder.plan.md`). Operator decision
(2026-12-06):

- For **routine and moderate** impact, a JEV `escalate` (class `unsure` *or* `objects`) or an
  **unavailable** JEV (`api_error`, `no_api_key`, timeout, no answer) must not hold the assignment.
  The assessment proceeds, and the JEV result is recorded.
- **High** impact keeps today's behaviour: it holds with `awaiting-orchestrator`.

Today `src/assessment.mjs` does this:
- around line 1540, the JEV block lets only `jevClass === 'unsure'` proceed, and only when
  `canProceed` (`UNSURE_POLICY_DEFAULTS`, line 59);
- around line 1586, every other non-accept blocks with "JEV escalated the routing decision" or
  "JEV is unavailable".

Change:
1. Add `const ADVISORY_POLICY_REF = 'jev-advisory-routine/2026-12-06';` next to `UNSURE_POLICY_REF`.
2. After the existing unsure-policy step, and before the hold at around line 1586: when
   `verification.outcome !== 'accept'`, `impactLevel !== 'high'` and the task is not an advisory
   review (`isAdvisory` already has its own path), set
   `verification = { ...verification, outcome: 'accept', via: 'policy-advisory-routine', jevOutcome: <previous outcome>, policyRef: ADVISORY_POLICY_REF }`.
   Then emit `assignment.verified` to `claude` with a detail like
   `JEV <outcome> (<jevClass|error>) for <agent>/<model>; proceeded under jev-advisory-routine/2026-12-06 (impact <level>)`.
   Keep the existing `policy-unsure` path for the cases it already covers, so its records do not
   change.
3. Do **not** write a cached routine policy (`store.writePolicy`) for these proceeds. Only a real JEV
   accept is cached.
4. Config switch: `deps.config.assessor.advisoryRoutine` (default `true`). When `false`, today's
   behaviour is kept exactly. Read it the same way `unsurePolicy` is read (around line 1136).

Files:
- src/assessment.mjs
- test/assessment-jev-policy.test.mjs

## Context
- Skills to load: none.
- Pattern to copy: the `policy-unsure` branch and its `assignment.verified` emit (around lines
  1553–1566), and the existing cases in `test/assessment-jev-policy.test.mjs`.
- `impactLevel` is computed at around line 1426 (`'high'` when the task or the linked task has
  `impact: 'high'`, otherwise `t.impactLevel ?? 'moderate'`).

## Scope
- In scope: the change above, plus tests in `test/assessment-jev-policy.test.mjs`:
  - routine task with JEV `escalate` (`objects`): dispatches; `verification.via === 'policy-advisory-routine'`;
    `jevOutcome === 'escalate'`; no policy is cached;
  - routine task with JEV unavailable (error): dispatches, with the same record;
  - moderate task with JEV `escalate`: dispatches;
  - high-impact task with JEV `escalate`, and with JEV unavailable: still `awaiting-orchestrator`,
    with the existing reason text;
  - `advisoryRoutine: false`: a routine escalation holds as today;
  - the existing unsure-policy cases are unchanged.
- Out of scope - do NOT touch: other files, the review-gate path, existing assertions, `jev.mjs`.

## Classification and review
- Required capabilities, tools, permissions and environment: core; Node ≥20.
- Complexity and ambiguity: low to moderate. The behaviour is fully specified above.
- Incorrect-result impact: high. This is gate policy: a bug either dispatches high-impact work
  unverified, or keeps holding routine work.
- Review depth: high-impact. An independent reviewer through Hermes, plus an orchestrator line
  review.
- Base: main.

## Acceptance criteria
- [ ] The new cases pass. `node --test test/assessment-jev-policy.test.mjs` is green.
- [ ] `npm test` gives 0 fail. Report the counts.

## How to verify
```bash
node --check src/assessment.mjs
node --test test/assessment-jev-policy.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies; no unrelated refactors.
