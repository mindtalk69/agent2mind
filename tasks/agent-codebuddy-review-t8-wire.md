# Task: independent review of claude's t8-wire result

Type: review

## Goal
Review branch `agent/claude/t8-wire` (head 26b2808, base 3f643ae) against its brief `tasks/agent-copilot-t8-task-type-lint.md` (wiring step) (committed on main) and
AGENTS.md "Current direction" (karpathy-guidelines, rule 10). Verdict accept or reject.

Files:
- tasks/reviews/t8-wire-codebuddy-review-2026-11-29.md
- tasks/reviews/t8-wire-codebuddy-review-2026-11-29.verdict.json

## Classification and review
- Base 3f643ae, head 26b2808. Read-only; write only the two report files.

## Scope
- Inspect `git diff 3f643ae 26b2808` and surrounding code; run the brief's "How to verify" and `npm test`; report counts.
- Lead notes: Small orchestrator integration: wires src/task-type-lint.mjs (merged T8) into validatePlan in src/plan.mjs (5 lines) plus test/plan-task-type-lint.test.mjs. Check: blocking/advisory mapping and the finding() severity argument; no import cycle; whether any existing plan record or test plan uses a task type outside the known set that this now blocks (search data/ plan stores read-only and the tests); whether reviewer-gate tasks (taskType review, origin reviewer-gate) pass the lint.
- Also write the verdict file: `{"verdict":"accept|reject","reviewer":"codebuddy/<model>","task":"t8-wire","base":"3f643ae","head":"26b2808",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}` (a reject needs at least one blocking finding; an accept none). Write the verdict from YOUR OWN findings: every finding heading in your report appears in the JSON with the same id and severity; never copy another verdict file.
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/t8-wire-codebuddy-review-2026-11-29.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/t8-wire-codebuddy-review-2026-11-29.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=codebuddy branch=agent/codebuddy/review-t8-wire base=26b2808 -->
