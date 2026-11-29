# Task: independent review of claude's env-shell-safe result

Type: review

## Goal
Review branch `agent/claude/env-shell-safe` (head f9ed2f1, base a27f11c) against its brief `tasks/claude-env-shell-safe.md` (committed on main) and
AGENTS.md "Current direction" (karpathy-guidelines, rule 10). Verdict accept or reject.

Files:
- tasks/reviews/env-shell-safe-r5-dsh-review-2026-11-29.md
- tasks/reviews/env-shell-safe-r5-dsh-review-2026-11-29.verdict.json

## Classification and review
- Base a27f11c, head f9ed2f1. Read-only; write only the two report files.

## Scope
- Inspect `git diff a27f11c f9ed2f1` and surrounding code; run the brief's "How to verify" and `npm test`; report counts.
- Lead notes: ROUND 5 after your r4 reject (tasks/reviews/env-shell-safe-r4-dsh-review-2026-11-29.md on agent/dsh/review-env-shell-safe-r4): E1 envLine now drops any value with CR/LF (sink-level, before escaping); E2 regression test for the export-name re-check; E3/E4/E5 notes kept (E5 HANDOFF is written at merge time). opencode accepted r4. Diff a27f11c..f9ed2f1; focus on r4..r5 and confirm nothing else reaches a sourced file unescaped. Implementer 1442/1442.
- Also write the verdict file: `{"verdict":"accept|reject","reviewer":"dsh/<model>","task":"env-shell-safe","base":"a27f11c","head":"f9ed2f1",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}` (a reject needs at least one blocking finding; an accept none). Write the verdict from YOUR OWN findings: every finding heading in your report appears in the JSON with the same id and severity; never copy another verdict file.
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/env-shell-safe-r5-dsh-review-2026-11-29.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/env-shell-safe-r5-dsh-review-2026-11-29.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=dsh branch=agent/dsh/review-env-shell-safe base=f9ed2f1 -->
