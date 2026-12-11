# Task: make readAssignmentRecords linear (stall fix 6)

Type: core

## Goal
`tasks/reports/ql-perf-live-feed-profile.md` §3 and §5 item 1 name the largest remaining CPU cost:
`readAssignmentRecords` (`src/delegation.mjs:615-635`). With two logs (the private log plus the
shared mirror), it deduplicates with:

```js
rows.filter((row, index) => rows.findIndex((other) => JSON.stringify(other) === JSON.stringify(row)) === index)
```

That is O(n²) in `JSON.stringify` calls. With the profiled 1,192 rows a warm call takes 2.3–2.4 s.
`buildState` calls it on every state rebuild (`src/server.mjs:282`, `.slice(-20)`).

## Change (`src/delegation.mjs` only)
- Deduplicate in one pass. Serialize each row **once**, using the same `JSON.stringify(row)`, and
  keep the first occurrence through a `Set` of the serialized strings.
- The result must be identical to today's: the same rows, the same first-occurrence order before
  the stable `at` sort, and the same final order.
- Single-file reads keep every row, including repeats, as today.
- Keep the signature and return shape. Do not change `src/server.mjs`.

## Acceptance
- New `test/assignment-records-dedupe.test.mjs`, which copies the temp-log setup of the
  `readAssignmentRecords` test in `test/delegation.test.mjs` (~line 283):
  - (a) Equivalence: for a fixture with mirrored duplicates, intentional repeats within one file,
    equal `at` timestamps and rows without `at`, the new result deep-equals a reference copy of the
    old O(n²) algorithm, embedded in the test.
  - (b) A single-file read keeps intentional repeats.
  - (c) Scale: 3,000 rows mirrored in both logs read in under 300 ms, measured as the median of 3
    calls. The old algorithm takes seconds.
- `test/delegation.test.mjs` still passes, and `npm test` is green.
- Report `tasks/reports/ql-perf-assignment-dedupe.md`:
  - old vs new time for the 3,000-row fixture, median of 3, measured on the base and on this branch;
  - **paste the raw command output** that produced the numbers.

## Constraints
- Never read or write `~/.config/agent2mind`. No new dependency.

Files: src/delegation.mjs, test/assignment-records-dedupe.test.mjs, tasks/reports/ql-perf-assignment-dedupe.md

## How to verify
```bash
node --check src/delegation.mjs && node --test test/assignment-records-dedupe.test.mjs test/delegation.test.mjs && test -s tasks/reports/ql-perf-assignment-dedupe.md && npm test
```
