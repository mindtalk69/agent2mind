# Task: a credits failure needs a provider-shaped signal; cooldown default in one place (CR1b)

Type: core

## Goal
CR1 (merged 6bbd1ee) marks an agent dry for 6 hours after a `credits` failure. Reviews flagged two follow-ups:
- **dsh A6:** `classifyFailure` (`src/delegation.mjs` ~653) checks the provider rules **before** the task rule, and the
  `credits` regex matches bare `\b402\b` and `billing` anywhere in the last 200 KB of the log. A worker whose test
  output or code mentions "402" or "billing" (e.g. this repo's own billing/credits tests) is classified `credits`, its
  task is reassigned and a healthy agent is excluded for 6 hours.
- **dsh A5 / muse B1:** the 6-hour default lives only in `creditFailureCapacity`'s parameter (`src/capacity.mjs` ~242);
  `ASSESSMENT_DEFAULTS` (`src/assessment.mjs` ~52) has no `creditCooldownHours`, so the value is not visible with the
  other assessor defaults.

Files:
- src/delegation.mjs
- src/assessment.mjs
- test/delegation.test.mjs
- test/assessment-recovery-budget.test.mjs

## Spec
1. Tighten the `credits` rule to provider-shaped signals only: `402` must appear as an HTTP/status/error code
   (e.g. `status 402`, `HTTP 402`, `(status 402`, `"http_status": 402`, `402 Payment Required`), and `billing` only in a
   provider phrase (`billing hard limit`, `billing details`, `check your billing`, `billing_not_active`, or similar).
   Keep every other existing credits phrase (`payment required`, `insufficient credits|funds|balance|quota`,
   `quota_balance_exhausted`, `usage balance exhausted`, code 20097, ...). Add `usage balance exhausted` (grok's 2026-12-02
   message) if it is not covered.
2. When the log also matches the task rule (failing tests, `# fail N`, assertion errors) **and** the only credits match
   is in test output rather than a provider error line, prefer `task`. Simplest acceptable rule: if the task rule matches
   and the credits match comes from a line that also looks like test output (`not ok`, `AssertionError`, `expected`,
   `actual`, a test file path), classify as `task`.
3. Add `creditCooldownHours: 6` to `ASSESSMENT_DEFAULTS` and use it as the source of the default (the capacity function
   may keep its own parameter default but must receive the config value).
4. No other change.

## Acceptance criteria
- [ ] Test (fails on main): a log with `not ok 12 - billing totals` / `AssertionError: expected 402` and `# fail 1` →
      class `task`, not `credits`.
- [ ] Test: grok's real message `API error (status 402 Payment Required): Grok Build usage balance exhausted` → `credits`;
      `insufficient_quota`/`quota_balance_exhausted`/code 20097 cases still `credits`.
- [ ] Test: `ASSESSMENT_DEFAULTS.creditCooldownHours === 6`, and an assessor created with `config.creditCooldownHours: 2`
      uses 2.
- [ ] Existing delegation and recovery tests pass; `node --check` on changed files; `npm test` green.

## How to verify
```bash
node --test test/delegation.test.mjs test/assessment-recovery-budget.test.mjs && npm test
```

## Constraints
- Only the files above. No new dependency. Do not read `~/.config/agent2mind/`.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
