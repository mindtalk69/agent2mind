# Task: CR1c — camelCase 402 counts as credits; quoted code/diff text does not

Type: core

## Goal
dsh accepted CR1b with two should-fix findings
(`tasks/reviews/credit-classifier-precise-review-2026-12-03.md`, SF1 and SF2). Fix both in
`classifyFailure` / `FAILURE_RULES` (`src/delegation.mjs` ~640-690).

Files:
- src/delegation.mjs
- test/delegation.test.mjs

## Classification and review
- Incorrect-result impact: high. A false `credits` marks a healthy agent dry until the operator clears
  it (CR2); a missed one only escalates, so when in doubt stay conservative (no credits).
- Review depth: high-impact; two independent reviewers.
- Base: main.

## Spec
1. **SF1:** the 402 lookbehind also accepts camelCase and joined forms, case-insensitive:
   `statusCode`, `httpStatusCode`, `status_code`, `httpStatus`, and `HTTPError(402)`. Examples that
   must classify `credits`: `{"statusCode":402}`, `{"httpStatusCode": 402}`, `HTTPError(402)`.
   A bare `(402)` with no marker stays not-credits (too weak).
2. **SF2:** before the provider rules run (`auth` and `credits`), drop lines that are quoted code or
   diff, not runtime output: lines inside fenced code blocks (``` or ~~~), unified-diff lines
   (`+`/`-` followed by a non-`+`/`-` character, `@@ ... @@`, `diff --git`, `+++ `/`--- `), and lines
   containing a regex literal marker `(?<=`, `(?:` or `/i]`. Use one helper for this filter and keep
   the existing test-output guard (`TEST_OUTPUT_RULE`) as it is. Other classes (`rate_limit`,
   `network`, `context`, task rule) still see the full text.
3. No other behavior change.

## Acceptance criteria
- [ ] Tests: the three SF1 examples → `credits`; `(402)` alone → not `credits`.
- [ ] Test (dsh's scenario): a log quoting the credits rule source line plus `HTTP 429 Too Many Requests`
      → `rate_limit`, not `credits`.
- [ ] Tests: `+  'payment required'` diff line, a fenced block quoting `Insufficient credits`, and an
      `@@` hunk with `402 Payment Required` → not `credits`; the same phrase as a plain runtime line
      (`Error: 402 Payment Required`) → `credits`.
- [ ] Existing delegation tests pass unchanged; `npm test` green.

## How to verify
```bash
node --check src/delegation.mjs
node --test test/delegation.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files.
