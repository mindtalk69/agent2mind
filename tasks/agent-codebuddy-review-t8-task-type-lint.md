# Task: independent review of copilot's t8-task-type-lint result

Type: review

## Goal
Review branch `agent/copilot/t8-task-type-lint` (head fffeafa, base 09b418c) against its brief `tasks/agent-copilot-t8-task-type-lint.md` (committed on main) and
AGENTS.md "Current direction" (karpathy-guidelines, rule 10). Verdict accept or reject.

Files:
- tasks/reviews/t8-task-type-lint-codebuddy-review-2026-11-29.md
- tasks/reviews/t8-task-type-lint-codebuddy-review-2026-11-29.verdict.json

## Classification and review
- Base 09b418c, head fffeafa. Read-only; write only the two report files.

## Scope
- Inspect `git diff 09b418c fffeafa` and surrounding code; run the brief's "How to verify" and `npm test`; report counts.
- Lead notes: (1) Lead finding to confirm: normalizePlan (src/plan.mjs:164) sets taskType to '' when absent; declaredTypes() pushes '' so a capabilities-only task gets a blocking task-type-unknown for "". Check the input contract the brief gave (normalized plan tasks) and say whether this is blocking. (2) Tasks without a files array are skipped entirely, so their unknown types are not reported - judge. (3) gate-push scope escalation on (new file) entries is a known false positive. (4) This module is not wired into validatePlan yet (the lead does that after T2 merges).
- Also write the verdict file: `{"verdict":"accept|reject","reviewer":"codebuddy/<model>","task":"t8-task-type-lint","base":"09b418c","head":"fffeafa",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}` (a reject needs at least one blocking finding; an accept none). Write the verdict from YOUR OWN findings: every finding heading in your report appears in the JSON with the same id and severity; never copy another verdict file.
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/t8-task-type-lint-codebuddy-review-2026-11-29.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/t8-task-type-lint-codebuddy-review-2026-11-29.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=codebuddy branch=agent/codebuddy/review-t8-task-type-lint base=fffeafa -->
