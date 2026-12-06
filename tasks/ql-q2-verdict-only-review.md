# Task: the reviewer writes verdict.json only; the gate renders the report (quality-ladder Q2)

Type: core

## Goal
Plan `quality-ladder` revision 1, task Q2 (`tasks/quality-ladder.plan.md`).

From 2026-11-22 to 2026-12-06, about 20 review gates held with "report/verdict findings
inconsistent" (`src/review-gate.mjs:253`). In those cases the reviewer wrote a Markdown report and a
JSON verdict that disagreed in wording, and `consistent()` (line 92, a large heuristic parser)
rejected the pair. The fix is to stop asking for two sources of truth.

Change:
1. **`reviewTaskFor`** (`src/review-gate.mjs:52`):
   - The review's `files` becomes `[verdictPath]` only.
   - Drop the Markdown-heading instructions.
   - Instruct the reviewer to write the verdict per `docs/review-verdict.md`, with optional
     per-finding `details` (a multi-line string) and a top-level `notes` (a string) for prose.
   - The `deliverable` names the verdict file. Keep `reviewOf.reportPath` as the path the gate
     renders to.
2. **`renderReviewReport(verdict)`**, new and exported. It is pure: verdict object → Markdown.
   - Heading: task, reviewer, base and head.
   - A verdict line.
   - `## Findings`: one `### <id> — <summary> (<severity>)` per finding, with file:line and
     details; `No findings.` when there are none.
   - `## Checks`, `## Unverified`, `## Notes`.
3. **`readVerdicts`** (around line 216):
   - When the review branch has **no** report file, render it with `renderReviewReport` and return
     it as the report. Skip `consistent()`.
   - When an older review branch has both files, keep today's `consistent()` check, so in-flight
     reviews still work.
   - Schema validation of the verdict stays exactly as it is.
4. **`docs/review-verdict.md`**: document `details` and `notes`, and that the report is rendered by
   the gate.

Files:
- src/review-gate.mjs
- docs/review-verdict.md
- test/review-gate.test.mjs

## Context
- Skills to load: none.
- Pattern to copy: the existing `readVerdicts` tests and `reviewTaskFor` tests in
  `test/review-gate.test.mjs` (if the file name differs, use the existing review-gate test file and
  name it in your report).
- Keep `consistent()` exported and unchanged. It still guards old two-file reviews.

## Scope
- In scope: the change above, plus tests:
  - `reviewTaskFor` lists only the verdict path, and its instructions mention no Markdown headings;
  - `renderReviewReport` renders findings, checks, unverified and notes, and handles no findings;
  - `readVerdicts` with a verdict-only branch returns `ok` and the rendered report;
  - `readVerdicts` with an old inconsistent two-file branch still reports
    "report/verdict findings inconsistent";
  - an invalid verdict (accept with a blocking finding) is still rejected.
- Out of scope - do NOT touch: `src/assessment.mjs`, reviewer selection, existing assertions on
  `consistent()`.

## Classification and review
- Required capabilities, tools, permissions and environment: core; Node ≥20.
- Complexity and ambiguity: moderate.
- Incorrect-result impact: high. The review gate decides merges; a wrong parse could accept a
  rejected review.
- Review depth: high-impact. An independent reviewer through Hermes, plus an orchestrator line
  review.
- Base: main.

## Acceptance criteria
- [ ] The new cases pass. `npm test` gives 0 fail. Report the counts.

## How to verify
```bash
node --check src/review-gate.mjs
node --test test/review-gate*.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies; no unrelated refactors.
