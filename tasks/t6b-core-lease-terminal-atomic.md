# Task: confirm and close the T6b core findings in the assessment store (PRD T6b, core part)

Type: core · Impact: high · Depends on: t30-brief-committed merged (same file)

## Findings from the T6b review (2026-11-28; line numbers are from then)
- F1: the lease-owner check and save were read-then-write. **Likely already fixed:** `claim()`
  now runs inside `withStoreLock('claim', …)`. Confirm it, and say which commit fixed it.
- F2: a terminal state save and its coordination emit were not atomic. A crash between them
  leaves a terminal job with no `worker.done` / `result.reported` coordination record, or the
  reverse.

## Change
1. For each finding, report in `tasks/reports/t6b-core.md`: still present or fixed, with the
   current file:line and the evidence.
2. If F2 holds, make it recoverable without a cross-file transaction. Either:
   - record that the emit is pending on the job inside the same locked write, and let the
     supervisor re-emit pending records on start (idempotent by event id); or
   - emit with a deterministic event id **before** the terminal write, so a replay deduplicates.

   Choose one, explain the choice in the report, and keep the coordination event ids
   deterministic.
3. Do not change a job's states or the coordination event types.

Files: src/assessment.mjs, src/coordination.mjs, test/assessment-terminal-emit.test.mjs, tasks/reports/t6b-core.md

## Tests (`test/assessment-terminal-emit.test.mjs`)
- A simulated crash between the terminal write and the emit (an injected throwing emit), then a
  restart of the supervisor: the coordination record appears exactly once.
- Replaying the emit twice gives one record.
- If F2 does not hold, the test instead proves the current guarantee with the same crash
  simulation.

## How to verify
```bash
node --check src/assessment.mjs && node --check src/coordination.mjs && node --test test/assessment-terminal-emit.test.mjs test/completion.test.mjs test/coordination.test.mjs && npm test
```
