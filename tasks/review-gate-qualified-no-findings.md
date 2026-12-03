# Task: RG5 — a severity-qualified "no findings" line is not a "no findings" declaration

Type: core

## Goal
The review gate held GW4 (`asm-a2a-gateway-service-401d1ceb9640b782`) as "report/verdict findings
inconsistent" although the report and JSON agree. Report:
`agent/opencode/review-1fe49a70d37f480c-opencode:tasks/reviews/a2a-gateway-service-opencode-review-2026-12-03-1fe49a70d37f480c.md`.
Its Findings section opens with "There are no blocking findings." and then lists `### S1 … (should-fix)`
and `### N1 … (note)`. `consistent()` in src/review-gate.mjs (the `declared` regex, line ~113) treats the
qualified sentence as "no findings at all", so the real findings below contradict it.

Files:
- src/review-gate.mjs
- test/review-gate.test.mjs

## Classification and review
- Incorrect-result impact: moderate (a false hold costs a manual accept; a false pass would hide findings).
- One independent reviewer. Base: main.

## Scope
- A line of the form "(there are|were) no <severity> findings" (severity = blocking, should-fix, note) is a
  statement about that severity only: it does not set `declaredNoFindings`. It still must not contradict
  the JSON: if the JSON has a finding of that severity, `consistent` returns false.
- Unqualified "No findings." / "There are no findings." / "None." keep today's behavior exactly.
- Keep every existing test passing; do not loosen any other rule.

## Acceptance criteria
- [ ] The opencode GW4 report above + its verdict JSON → `consistent` true (fixture copied into the test).
- [ ] "There are no blocking findings." followed by a `### B1 … (blocking)` heading and a JSON blocking B1 → false.
- [ ] "No findings." followed by a finding heading → false (unchanged).
- [ ] `npm test` green.

## How to verify
```bash
node --check src/review-gate.mjs
node --test test/review-gate.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files.
