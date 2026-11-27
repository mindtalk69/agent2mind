# Task: assessment supervisor never sits on runnable work (PRD T0)

Type: core

## Goal
The Hermes assessment supervisor once left an authorized, queued job undispatched for 2+ minutes
until a manual `createAssessor().tick()` ran it (`docs/HANDOFF.md:16`). Find the cause, fix it, and
make the supervisor run queued work promptly, so an autonomous plan advances without idle waits
(PRD `docs/prd/2026-11-27-autonomous-loop.md`, requirement R6).

Files:
- src/assessment.mjs
- test/assessment-supervisor.test.mjs

## Classification and review
- Required capabilities: core (Node ESM, node:test). No network, no new dependency.
- Complexity and ambiguity: moderate; the cause must be shown by a failing test before the fix.
- Incorrect-result impact: moderate: a wrong fix could double-run a job or dispatch twice.
- Review depth: moderate. Independent reviewer: codebuddy/hy3 in a separate task.
- Base: 2fa36d1

## Evidence to start from (verify, do not assume)
- `startAssessmentSupervisor` (src/assessment.mjs ~958): `tick` returns early when `running` is true,
  so a tick requested during a long run is dropped, not queued.
- `api.tick({ maxRuns = 1 })` (~897): one queued job runs per tick, ticks are 30 s apart
  (`ASSESSMENT_DEFAULTS.tickMs`), and `runJob` can wait up to 60 s on JEV. N queued jobs take N ticks.
- 2026-11-24 an orchestrator exception moved the queue check before the JEV gate (ROUTING-LOG); keep it.

## Scope
- In scope:
  - A regression test that reproduces "queued job waits for later ticks" with an injected fake clock /
    fake runJob, red before the fix.
  - Drain runnable jobs within one supervisor cycle up to the project capacity the job's own
    assessment allows (do not exceed `local.maxConcurrent`; respect leases; never run one job twice).
  - A request that arrives while a tick runs sets a pending flag; the supervisor runs one more tick
    right after the current one finishes (coalesced, never overlapping).
  - Export a `kick()` on the supervisor handle that requests a tick now (coalesced). Do not wire it
    into server.mjs (another task owns server.mjs).
- Out of scope - do NOT touch:
  - src/server.mjs, src/assessor.mjs, src/plan.mjs, JEV logic, dispatch logic, UI.

## Acceptance criteria
- [ ] New test fails on base 2fa36d1 and passes after the fix (state both in the report).
- [ ] With 3 queued jobs and capacity 3, one supervisor cycle starts all 3 (fake runJob).
- [ ] A kick during a running tick produces exactly one follow-up tick; no overlapping ticks.
- [ ] No job is run twice; leases still resume after expiry.
- [ ] `npm test` green; `node --check src/assessment.mjs`.

## How to verify
```bash
node --check src/assessment.mjs
node --test test/assessment-supervisor.test.mjs
npm test
```

## Review evidence
- Report: root cause with file:line, red/green test output, full-suite counts, limitations.
- Reviewers inspect the diff; blocking vs nonblocking; do not modify implementation files.

## Recovery
- Budget: project default (docs/agents/fleet.json policy.recovery, maxAttempts 2).
- Unknown cause with no commits: reassign.

## Constraints
- No new dependencies. Keep exported function signatures; adding `kick()` to the supervisor handle is allowed.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md` (surgical changes, verify step).
- If something is ambiguous, choose the simplest option and note it at the end.

<!-- agent2mind: agent=qwen branch=agent/qwen/supervisor-responsive base=2fa36d1 -->
