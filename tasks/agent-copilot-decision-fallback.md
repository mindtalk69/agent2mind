# Task: MS Decision answers when JEV gives no verdict (PRD T1)

Type: core

## Goal
Today `assess()` in src/assessor.mjs runs MS Decision (`assessMai`, src/mai-decision.mjs) only as a
shadow beside JEV; when JEV errors the routing decision is `unavailable` and the task is held. The
operator decided (PRD R5): JEV first; when JEV gives no verdict, MS Decision decides. A JEV `escalate`
stands and is never overridden.

Files:
- src/assessor.mjs
- test/assessor-fallback.test.mjs

## Classification and review
- Required capabilities: core (Node ESM, node:test). No network in tests (inject fakes).
- Complexity and ambiguity: low-moderate.
- Incorrect-result impact: moderate: this gate decides whether work is dispatched.
- Review depth: moderate. Independent reviewer: muse/muse-spark-1.3 in a separate task.
- Base: 34fdd29

## Scope
- In scope (provider `jev`, the default path only):
  - Call JEV as today. If its outcome is `accept` or `escalate`, return it unchanged (plus `decidedBy: 'jev'`).
  - If JEV's outcome is `unavailable` (error, `no_api_key`, timeout, invalid verdict), call
    `assessMai(input, config)` (overridable via `config.assessMai` for tests). If MS returns
    `accept`/`escalate`, return that result with `decidedBy: 'ms-decision'`, `fallback: true` and
    `primary: { provider: 'jev', outcome: 'unavailable', detail }`.
  - If both are unavailable, return `unavailable` with both details.
  - Opt-out: `config.fallback === false` or env `A2M_ASSESSOR_FALLBACK=off` keeps today's behavior.
  - Keep the existing shadow/`all` modes and `replay()` unchanged.
- Out of scope - do NOT touch:
  - src/mai-decision.mjs, src/jev.mjs, src/assessment.mjs, roles.json wiring, UI.

## Acceptance criteria
- [ ] Tests: JEV accept → MS not called; JEV escalate → MS not called, escalate returned;
      JEV error → MS accept returned with decidedBy/fallback/primary; both fail → unavailable;
      fallback disabled → today's behavior.
- [ ] Existing assessor tests pass unchanged.
- [ ] `npm test` green; `node --check src/assessor.mjs`.

## How to verify
```bash
node --check src/assessor.mjs
node --test test/assessor-fallback.test.mjs
npm test
```

## Review evidence
- Report: diff summary, test output and counts, limitations.
- Reviewers inspect the diff; blocking vs nonblocking; do not modify implementation files.

## Recovery
- Budget: project default (maxAttempts 2). Unknown cause with no commits: reassign.

## Constraints
- No new dependencies; `assess()` signature unchanged.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
- If something is ambiguous, choose the simplest option and note it at the end.

<!-- agent2mind: agent=copilot branch=agent/copilot/decision-fallback base=34fdd29 -->
