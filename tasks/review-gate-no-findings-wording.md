# Task: RC2 — a clean review in plain wording is not held as inconsistent

Type: core

## Goal
CR2 was held on 2026-12-03 (`asm-dry-agent-until-cleared-391492ad399b3519`) because muse's report said
"There are no findings. No blocking, should-fix, or note items: ..." while its verdict JSON had an
empty findings array. `consistent()` (`src/review-gate.mjs` ~80-150) accepts only lines starting
"No findings" / "None", and its negated-list rule accepts "findings|issues" but not "items". The
operator had to override. Fix the parser narrowly and make the reviewer instruction name the exact form.

Files:
- src/review-gate.mjs
- test/review-gate.test.mjs

## Classification and review
- Incorrect-result impact: moderate. Loosening too far lets a report that hides a finding pass the
  gate; every RC1 fail-closed test must stay green.
- Review depth: one independent reviewer plus the full RC1 test set.
- Base: main.

## Spec
1. The no-findings declaration also accepts an optional `There are ` / `There were ` prefix:
   `There are no findings.` behaves exactly like `No findings.` (same trailing-prose rule).
2. The negated severity list in `hidesFinding` also accepts `items` after the list
   (`No blocking, should-fix, or note items`), as it does `findings|issues`.
3. In `buildReviewTask`'s instructions, replace "State explicitly when there are no findings." with
   "When there are no findings, write the line `No findings.` under the Findings heading."
4. Nothing else changes: an ID, a severity word outside a negated list, or a letter+digit token after
   the declaration still fails closed.

## Acceptance criteria
- [ ] Test: muse's exact Findings section from
      `agent/muse/review-918cc99434d3d7b6-muse:tasks/reviews/dry-agent-until-cleared-muse-review-2026-12-03-918cc99434d3d7b6.md`
      with an empty findings array → consistent.
- [ ] Test: `There are no findings. S1 is minor.` → inconsistent; `There are no findings, but one blocking issue.` → inconsistent.
- [ ] Test: the review instruction text contains `` `No findings.` ``.
- [ ] Every existing review-gate test passes unchanged; `npm test` green.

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
