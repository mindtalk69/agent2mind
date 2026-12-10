# Task: evidence digest review fixes (stall fix 4 follow-up)

Type: core

## Goal
Stall fix 4 (`digestEvidence` in `src/assessment.mjs`, merged b5e39f3) was accepted by agy and
opencode with these non-blocking findings. Fix them in `digestEvidence` only:

1. **opencode S1 (should-fix):** a record's `answer` is kept unbounded. Keep it unchanged when it is
   a number, boolean, null, or a string of ≤ 500 characters; otherwise store
   `JSON.stringify(answer).slice(0, 500)` (a string). `interpretationText` (~line 1098) still works,
   because it `JSON.stringify`s the value.
2. **agy N1:** `{ data = [] }` handles only `undefined`. Use `Array.isArray(data) ? data : []`, so
   `data: null` (or any non-array) gives an empty `data` and `total: 0` instead of throwing.
3. **opencode N1:** a kept ranking row is stored whole (`{ ...row, rank }`). Store only
   `{ id, model, rank }`, plus the row's top-level `number` fields, where:
   - `id` is `row.id` when it is a string;
   - `model` is `row.model?.id ?? row.model` when that is a string.
   `orderEvidenceShortlist` (src/model-evidence.mjs:405) matches on `row.id || row.model?.id ||
   row.model`, so ordering is unchanged.
   This also resolves opencode N3: `rank` is now always the original index.

Tests: extend `test/evidence-digest.test.mjs`:
- a large object `answer` is stored as a string of ≤ 500 characters;
- a short string answer is kept unchanged;
- `data: null` digests without throwing (`total` 0);
- a row with a large description field gives a digest row without that field, and the ordering
  equivalence tests still pass.

Files:
- src/assessment.mjs
- test/evidence-digest.test.mjs

## Classification and review
- Capabilities: core. Complexity: low. Incorrect-result impact: high (lane selection input); the
  equivalence tests guard it.
- Review: independent reviewer through Hermes.

## Acceptance criteria
- [ ] Items 1–3 done; the existing digest-vs-full equivalence tests still pass.
- [ ] No file outside `Files:`; `npm test` green; `node --check src/assessment.mjs`.

## How to verify
```bash
node --check src/assessment.mjs
node --test test/evidence-digest.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 2.
