# Task: independent review of dsh's review-policy result

Type: review

## Goal
Review branch `agent/dsh/review-policy` (head 1a97a4e, base 289541a) against its brief `tasks/agent-dsh-review-policy.md` (committed on main) and
AGENTS.md "Current direction" (karpathy-guidelines, rule 10). Verdict accept or reject.

Files:
- tasks/reviews/review-policy-review-2026-11-28.md
- tasks/reviews/review-policy-review-2026-11-28.verdict.json

## Classification and review
- Base 289541a, head 1a97a4e. Read-only; write only the two report files.

## Scope
- Inspect `git diff 289541a 1a97a4e` and surrounding code; run the brief's "How to verify" and `npm test`; report counts.
- Lead notes: each of the 5 rules in the brief is implemented and tested (implementer excluded, role reviewer first, 2 reviewers for high impact or security, second reviewer from a different provider/agent family, shortfall reported not hidden); pure function, never throws, no I/O; works with the real docs/agents/fleet.json lane shape; dsh's first core task in this project.
- Also write the verdict file: `{"verdict":"accept|reject","reviewer":"codebuddy/<model>","task":"review-policy","base":"289541a","head":"1a97a4e",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}` (a reject needs at least one blocking finding; an accept none).
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/review-policy-review-2026-11-28.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/review-policy-review-2026-11-28.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=codebuddy branch=agent/codebuddy/review-review-policy base=1a97a4e -->
