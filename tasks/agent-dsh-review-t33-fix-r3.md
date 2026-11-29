# Task: independent review of claude's t33-fix result

Type: review

## Goal
Review branch `agent/claude/t33-fix` (head 9cd41ad, base 2b37d3c) against its brief `tasks/claude-t33-fix.md` (committed on main) and
AGENTS.md "Current direction" (karpathy-guidelines, rule 10). Verdict accept or reject.

Files:
- tasks/reviews/t33-fix-r3-dsh-review-2026-11-29.md
- tasks/reviews/t33-fix-r3-dsh-review-2026-11-29.verdict.json

## Classification and review
- Base 2b37d3c, head 9cd41ad. Read-only; write only the two report files.

## Scope
- Inspect `git diff 2b37d3c 9cd41ad` and surrounding code; run the brief's "How to verify" and `npm test`; report counts.
- Lead notes: ROUND 3 after your r2 reject (tasks/reviews on agent/dsh/review-t33-fix): B1 POST /api/providers/<id>/key now skips the probe for neverProbed kinds and stores the key (route test through the real server: test/workbuddy-key-route.test.mjs); S1 README section rewritten; N2 test titles; N3 brief files updated on main; N1 kept (help-heading guard now lives in parseModelLine on branch agent/claude/cli-models-cache, reviewed separately). opencode accepted r2. Head 9cd41ad. Implementer 1495/1495.
- Also write the verdict file: `{"verdict":"accept|reject","reviewer":"dsh/<model>","task":"t33-fix","base":"2b37d3c","head":"9cd41ad",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}` (a reject needs at least one blocking finding; an accept none). Write the verdict from YOUR OWN findings: every finding heading in your report appears in the JSON with the same id and severity; never copy another verdict file.
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/t33-fix-r3-dsh-review-2026-11-29.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/t33-fix-r3-dsh-review-2026-11-29.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=dsh branch=agent/dsh/review-t33-fix base=9cd41ad -->
