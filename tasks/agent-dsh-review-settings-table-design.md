# Task: independent review of muse's settings-table-design result

Type: review

## Goal
Review branch `agent/muse/settings-table-design` (head b50b354, base 4b1c85d) against its brief `tasks/agent-muse-settings-table-design.md` (committed on main) and
AGENTS.md "Current direction" (karpathy-guidelines, rule 10). Verdict accept or reject.

Files:
- tasks/reviews/settings-dsh-review-2026-11-29.md
- tasks/reviews/settings-dsh-review-2026-11-29.verdict.json

## Classification and review
- Base 4b1c85d, head b50b354. Read-only; write only the two report files.

## Scope
- Inspect `git diff 16c368f b50b354` and surrounding code; run the brief's "How to verify" and `npm test`; report counts.
- Lead notes: Review the WHOLE Settings change: the redesign 7ac3a57 (agy rejected it: tasks/reviews/settings-redesign-agy-review-2026-11-29.md), muse's fix round (tasks/agent-muse-settings-redesign-fix.md) and muse's table-design round (tasks/agent-muse-settings-table-design.md - the operator's screenshot spec: 3 columns Role | Provider/Model | Action, icon toggle top-right, live cfg values, footer with real state only). Diff 4b1c85d..head. Implementer 1461/1461. Check every agy finding is fixed, the table matches the design list item by item, Test/Test all never save or apply, all innerHTML strings escaped, keyboard/aria, light and dark. If possible open the dashboard on a spare port (A2M_FLEET_AUDIT=off, never 7317/7417) and describe the table.
- Also write the verdict file: `{"verdict":"accept|reject","reviewer":"dsh/<model>","task":"settings-table-design","base":"4b1c85d","head":"b50b354",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}` (a reject needs at least one blocking finding; an accept none). Write the verdict from YOUR OWN findings: every finding heading in your report appears in the JSON with the same id and severity; never copy another verdict file.
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/settings-dsh-review-2026-11-29.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/settings-dsh-review-2026-11-29.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=dsh branch=agent/dsh/review-settings-table-design base=b50b354 -->
