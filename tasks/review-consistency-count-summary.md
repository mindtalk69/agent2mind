# Task: RC6 — consistent() accepts a count summary before the absence list

Type: core

## Goal
RD2's gate held on a correct muse review (2026-12-05). The report's Findings section was:

```
## Findings

One note, no blocking or should-fix findings:

### N1 — tail class also consumes hyphen/dot-joined non-secret text … (note)
```

`consistent()` (src/review-gate.mjs ~80-190) does not recognise the first line. It is prose inside the section, not an
absence declaration, so the function returns false (~158) and the gate reports "report/verdict findings inconsistent".

Accept this **count summary** form on a non-heading line of a findings section, before any finding entry:

`<count> <severity>[s], no <severity list> findings` followed by `.`, `:` or end of line.

- `<count>`: a digit run, or one of `one two three four five six seven eight nine ten` (case-insensitive).
- `<severity>`: `blocking`, `should-fix`/`should fix`, or `note`. The plural `notes` is allowed.
- `<severity list>`: the same list grammar the absence regex already uses (`severityList`).
- **Effect:** the line declares the listed severities absent, exactly as `No <list> findings.` does today, so later
  entries of those severities still fail.
- **Count check (fail closed):** the number of verdict findings with the counted severity must equal `<count>`.
  Otherwise return false.
- The counted severity must not also be in the absent list. If it is, return false.
- Anything after the terminator on the same line follows the existing trailing-text rules (`hidesFinding`).

Files:
- src/review-gate.mjs
- test/review-gate.test.mjs

## Classification and review
- Incorrect-result impact: high. It changes the merge gate. Two reviewers.
- Base: main.

## Scope
- Only `consistent()` in src/review-gate.mjs. Reuse `severityList`, `parseAbsence` and `hidesFinding`; add no
  second parser.
- No changes to `readVerdicts`, the verdict schema, or the review instructions in `reviewTaskFor`.

## Acceptance criteria (each a test in test/review-gate.test.mjs)
- [ ] The RD2 shape above with one note finding N1 in the verdict → true.
- [ ] `Two notes, no blocking or should-fix findings.` with two note findings → true.
- [ ] Same line with one note finding in the verdict (count mismatch) → false.
- [ ] `One note, no blocking or should-fix findings:` followed by `### S1 — … (should-fix)`, with S1 in the
      verdict → false.
- [ ] `One note, no note or blocking findings.` (counted severity also absent) → false.
- [ ] `One note, no blocking or should-fix findings: B1 is fine` (trailing hidden id) → false.
- [ ] `3 should-fix, no blocking findings.` with three should-fix entries → true.
- [ ] Corpus: run `node scripts/review-consistency-corpus.mjs` before and after. Report both totals in the commit
      message and list any file that newly fails (expected: none).
- [ ] Existing tests keep their assertions; `npm test` green.

## How to verify
```bash
node --check src/review-gate.mjs
node --test test/review-gate.test.mjs
node scripts/review-consistency-corpus.mjs | tail -1
npm test
```

## Out of scope
- Other prose forms, table rows, the absence grammar for plain `No … findings` lines.

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files.
