# T10b provider credit — Round 2 independent review (codebuddy/hy3, 2026-11-28)

**Verdict: ACCEPT.** Base `8eddbc1`, head `3af8b1a`. Scope: `git diff 8eddbc1 3af8b1a` only (5 files, +75/-11), plus surrounding code needed to trace the six round-1 fixes. No blocking or should-fix findings; three notes below.

## Checks performed

| Check | Result |
| --- | --- |
| `git diff 8eddbc1 3af8b1a` | 5 files: `.gitignore`, `src/provider-credit.mjs`, `tasks/T10b-provider-credit.task.json`, `test/provider-credit.test.mjs`, `test/readable.test.mjs` |
| `node --test test/provider-credit.test.mjs test/fleet-audit.test.mjs` | **33 tests, 33 pass, 0 fail** (0 skipped) |
| `npm test` | **1266 tests, 1266 pass, 0 fail** (0 skipped) |
| CLI `audit . --credits` with sanitized env (see unverified) | exit 0; 10 lanes, 0 ok / 0 stale / 10 not-routable (all lanes lack live-model evidence in the sanitized home); credit entries `no-key`/`no key` → `unknown`; cache written mode 600, no key in file |
| Timeout probe (`openrouter: () => new Promise(() => {})`, `timeoutMs: 20`) | returns `{ok:false, error:'timeout', status:'unknown'}` in ~20 ms; active handles 1 → 1 after 60 ms (no leaked timer); cache contains no key |
| Late-rejection probe (OR rejects 40 ms after a 10 ms timeout) | no `unhandledRejection`; result stays `timeout`/`unknown` |
| 402 isolation probe (fake fetch, HTTP 200/401/402/403/429/500) | `ok` / `auth`→unknown / `payment-required`→**empty** / `auth`→unknown / `http-429`→unknown / `http-500`→unknown; only literal 402 maps to empty |
| Stale probe | `now = at + 24h` → still `ok`; `at + 24h + 1ms` → `unknown` with `stale cache from ...`; balances retained but status downgraded |
| `git check-ignore` | `data/provider-credits.json.12345.tmp` (code-generated shape) ignored; `data/other.json.123.tmp` and `data/provider-credits.json.tmp` not ignored — pattern is narrow |
| Code inspection of `OWNER_ONLY` | exact `path.relative` Set membership on `data/provider-credits.json`; every other `.json`/`.mjs` under `src`, `data`, `public`, `tools` still checked; `.tmp` files are skipped by `EXT` anyway |
| Karpathy-guidelines rule 10 check | diff is surgical: each changed line maps to one of the six round-1 fixes; no adjacent refactor, no new configuration surface, tests added for each behavioral change |

No live provider call was made: `DEEPSEEK_API_KEY` / `OPENROUTER_API_KEY` were unset and state/home/data pointed at empty temp dirs for the CLI run; every other probe used a fake fetch.

## Round-1 fix disposition

| Round-1 item | Verdict on diff |
| --- | --- |
| muse S1 — envKey | `src/provider-credit.mjs:73` now passes `{ envKey: providerEnvKey({ kind: id }) }`; `deepseek` resolves to `DEEPSEEK_API_KEY` (`provider-kinds.mjs:201`). Test at `test/provider-credit.test.mjs:103` confirms default reader sends `Bearer <env key>`. |
| muse S2 — OpenRouter hang | `src/provider-credit.mjs:78-80` races `openrouter()` against a `setTimeout`, clears the timer in `finally`. Probe confirms no timer and no key leak; error classified `timeout` → `status unknown`. |
| codebuddy N1 / muse N3 — HTTP 402 | `src/provider-credit.mjs:25` maps `payment-required` to `empty` ahead of the generic `!ok → unknown`; `fleet-audit.mjs:327-340` already turns `empty` into a `no-credit` **block** and `not-routable`. Probe confirms 401/403/429/500/network stay `unknown`. |
| codebuddy N2 — stale cache | `src/provider-credit.mjs:91-99` returns every provider as `status:'unknown'` with a `stale cache from ...` error when `at` is older than 24 h or unparseable. Test at `test/provider-credit.test.mjs:91` covers fresh + stale. |
| codebuddy N3 — tmp file | `.gitignore:13` adds `data/provider-credits.json.*.tmp`, matching the `${file}.${pid}.tmp` name written at `src/provider-credit.mjs:84`. |
| readable exemption | `test/readable.test.mjs:14,30` exempts exactly one owner-only runtime cache; probe confirms no other path is exempted. |
| N4 (unmapped agents) | Intentionally unchanged: `billingProvider` returns null for codex/copilot, `fleet-audit.mjs:246-252` yields `credit: null` and no credit finding; covered by `test/fleet-audit.test.mjs:461-463`. |

