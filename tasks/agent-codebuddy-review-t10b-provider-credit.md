# Task: independent review of claude's t10b-provider-credit result

Type: review

## Goal
Review branch `agent/claude/t10b-provider-credit` (head 8eddbc1, base 590f36d) against its brief `tasks/T10b-provider-credit.task.json` (on the branch) and
AGENTS.md "Current direction" (karpathy-guidelines, rule 10). Verdict accept or reject.

Files:
- tasks/reviews/t10b-provider-credit-codebuddy-review-2026-11-28.md
- tasks/reviews/t10b-provider-credit-codebuddy-review-2026-11-28.verdict.json

## Classification and review
- Base 590f36d, head 8eddbc1. Read-only; write only the two report files.

## Scope
- Inspect `git diff 590f36d 8eddbc1` and surrounding code; run the brief's "How to verify" and `npm test`; report counts.
- Lead notes: Orchestrator exception (secrets): brief is tasks/T10b-provider-credit.task.json (on the branch). SECURITY focus: key read only via readProviderKey, sent only to api.deepseek.com, never in cache/return/errors/logs (check every return path and the CLI output); cache file mode/atomic write; is .gitignore covering it; failure classes never claim ok; unknown never treated as ok; agent->billing mapping explicit (dsh->deepseek, openrouter by capacity provider) - wrong-account risk?; audit verdict rules for no-credit/low/unknown; audit without --credits makes no network call. Do NOT call the real DeepSeek API with the key (lead already did once: 200, 0.73 USD); fake fetch only.
- Also write the verdict file: `{"verdict":"accept|reject","reviewer":"codebuddy/<model>","task":"t10b-provider-credit","base":"590f36d","head":"8eddbc1",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}` (a reject needs at least one blocking finding; an accept none). Write the verdict from YOUR OWN findings: every finding heading in your report appears in the JSON with the same id and severity; never copy another verdict file.
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/t10b-provider-credit-codebuddy-review-2026-11-28.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/t10b-provider-credit-codebuddy-review-2026-11-28.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=codebuddy branch=agent/codebuddy/review-t10b-provider-credit base=8eddbc1 -->
