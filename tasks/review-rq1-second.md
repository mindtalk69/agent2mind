# Task: second independent review of RQ1 (capacity-freed requeue loop + cancel overwritten by in-flight run)

Type: review

## Goal
Review branch `agent/codex/assessment-requeue-loop` (head fd5e253, base 1749a63) against its brief
`tasks/assessment-requeue-loop.md` and AGENTS.md "Current direction" (karpathy-guidelines). Verdict accept or reject.
The first reviewer is codebuddy/hy3. Do NOT read its report before writing your own. The gate's second review was held
by JEV, so this review replaces it. This is scheduler code: high impact.

Files:
- tasks/reviews/assessment-requeue-loop-second-review-2026-12-01.md
- tasks/reviews/assessment-requeue-loop-second-review-2026-12-01.verdict.json

## Scope
- Inspect `git diff 1749a63 fd5e253` and the surrounding code in `src/assessment.mjs`: the store's `put`, `runJob`,
  `api.run`, `jobWriters`, `laneBusy`, and supervisor `tick` step 2. Run the brief's "How to verify" and `npm test`, and
  report the counts.
- Lead notes:
  1. Requeue: does any path still requeue a capacity-queued job while every shortlisted lane is busy? Consider a missing
     caps entry, a job with no shortlist, a review job pinned to one reviewer, and a file-conflict queue reason. Can a
     queued job now get stuck forever? Is TTL expiry still a way out?
  2. Cancel guard: is the terminal check inside the store lock for every write a run makes (stage, report, block,
     dispatch record)? Can a dispatch still start after a cancel? Is an `AssessmentRunStopped` that escapes elsewhere
     (failure, recovery, tick) handled? Does it leave a lease behind or block the job?
  3. Behavior outside the run: decide, failure, and recovery writes keep their old semantics (no `duringRun`).
- Write the verdict file: `{"verdict":"accept|reject","reviewer":"<agent>/<model>","task":"assessment-requeue-loop",
  "base":"1749a63","head":"fd5e253","findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>",
  "line":<n|null>,"summary":"..."}],"checks":["..."],"unverified":["..."]}`. A reject needs at least one blocking
  finding; an accept has none. Every finding heading in your report appears in the JSON with the same id and severity.
- Out of scope, do NOT touch: any implementation or test file.

## Acceptance criteria
- [ ] A verdict, with each finding giving file:line and a concrete scenario, the checks performed, and the areas not
      verified.

## How to verify
```bash
test -s tasks/reviews/assessment-requeue-loop-second-review-2026-12-01.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/assessment-requeue-loop-second-review-2026-12-01.verdict.json"))'
```

## Constraints
- Read-only apart from the two report files. No servers on 7317/7417. No external network.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
