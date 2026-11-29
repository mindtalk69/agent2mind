# Task: independent review of claude's env-shell-safe result

Type: review

## Goal
Review branch `agent/claude/env-shell-safe` (head 7e28a1d, base a27f11c) against its brief `tasks/claude-env-shell-safe.md` (committed on main) and
AGENTS.md "Current direction" (karpathy-guidelines, rule 10). Verdict accept or reject.

Files:
- tasks/reviews/env-shell-safe-r2-codebuddy-review-2026-11-29.md
- tasks/reviews/env-shell-safe-r2-codebuddy-review-2026-11-29.verdict.json

## Classification and review
- Base a27f11c, head 7e28a1d. Read-only; write only the two report files.

## Scope
- Inspect `git diff a27f11c 408318a` and surrounding code; run the brief's "How to verify" and `npm test`; report counts.
- Lead notes: ROUND 2 after your reject (tasks/reviews/env-shell-safe-codebuddy-review-2026-11-29.md on branch agent/codebuddy/review-env-shell-safe): B1 fixed at the MUSE_FLAGS call site in buildPlan (provider exports intentionally contain $(cat ...) vault references, so the guard is not in queueDot); B2 modelFlag+effort validated; N2 marker cleared; N1 kept (old single-line message is asserted by test/strategy.test.mjs:64). Re-check B1/B2 and look for any other sourced sink. Security review of an orchestrator-written fix. Look for bypasses: other strategy fields that reach env.sh or other sourced/eval'd files unescaped (provider exports, lane flags, catalog, goose config, replaceOrAppend dot-file writes in buildPlan); whether single quotes or other chars matter inside double quotes; whether rejecting existing operator values could break a save (check data/strategy.json shapes, not the live file contents); the validate/env duplication. Implementer tests 1437/1437.
- Also write the verdict file: `{"verdict":"accept|reject","reviewer":"codebuddy/<model>","task":"env-shell-safe","base":"a27f11c","head":"7e28a1d",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}` (a reject needs at least one blocking finding; an accept none). Write the verdict from YOUR OWN findings: every finding heading in your report appears in the JSON with the same id and severity; never copy another verdict file.
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/env-shell-safe-r2-codebuddy-review-2026-11-29.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/env-shell-safe-r2-codebuddy-review-2026-11-29.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=codebuddy branch=agent/codebuddy/review-env-shell-safe base=408318a -->
