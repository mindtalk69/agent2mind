# Task: Review adviseWorkers for edge cases and write findings

## Goal
An independent read-only review of `adviseWorkers` in `src/capability-registry.mjs` (advisory
routing). Write findings to one report file. Do NOT change any code.

## Scope
- In scope: read `src/capability-registry.mjs` (adviseWorkers, ADVICE_WEIGHTS, the helpers it
  calls) and `test/capability-registry.test.mjs`; write `reports/review-advise-workers.md`.
- Out of scope: every other file. No fixes.

## What to check (one line per finding: file:line, problem, suggested fix, severity)
- A hard requirement that excludes on an unknown value, or keeps a worker on a known failing value.
- Points that can double-count one measurement, or a stale/conflicting benchmark that still scores.
- Ties and ordering: is the result deterministic for equal scores?
- Edge cases: empty requirements, a project with no lanes, null snapshot, a worker with no model.
Write "none" for a category with no finding.

## Acceptance criteria
- [ ] `reports/review-advise-workers.md` exists with one section per category above.
- [ ] Only that file is changed.

## How to verify
```bash
test -s reports/review-advise-workers.md
git diff --name-only HEAD~1
```
