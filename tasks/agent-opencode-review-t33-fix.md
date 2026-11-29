# Task: independent review of claude's t33-fix result

Type: review

## Goal
Review branch `agent/claude/t33-fix` (head e1795b2, base 2b37d3c) against its brief `tasks/claude-t33-fix.md` (committed on main) and
AGENTS.md "Current direction" (karpathy-guidelines, rule 10). Verdict accept or reject.

Files:
- tasks/reviews/t33-fix-opencode-review-2026-11-29.md
- tasks/reviews/t33-fix-opencode-review-2026-11-29.verdict.json

## Classification and review
- Base 2b37d3c, head e1795b2. Read-only; write only the two report files.

## Scope
- Inspect `git diff 2b37d3c e1795b2` and surrounding code; run the brief's "How to verify" and `npm test`; report counts.
- Lead notes: ROUND 2 after your reject (tasks/reviews/t33-workbuddy-<you>-review-2026-11-29.md on main). Fixes: B1 tracked data/agents.json codebuddy entry committed (only that entry; verified on a clean worktree 20/20); dsh S1 workbuddy registration stores the key and returns accepted with 'not tested against an endpoint' (no fetch); dsh N1 README/GUIDE; dsh N2 test rejects help headings; opencode N1 canBind canonicalKind. T33 was already merged and pushed on the operator's approval before your verdicts; this fix is merged locally, push waits for you. Diff base = old T33 head, head = this branch. Implementer 1494/1494.
- Also write the verdict file: `{"verdict":"accept|reject","reviewer":"opencode/<model>","task":"t33-fix","base":"2b37d3c","head":"e1795b2",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}` (a reject needs at least one blocking finding; an accept none). Write the verdict from YOUR OWN findings: every finding heading in your report appears in the JSON with the same id and severity; never copy another verdict file.
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/t33-fix-opencode-review-2026-11-29.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/t33-fix-opencode-review-2026-11-29.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=opencode branch=agent/opencode/review-t33-fix base=e1795b2 -->
