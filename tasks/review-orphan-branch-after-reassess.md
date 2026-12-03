# Task: review of RQ1-N1 (report a worker branch launched during a reassessment)

Type: review

## Goal
Review branch `agent/codex/orphan-branch-after-reassess-r2` (head 01c75db, base 57df251) against
`tasks/orphan-branch-after-reassess.md`. Verdict accept or reject. Write your own findings.

Files:
- tasks/reviews/orphan-branch-after-reassess-review-2026-12-03.md
- tasks/reviews/orphan-branch-after-reassess-review-2026-12-03.verdict.json

## Scope
- Inspect `git diff 57df251 01c75db` and the dispatch / completion-ingestion code around it. Run the brief's verify (lead
  run: 49/49 focused, 1709/1709 `npm test`, gate accept).
- Check the report: exactly one blocked report naming the branch and both run numbers, nothing written to the newer
  run's job, cancel/supersede path unchanged, a failing notification cannot break the newer run.
- **Scope check (lead question):** the change also makes `dispatchBranch` append `-run-<n>` for every run > 1. That
  affects every reassessed job (capacity freed, expired, retry). Does anything depend on the old branch name for run > 1:
  completion ingestion and its branch matching, the review gate (`reviewOf` base = implementation branch), recovery
  (`failedAttempt` suffix), fix rounds whose `base` is a previous branch, worktree cleanup, `agent-project`? Is a
  narrower fix possible (e.g. ignore the stale run's completion by run number) and is the wider change acceptable?
- Verdict JSON: `{"verdict":"accept|reject","reviewer":"<agent>/<model>","task":"orphan-branch-after-reassess","base":"57df251","head":"01c75db",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}`. A reject needs at least one blocking finding; an accept has none.
- Out of scope, do NOT touch: any implementation or test file.

## Acceptance criteria
- [ ] A verdict with findings (file:line, scenario), checks performed and areas not verified.

## How to verify
```bash
test -s tasks/reviews/orphan-branch-after-reassess-review-2026-12-03.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/orphan-branch-after-reassess-review-2026-12-03.verdict.json"))'
```

## Constraints
- Read-only apart from the two report files. Do not read `~/.config/agent2mind/`. No servers. No network.
