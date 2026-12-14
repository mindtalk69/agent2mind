# Fix: the brief-committed guard (T30) blocks every automatic gate review

Type: core · Impact: high

Files: src/assessment.mjs, src/brief-precheck.mjs, test/brief-committed.test.mjs, test/assessment-gate-review.test.mjs (only if it exists), tasks/reports/brief-guard-fix.md

## Problem
T30 added `deps.briefCommitted(...)` before dispatch (`src/assessment.mjs` ~line 1619). `submitGateReview` (~line 1490) writes
the generated review brief to `<store dir>/review-briefs/<id>.md` (outside the project root, mode 600) and then calls
`api.submit`. The guard reports "brief is outside projectRoot" and holds every automatic gate review, so no
review job starts and the implementation assessment ends in `awaiting-orchestrator`. Observed 2026-12-14 on
`asm-t6b-core-lease-terminal-atomic-fix3-8999b00bca3a1ace`: both `review-74ef84e6cf7a3ea9-{pi,opencode}` were held with
"brief … is outside projectRoot".

## Change
1. Do not weaken the guard for implementation tasks. Exempt only briefs Hermes itself generated for gate reviews: for
   example, `submitGateReview` marks the task (`task.generatedBrief = true` or an equivalent field that the submit path
   already carries) and the guard is skipped only for that marker, never for a brief the submitter supplied.
2. A submitter must not be able to set that marker from outside: a task package from `assessment_submit` that carries it must
   not skip the guard (strip or reject it on submit).
3. Tests: (a) a gate review with a generated brief outside projectRoot dispatches; (b) the same path outside projectRoot
   supplied through `assessment_submit` is still held; (c) an uncommitted in-repo brief for a normal task is still held, with
   zero dispatch calls.

## How to verify
```
node --check src/assessment.mjs && node --check src/brief-precheck.mjs
node --test test/brief-committed.test.mjs
bash -lc 'npm test'
```
Full suite: 0 failures. No existing assertion edited, no skips.
