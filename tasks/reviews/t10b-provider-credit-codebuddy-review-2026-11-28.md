# Independent review — T10b provider credit (codebuddy)

- **Task**: `T10b-provider-credit` — brief `tasks/T10b-provider-credit.task.json` (on the branch)
- **Base**: `590f36d` · **Head**: `8eddbc1` (`agent/claude/t10b-provider-credit`)
- **Reviewer**: codebuddy/hy3 · **Date**: 2026-11-28
- **Verdict**: **accept** (0 blocking, 0 should-fix, 4 notes)

## Scope and method

Read-only review of `git diff 590f36d 8eddbc1` (8 files, +303/-13) and surrounding code:
`src/provider-vault.mjs`, `src/openrouter.mjs`, `src/paths.mjs`, `src/cli.mjs`,
`src/fleet-audit.mjs`, `test/*`, `data/capabilities.json`, `docs/agents/fleet.json`,
`.gitignore`, AGENTS.md rule 10 and `.agents/skills/karpathy-guidelines/SKILL.md`.
No implementation file was changed. No real provider API was called; all live-path
checks used an injected fake `fetch` and an isolated `AGENT2MIND_DATA` copy.

## Checks performed

| Check | Result |
|---|---|
| `node --test test/provider-credit.test.mjs test/fleet-audit.test.mjs` | **30 tests, 30 pass, 0 fail** |
| `npm test` | **1263 tests, 1263 pass, 0 fail** |
| Brief `verify` step 3 (`node src/cli.mjs audit agent2mind --credits`) | Not run against the real API (no external network / lead's instruction); exercised with fake fetch instead — see below |
| CLI `audit agent2mind --json` **without** `--credits` (fake fetch logging every call) | exit 0, **0 fetch calls**; `creditsAt: null`, dsh credit `status: unknown / error: not checked` — no network |
| CLI `audit agent2mind --credits --json` (fake fetch) | exit 0, exactly **2 fetch calls**: `https://api.deepseek.com/user/balance` and `https://openrouter.ai/api/v1/key` — no other host |
| Fake-fetch values 0.73 USD / 49 USD | dsh → `status: low`, finding `low-credit` (warn), detail `0.73 USD`, verdict `ok`; opencode → `status: ok` (OpenRouter 49 USD). Matches the brief's low/warn rule |
| Cache after `--credits` | mode **600** (verified via `fs.statSync`), atomic write via `writeFileSync(tmp, …)` + `renameSync`; top-level keys `at`, `providers`; DeepSeek entry keys `provider, ok, available, balances, fingerprint, at, status` — **no key** |
| Key leakage — cache / returned object / errors / CLI JSON+markdown output | fake key `sk-test-REVIEW-SECRET-abcdef` absent from cache, from `readProviderCredits`/`deepseekCredit` error objects, and from CLI output. Injected extra `key`/`fingerprint` fields in a synthetic cache entry were stripped by `creditOf` (`src/fleet-audit.mjs:246-251`) and absent from `auditMarkdown`. No `console.*` in `src/provider-credit.mjs` |
| Key source and destination | `readKey('deepseek')` → `readProviderKey('deepseek')` → `~/.config/agent2mind/providers/deepseek.key` (exists, mode 600); only used as `Authorization: Bearer` to the fixed `DEEPSEEK_BALANCE_URL` |
| Failure classes | 401/403 → `auth`; 402 → `payment-required`; other non-2xx → `http-<n>`; network/timeout → `network`/`timeout`; 200 with unusable body → `bad-response`; missing key → `no-key`. All return `ok: false` and `statusFor()` → `unknown` — never `ok` |
| Agent→billing mapping vs real data | `dsh` → `deepseek` (explicit `AGENT_BILLING`); `pi`/`opencode` have `capacity.provider: openrouter` in `data/capabilities.json` → `openrouter`; other 11 agents → `null`. No wrong-account path found for the mapped agents |
| Audit verdict rules | `empty` → `no-credit` block + `not-routable` (unit-tested); `low` → `low-credit` warn; `unknown`/`not checked` → `credit-unknown` info. Matches PRD T10b row |
| `.gitignore` | `data/provider-credits.json` present at `.gitignore:12` (`git check-ignore -v` confirms) |
| Karpathy rules (AGENTS.md rule 10) | Diff is surgical: every changed line traces to the brief; no unrelated refactors; no speculative abstractions; success criteria defined and verified by tests |

## Findings

### N1 (note) — a 402 on the balance endpoint stays `ok` at the lane level

`src/provider-credit.mjs:50` classifies HTTP 402 as `payment-required`, and
`src/fleet-audit.mjs:250-251` and the `credit-unknown` branch at
`src/fleet-audit.mjs:331-332` surface it only as an **info** finding, leaving
`verdict: 'ok'` (`src/fleet-audit.mjs:339`). Concrete scenario: if DeepSeek gates
`/user/balance` itself with 402 when the account is in arrears (its chat endpoint
returned 402 for dsh in PRD D5 at -0.02 USD), the exact "empty account = not
routable" case T10b targets would not block the lane. This follows the brief,
which defines `empty` by `is_available: false` or `total <= 0` and requires error
classes to be kept as `unknown`; real endpoint behavior under arrears is unverified.

### N2 (note) — cache has no staleness guard

`src/provider-credit.mjs:84-85` (`readProviderCredits` path used by
`src/cli.mjs:214`) reads the cache unconditionally. Concrete scenario: after the
last `--credits` run, DeepSeek is drained; a later `audit` without `--credits` still
reports the old `ok`/`low` balance and can leave the lane routable. The summary's
`creditsAt` field and the planned weekly T10c refresh make this visible, but the
verdict itself does not age out the balance.

### N3 (note) — atomic-write tmp file is not ignored

`src/provider-credit.mjs:78-80` writes `data/provider-credits.json.<pid>.tmp` before
renaming. A crash between write and rename leaves that file behind; `.gitignore:12`
covers only `data/provider-credits.json`, not the `.tmp` variant. The temp file
contains no key (fingerprint/balances only), so this is a housekeeping risk, not a
secret leak.

### N4 (note) — unmapped agents produce no credit signal at all

`src/fleet-audit.mjs:248` returns `null` for agents without a billing mapping, so no
`credit` field and no credit finding is produced. In the current fleet that is 8 of
10 lanes; their verdict can be `ok` with no balance evidence. This is by design —
the brief maps only `dsh` and OpenRouter-capacity agents and the test asserts it —
but it means "other providers unknown" is expressed as *absence* in the audit, not
as an explicit `unknown` credit status.

## Areas not verified

- **No real DeepSeek API call** (`node src/cli.mjs audit agent2mind --credits` against
  the live vault key) — prohibited by the no-external-network constraint and the
  lead's note. All live-path behavior was exercised with fake fetch only.
- Whether DeepSeek's `/user/balance` returns 200 with a negative total or 402 when
  the account is in arrears (relevant to N1).
- No test asserts key absence specifically in `auditMarkdown` output; this was
  verified manually by injecting a `key` field into a synthetic cache entry.
- Installed/npm deployment where `DATA_DIR` is `${STATE_DIR}/data`: neither this
  module nor the pre-existing `openrouter.mjs` creates that directory before
  writing; not exercised here.
- No dedicated test for a leftover `.tmp` file or cache staleness (N2, N3).

## Verdict rationale

All six brief acceptance items are implemented and verified: the key is read only
from the 600 vault, sent only to `api.deepseek.com`, and absent from cache, return
values, errors, logs and CLI output; failure classes never claim `ok`; the mapping,
verdict rules, cache mode/atomicity, `.gitignore` coverage and no-network audit path
all check out. Tests are green (30 targeted, 1263 total). The four notes are
design/robustness observations, none of which violates the brief, so there is no
blocking or should-fix finding and the result is **accepted**.
