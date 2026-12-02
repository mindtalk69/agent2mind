# Task: proceed under policy when JEV is unsure on low/moderate work (JEV-P1)

Type: core

## Goal
On 2026-12-01 JEV escalated about 8 assignments at confidence 0-0.3 with the generic reason "JEV confidence/scope/
criteria require review". Each one held the task in `awaiting-orchestrator` until the Orchestrator overrode it, and every
override was correct (`tasks/ROUTING-LOG.md` 2026-12-01). The operator decided (2026-12-01) that Hermes proceeds under a
recorded policy when JEV is merely unsure, and holds when JEV objects or the work is high impact:

| impact | JEV unsure (no objection) | JEV objects |
|---|---|---|
| low | proceed | hold |
| moderate | proceed only if confidence < 0.4 | hold |
| high | hold | hold |

Operator decision 2026-12-02 (after JEV-R1, `docs/research/jev-escalations-2026-12-01.md`): a low `inScope` is **not** an
objection when JEV's `level` is `best` or `plausible`. The report shows 72.9% of escalations agree with the routing choice
and fail only numeric gates, and `inScope` blocks 324/378 of what remains after the confidence-only cases; treating low
scope on an agreeing check as an objection would keep almost every hold. Report R2 (empty evidence) is already covered by
JEV-R2; R3 (wider MAI fallback) is unproven and out of scope.

Files:
- src/assessment.mjs
- src/plan.mjs
- test/assessment-jev-policy.test.mjs

## Spec
1. **Keep the impact level.** `normalizeTask` (`normalizeTaskPackage`, `src/assessment.mjs` ~80) collapses `impact` to `high|routine`. Also keep
   `impactLevel`: `low|moderate|high` from the package, with a missing or unknown value treated as `moderate`. Do not
   change the existing `impact`/`routine` fields or their callers.
2. **Classify an escalation** from the fields `checkJev` (`src/jev.mjs`) already returns (no change to `src/jev.mjs`):
   - **objects** only if `level` is neither `best` nor `plausible` **and** (`confidence >= 0.4` or
     `inScope != null && inScope < 0.5`);
   - **unsure** otherwise. In particular, `level` `best`/`plausible` with any `confidence`/`inScope` is unsure (JEV agrees
     with the choice and only a numeric gate failed), and a missing `level` with `confidence < 0.4` is unsure.
   `unavailable`/errors are neither: they keep today's hold.
3. **Apply the table** at the JEV hold (`src/assessment.mjs` ~941, "JEV escalated the routing decision"): when the outcome is `escalate`, the class is `unsure`, and the table says
   proceed, do not block. Record the verification as
   `{ outcome: 'accept', via: 'policy-unsure', jevOutcome: 'escalate', jevClass: 'unsure', impactLevel, probability,
   confidence, inScope, level, policyRef: 'jev-unsure-policy/2026-12-01' }`. Emit `assignment.verified` with a detail
   naming the policy and the JEV numbers, then continue to authorize + dispatch as for an accept. Every other case keeps
   today's hold and reason text, adding `jevClass` and `impactLevel` to the block data.
4. **Thresholds** live as named defaults in the existing assessor config (`deps.config.assessor.unsurePolicy` with
   `{ low: 'proceed', moderateMaxConfidence: 0.4, high: 'hold' }`), so a test or the operator can change them. No UI.
5. **Summary and plan gate.** `assessmentSummary` (~1525) shows `JEV escalate (unsure) p=… conf=…, proceeded under
   jev-unsure-policy (impact <level>)`. `validTaskAssessment` (`src/plan.mjs` ~441) accepts `via: 'policy-unsure'` only when
   the task's impact is not `high`.
6. Do not write a reusable routine policy (`store.writePolicy`) from a `policy-unsure` result: the next task asks JEV again.

## Acceptance criteria
- [ ] Tests (new file `test/assessment-jev-policy.test.mjs`, pattern: an existing assessor test with injected `jev`):
      low + unsure (conf 0.2) → dispatched, `via: 'policy-unsure'`; moderate + unsure conf 0.3 → dispatched; moderate +
      unsure conf 0.5 → held; high + unsure conf 0.0 → held; low + objects (level `wrong`, conf 0.7) → held; low +
      level `risky` with inScope 0.3 → held; low + level `best` with inScope 0.3 and conf 0.2 → dispatched (unsure,
      operator decision 2026-12-02); moderate + level `plausible` with inScope 0.2 and conf 0.3 → dispatched; JEV unavailable → held; missing impact behaves as moderate.
- [ ] Test: no `writePolicy` call after a `policy-unsure` dispatch.
- [ ] Test: `validTaskAssessment` accepts `policy-unsure` for a moderate task and refuses it for a high one.
- [ ] Existing assessment and plan tests pass unchanged; `node --check` on changed files; `npm test` green.

## How to verify
```bash
node --test test/assessment-jev-policy.test.mjs test/assessment-supervisor.test.mjs test/assessment-decide-guards.test.mjs && npm test
```

## Constraints
- Only the files above. No new dependency. Do not edit `src/jev.mjs` or `~/.config/agent2mind/*`.
- Authorization code: high impact, two reviewers.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