## Findings

### N1 — Timeout bounds the audit but does not abort the OpenRouter request (note)

`src/provider-credit.mjs:80` — `Promise.race` stops the audit from waiting, but `openrouter()` (i.e. `OR.refreshCredits()` in `src/openrouter.mjs:64-77`) has no signal and keeps running; `clearTimeout` only removes the wrapper timer. Concrete scenario: OpenRouter hangs past `timeoutMs`, the audit finishes reporting `openrouter: unknown/timeout`, then the fetch completes 30 s later and `refreshCredits()` writes a freshly timestamped `data/openrouter-credits.json` that looks current to `OR.creditsCache()`. Impact is a misleading secondary cache, not a leaked timer or key; aborting would require changing `openrouter.mjs`, which is outside this diff.

### N2 — Future-dated cache is treated as fresh (note)

`src/provider-credit.mjs:96` — `now - at <= maxAgeMs` accepts negative ages, so any `at` in the future passes the freshness check. Concrete scenario: NTP steps the system clock backwards after a refresh (or a cache file is copied in with a future `at`), and `readProviderCredits()` keeps returning the pre-rollback `ok`/`low` status — including for an account that has since become empty — instead of downgrading to `unknown`. Adding a lower bound (`at <= now`) would fail safe; probability is low and the literal "older than 24h" requirement is met, so this is a note, not a blocker.

### N3 — OpenRouter's literal HTTP 402 still maps to `unknown`, not `empty` (note)

`src/provider-credit.mjs:63` — `openrouterCredit()` passes `credits.error` through verbatim, and `OR.refreshCredits()` produces `'http 402'` (`src/openrouter.mjs:68`), which `statusFor()` does not recognise as `payment-required`. Concrete scenario: if OpenRouter's `/key` endpoint returns 402 for an exhausted account, an agent whose `capacity.provider === 'openrouter'` gets `credit-unknown` (info) and stays routable instead of `no-credit` (block). The normal OpenRouter empty-credit signal, `limit_remaining: 0` with HTTP 200, *is* mapped to `empty` and was verified by probe; PRD D5's 402 case is DeepSeek-specific, so this is coverage advice rather than a round-2 regression.

## Areas not verified

- No real provider responses: by constraint all calls used fake fetch; the exact DeepSeek 402 body/status and OpenRouter behaviour under a real key were not exercised.
- The brief's literal command `node src/cli.mjs audit agent2mind --credits` could not resolve the project name in this worktree (`audit: no fleet.json at .../agent2mind/docs/agents/fleet.json`); the equivalent `audit . --credits` was used with keys unset and temp data/state/home dirs. Project-name resolution is unrelated to this diff.
- `test/readable.test.mjs`'s exemption was checked by code inspection and the temp-ignore probes, not against an actual mode-600 `data/provider-credits.json` placed in the repo (read-only constraint).
- No verification of behaviour after the aborted-by-timeout OpenRouter call eventually resolves (beyond the late-rejection probe in the checks table).

## Verdict rationale

All six round-1 fixes are present, narrowly implemented, and covered by passing tests; the timeout leaves no timer or key behind and 402 does not absorb other error classes. The three notes are hardening/coverage suggestions that do not break any acceptance criterion, so the result is accepted.
