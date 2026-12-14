# Fix 4 (tests only): cover the real gate-review producer, not a hand-passed option

Type: tests · Impact: high · Base: `agent/goose/review-brief-guard-fix-fix3`

Files: test/brief-committed.test.mjs, tasks/reports/brief-guard-fix.md

## State
pi's second review (`tasks/reviews/review-brief-guard-fix-fix3-pi-review-2026-12-14.verdict.json`) **accepts the source change**:
B1 is closed on every public route and `src/assessment.mjs` needs no edit. Its one blocking finding (S1) is test coverage: the
positive tests (outside-root dispatch, decide reassess/retry/reassign, tick) all write their own file and pass
`{ channel: 'local', generatedBrief: true }` to `a.submit`, so none reaches `submitGateReview`. pi removed `generatedBrief: true`
from the `submitGateReview` call in an in-memory copy and all 14 tests still passed.

## Change (test file and report only; do not touch src)
1. Add a real-lifecycle test that goes through the real producer with the **real** `briefCommitted` (not `okBriefCommitted`):
   reuse the fixtures in `test/review-gate.test.mjs` (`setup`, the completed-implementation flow that makes Hermes create the gate review,
   `createTestAssessor`) but override `briefCommitted` with the real one (`import { briefCommitted } from '../src/brief-precheck.mjs'`)
   and let the project root be a real temp git repo as in `tempRepo` here. Drive it through `tick` so `submitGateReview` writes the brief.
   Assert: the brief file is outside `projectRoot` and is mode 0600 (the producer's file, not one the test wrote); the stored review task has
   `generatedBrief === true` and a real `reviewOf`; the review dispatches.
2. Through that same real lifecycle assert: `decide` reassess, then the genuine gate retry/reassign branch (`assessment.mjs` ~2375-2408, the one that
   needs `reviewOf`), and a fleet-change reassessment through `tick` all still dispatch the review with the marker kept.
3. Keep every existing negative/forged-route test, the decide-path forged tests and the tick-path forged test.
4. The hand-written synthetic positive tests may stay as unit tests of the guard, but say so in their names ("synthetic") and do not count them as the producer regression.
5. **Mutation proof (required in the report):** copy `src/assessment.mjs` to a temp file with only `generatedBrief: true` removed from the
   `submitGateReview` -> `api.submit` call, run the focused tests against it, and show the new real-lifecycle test fails and the rest pass.
   Do not commit the mutated copy. Update `tasks/reports/brief-guard-fix.md` with the mutation result.

## Acceptance
- `bash -lc 'npm test'` has 0 failures; no skips; no existing assertion edited; `git diff main -- src` is unchanged from the previous round.
- The new lifecycle test fails under the mutation above.

## How to verify
```
node --check src/assessment.mjs && node --check src/brief-precheck.mjs
node --test test/brief-committed.test.mjs
bash -lc 'npm test'
```
