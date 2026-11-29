# Task: independent review of claude's env-shell-safe result

Type: review

## Goal
Review branch `agent/claude/env-shell-safe` (head 64613c6, base a27f11c) against its brief `tasks/claude-env-shell-safe.md` (committed on main) and
AGENTS.md "Current direction" (karpathy-guidelines, rule 10). Verdict accept or reject.

Files:
- tasks/reviews/env-shell-safe-r4-opencode-review-2026-11-29.md
- tasks/reviews/env-shell-safe-r4-opencode-review-2026-11-29.verdict.json

## Classification and review
- Base a27f11c, head 64613c6. Read-only; write only the two report files.

## Scope
- Inspect `git diff a27f11c 64613c6` and surrounding code; run the brief's "How to verify" and `npm test`; report counts.
- Lead notes: ROUND 4 of an orchestrator-written security fix. History: r1 408318a, r2 7e28a1d (codebuddy B1/B2), r3 edb1bb3 (kimi B2/N1), r4 64613c6 (kimi r3 B1: exact-ref forgery -> random per-call marker; opencode B1: env name re-check; kimi N1: README/GUIDE). Diff a27f11c..64613c6. Re-check every earlier finding (codebuddy r1, kimi r1/r3, opencode r3 in tasks/reviews on their branches) and hunt for any remaining unescaped value reaching env.sh, ~/.profile, ~/.bashrc or an eval. Implementer 1441/1441.
- Also write the verdict file: `{"verdict":"accept|reject","reviewer":"opencode/<model>","task":"env-shell-safe","base":"a27f11c","head":"64613c6",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}` (a reject needs at least one blocking finding; an accept none). Write the verdict from YOUR OWN findings: every finding heading in your report appears in the JSON with the same id and severity; never copy another verdict file.
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/env-shell-safe-r4-opencode-review-2026-11-29.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/env-shell-safe-r4-opencode-review-2026-11-29.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=opencode branch=agent/opencode/review-env-shell-safe base=64613c6 -->
