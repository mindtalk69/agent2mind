# Task: independent review of qwen's should-fix-rule result

Type: review

## Goal
Review branch `agent/qwen/should-fix-rule` (head ef7a9ce, base 289541a) against its brief `tasks/agent-qwen-should-fix-rule.md` (committed on main) and
AGENTS.md "Current direction" (karpathy-guidelines, rule 10). Verdict accept or reject.

Files:
- tasks/reviews/should-fix-rule-review-2026-11-28.md
- tasks/reviews/should-fix-rule-review-2026-11-28.verdict.json

## Classification and review
- Base 289541a, head ef7a9ce. Read-only; write only the two report files.

## Scope
- Inspect `git diff 289541a ef7a9ce` and surrounding code; run the brief's "How to verify" and `npm test`; report counts.
- Lead notes: the rule matches AGENTS.md rule 4 (reviewer first) and the PRD T29 row; no contradiction with other sections of docs/orchestration-policy.md (blocking/re-review wording at ~434-441); TEMPLATE.md line is placed in Review evidence; nothing else changed.
- Also write the verdict file: `{"verdict":"accept|reject","reviewer":"agy/<model>","task":"should-fix-rule","base":"289541a","head":"ef7a9ce",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}` (a reject needs at least one blocking finding; an accept none).
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/should-fix-rule-review-2026-11-28.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/should-fix-rule-review-2026-11-28.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=agy branch=agent/agy/review-should-fix-rule base=ef7a9ce -->
