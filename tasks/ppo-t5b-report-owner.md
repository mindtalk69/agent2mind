# Task: address every supervision report to the project's owner, not only escalations

Type: core

## Goal
This is a follow-up from the orchestrator line review of PPO T5 (`tasks/ppo-t5-escalation-routing.md`).
T5 sets `to: owner.agent` only when `requires` includes `orchestrator-decision`. Every other report
(dispatched, verifying, done…) still says `to: 'claude'`.

With `A2M_ORCHESTRATOR_AGENT=codex`, the inbox filter therefore shows a codex-owned project's holds
but none of its progress. It also shows those progress reports to the claude session, which does
not own the project. Every supervision report and `assessment.blocked` event must be addressed to
its project's owner. With no profiles configured, the owner is `claude`, so nothing changes.

Files:
- src/assessment.mjs
- test/orchestrator-routing.test.mjs

## Classification and review
- Required capabilities, tools, permissions and environment: core; Node ≥20.
- Complexity and ambiguity: low.
- Incorrect-result impact: moderate. Wrong addressing hides reports from the owning lead; decisions
  are unaffected.
- Review depth: moderate.
- Independent reviewer: a separate session chosen by Hermes.
- Base: main after T5 merged.

## Scope
- In scope:
  1. **`emitReport` in `src/assessment.mjs`** (added by T5, around line 1230): compute
     `owner = projectOwner(job)` for every report, and use `to = owner.agent` for both the
     `assessment.blocked` and the `supervision.report` emits.
     - Keep `data.ownerProfile` on holds that require `orchestrator-decision`.
     - Add `ownerProfile` to the other reports too.
  2. **Cache.** Do not re-read files per report beyond what `projectOwner` already does. If
     `projectOwner` is called more than once per report, compute it once.
  3. **`test/orchestrator-routing.test.mjs`:** add
     - a non-hold report (for example a `dispatched` report) in a gpt-lead project has
       `to: 'codex'`;
     - with no profile, `to: 'claude'`;
     - the inbox filtered for `codex` now includes that project's progress reports, and the
       filter for `claude` excludes them.
- Out of scope - do NOT touch: any other file; decision logic; existing assertions.

## Acceptance criteria
- [ ] The cases above pass; existing tests unchanged and green; `npm test` is green.

## How to verify
```bash
node --check src/assessment.mjs
node --test test/orchestrator-routing.test.mjs test/coordination.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. Match existing style; no unrelated refactors.
