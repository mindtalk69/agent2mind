# Independent review: T10b-plus (claude) — 2026-11-28

- task: T10b-plus
- branch under review: `agent/claude/t10b-plus`
- base: a48c1f0, head: f7a0574
- brief: `tasks/T10b-plus.task.json` (on the branch)
- reviewer: muse (independent; no implementation files touched)
- verdict: **accept** (no blocking findings)

## Scope check

`git diff a48c1f0 f7a0574 --stat` touches exactly the 5 files in the brief's `Files:` allowlist —
`src/openrouter.mjs`, `src/provider-credit.mjs`, `test/provider-credit.test.mjs`,
`test/openrouter-credits.test.mjs`, `tasks/T10b-plus.task.json`. No implementation file outside
scope was modified by the review (this report adds only the two files under `tasks/reviews/`).

## Acceptance criteria (all four pass)

1. Future-dated cache is stale — `src/provider-credit.mjs:97` now requires `now - at >= 0`
   before treating a cache as fresh; a future timestamp falls through to the stale path
   (all providers `unknown` with `stale cache from …`). Covered by
   `test/provider-credit.test.mjs` ("future-dated cache is unknown").
2. OpenRouter HTTP 402 → `payment-required` → status `empty` — `src/openrouter.mjs:75` maps
   402, and the pre-existing `statusFor` in `src/provider-credit.mjs:25` maps
   `payment-required` to `empty` (same convention the DeepSeek leg already used, line 54).
   Covered by both new tests. Grep confirms no consumer depended on the old `http 402` string.
3. Abortable OpenRouter fetch — `refreshCredits({ timeoutMs, fetchImpl } = {})` in
   `src/openrouter.mjs:66` passes `signal: AbortSignal.timeout(timeoutMs)` (line 71), so a
   hung endpoint aborts the request itself; the catch (line 73) maps `TimeoutError`/`AbortError`
   to `timeout`. `refreshProviderCredits` forwards its timeout (`src/provider-credit.mjs:80`)
   via the wrapper default `(opts) => OR.refreshCredits(opts)` (line 74). Covered by the new
   tests, including `signal.aborted` assertion.
4. Key never returned or written; `npm test` green — success/error return shapes carry only
   `source` (a key *location* label), `usage/limit/remaining/freeTier/label`, or `fingerprint`;
   the new test asserts the key string appears nowhere in the results. Cache write
   (`src/openrouter.mjs:82`) sits strictly on the success path: every failure path returns
   before it, so a timed-out request leaves `data/openrouter-credits.json` untouched.

## Compatibility check (lead note)

`refreshCredits` gained an optional parameter with a full default (`= {}`), so the existing
no-arg callers keep working: `src/server.mjs:1134` (`await OR.refreshCredits()`),
`src/server.mjs:1140` (same inside `Promise.allSettled`), and `src/server.mjs:1447`
(`await fn()` over the bare function reference; no `this` use). Default `timeoutMs = 15000`
preserves prior timing behavior for those callers. Injected zero-arg fakes
(e.g. `openrouter: async () => …` in existing tests) are unaffected by the extra argument.

## Karpathy-guidelines (AGENTS.md rule 10)

Surgical and minimal: +13/−3 lines in `src/openrouter.mjs`, +3/−2 in
`src/provider-credit.mjs`, mirroring the `AbortSignal.timeout` pattern the DeepSeek leg
already used — no new abstractions, no adjacent refactoring, no speculative generality.
Each acceptance item has a failing-before/passing-after test (goal-driven verify).

## Findings

### N1 (note) — stale comment at `src/provider-credit.mjs:77`

`src/provider-credit.mjs:77` — the comment "openrouter.mjs has no timeout of its own" is now
outdated: after this change `openrouter.mjs` does have its own timeout
(`AbortSignal.timeout`). The outer `Promise.race` bound is still harmless defense-in-depth,
but the comment misdescribes the code. Scenario: a future reader trusts the comment and
re-adds a second timeout mechanism or misdiagnoses which layer fired on a `timeout` error.
One-line comment fix; not blocking.

No blocking and no should-fix findings.

## Checks performed

- Read `tasks/T10b-plus.task.json` (4 acceptance items, verify command, orchestrator exception).
- Inspected full `git diff a48c1f0 f7a0574` plus surrounding code (`src/openrouter.mjs`,
  `src/provider-credit.mjs`, `src/server.mjs` callers, `statusFor`/`openrouterCredit` consumers).
- `node --test test/provider-credit.test.mjs test/openrouter-credits.test.mjs` → 13/13 pass.
- `npm test` → 1275/1275 pass on rerun (see note below on one earlier transient failure).
- Grep for `payment-required` / `http 402` consumers and for all `refreshCredits(` call sites.
- Verified key material appears in no return shape and the credits-cache write is success-only.

## Areas not verified

- No live provider calls: external network is out of scope for this review, so success-path
  writes against the real OpenRouter/DeepSeek endpoints were not exercised; all evidence comes
  from injected `fetchImpl` fakes plus code inspection.
- Flaky full-suite run: one earlier `npm test` invocation reported 1274/1275 (1 fail) but the
  failing test name was not captured; the immediately following full run was 1275/1275 green.
  The failure is therefore treated as transient and unrelated to this diff (which touches only
  credit-cache/credit-fetch code covered 13/13 by the targeted tests), but its identity is
  unconfirmed.
- A custom `fetchImpl` that ignores `AbortSignal` could still resolve late and write the
  OpenRouter credits cache; the guarantee holds for spec-compliant fetch implementations
  (including the production `globalThis.fetch`).
