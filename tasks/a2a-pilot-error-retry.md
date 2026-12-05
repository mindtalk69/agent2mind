# Task: PH1 — pilot harness shows the remote error and retries a provider 503

Type: core

## Goal
Pilot round 3 (2026-12-05): the HC1 row read `failed` with no reason. The real cause, Gemini
"503 UNAVAILABLE … high demand", was only in the server log. Two changes in `scripts/a2a-pilot-compare.mjs`:

1. **Error text.** `runOne` (~124-126) sets `row.error = status.error || null`, but the A2A adapter's `status()`
   (src/runtimes/a2a.mjs ~543-553) returns the remote message as `detail`, not `error`. When the state is not
   `done`, set `row.error` from `status.error`, else `status.detail`, else null. Cut it to 300 characters.
   The report already prints `state: error`.
2. **Retry on provider overload.** When a run ends `failed` and its error text matches
   `/\b503\b|UNAVAILABLE|high demand|overloaded/i`, dispatch the same task again, up to `retries` more times
   (default 2), waiting `retryDelayMs * 2 ** attempt` before each retry (default `retryDelayMs` 60000, using the
   injected `sleep`). Other failures are not retried. Add `retries` and `retryDelayMs` to `compare()` options and
   `--retries <n>` to the CLI (non-negative integer; invalid → usage error, exit 1).
   Add `attempts` (number of dispatches) to each row and an `Attempts` column to the report table.

Files:
- scripts/a2a-pilot-compare.mjs
- test/a2a-pilot-compare.test.mjs

## Classification and review
- Incorrect-result impact: moderate. Pilot tooling only; nothing in the gate reads it.
- Base: main.

## Acceptance criteria (each a test with a fake adapter, no network)
- [ ] Status `{ state: 'failed', detail: '503 UNAVAILABLE high demand' }` on every call, `retries: 2` → 3 dispatches,
      sleeps of `retryDelayMs`, `2*retryDelayMs`; row `failed`, `attempts: 3`, error contains `503`.
- [ ] Fails with 503 once then `done` with a valid verdict → row has the verdict, `attempts: 2`.
- [ ] `failed` with detail `bad request` → 1 dispatch, no sleep for retry, error `bad request`.
- [ ] `retries: 0` → 1 dispatch.
- [ ] A 400-character detail is cut to 300 characters in the row.
- [ ] Report table has the `Attempts` column.
- [ ] Existing tests keep their assertions (update only the table header/row assertions the new column changes,
      and say so in the commit message); `npm test` green.

## How to verify
```bash
node --check scripts/a2a-pilot-compare.mjs
node --test test/a2a-pilot-compare.test.mjs
npm test
```

## Out of scope
- `src/runtimes/a2a.mjs`, the pilot server, auth, the gate.

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files. No network in tests, no vault/env reads.
