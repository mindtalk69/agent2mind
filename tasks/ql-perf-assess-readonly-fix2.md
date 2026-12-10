# Task: clone inside the store writers, not at call sites (stall fix 3, second fix)

Type: core

## Goal
Continue on `agent/goose/ql-perf-assess-readonly-fix-run-9` (goose's two attempts). The
`listReadonly()` + deep-frozen cache design stays. Both reviewers rejected the per-call-site
clones (review 09c310a7b69b4041, opencode and agy): the review-gate loop still hands a frozen cached
job to `store.put`; a research task with an existing `steps.reviewGate` skips the refresh; the
recovery save spreads frozen `job.failure`; the test would pass without the clones; and the
five-site rationale is missing again.

Root cause: `store.put()` (`src/assessment.mjs` ~line 534) writes and returns `{ ...job, updatedAt }`,
a shallow spread that keeps the caller's (now possibly frozen) nested objects. Before stall fix 3
every caller held a private `list()` clone, so returned jobs were freely mutable. Fix it where the
invariant belongs:

1. **Store writers own the copy.** `put()` and `acknowledgeDispatchAfterCancel()` write
   `structuredClone(...)` of the record they build and return that clone; `submit()` clones the
   incoming `task` (and `carry`) before using it. A writer never returns or retains an object that
   shares structure with its input or with the cache. Writes are rare, so this costs nothing that
   matters.
2. **Remove the per-site clones** goose added where item 1 makes them redundant; keep a clone only
   where a loop **mutates** the iteration variable (or its nested objects) before or without
   writing. Audit all five switched tick loops (`src/assessment.mjs` ~2235, 2394, 2588, 2613, 2676)
   for in-place mutation, including the research/`reviewGate` path agy found and the recovery
   `failure`/`scheduled` spread.
3. **Site table as a file**, not only a commit message: `tasks/reports/ql-perf-assess-readonly-sites.md`
   with one row per tick site: function/line, iterates `listReadonly()` (yes/no), mutates the job
   (yes/no and where), writers reached, and how it is safe.
4. **Tests** (`test/assessment-readonly.test.mjs`):
   - `put()` given a job built from a frozen cached job returns an object whose nested `steps` can
     be mutated, and the journal record is correct; this test must fail if item 1's clone is
     removed (mutate a nested field of the returned job).
   - `submit()` with a frozen task succeeds.
   - The review-gate tick path for a research task with an existing `steps.reviewGate` runs from
     `listReadonly()` without a TypeError and persists the expected state.

Files:
- src/assessment.mjs
- test/assessment-readonly.test.mjs
- tasks/reports/ql-perf-assess-readonly-sites.md

## Classification and review
- Capabilities: core. Complexity: moderate. Incorrect-result impact: **high**.
- Review: independent reviewer through Hermes; orchestrator line-by-line review.

## Acceptance criteria
- [ ] Items 1–4 done; journal content unchanged for the same inputs.
- [ ] `npm test` green; `node --check src/assessment.mjs`; no file outside `Files:`.

## How to verify
```bash
node --check src/assessment.mjs
node --test test/assessment-readonly.test.mjs
test -s tasks/reports/ql-perf-assess-readonly-sites.md
npm test
```

## Recovery
- Budget: maxAttempts 2.

## Constraints
- No change to what is written to the journal. No new dependency.
