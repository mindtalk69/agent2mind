# Fix: writers return clones everywhere (stall fix 3, review findings)

Type: core

## Goal
Continue on `agent/aider/ql-perf-assess-readonly-fix2-r1104535256a4289d` (aider, ed3dc16). Review
62e0522f50158d21 (pi reject, opencode accept with notes) and the orchestrator agree on three gaps:

1. **B1 (pi, blocking):** `store.submit()` returns the job it builds without cloning it; on
   reassessment `job.previousCreditOutcomes` holds frozen objects shared with the cache. Return
   `structuredClone(job)` from every `submit()` path (new job, duplicate receipt and legacy-match
   paths already clone; check all returns).
2. **save() returns the shallow copy (orchestrator + opencode + pi should-fix):** `save()`
   (~line 1202) returns its own `next`, not `store.put()`'s clone, so `stage`/`report`/`block`/
   `saveGate` results still share frozen nested objects. Change it to
   `return store.put(next, options);` (put returns null when `ifCurrent` fails, as before). Then fix
   the audit table in `tasks/reports/ql-perf-assess-readonly-sites.md` so it says what is true.
3. **Tests** in `test/assessment-readonly.test.mjs`:
   - reassessment `submit()` of a job with `previousCreditOutcomes`: returned outcomes are mutable;
   - `save()`/`block()` result from a `listReadonly()` job: nested `steps` mutable;
   - `acknowledgeDispatchAfterCancel()` returns a mutable clone.
   Each test must fail if its clone is removed.

Files:
- src/assessment.mjs
- test/assessment-readonly.test.mjs
- tasks/reports/ql-perf-assess-readonly-sites.md

## Acceptance criteria
- [ ] Items 1–3 done; journal content unchanged for the same inputs.
- [ ] `npm test` green; `node --check src/assessment.mjs`; no file outside `Files:`.

## How to verify
```bash
node --check src/assessment.mjs
node --test test/assessment-readonly.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 2.
