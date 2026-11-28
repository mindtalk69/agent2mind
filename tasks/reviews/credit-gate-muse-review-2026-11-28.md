# Independent review: codex credit-gate (T10c gate part)

- reviewer: muse/muse-spark-1.3 (independent; own findings, own verdict file)
- task brief: `tasks/agent-codex-credit-gate.md` (on main)
- base: `a48c1f0`, head: `adabb1c` (`agent/codex/credit-gate`, 1 commit)
- scope: read-only review; only the two report files written
- verdict: **accept** (no blocking findings)

## What the branch does (5 files, +114/-2)

- `src/capacity.mjs`: `buildCapacity` takes `providerCredits = null`, maps each agent to its
  paying account via `billingProvider`, and applies the credit step after the OpenRouter/health/codex
  steps and before the `data/capacity.json` overrides. `empty` forces `exhausted` + reason;
  `low` downgrades unless already `exhausted`; `ok` upgrades only from `unknown`. Additive
  `credit: { provider, status, at } | null` per record; default `null` keeps today's behaviour.
- `src/capabilities.mjs`: `buildCapabilities` passes `providerCredits: readProviderCredits()`.
  Nothing else changes.
- `src/assessment.mjs:421`: `localEligibility` marks `capacity.tokenHeadroom === 'exhausted'`
  ineligible with reason `capacity exhausted (<tokenSource>)`, next to the `not ready` check.
- `test/capacity.test.mjs` (+71) and `test/assessment.test.mjs` (+24): cover empty/low/ok/unknown,
  OpenRouter mapping, override-wins, omitted-credits identity, stronger-signal preservation,
  exhausted-proposes-other and only-exhausted-lane-blocked.

## Checks performed (all observed, this session, on head adabb1c)

1. `node --check` on `src/capacity.mjs`, `src/capabilities.mjs`, `src/assessment.mjs`: pass.
2. `node --test test/capacity.test.mjs test/assessment.test.mjs`: 52/52 pass.
3. `npm test`: 1277/1278 pass. The single failure is `test/scan-async.test.mjs:140`
   ("server stays responsive during cold/refresh scans", `cold cheap route waited for a child
   process`), which touches none of the five changed files; re-run alone it passes 6/6, so it is
   an unrelated timing flake under full-suite load, not a regression.
4. Step order verified by reading `src/capacity.mjs:259-304`: OpenRouter (266-271) -> health
   (272-274) -> codex rate (279-287) -> credit (288-299) -> overrides (300-304). Matches the brief.
5. `readProviderCredits()` semantics verified by reading `src/provider-credit.mjs:91-99`
   (untouched T10b file): missing/unparseable cache returns `null` (so `buildCapabilities` passes
   `null` providers and nothing changes); a cache older than 24h is returned with every status
   rewritten to `unknown`, which the new code explicitly ignores. No block from old data.
6. Exhausted-from-any-source makes a lane ineligible: codex 100% used (`capacity.mjs:156,280`),
   OpenRouter remaining 0 (`capacity.mjs:269`), `data/capacity.json` usedPercent >= 100
   (`capacity.mjs:303`), and provider `empty` (`capacity.mjs:291`) all converge on
   `tokenHeadroom === 'exhausted'`, the single value `localEligibility` gates on. No existing path
   relied on exhausted lanes staying eligible: the only other consumer is the advisory `-30`
   ranking penalty (`capabilities.mjs:126`), which still applies harmlessly before the gate.
7. `low` stays eligible confirmed: no `low` check in `localEligibility`; the assessment test
   proposes the `low` lane over the `exhausted` one.
8. Karpathy rules (rule 10): the diff is surgical — every hunk traces to a brief clause, no
   adjacent refactors, no new abstractions, no out-of-scope files touched (`provider-credit.mjs`,
   `openrouter.mjs`, `cli.mjs`, `server.mjs`, `planner.mjs` untouched as required).

## Findings

### N1 (note) — `src/capabilities.mjs:142`: recommendations still rank exhausted lanes
`recommendFromCapabilities` filters only on enabled/ready/dispatchable, so an exhausted lane can
still appear as a ranked recommendation (with the `-30` penalty at line 126). Harmless because
`localEligibility` is the dispatch gate and it now excludes such lanes; scenario: Hermes shows an
exhausted lane in a recommendation list but the assessment marks it ineligible. No change requested;
noted so a future reader does not mistake a ranked row for routability.

### N2 (note) — `src/cli.mjs:353`: `assign`/`workplan` capacity paths do not pass providerCredits
`cli.mjs` (lines 353, 489) and `src/planner.mjs:19` call `buildCapacity` without `providerCredits`,
so the default `null` applies and those views never see the credit signal. This is exactly what the
brief orders ("the other `buildCapacity` callers" are out of scope), and the delegation gate in
`src/delegation.mjs` has no `exhausted` check by design of this task. Scenario: `node src/cli.mjs
assign` could propose a lane whose provider account is empty, while the Hermes assessment path
blocks it. Accepting as intended scope; a follow-up task should wire the same signal there if the
assign path is meant to agree.

## Areas not verified

- Live end-to-end with a real `data/provider-credits.json` cache and an actual dispatch (no
  external network and no dispatch from a review lane; covered instead by unit tests with synthetic
  caches plus code reading of the cache reader).
- Full-suite green in one run (1277/1278; the one failure is the unrelated scan-async timing flake
  described above, green 6/6 in isolation).
