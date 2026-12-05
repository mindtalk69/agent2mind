# Task: AR6-notes — advisory dispatch-failure detail and a doc line (AR6 gate notes)

Type: tail

## Goal
Two note-level findings from the AR6 gate (opencode N1, N2, 2026-12-05):

1. **Dispatch failure detail (N2).** In `src/assessment.mjs` (~lines 1691-1716), an advisory dispatch failure
   is cancelled with `signal: dispatchError`, which is only `result.error` (a code). The `dispatch.failed` event
   already carries `result.detail`. Pass `signal` as `<error>: <detail>` when `result.detail` exists, cut to
   200 characters, so the gate's `advisoryVerdicts` entry explains the failure. `steps.dispatch.error` stays
   as it is.
2. **Doc line (N1).** `docs/HERMES.md` (~line 65, the advisory paragraph): add one sentence saying that only
   a JEV `objects` verdict stops an advisory review; a non-JEV decision fallback (for example MS Decision)
   has no `objects` class, so the advisory review proceeds under it.

Files:
- src/assessment.mjs
- test/review-gate-advisory.test.mjs
- docs/HERMES.md

## Classification and review
- Incorrect-result impact: low (an error string and a doc sentence; no gate or hold logic changes). One reviewer.
- Base: main.

## Acceptance criteria
- [ ] test/review-gate-advisory.test.mjs: an advisory dispatch failure with `{ error: 'spawn_failed', detail:
      'binary missing' }` gives a cancelled job whose summary and the parent's `advisoryVerdicts` error both
      contain `spawn_failed: binary missing`.
- [ ] Without `detail`, the text is the error alone (existing assertion keeps passing).
- [ ] The HERMES.md sentence is present.
- [ ] `npm test` green.

## How to verify
```bash
node --check src/assessment.mjs
node --test test/review-gate-advisory.test.mjs
npm test
```

## Out of scope
- JEV classes, hold logic, the advisory predicate, other dispatch paths.

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files. Temp state only in tests; no network.
