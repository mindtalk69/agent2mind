# Task: fix — clone at the persistence boundary in switched tick loops (stall fix 3 fix)

Type: core

## Goal
Review of `agent/goose/ql-perf-assess-readonly-rbed8db7740c935e9` by pi: **reject**
(verdict in `tasks/reviews/` for review b52de2cbfe4736dd):

1. **B1 blocking:** two tick loops switched to `store.listReadonly()` still hand the frozen cached
   job to persistence: in the qualified-job loop the untrusted-path refusal (~line 2657) passes
   `job` to `block()` (→ `report` → `save` → `store.put`), and the same loop passes `job.task` to
   `store.submit` (~line 2677). The brief allowed switching a site only if it neither mutates nor
   persists the returned jobs.
   Fix: keep `listReadonly()` for the iteration (the hot read), and pass `structuredClone(job)`
   (or `store.get(job.id)`, which already clones) at exactly the points where a job or its task
   enters `block`/`report`/`save`/`store.put`/`store.submit` or any other writer. Check **all five**
   switched sites for the same pattern, not only the two named, and the server summary (read-only).
2. **S1 should-fix:** the commit message must list the five tick sites (by function/line), say for
   each whether it iterates `listReadonly()` and where it clones before persisting, and why.

Add a test that drives one persistence path from a switched loop (e.g. the untrusted-path refusal
or the reassessment submit) on a store whose cache is frozen, and asserts the write succeeds and
the persisted record has the expected fields.

Files:
- src/assessment.mjs
- test/assessment-readonly.test.mjs

## Context
- Continue on the existing branch; base main. `src/server.mjs` needs no change.

## Acceptance criteria
- [ ] No frozen cached job (or nested object of one) reaches a writer; clones only at the boundary.
- [ ] New test for a persistence path from a switched loop passes.
- [ ] Commit message carries the five-site table.
- [ ] `npm test` green; `node --check src/assessment.mjs`.

## How to verify
```bash
node --check src/assessment.mjs
node --test test/assessment-readonly.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 2.

## Constraints
- No change to what is written to the journal. No new dependency.
