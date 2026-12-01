# Task: second independent review of the RQ1 follow-up (F1 guard tests, F2/N2 eligible-only trigger)

Type: review

## Goal
Review branch `agent/codex/assessment-requeue-loop-followup` (head 7f24c48, base 5be93e9) against its brief
`tasks/assessment-requeue-loop-followup.md` and AGENTS.md "Current direction" (karpathy-guidelines). Verdict accept or
reject. The gate's second review was held by JEV, so this review replaces it. Write your own findings; do NOT read any
other review report for this branch first. Scheduler code: high impact.

Files:
- tasks/reviews/assessment-requeue-loop-followup-second-review-2026-12-01.md
- tasks/reviews/assessment-requeue-loop-followup-second-review-2026-12-01.verdict.json

## Scope
- Inspect `git diff 5be93e9 7f24c48` and the surrounding code in `src/assessment.mjs` (`store.put`, `stoppedDuringRun`,
  `acknowledgeDispatchAfterCancel`, `api.run`, supervisor step 2). Run the brief's "How to verify" and report the counts.
- Lead notes:
  1. `store.put(..., {duringRun})` now also throws `AssessmentRunStopped` when the stored `run` differs from the job's.
     Is every run-scoped writer covered? Can a legitimate same-run write be refused (e.g. a write before the first
     persist of a new run, or a run counter bumped by a decision rather than a reassess)? Does any non-run writer pass
     `duringRun`?
  2. Supervisor step 2 now reassesses "capacity freed" only on `status === 'eligible'`. Can a capacity-queued job that
     later turns `blocked` and then becomes eligible again still be picked up? Is any job left qualified forever?
  3. Do the new tests fail on 5be93e9 where the brief requires it, and do they assert the brief's outcomes (state,
     `acknowledged-after-cancel` + branch, exactly one Orchestrator report, no live ingestion)?
- Verdict JSON: `{"verdict":"accept|reject","reviewer":"<agent>/<model>","task":"assessment-requeue-loop-followup",
  "base":"5be93e9","head":"7f24c48","findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>",
  "line":<n|null>,"summary":"..."}],"checks":["..."],"unverified":["..."]}`. A reject needs at least one blocking finding;
  an accept has none. Every finding heading in the report appears in the JSON with the same id and severity.
- Out of scope, do NOT touch: any implementation or test file.

## Acceptance criteria
- [ ] A verdict, with each finding giving file:line and a concrete scenario, the checks performed, and the areas not
      verified.

## How to verify
```bash
test -s tasks/reviews/assessment-requeue-loop-followup-second-review-2026-12-01.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/assessment-requeue-loop-followup-second-review-2026-12-01.verdict.json"))'
```

## Constraints
- Read-only apart from the two report files. No servers on 7317/7417. No external network.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
