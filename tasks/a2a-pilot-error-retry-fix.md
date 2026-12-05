# Task: PH1-fix — retry provider 503s that arrive as call failures

Type: core

## Goal
PH1 gate finding S1 (opencode). In `scripts/a2a-pilot-compare.mjs`:
- `PROVIDER_OVERLOAD` (`/\b503\b|UNAVAILABLE|high demand|overloaded/i`) does not match the adapter code
  `a2a_http_503`, because `_` is a word character, so `\b503\b` fails.
- The dispatch-failure branch builds `{ state: 'failed', error: dispatched?.error || 'dispatch_failed' }` and drops
  `dispatched.detail`.
- `terminalStatus` and the row use `status.error || status.detail`, so a machine code always hides the remote detail.

Change:
1. Match 503 also when it follows `_` or a letter: use `/(?:^|[^0-9])503(?:[^0-9]|$)|UNAVAILABLE|high demand|overloaded/i`.
2. Test the overload pattern against both the error code and the detail joined (`[error, detail].filter(Boolean).join(': ')`),
   for dispatch failures, `ok:false` status results, and failed states.
3. Show that same joined text in `row.error` (still cut to 300 characters).

Files:
- scripts/a2a-pilot-compare.mjs
- test/a2a-pilot-compare.test.mjs

## Classification and review
- Incorrect-result impact: moderate. Pilot tooling only.
- Base: main (PH1 merged).

## Acceptance criteria (each a test with a fake adapter)
- [ ] `dispatch` returns `{ ok: false, error: 'a2a_http_503', detail: 'Service Unavailable' }` twice, then succeeds
      with a valid verdict → `attempts: 3`, row has the verdict.
- [ ] `status` returns `{ ok: false, error: 'a2a_http_503' }` → retried.
- [ ] `dispatch` returns `{ ok: false, error: 'a2a_http_400', detail: 'bad request' }` → 1 attempt, `row.error` is
      `a2a_http_400: bad request`.
- [ ] Detail `request id 15030` (503 inside a longer number) → not retried.
- [ ] PH1 tests keep their assertions (or update only the `row.error` text the join changes, and say so in the commit);
      `npm test` green.

## How to verify
```bash
node --check scripts/a2a-pilot-compare.mjs
node --test test/a2a-pilot-compare.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files. No network in tests.
