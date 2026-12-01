# Task: an assessment with no capability evidence is "unavailable", not a JEV call (JEV-R2)

Type: core

## Goal
JEV-R1 (`docs/research/jev-escalations-2026-12-01.md` §3, recommendation R2, labelled proven): 181 of 384 JEV requests
(47%) carried `capabilitySnapshot: null` and 90 carried no evidence candidates. `jevEvidence`
(`src/capability-registry.mjs:581`) then returns `{ capabilitySnapshot: null, note: 'no capability snapshot; facts
unknown', candidates: [] }`, JEV answers with a confidence-0 `escalate`, and the task is held for the Orchestrator. Such a
check cannot pass, so it should be reported honestly as `unavailable`, which already routes to the MS Decision fallback
in `assess` (`src/assessor.mjs` ~47-60).

Files:
- src/assessor.mjs
- test/assessor-fallback.test.mjs

## Spec
1. In `assess` (`src/assessor.mjs`), on the `jev` provider path and before calling `checkDecision`: when
   `input.evidence` is an object that has a `capabilitySnapshot` key (the `jevEvidence` shape) and either
   `capabilitySnapshot` is null/empty **or** no entry of `evidence.candidates` has `registered: true`, do not call JEV.
   Build the primary result as `{ ok: false, outcome: 'unavailable', error: 'no_evidence', detail: 'no capability
   evidence for JEV (snapshot <id|missing>, registered candidates 0)', provider: 'jev', ... }` with the same fields the
   existing unavailable primary has, then continue down the existing fallback path unchanged.
2. Inputs without that shape (for example the failure-advice call in `src/assessment.mjs` ~1101, or callers that send
   no `evidence`) behave exactly as today.
3. Shadow and `all` modes keep JEV as the primary; the skip applies to the primary only. `config.fallback === false`
   and `A2M_ASSESSOR_FALLBACK=off` still return the primary (now `unavailable`, `no_evidence`) without a fallback.
4. No change to `src/jev.mjs`, `src/mai-decision.mjs`, thresholds, or `src/assessment.mjs`.

## Acceptance criteria
- [ ] Test (fails on main): `capabilitySnapshot: null` → `checkDecision` is not called; the MS Decision fallback is
      called; its accept is returned with `decidedBy: 'ms-decision'` and `primary.error`/`detail` naming `no_evidence`.
- [ ] Test (fails on main): snapshot present but every candidate `registered: false` (or `candidates: []`) → same.
- [ ] Test: snapshot present with one registered candidate → `checkDecision` called as today.
- [ ] Test: input without `evidence` or without a `capabilitySnapshot` key → `checkDecision` called as today.
- [ ] Test: `fallback: false` with null snapshot → returns `outcome: 'unavailable'`, `error: 'no_evidence'`, no fallback call.
- [ ] Existing `test/assessor*.test.mjs`, `test/jev*.test.mjs`, `test/mai-decision.test.mjs` pass; `npm test` green.

## How to verify
```bash
node --test test/assessor-fallback.test.mjs test/assessor.test.mjs test/jev.test.mjs test/jev-evidence.test.mjs test/mai-decision.test.mjs && npm test
```

## Constraints
- Only the files above. No new dependency. No live JEV/MS calls in tests (inject `checkDecision`/`assessMai`).
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
