# Task: an empty provider account blocks dispatch (PRD T10c, gate part)

Type: core

## Goal
T10b (`src/provider-credit.mjs`, merged 53ae564) knows when a provider account is empty: the cache
`data/provider-credits.json` holds per-provider `status` (`ok` | `low` | `empty` | `unknown`), and
`readProviderCredits()` already turns a cache older than 24h into `unknown`. Only the audit shows it;
the Hermes assessment still assigns work to a lane whose account is empty (dsh showed `ready` while
DeepSeek answered 402). Make the capacity record carry the account state, and make the assessment
treat an exhausted lane as ineligible.

Files:
- src/capacity.mjs
- src/capabilities.mjs
- src/assessment.mjs
- test/capacity.test.mjs
- test/assessment.test.mjs

## Scope
- In scope:
  1. `buildCapacity` (src/capacity.mjs:243) takes a new option `providerCredits = null` (the object
     `readProviderCredits()` returns: `{ at, providers: { <id>: { status, balances, at, error? } } }`).
     For each agent, `billingProvider({ id: a.id, capacity: { provider: prov.provider } })`
     (import from `./provider-credit.mjs`) names the paying account. When that provider has an entry:
     - `empty` → `tokenHeadroom = 'exhausted'`, `reasons.push('<provider> account empty')`
     - `low` → `tokenHeadroom = 'low'` (unless it is already `exhausted`)
     - `ok` → `tokenHeadroom = 'ok'` only if it is still `unknown`
     - `unknown` → leave everything as it is
     `tokenSource = '<provider> balance <entry.at>'` whenever the credit entry set the value. Add an
     additive field `credit: { provider, status, at } | null` to each record. Apply this step after
     the OpenRouter and health steps and before the `data/capacity.json` overrides (an operator
     override still wins). Default `null` means today's behaviour exactly: existing tests stay unchanged.
  2. `buildCapabilities` (src/capabilities.mjs:193) passes `providerCredits: readProviderCredits()`
     (import from `./provider-credit.mjs`) into `buildCapacity`. Nothing else in that file changes.
  3. `localEligibility` (src/assessment.mjs:391): an agent whose `capacity.tokenHeadroom === 'exhausted'`
     is ineligible with reason `capacity exhausted (<capacity.tokenSource>)`, next to the existing
     `not ready` check (line 420). `low` stays eligible (it is already a ranking penalty in
     capabilities.mjs:126). An exhausted lane must therefore never be the proposed lane, and when it
     is the only eligible lane the assessment is `blocked` with that reason (the existing
     "no eligible lane" path).
- Out of scope - do NOT touch: src/provider-credit.mjs, src/openrouter.mjs (T10b+), src/fleet-audit.mjs,
  src/cli.mjs, src/server.mjs (the scheduled refresh is a separate task), the other `buildCapacity`
  callers (cli.mjs, planner.mjs), fleet.json/env.sh.

## Acceptance criteria
- [ ] capacity tests: dsh with `providers.deepseek.status` empty → `exhausted`, reason and
      `credit.status 'empty'`; low → `low`; ok → `ok`; unknown or no entry → unchanged; an
      openrouter-provider agent maps to `providers.openrouter`; a `data/capacity.json`-style override
      still wins; `providerCredits` omitted → identical output to today.
- [ ] assessment test: two eligible lanes for a task, one with `capacity.tokenHeadroom 'exhausted'` →
      it is in `ineligible` with the reason and the other is proposed; only the exhausted lane →
      status `blocked`.
- [ ] `npm test` green; `node --check` on changed files.

## How to verify
```bash
node --check src/capacity.mjs && node --check src/capabilities.mjs && node --check src/assessment.mjs
node --test test/capacity.test.mjs test/assessment.test.mjs
npm test
```

## Constraints
No new dependencies. Never read or print a provider key (only the cache, which has none).
Follow `.agents/skills/karpathy-guidelines/SKILL.md`. Budget: project default. Reviewers: codebuddy + muse.
