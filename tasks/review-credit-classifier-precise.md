# Task: review of CR1b (credits failure needs a provider-shaped signal)

Type: review

## Goal
Review branch `agent/codex/credit-classifier-precise-fix-r386960cd0c0e2fa3` (head 39bc5d2, base 926cd3e; CR1b d76b65e plus a
fixture-only fix round) against `tasks/credit-classifier-precise.md` and `-fix.md`. Verdict accept or reject. Live
evidence: on 2026-12-03 a kimi review run was classified `credits` from the word "billing" (signal `billing`) and kimi
was marked dry for 6 h; this change is meant to stop that.

Files:
- tasks/reviews/credit-classifier-precise-review-2026-12-03.md
- tasks/reviews/credit-classifier-precise-review-2026-12-03.verdict.json

## Scope
- Inspect `git diff 926cd3e 39bc5d2` (`classifyFailure` and `FAILURE_RULES` in `src/delegation.mjs`, `ASSESSMENT_DEFAULTS`).
  Run the brief's verify (lead run: 82/82 focused, 1712/1712 `npm test`).
- Check: every real provider credits message still classifies `credits` (grok `status 402 Payment Required ... usage balance
  exhausted`, OpenAI `insufficient_quota`, OpenRouter 402, DeepSeek `Insufficient Balance`, Tencent 20097 /
  `quota_balance_exhausted`); test output, code or review text mentioning 402/billing does not; the lookbehind regex is
  valid in Node and not catastrophic on 200 KB logs; the task/test-output line rule cannot hide a real provider error
  that appears alongside failing tests; `creditCooldownHours` default and override both work.
- Verdict JSON: `{"verdict":"accept|reject","reviewer":"<agent>/<model>","task":"credit-classifier-precise","base":"926cd3e","head":"39bc5d2",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}`. A reject needs at least one blocking finding; an accept has none.
- Out of scope, do NOT touch: any implementation or test file.

## Acceptance criteria
- [ ] A verdict with findings (file:line, scenario), checks performed and areas not verified.

## How to verify
```bash
test -s tasks/reviews/credit-classifier-precise-review-2026-12-03.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/credit-classifier-precise-review-2026-12-03.verdict.json"))'
```

## Constraints
- Read-only apart from the two report files. Do not read `~/.config/agent2mind/`. No servers. No network.
