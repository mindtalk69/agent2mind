# Task: independent review of claude's env-shell-safe result

Type: review

## Goal
Review branch `agent/claude/env-shell-safe` (head edb1bb3, base a27f11c) against its brief `tasks/claude-env-shell-safe.md` (committed on main) and
AGENTS.md "Current direction" (karpathy-guidelines, rule 10). Verdict accept or reject.

Files:
- tasks/reviews/env-shell-safe-r3-opencode-review-2026-11-29.md
- tasks/reviews/env-shell-safe-r3-opencode-review-2026-11-29.verdict.json

## Classification and review
- Base a27f11c, head edb1bb3. Read-only; write only the two report files.

## Scope
- Inspect `git diff a27f11c edb1bb3` and surrounding code; run the brief's "How to verify" and `npm test`; report counts.
- Lead notes: ROUND 3 of an orchestrator-written security fix (earlier: codebuddy r1 reject B1/B2 fixed in r2 7e28a1d; kimi r1 reject B1 = same as codebuddy B1, B2 provider envLine trusted any $( prefix, N1 closing brace - fixed in r3 edb1bb3). Diff base a27f11c to head edb1bb3. Re-check all previous findings and hunt for any other unescaped value that reaches a sourced file (env.sh, ~/.profile, ~/.bashrc) or an eval. Implementer tests 1440/1440.
- Also write the verdict file: `{"verdict":"accept|reject","reviewer":"opencode/<model>","task":"env-shell-safe","base":"a27f11c","head":"edb1bb3",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}` (a reject needs at least one blocking finding; an accept none). Write the verdict from YOUR OWN findings: every finding heading in your report appears in the JSON with the same id and severity; never copy another verdict file.
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/env-shell-safe-r3-opencode-review-2026-11-29.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/env-shell-safe-r3-opencode-review-2026-11-29.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=opencode branch=agent/opencode/review-env-shell-safe base=edb1bb3 -->
