# Task: RC6-fix — count summaries parse trailing absence sentences

Type: core

## Goal
RC6 gate finding B1 (agy, blocking). In `consistent()` (src/review-gate.mjs ~137-150) a count summary passes only
`summary[3]` (`no <list> findings`) to `parseAbsence`. The remainder `summary[4]` is checked only by `hidesFinding`.
`hidesFinding` strips `no <severity> findings` and ignores `No findings.` / `None.`, so a second absence sentence on the
same line is never recorded and contradictions pass:

- `One note, no blocking findings. No note findings.` with N1 (note) → true (must be false).
- `One note, no blocking findings. No findings.` / `None.` / `There are no findings.` with N1 → true (must be false).
- `One note, no blocking findings. No should-fix findings.` followed by `### S1 — … (should-fix)` with S1 in the
  verdict → true (must be false).

Change: when `summary[4]` is non-empty after trimming, run `parseAbsence` on it. If it matches, merge its
severities into the summary's absent set; an unqualified sentence (`No findings.`, `None.`) means all severities.
Then apply the existing checks to the merged set: if it contains the counted severity, or the verdict has a finding
of any severity in it, return false. Run `hidesFinding` only on the remainder `parseAbsence` returns as trailing,
or on the whole `summary[4]` when it does not match. The merged set is what `declaredAbsence` records for later
entries.

Files:
- src/review-gate.mjs
- test/review-gate.test.mjs

## Classification and review
- Incorrect-result impact: high. Merge gate. Two reviewers.
- Base: agent/codex/review-consistency-count-summary (RC6).

## Acceptance criteria (each a test)
- [ ] The three bullet examples above → false (one test per form, including `None.` and `There are no findings.`).
- [ ] `One note, no blocking findings. No should-fix findings.` followed by `### N1 — … (note)`, with N1 only → true.
- [ ] RC6's tests keep their assertions (RD2 shape, count mismatch, digit form, hidden trailing id).
- [ ] Corpus: `node scripts/review-consistency-corpus.mjs` totals equal RC6's (365 or 366 total, 72 inconsistent) with
      no file newly failing; report them in the commit message.
- [ ] `npm test` green.

## How to verify
```bash
node --check src/review-gate.mjs
node --test test/review-gate.test.mjs
node scripts/review-consistency-corpus.mjs | tail -1
npm test
```

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files. Reuse `parseAbsence` and `hidesFinding`.
