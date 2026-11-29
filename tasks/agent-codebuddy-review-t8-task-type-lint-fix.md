# Task: independent review of copilot's t8-task-type-lint-fix result

Type: review

## Goal
Review branch `agent/copilot/t8-task-type-lint-fix` (head 4ea7e9f, base fffeafa) against its brief `tasks/agent-copilot-t8-task-type-lint-fix.md` (committed on main) and
AGENTS.md "Current direction" (karpathy-guidelines, rule 10). Verdict accept or reject.

Files:
- tasks/reviews/t8-task-type-lint-fix-codebuddy-review-2026-11-29.md
- tasks/reviews/t8-task-type-lint-fix-codebuddy-review-2026-11-29.verdict.json

## Classification and review
- Base fffeafa, head 4ea7e9f. Read-only; write only the two report files.

## Scope
- Inspect `git diff fffeafa 4ea7e9f` and surrounding code; run the brief's "How to verify" and `npm test`; report counts.
- Lead notes: Round 2 of T8. Round 1 findings: codebuddy B1/muse S1 (normalized empty taskType flagged unknown), N2/N1 (files-less tasks skipped). Check both are fixed with tests, nothing else changed; review the full module (base of round 1 is the parent of agent/copilot/t8-task-type-lint).
- Also write the verdict file: `{"verdict":"accept|reject","reviewer":"codebuddy/<model>","task":"t8-task-type-lint-fix","base":"fffeafa","head":"4ea7e9f",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}` (a reject needs at least one blocking finding; an accept none). Write the verdict from YOUR OWN findings: every finding heading in your report appears in the JSON with the same id and severity; never copy another verdict file.
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/t8-task-type-lint-fix-codebuddy-review-2026-11-29.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/t8-task-type-lint-fix-codebuddy-review-2026-11-29.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=codebuddy branch=agent/codebuddy/review-t8-task-type-lint-fix base=4ea7e9f -->
