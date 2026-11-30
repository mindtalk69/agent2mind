# Task: classify codebuddy (Tencent) quota errors (P2)

Type: tail

## Goal
`classifyFailure` in `src/delegation.mjs` (FAILURE_RULES, ~line 645) misses codebuddy's own error wording, so a
codebuddy quota failure can land in `unknown`. Real lines from `~/.codebuddy/logs` (2026-11-28/29):
`"error_category":"quota","error_subcategory":"quota_balance_exhausted","http_status_code":429` and
"usage exceeds frequency limit"; Tencent also documents `quota_token_limit`, error 20097 "month allocated quota exceeded",
and "tpm rate limit". Plan `tasks/tencent-provider.plan.json` r1, task P2.

Files:
- src/delegation.mjs
- test/delegation.test.mjs

## Spec
- `credits` rule (checked BEFORE rate_limit, as today) also matches: `quota_balance_exhausted`, `month allocated quota exceeded`, `\b20097\b`.
  So a log with `quota_balance_exhausted ... 429` classifies as credits (quota gone until refresh), not rate_limit.
- `rate_limit` rule also matches: `frequency limit`, `quota_token_limit`, `tpm rate limit` (the last already matches `rate.?limit`; add a test anyway).
- Keep every existing match and the rule order; keep the regexes case-insensitive. Add a short comment naming the source (codebuddy logs 2026-11-28/29, Tencent Token Plan docs).

## Acceptance criteria
- [ ] Tests for each new phrase with the expected class, including the full quota_balance_exhausted JSON line above -> credits and "usage exceeds frequency limit" (no 429 in the text) -> rate_limit.
- [ ] A test that existing samples (Anthropic 429 "Limit resets", OpenRouter 402, dns error) still classify as before.
- [ ] New tests fail on the base commit; `npm test` green.

## How to verify
```bash
node --test test/delegation.test.mjs && npm test
```

## Constraints
- Only the two files above. No network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
