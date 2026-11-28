# Credit gate — independent review (codebuddy/hy3, 2026-11-28)

**Verdict: ACCEPT.** Base `a48c1f0`, head `adabb1c`. Reviewed `git diff a48c1f0 adabb1c` (5 files, +114/-2) against `tasks/agent-codex-credit-gate.md` and AGENTS.md "Current direction" rule 10 (karpathy-guidelines). No blocking or should-fix findings; three notes below. No implementation file was modified by this review.

## Checks performed

| Check | Result |
| --- | --- |
| `git diff a48c1f0 adabb1c` | `src/assessment.mjs` (+1), `src/capabilities.mjs` (+3/-1), `src/capacity.mjs` (+17/-1), `test/assessment.test.mjs` (+24), `test/capacity.test.mjs` (+71). All lines trace to the brief; no out-of-scope file touched (`provider-credit.mjs`, `openrouter.mjs`, `fleet-audit.mjs`, `cli.mjs`, `server.mjs`, other `buildCapacity` callers untouched). |
| `node --check src/capacity.mjs && node --check src/capabilities.mjs && node --check src/assessment.mjs` | OK |
| `node --test test/capacity.test.mjs test/assessment.test.mjs` | **52 tests, 52 pass, 0 fail** (0 skipped) |
| `npm test` | **1278 tests, 1278 pass, 0 fail** (0 skipped) |
| Credit step order (code inspection, `src/capacity.mjs:266-305`) | OpenRouter (266-271) → health (272-274) → codex rate (279-287) → credit (288-299) → `data/capacity.json` overrides (300-305). Matches the brief; `empty` beats `ok`/`low` from earlier steps, overrides still win, tested at `test/capacity.test.mjs:144-150`. |
| Exhausted-from-any-source probe (read-only, synthetic `buildCapacity` records fed to `localEligibility`) | codex rate `usedPercent:100` → `exhausted (codex app-server)`; OpenRouter `remaining:0` → `exhausted (OpenRouter credits)`; `providers.openrouter.status:'empty'` → `exhausted (openrouter balance <at>)`; override `tokenHeadroom:'exhausted'` → `exhausted (data/capacity.json)`. In all four, that lane is in `ineligible` with `capacity exhausted (...)`, another lane is proposed. No existing code path was found that expects an exhausted lane to stay eligible: `src/capabilities.mjs:126` already penalises it and `src/capability-registry.mjs:496` already excludes it. |
| No-block probes | `providerCredits` omitted / empty provider map → unchanged capacity (`test/capacity.test.mjs:155-164` deepEqual); stale cache downgraded by `readProviderCredits()` (`src/provider-credit.mjs:91-99`) arrives as `status:'unknown'` and leaves headroom unchanged (probe: lane stays eligible). No `data/provider-credits.json` exists in this worktree, so the real null-cache path was exercised by `buildCapabilities` calls throughout the suite. |
| Assessment gate (`src/assessment.mjs:421`) | Sits next to the `not ready` check (420), inside the "agent exists" branch, uses optional chaining so snapshots without a capacity record are unaffected. `test/assessment.test.mjs:331-353` covers both two-lane (exhausted excluded, `low` proposed) and only-exhausted-lane (`blocked`, `proposed === undefined`) cases. |
| Brief acceptance criteria | All five capacity cases (empty/low/ok/unknown-or-absent/openrouter mapping/override/default-identical) and both assessment cases have named tests; `npm test` and all three `node --check` green. |
| Karpathy rule 10 | Surgical: one option threaded through `buildCapacity`, one cache read at the one `buildCapabilities` call site, one eligibility line, and focused tests. No new dependency, config knob, abstraction, or adjacent refactor. |
| Safety/constraints | No server started (7317/7417 untouched), no external network, no provider key read or printed (only the cache is consumed). |

## Findings

### N1 (note) — All-lanes-exhausted block reports a generic reason in the supervisor summary

`src/assessment.mjs:468` returns `status:'blocked', reasons:['no assigned lane is eligible for this task']` when the shortlist empties, and `src/assessment.mjs:743` builds the operator-facing summary from `local.reasons.join('; ')`; the specific `capacity exhausted (deepseek balance <at>)` string lives only in `out.ineligible` (emitted in the event data at 737). Concrete scenario: every project lane is exhausted, so Hermes blocks the task and the supervisor report reads "no assigned lane is eligible for this task" — an operator reading only the summary cannot tell that credit is the cause. The brief explicitly asks for the existing "no eligible lane" path, so this is an observability note, not a defect.

### N2 (note) — The gate follows capability-snapshot freshness, not the credits cache directly

`src/capabilities.mjs:200` reads `readProviderCredits()` only while building a capabilities snapshot, and `src/assessment.mjs:721` assesses from the persisted `data/capabilities.json` snapshot. Concrete scenario: the credits cache turns `empty` just after a snapshot is generated; until the next capabilities build the lane still carries the old `tokenHeadroom` and remains eligible. The 15-minute snapshot-age guard (`src/assessment.mjs:402-405`) bounds this, and a >24h cache is downgraded to `unknown` rather than blocking, so it fails open only within that window. Scheduled refresh in `server.mjs` is explicitly out of scope for this brief.

### N3 (note) — A future-dated credits cache can still present stale `empty` data as current

`src/provider-credit.mjs:96` accepts `now - at <= maxAgeMs`, which includes negative ages; the new consumer at `src/capacity.mjs:291` turns that `empty` status into an ineligible lane. Concrete scenario: the system clock steps backwards after a refresh (or a cache file with a future `at` is copied in), an old `empty` entry stays "fresh" past 24h and keeps dsh blocked from a balance that may since have been topped up. This is pre-existing T10b behavior in a file the brief forbids touching; recorded here because the gate raises its impact, not as a regression of this diff.

## Areas not verified

- No real `data/provider-credits.json` existed and no live provider call was permitted; `readProviderCredits()`'s real-file behavior was checked by code reading and the existing `test/provider-credit.test.mjs`, not against a real 402/balance response.
- The full `createAssessor().runJob()` block path was not exercised end to end; verification used `localEligibility()` directly (synthetic fleet/caps) plus the unit tests.
- Live deployment latency for gate activation (capabilities refresh cadence) was not measured; `server.mjs` scheduling is out of scope.
- Providers outside `AGENT_BILLING`/openrouter have no cache entry by T10b design, so credit-based gating for them was not evaluated.

## Verdict rationale

The diff implements every acceptance criterion with a minimal, surgical change, all 52 targeted and 1278 full tests pass, and the lead's concerns check out: exhausted from rate/override/provider-credit consistently excludes the lane, the credit step sits before overrides, and missing or stale credit data never blocks. The notes are pre-existing or observability-level and do not break any criterion, so the result is accepted.
