# Task: assessment loop reliability: supervisor stall, recovery budget, guarded accept (PRD T0 + T18)

Type: core

## Goal
Three defects in the Hermes assessment loop stop an autonomous plan from advancing safely
(PRD `docs/prd/2026-11-27-autonomous-loop.md`; review `tasks/reviews/loop-review-2026-11-27.md`):
1. **Stall (T0):** a queued, authorized job waited 2+ minutes until a manual tick (`docs/HANDOFF.md:16`).
2. **Recovery budget off by one (L-B5):** with `policy.recovery.maxAttempts: 2` only one automatic
   recovery happens; the second failure returns to the orchestrator. Verified by the lead:
   `planRecovery({ evidence: { attempts: 2 }, policy: { maxDelegatedRecoveryAttempts: 2 } })` → `blocked`.
3. **Unguarded accept (L-B4):** `decide('accept')` accepts any job in any state.

Files:
- src/assessment.mjs
- src/delegation.mjs
- test/assessment-supervisor.test.mjs
- test/assessment-recovery-budget.test.mjs
- test/assessment-decide-guards.test.mjs

## Classification and review
- Required capabilities: core (Node ESM, node:test). No network, no new dependency.
- Complexity and ambiguity: moderate; each defect needs a failing test first.
- Incorrect-result impact: moderate-high: wrong fixes can double-dispatch or accept unreviewed work.
- Review depth: moderate. Independent reviewer: codebuddy/hy3, separate task.
- Base: 34fdd29

## Evidence (verify, do not assume)
- Stall: `startAssessmentSupervisor` (src/assessment.mjs ~958) drops a tick while one runs
  (`if (running || stopped) return`); `api.tick({ maxRuns = 1 })` (~897) runs one queued job per 30 s tick;
  `runJob` can wait ~60 s on JEV.
- Budget: `failure()` passes `evidence: { attempts: prior + 1 }` (~834) and gates `auto` on
  `prior < allowed` (~837); `planRecovery` blocks when `attempts >= budget` (src/delegation.mjs ~388).
- Accept: `decide()` (~870) saves `state: 'accepted'` with no state or review check.

## Scope
- In scope:
  1. Supervisor: drain runnable jobs in one cycle up to each job's `local.maxConcurrent`, never
     running a job twice and respecting leases; a request during a running tick sets a pending flag
     and exactly one follow-up tick runs after it (no overlap); export `kick()` on the supervisor
     handle (do not wire it into server.mjs).
  2. Budget: one consistent count so `maxAttempts: N` allows N automatic recoveries and the (N+1)th
     failure returns to the orchestrator. Keep `planRecovery`'s public signature.
  3. Accept guard: `decide('accept')` only from `verifying` or `dispatched` states with a recorded
     reviewer verdict reference (`note` must name it, e.g. `review:<id> accept`) or an explicit
     `by` that is not `hermes*`; repeated accept of an `accepted` job is a no-op returning ok without
     a second event; other states return `{ ok: false, error }`. Emit the decision event only after
     a successful save.
- Out of scope - do NOT touch:
  - src/server.mjs, src/plan.mjs, src/assessor.mjs, mcp/, UI, JEV logic, dispatch command building.

## Acceptance criteria
- [ ] Each of the 3 defects has a test that fails on base 34fdd29 and passes after (show both).
- [ ] 3 queued jobs, capacity 3: one supervisor cycle starts all 3 (fake runJob).
- [ ] A kick during a running tick yields exactly one follow-up tick.
- [ ] maxAttempts 2: two automatic recoveries happen; the third failure returns to the orchestrator.
- [ ] decide('accept') on queued/qualified/awaiting-orchestrator returns ok:false; on accepted is idempotent.
- [ ] `npm test` green; `node --check` on both source files.

## How to verify
```bash
node --check src/assessment.mjs && node --check src/delegation.mjs
node --test test/assessment-supervisor.test.mjs test/assessment-recovery-budget.test.mjs test/assessment-decide-guards.test.mjs
npm test
```

## Review evidence
- Report: root cause per defect with file:line, red/green output, suite counts, limitations.

## Recovery
- Budget: project default (maxAttempts 2). Unknown cause with no commits: reassign.

## Constraints
- No new dependencies; keep exported signatures (adding `kick()` is allowed).
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
- If something is ambiguous, choose the simplest option and note it at the end.

<!-- agent2mind: agent=codex branch=agent/codex/assessment-reliability base=34fdd29 -->
