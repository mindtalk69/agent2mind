# Task: RC4 — an absence phrase inside a finding body is not a declaration; two-sentence absence lines record every severity

Type: core

## Goal
Two findings from agy's RC3 gate review (`tasks/reviews/review-consistency-severity-list-r2-agy-review-2026-12-04-8b45f65e9d02a0cd.md`
in agy's review worktree), both reproduced by agy with `node`:

- **S1 (false hold).** `consistent()` (src/review-gate.mjs ~126-136) updates `declaredAbsence` on any non-heading line in a
  section, **including lines inside a finding body** (`inFinding === true`). A body line that quotes an absence phrase,
  e.g. `` `No blocking or should-fix findings. One note:` ``, sets `declaredAbsence`, and the next body line that mentions a
  severity word or an ID is rejected. Real case: opencode's RC3 report
  `review-consistency-severity-list-r2-opencode-review-2026-12-04-8b45f65e9d02a0cd` passed at base 852304d and fails at
  RC3's head.
- **N1 (missed contradiction, pre-existing).** `No blocking findings. No should-fix findings.` on one line records only
  `blocking` (the second sentence is stripped by `negated` inside `hidesFinding`). A following `### S1 — x (should-fix)`
  with S1 in the JSON returns `true`, although the report declares no should-fix findings.

Files:
- src/review-gate.mjs
- test/review-gate.test.mjs

## Classification and review
- Incorrect-result impact: high (this check gates every merge). Two independent reviewers.
- Base: main.

## Scope
1. A line inside a finding body (`inFinding === true`) never sets or changes `declaredAbsence` and never triggers the
   "absent severity present in JSON" return. It is finding detail. Absence lines keep working where they work today:
   directly under a Findings / severity-group heading, before any entry, or after one when they start a new paragraph
   only if today's code already accepts that (do not widen it).
2. One line holding several absence sentences (`No blocking findings. No should-fix findings.`) records the severities
   of **every** sentence in `absentSeverities`, so an entry or JSON finding of any of them fails.
3. Nothing else changes.

## Acceptance criteria (each a test in test/review-gate.test.mjs)
- [ ] The Findings section of opencode's RC3 report above (copy it verbatim) with its verdict → `true`.
- [ ] `### N1 — x (note)` whose body has `` `No blocking or should-fix findings. One note:` `` then a line mentioning
      "note" and "S1" → `true` with N1 note in the JSON.
- [ ] `No blocking findings. No should-fix findings.` + `### S1 — x (should-fix)` / S1 should-fix → `false`.
- [ ] `No blocking findings. No should-fix findings.` + `### N1 — x (note)` / N1 note → `true`.
- [ ] Every existing review-gate test passes unchanged.
- [ ] Corpus: `node scripts/review-consistency-corpus.mjs` → failing list is a subset of the list before your change
      (record before/after totals in the commit message; run it once at base first).
- [ ] `npm test` green.

## How to verify
```bash
node --check src/review-gate.mjs
node --test test/review-gate.test.mjs test/review-gate-replacement.test.mjs
node scripts/review-consistency-corpus.mjs | tail -1
npm test
```

## Existing tests that touch this area
test/review-gate.test.mjs and test/review-gate-replacement.test.mjs; must pass unchanged. If one fails, stop and report.
Known sandbox-only failure: `asynchronous dispatch maps nonzero exits to exit codes and output tails`
(test/review-gate.test.mjs, ~line 1046 now) can get an empty child-process tail inside some agent sandboxes; it passes on
main. Report it if you see it; do not stop for it.

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files.
