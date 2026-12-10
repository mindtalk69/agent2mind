# Task: read-only assessment views without structuredClone (stall fix 3)

Type: core

## Goal
`tasks/reports/ql-stall-profile.md`: `store.list()` (`src/assessment.mjs:520`) `structuredClone`s
all ~1,042 jobs (~103 KB each) per call — 33% of cold-load CPU and a ~1.4 s stall per warm call.
It runs at five sites in the assessor tick every 30 s (`:2235, 2394, 2588, 2613, 2676`) and for the
`/api/assessments` summary in the supervisor worker (`src/server.mjs` ~line 462).

1. Deep-freeze each parsed job once when it enters the store cache (`parseRecord` / `readRecords`
   path in `src/assessment.mjs`). `list()` and `get()` keep returning clones (unchanged contract).
2. Add `store.listReadonly()` returning the cached frozen jobs (filter `job.id` like `list()`), no
   cloning.
3. Switch call sites that only read: the `/api/assessments` worker summary in `src/server.mjs`, and
   each of the five tick sites **only if** that site neither mutates the returned jobs nor passes them
   to a function that mutates or persists them. For each site, state in the commit message whether
   it was switched and why. Because the cache is frozen and ESM is strict, a missed mutation throws in
   tests rather than corrupting the cache.

Files:
- src/assessment.mjs
- src/server.mjs
- test/assessment-readonly.test.mjs

## Context
- Store internals: `readAll` (`:438-495`), `parseRecord` (~`:370`), `store` object (~`:515`).
- `src/server.mjs` change is limited to the summary in the supervisor worker message handler.

## Classification and review
- Capabilities: core. Complexity: moderate. Incorrect-result impact: **high** (the assessor drives
  dispatch).
- Review: independent reviewer through Hermes; orchestrator line-by-line review. Base: main.

## Acceptance criteria
- [ ] Test: `listReadonly()` returns the same ids and field values as `list()`; its jobs are frozen
      (nested `steps` too); mutating a `list()` result does not affect the cache.
- [ ] Test: after an append, `listReadonly()` reflects the new record.
- [ ] Perf test (CI-safe): with 500 synthetic jobs of ~50 KB, `listReadonly()` is at least 10× faster
      than `list()`.
- [ ] Full `npm test` green (it exercises the switched tick sites); `node --check` both files.
- [ ] No file outside `Files:`.

## How to verify
```bash
node --check src/assessment.mjs && node --check src/server.mjs
node --test test/assessment-readonly.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 2.

## Constraints
- No change to what is written to the journal. No new dependency. Never write to
  `~/.config/agent2mind`.
