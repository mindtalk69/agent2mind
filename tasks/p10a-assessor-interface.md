# Task: P10a — assessor interface

Type: core

## Goal
Make the decision check pluggable behind one assessor interface with JEV as the default adapter, so another decision model can be evaluated without touching call sites. Assessments must record which provider and model produced them, keep confidence separate from probability, and never invent a probability. An unavailable assessor yields `unavailable`, never `accept`.

Files:
- src/assessor.mjs
- src/jev.mjs
- src/assessment.mjs
- src/plan.mjs
- test/assessor.test.mjs

## Classification and review
- Complexity: moderate; an interface plus one adapter plus payload enrichment.
- Incorrect-result impact: high — this is the safety gate.
- Review depth: high-impact; independent reviewer from a different family than codex.
- Base: `main` after P3c merge

## Interface
```
assess({ task, decision, candidates, evidence }) -> {
  ok, outcome: 'accept'|'escalate'|'unavailable',
  probability: number|null, confidence: number|null,
  provider: string, model: string, via: string,
  detail: string, fetchedAt: string, usage?: object
}
```
- `jev` adapter wraps the existing `checkDecision` behaviour exactly.
- `assess()` dispatches by `provider` from config; the default is `jev`.
- Unknown provider → `{ok:false, error:'unknown-assessor'}`; network/credential failure → `outcome:'unavailable'`.

## JEV payload enrichment (required)
The JEV `state` must carry the live evidence the decision depends on:
- current model, provider, agent ready/health
- capacity status (idle/busy), active runs, token headroom when known
- the last N (default 5) dispatch outcomes for that lane from the routing log, or `unavailable`
- the task type/capabilities
Missing evidence is recorded as `unavailable`, never omitted silently.

## Assessment recording
- `src/plan.mjs` assessment rows gain `provider`, `model`, `confidence`; `probability` stays nullable and is never synthesised.
- `src/assessment.mjs` records the assessor identity and `fetchedAt` alongside the outcome.
- An `unavailable` outcome must not satisfy `validTaskAssessment`.

## Scope
- In scope: the assessor module, the JEV adapter, payload enrichment, assessment fields, tests.
- Out of scope - do NOT touch: the dashboard, providers/apply, tooling, docs, MAI (P10b).

## Acceptance criteria
- [ ] JEV remains the default and behaves exactly as today (same verdict thresholds)
- [ ] an assessment records `provider`, `model` and `confidence`; `probability` is null when unknown
- [ ] `unavailable` never satisfies the required-assessment check
- [ ] the JEV payload includes model, readiness, capacity and the last dispatch outcomes (or `unavailable`)
- [ ] an unknown assessor returns a clear error
- [ ] Existing tests and lint still pass

## How to verify
```bash
npm test
node --check src/assessor.mjs src/jev.mjs src/plan.mjs
```

## Review evidence
- Actual test results: ...
- Known limitations to state: only the JEV adapter exists in this task; P10b adds a second one.
- Reviewers inspect the diff and surrounding context directly.

## Constraints
- No new dependencies
- Do not change the provider or adapter APIs
- Match existing style; no unrelated refactors
- If something is ambiguous, choose the simplest option and note it at the end
