# Task: independent review of plan tencent-provider (P3)

Type: review

## Goal
Review branch `claude/tencent-provider` (base deb154d = main, head f56d211): P1 qwen (provider kind workbuddy -> tencent),
P2 dsh (codebuddy quota error classes) and the lead's follow-up commit renaming the remaining WorkBuddy text
(src/notices.mjs, src/agents.mjs, comments, tests, README/GUIDE/HANDOFF). Against `tasks/tencent-provider.plan.json` r1
and the briefs `tasks/agent-qwen-tencent-provider-kind.md`, `tasks/agent-dsh-codebuddy-quota-errors.md`. Verdict accept or reject.

Files:
- tasks/reviews/tencent-provider-codebuddy.md
- tasks/reviews/tencent-provider-codebuddy.verdict.json

## Classification and review
- Impact moderate (provider registry + recovery routing). Base deb154d, head f56d211. Read-only; write only the two report files.

## Scope
- Inspect `git diff deb154d f56d211` and run `npm test` (lead: 1556/1556; gate-push accept 0.91 for P1 and P2).
- Check: an existing providers.json with kind `workbuddy` or `codebuddy` loads as `tencent` and keeps id, key file, env names and any agent binding (provider-registry canonicalKind, provider-adapters supports check, strategy bindings); a Tencent key is never sent to any endpoint under any of the three names (vault, discovery, registration, /api/providers key route); no remaining user-visible "WorkBuddy" except where explaining the old name; icon path renamed and catalog references it.
- P2: rule order (credits before rate_limit) means the real codebuddy line `"error_category":"quota","error_subcategory":"quota_balance_exhausted","http_status_code":429` is credits; "frequency limit" alone is rate_limit; no existing sample changed class; the new patterns cannot false-match normal worker output (e.g. a log line that just mentions "billing" or "20097" in a file path).
- Verdict file: `{"verdict":"accept|reject","reviewer":"codebuddy/<model>","task":"tencent-provider","base":"deb154d","head":"f56d211",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}` (reject needs a blocking finding; accept none). From YOUR OWN findings only.
- Out of scope - do NOT touch: any implementation or test file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/tencent-provider-codebuddy.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/tencent-provider-codebuddy.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network; never read a provider key. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
