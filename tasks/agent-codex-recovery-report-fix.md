# Task: a failed automatic recovery is never reported as success (T19 review S-1)

Type: core

## Goal
`tasks/reviews/plan-recovery-review-2026-11-28.md` S-1 (reproduced by the reviewer): `tick()` step 0 marks
`scheduled.done = true` before calling `decide()` (src/assessment.mjs ~960-965) and `notifyAutoRecovery()` runs even
when `decide()` returns `ok: false`; the immediate auto path (~890-892) has the same false positive. Result: the
orchestrator is told "auto-recovered", nothing was dispatched, and no later tick retries.

Files:
- src/assessment.mjs
- test/assessment-plan-recovery.test.mjs

## Classification and review
- Capabilities: core. Impact: moderate-high (silent stuck task). Reviewer: muse/muse-spark-1.3, separate task. Base: a47bc56

## Scope
- In scope: write `done: true` and notify only after `r.ok && r.job`; on failure block the job
  `awaiting-orchestrator` with `['orchestrator-decision']` and the real error, and emit that (not "auto-recovered");
  same for the immediate path. Add the reviewer's scenario as a regression test (plan amended before the scheduled
  retry → decide fails with stale-revision → job blocked for the orchestrator, no auto-recovered event).
- Out of scope - do NOT touch: anything else in assessment.mjs, plan.mjs, server.mjs, mcp/.

## Acceptance criteria
- [ ] New test red on base a47bc56, green after. [ ] `npm test` green; `node --check src/assessment.mjs`.

## How to verify
```bash
node --check src/assessment.mjs
node --test test/assessment-plan-recovery.test.mjs
npm test
```

## Constraints
No new dependencies. Follow `.agents/skills/karpathy-guidelines/SKILL.md`. Budget: project default.

<!-- agent2mind: agent=codex branch=agent/codex/recovery-report-fix base=a47bc56 -->
