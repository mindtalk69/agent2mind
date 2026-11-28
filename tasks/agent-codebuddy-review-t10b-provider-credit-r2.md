# Task: independent review of claude's t10b-provider-credit-r2 result

Type: review

## Goal
Review branch `agent/claude/t10b-provider-credit-r2` (head 3af8b1a, base 8eddbc1) against its brief `tasks/T10b-provider-credit.task.json` (on the branch) and
AGENTS.md "Current direction" (karpathy-guidelines, rule 10). Verdict accept or reject.

Files:
- tasks/reviews/t10b-provider-credit-r2-codebuddy-review-2026-11-28.md
- tasks/reviews/t10b-provider-credit-r2-codebuddy-review-2026-11-28.verdict.json

## Classification and review
- Base 8eddbc1, head 3af8b1a. Read-only; write only the two report files.

## Scope
- Inspect `git diff 8eddbc1 3af8b1a` and surrounding code; run the brief's "How to verify" and `npm test`; report counts.
- Lead notes: Round 2 of T10b (brief tasks/T10b-provider-credit.task.json on the branch). Review ONLY git diff 8eddbc1 3af8b1a: fixes for round-1 findings (muse S1 envKey via providerEnvKey; muse S2 OpenRouter leg bounded by Promise.race timeout; codebuddy N1/muse N3 HTTP 402 now status empty -> no-credit block/not-routable; codebuddy N2 cache older than 24h -> unknown/stale; codebuddy N3 tmp file ignored; test/readable.test.mjs exempts the 600 owner-only data/provider-credits.json). Check the timeout cannot leak a timer or a key, 402 cannot misclassify another error, stale logic, exemption is narrow. N4 (unmapped agents get no credit field) intentionally unchanged. Fake fetch only; never call DeepSeek with the key.
- Also write the verdict file: `{"verdict":"accept|reject","reviewer":"codebuddy/<model>","task":"t10b-provider-credit-r2","base":"8eddbc1","head":"3af8b1a",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}` (a reject needs at least one blocking finding; an accept none). Write the verdict from YOUR OWN findings: every finding heading in your report appears in the JSON with the same id and severity; never copy another verdict file.
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/t10b-provider-credit-r2-codebuddy-review-2026-11-28.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/t10b-provider-credit-r2-codebuddy-review-2026-11-28.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=codebuddy branch=agent/codebuddy/review-t10b-provider-credit-r2 base=3af8b1a -->
