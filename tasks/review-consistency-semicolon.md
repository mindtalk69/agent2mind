# Task: RC5 — a semicolon also ends an absence sentence

Type: core

## Goal
RC4 (merge 3e40709) made one line with several absence sentences record every severity. The opencode gate note
N1: a sentence ended by `;` is not parsed. `No blocking findings. No should-fix findings;` records only
`blocking`, so a report that says it has no should-fix findings while the verdict lists one is not caught.

Files:
- src/review-gate.mjs
- test/review-gate.test.mjs

## Classification and review
- Incorrect-result impact: high. `consistent()` decides whether a review gate holds a merge. Two reviewers.
- Base: main.

## Scope
1. In `consistent()` (~line 90), the `absence` regex accepts `;` as a sentence end as well as `.` and `!`:
   `(?:[.!;](.*))?`. Nothing else in the grammar changes.

## Acceptance criteria (each a test in test/review-gate.test.mjs)
- [ ] Report `## Findings` + `No blocking findings. No should-fix findings;` with a verdict that lists one
      should-fix finding (and the report shows it) → `false`.
- [ ] Report `No blocking findings; no should-fix findings.` + one note finding, shown and listed → `true`.
- [ ] Report `No findings;` with an empty verdict findings list → `true`.
- [ ] Existing review-gate tests pass unchanged.
- [ ] Corpus: `node scripts/review-consistency-corpus.mjs` before and after; report both totals in the commit
      message and list any file that newly fails (expected: none).
- [ ] `npm test` green.

## How to verify
```bash
node --check src/review-gate.mjs
node --test test/review-gate.test.mjs
node scripts/review-consistency-corpus.mjs | tail -1
npm test
```

## Out of scope
- Other grammar changes, severities, the review-verdict schema.

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files.
