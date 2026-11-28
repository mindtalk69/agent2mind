# Review: T10b provider credit/balance in the fleet audit

- task: T10b-provider-credit, branch `agent/claude/t10b-provider-credit`
- base `590f36d`, head `8eddbc1`
- brief: `tasks/T10b-provider-credit.task.json` (on the branch)
- verdict: **accept** (no blocking findings)

## Scope inspected

`git diff 590f36d 8eddbc1` (8 files, +303/−13) plus surrounding code:
`src/provider-credit.mjs` (new, 86 lines), `src/fleet-audit.mjs`
(`creditOf`, findings, verdict, markdown column), `src/cli.mjs` (audit
`--credits` branch), `src/provider-vault.mjs` (`readProviderKey`,
`fingerprint`), `src/openrouter.mjs` (`refreshCredits`, `keySource`),
`src/capacity.mjs` (openrouter `< 2` low threshold), `src/paths.mjs`,
`.gitignore`, `test/provider-credit.test.mjs` (new),
`test/fleet-audit.test.mjs` (T10b block), `docs/prd/2026-11-27-autonomous-loop.md`
(T10b row).

## Checks performed (all observed, fake fetch only)

- `node --test test/provider-credit.test.mjs test/fleet-audit.test.mjs`:
  30 pass, 0 fail.
- `npm test`: 1263 pass, 0 fail.
- `node src/cli.mjs audit agent2mind` (cache-only, no `--credits`):
  exit 0; header `credits not checked`; dsh lane shows `unknown`;
  unmapped lanes show `—`; no network call (no `data/provider-credits.json`
  in this checkout, `readProviderCredits` returned null).
- Ad-hoc probe (fake fetch, fake key): `TimeoutError` maps to
  `timeout`/`unknown` with no key in the returned object; empty
  `balances: []` maps to `unknown`; negative total maps to `empty`.
- Test key in `test/provider-credit.test.mjs` is a fake `sk-test-…`
  placeholder (34 chars); the 600-cache test asserts the raw file does
  not contain it.
- `grep`: `src/provider-credit.mjs` has zero `console.log`/`console.error`;
  the only outbound key use is the `Authorization: Bearer` header to the
  single constant `DEEPSEEK_BALANCE_URL`.

## Acceptance against the brief

1. DeepSeek balance via `GET https://api.deepseek.com/user/balance` with
   the vault key; OpenRouter via the existing reader; anything else is
   never `ok` — yes. `deepseekCredit` reads the key only through the
   injected `readKey` (default `readProviderKey`), sends it only to the
   balance URL, and `statusFor` returns `unknown` for every non-ok entry.
   Unmapped agents get `credit: null` (no finding, never `ok`).
2. Status taxonomy `empty` (`is_available === false` or best total
   `<= 0`) / `low` (`< 2`) / `ok` / `unknown`; error classes
   (`no-key`, `auth`, `payment-required`, `http-N`, `bad-response`,
   `network`, `timeout`) kept; key and response headers never stored —
   yes, verified line by line in `deepseekCredit`/`openrouterCredit` and
   by the `raw.includes(KEY)` cache assertion.
3. Cache `data/provider-credits.json` holds status, balances,
   fingerprint and time only — yes. Entries spread `fingerprint`, never
   the key; write is tmp-file (`${file}.${pid}.tmp`, mode `0o600`) plus
   `renameSync` (atomic); `.gitignore` covers the file; no live cache
   file is committed.
4. Audit: `no-credit` block + `not-routable`, `low-credit` warn,
   explicit `AGENT_BILLING` (`dsh → deepseek`) with openrouter-by-capacity
   fallback — yes, including the test asserting `empty → not-routable`.
5. CLI: cache read by default, live refresh only with `--credits` — yes
   (`cli.mjs:215`).
6. Fake-fetch tests for ok/low/empty/401/network, key-never-in-cache,
   full suite green — yes (see counts above).

Security pass (lead notes): every return path of `deepseekCredit`
(no-key, network/timeout catch, non-ok, bad-response, ok) carries at
most `{provider, ok, error, fingerprint, at, available, balances}` —
no key, no headers, no body echo. `--json` audit output therefore cannot
leak the key either. `openrouterCredit` drops the key `source` field.
`fingerprint` is a truncated SHA-256 (12 hex), recognition-only.

Karpathy-guidelines (AGENTS.md rule 10): the change is surgical — 86-line
module reusing the `openrouter.mjs` reader shape and the existing
finding/verdict machinery, no new abstractions, no adjacent refactors;
every touched file is in the brief's `Files:` list. The PRD row honestly
marks dispatch-readiness wiring as not-yet (T10c/follow-up).

## Findings

No blocking findings.

- S1 (should-fix, `src/provider-credit.mjs:69`): the default
  `readKey = (id) => readProviderKey(id)` drops the provider `envKey`, so
  a `DEEPSEEK_API_KEY`-only environment (no vault file) reports
  `no-key`/`unknown` while dispatches that resolve the env key succeed —
  a false unknown. Concrete scenario: operator exports the env var per
  the `cliHint` in `provider-kinds.mjs` but never saved the vault file;
  `audit --credits` then marks dsh `credit-unknown` instead of the real
  balance. Fix: default to
  `readProviderKey(id, { envKey: providerEnvKey(...) })` as `cli.mjs:1020`
  does. Not blocking: the brief says "key from the 600 provider vault".
- S2 (should-fix, `src/provider-credit.mjs:69`,
  `src/openrouter.mjs:64`): the OpenRouter leg ignores the injected
  `fetchImpl`/`timeoutMs` — `OR.refreshCredits()` uses the global fetch
  with no `AbortSignal`. Concrete scenario: `openrouter.ai` hangs, so
  `audit --credits` hangs past the 15 s DeepSeek timeout with no way to
  bound it, and the injected-fetch tests cannot cover that leg. Not
  blocking: the brief says to reuse the existing reader, and that is
  what it does.
- N1 (note, `src/provider-credit.mjs:14`): `AGENT_BILLING` pins dsh to
  deepseek ahead of the capacity check, so if dsh were ever repointed at
  an OpenRouter-billed model the audit would check the wrong account.
  Explicit per the brief; just a residual wrong-account risk to revisit
  if dsh's billing ever changes.
- N2 (note, `src/fleet-audit.mjs:246`): an agent whose capacity info is
  missing gets `credit: null` (column `—`, no finding) rather than an
  explicit `credit-unknown` finding. Effect is identical (never `ok`,
  verdict untouched); cosmetic only.
- N3 (note, `src/provider-credit.mjs:50`): a `402` from the balance
  endpoint itself maps to `payment-required` → `unknown`/info, not to
  `empty`/block. Matches the brief's taxonomy; empty-account detection
  rests on `200` + zero balance or `is_available: false` (the observed
  dsh 402 came from chat completions, not this endpoint). Flagging so a
  future 402-on-balance case is not misread as "covered".

## Areas not verified

- Live `audit --credits` round-trip: deliberately not run (lead
  constraint — no real DeepSeek call with the key in this review; lead
  already ran it once: 200, 0.73 USD). Covered only by fake-fetch tests.
- Real-shape compatibility beyond the fabricated `balance_infos`
  payloads (mitigated by the lead's live 200 noted above).
- The `0o600` mode of the operator's real cache file (test asserts mode
  on a tmpdir file; final mode is umask-dependent at creation).
- `timeout` error class has no committed test (only `network` is in the
  matrix test); verified here by probe, not by the suite.
