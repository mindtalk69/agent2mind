# Review: T10b provider-credit round 2 (`agent/claude/t10b-provider-credit-r2`)

- Reviewer: muse (independent review of claude's result)
- Base: `8eddbc1`, head: `3af8b1a`
- Brief: `tasks/T10b-provider-credit.task.json` (on the branch; includes orchestrator exception for secrets handling)
- Scope reviewed: ONLY `git diff 8eddbc1 3af8b1a` (5 files). Read-only review; no implementation touched.
- Karpathy lens (AGENTS.md rule 10): think before coding, simplicity first, surgical changes, goal-driven with a verify step.

## Diff summary

| File | Change |
|---|---|
| `src/provider-credit.mjs` | S1: default `readKey` now passes `envKey: providerEnvKey({ kind: id })`; S2: OpenRouter leg bounded by `Promise.race` with `timeoutMs` (default 15000) + `clearTimeout` in `finally`; `statusFor` maps `payment-required` (HTTP 402) to `empty` before the `!ok` check; `readProviderCredits` gains `{ now, maxAgeMs }` (default `CREDITS_MAX_AGE_MS` = 24h) and degrades stale caches to `unknown` |
| `.gitignore` | Ignores `data/provider-credits.json.*.tmp` (the `${file}.${pid}.tmp` write temp) |
| `tasks/T10b-provider-credit.task.json` | Adds `test/readable.test.mjs` to both `files` allowlists |
| `test/provider-credit.test.mjs` | 402 case moved out of the generic table into an explicit `empty` assertion; new tests: 24h stale cache, `DEEPSEEK_API_KEY` env default, hung-OpenRouter timeout |
| `test/readable.test.mjs` | `OWNER_ONLY` exemption for exactly `data/provider-credits.json` |

## Finding-by-finding check

### muse S1 — env key via `providerEnvKey` (fixed, correct)

The default is now `(id) => readProviderKey(id, { envKey: providerEnvKey({ kind: id }) })`.
`providerEnvKey({ kind: 'deepseek' })` falls through `provider.auth` (absent) to
`kindMeta('deepseek').envKey`, which is `'DEEPSEEK_API_KEY'`
([`src/provider-kinds.mjs`](/home/orca/projects/.worktrees/agent2mind/agent-muse-review-t10b-provider-credit-r2/src/provider-kinds.mjs:196)),
and `readProviderKey` prefers the env value over the vault file
([`src/provider-vault.mjs`](/home/orca/projects/.worktrees/agent2mind/agent-muse-review-t10b-provider-credit-r2/src/provider-vault.mjs:55)).
The new test sets `DEEPSEEK_API_KEY` and asserts the `Bearer` header reaches DeepSeek, so the
default path (not just an injected `readKey`) is exercised. Narrow: only the default `readKey`
changed; callers passing their own `readKey` are unaffected.

### muse S2 — OpenRouter leg bounded by timeout (fixed, no leak)

```js
let or = null, timer = null;
const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve({ ok: false, error: 'timeout' }), timeoutMs); });
try { or = await Promise.race([openrouter(), timeout]); } catch (e) { or = { ok: false, error: errorClass(e) }; } finally { clearTimeout(timer); }
```

- Timer cannot leak: `clearTimeout(timer)` runs in `finally` on every path (resolve, reject, throw).
- Key cannot leak: the OpenRouter leg never receives a key; `error: 'timeout'` carries no secret, and `openrouterCredit` maps it to `{ ok: false, error: 'timeout' }` → `statusFor` → `'unknown'` (fail-closed, info only, never `not-routable`).
- The hung-leg test (`openrouter: () => new Promise(() => {})`, `timeoutMs: 50`) completes and asserts `unknown`/`timeout`. The never-settling promise itself stays pending, but nothing references it (no timer, no key, no file handle) — GC-eligible, not a leak.
- Small note (N1 below, non-blocking): that dangling promise keeps its executor closure alive until process exit; trivial and unavoidable for a race-based bound without abort support in `openrouter.mjs`.

### codebuddy N1 / muse N3 — HTTP 402 is `empty`, not `unknown` (fixed, narrow)

`statusFor` checks `entry.error === 'payment-required'` before `!entry.ok`, so only the exact
402-derived class maps to `empty`; 401/403 (`auth`), 5xx (`http-*`), `network`, `no-key`,
`timeout`, `bad-response` still fall through to `unknown`. `fleet-audit.mjs` already turns
`status === 'empty'` into a `no-credit` block finding plus `not-routable` verdict
([`src/fleet-audit.mjs`](/home/orca/projects/.worktrees/agent2mind/agent-muse-review-t10b-provider-credit-r2/src/fleet-audit.mjs:327)), and `unknown` into info-only — so the dsh-in-PRD-D5 case (DeepSeek answers 402 while the lane looks `ready`) now blocks routing, and no other error class can be pulled into `empty` by this branch. The 402 test asserts the key is absent from the entry.

### codebuddy N2 — cache older than 24h is `unknown`/stale (fixed, fail-closed)

Fresh (`now - at <= maxAgeMs`) returns the cache untouched; anything older — including a missing
or unparseable top-level `at` (`Date.parse` → `NaN`, not finite) — is rewritten provider-by-provider
to `status: 'unknown'` with `error: 'stale cache from …'`, preserving the original entries otherwise.
Boundary `<=` means exactly-24h is still fresh, older is stale; sane. Stale → `unknown` → `credit-unknown`
info finding in the audit, never `not-routable`: fail-closed in the safe direction (a stale `ok`
can no longer green-light a dispatch). The test pins fresh-at-1h `ok` and stale-at-25h `unknown`.

### codebuddy N3 — tmp file ignored (fixed, exact)

`.gitignore` adds `data/provider-credits.json.*.tmp`, which matches the writer's
`` `${file}.${process.pid}.tmp` `` exactly. A crashed run between `writeFileSync` and `renameSync`
can no longer leave a tracked-or-lint-visible temp file; the temp itself is still mode `600`.

### Test/readable exemption (narrow, justified)

`OWNER_ONLY` contains exactly one path, `data/provider-credits.json` — the 600 cache the brief
requires to hold key fingerprints (acceptance: "mode 600"). Everything else under
`src`/`data`/`public`/`tools` is still held to world-readable. The brief's `files` list was updated
to include `test/readable.test.mjs`, so the touched test file is in scope.

### N4 — unmapped agents get no credit field (intentionally unchanged, confirmed)

`billingProvider` is untouched by this diff; `creditOf` returns `null` for unlisted agents
([`src/fleet-audit.mjs`](/home/orca/projects/.worktrees/agent2mind/agent-muse-review-t10b-provider-credit-r2/src/fleet-audit.mjs:246)), which yields no credit finding either way. Per lead notes this is deliberate; not a gap in this round.

## Checks performed

- `git diff 8eddbc1 3af8b1a` read in full (5 files, +75/−11); surrounding code inspected via grep: `provider-kinds.mjs` deepseek `envKey`, `provider-vault.mjs` `readProviderKey`, `fleet-audit.mjs` `creditOf` + `empty → no-credit/block + not-routable`.
- `node --test test/provider-credit.test.mjs test/fleet-audit.test.mjs`: 33 pass, 0 fail.
- `npm test`: 1266 pass, 0 fail, 0 skipped.
- Fake fetch only throughout; no live DeepSeek/OpenRouter call made (no key used, no network).
- `git status` confirms I wrote only the two report files; no implementation file touched.

## Findings

No blocking findings. One note:

- **N1 (note)** — `src/provider-credit.mjs:79`: a hung `openrouter()` promise remains pending after the race resolves; it holds no timer, key, or handle, so this is GC-eligible and not a leak, but a future `openrouter.mjs` timeout/abort would remove even the dangling promise. Scenario: OpenRouter hangs forever → audit still completes in `timeoutMs`, cache records `openrouter: unknown/timeout`, process exits normally. No action required.

## Areas not verified

- Live `node src/cli.mjs audit agent2mind --credits` (named in the brief's verify) was NOT run: it performs real provider calls and this review is fake-fetch-only by instruction.
- File mode `600` on a real `data/provider-credits.json` was not observed (no refresh run here); covered by code (`writeFileSync` mode) and existing tests only.
- Round-1 code outside this diff (DeepSeek `AbortSignal.timeout`, fingerprinting, `fleet-audit` wiring) was taken as reviewed; only its interaction with the new branches was re-checked.

## Verdict

**Accept.** All five round-1 findings are fixed narrowly, each with a test; the full suite is green (1266/1266); no scope creep (N4 deliberately untouched, exemption is one file, no other error class affected).
