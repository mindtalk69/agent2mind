# Task: RQ1 follow-up: guard-branch tests and a truthful "capacity freed" trigger (RQ1-followup)

Type: core

## Goal
RQ1 (`tasks/assessment-requeue-loop.md`, fix round `tasks/assessment-requeue-loop-fix.md`) is merged on main
(0b13bc9). Both reviewers accepted it and left three non-blocking items. This task closes them:
- codebuddy F1 (should-fix): `tasks/reviews/assessment-requeue-loop-fix-codebuddy-review-2026-12-01-04e1b72ed7cfe785.md`
- codebuddy F2 (note) and muse N2 (note): `tasks/reviews/assessment-requeue-loop-fix-second-review-2026-12-01.md`

Files:
- src/assessment.mjs
- test/assessment-supervisor.test.mjs
- test/assessment-decide-guards.test.mjs

## Spec
1. **F2/N2: reassess with `capacity freed` only when the job is now eligible.** In `startAssessmentSupervisor`
   step 2 (`src/assessment.mjs` ~1427), change `checkLocalEligibility(...).status !== 'queue'` to
   `=== 'eligible'`. A `blocked` result (unreadable fleet, missing or stale caps snapshot, no eligible lane) must not
   trigger a reassessment from this branch. The other triggers (fleet/caps/registry change, expiry) stay as they are.
2. **F1: test the terminal-dispatch guard branches** in `acknowledgeDispatchAfterCancel` (~292-302) that the fix round
   did not cover. Use the existing `onRecord` hook pattern from the fix-round tests:
   - a supersede (`decide reassign`) while `deps.dispatch` is pending: the job stays `superseded`,
     `steps.dispatch.status === 'acknowledged-after-cancel'` with the branch, one Orchestrator report whose
     `data.state` is `superseded`;
   - a cancel landing after `dispatch.acknowledged` is staged but before the final report: the job stays `cancelled`,
     exactly one Orchestrator report for the orphan, no ingestion as live work;
   - a reassess during an in-flight dispatch (same id, `run + 1`): the old run stops (`AssessmentRunStopped` handled by
     `api.run`), it writes nothing to the new run, and the new run is unaffected.
   No production change for F1 unless a test exposes a real bug; if one does, fix it in the same file and say so.

## Acceptance criteria
- [ ] Test (fails on main 886c2bc): a qualified `requires: ['capacity']` job whose eligibility turns `blocked` (e.g.
      `readCaps` returns null) gets no reassessment across 3 ticks (record count unchanged). The existing
      "capacity freed" tests (idle lane, conflict cleared) still pass.
- [ ] The three F1 tests above, passing.
- [ ] `node --check src/assessment.mjs`; all earlier RQ1 tests pass; `npm test` green.

## How to verify
```bash
node --test test/assessment-supervisor.test.mjs test/assessment-decide-guards.test.mjs && npm test
```

## Constraints
- Only the files above. No new dependency. Do not edit `~/.config/agent2mind/assessments.jsonl`.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
