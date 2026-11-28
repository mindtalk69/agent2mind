# Task: independent review of claude's t12-assignment-source result

Type: review

## Goal
Review branch `agent/claude/t12-assignment-source` (head caf5585, base bac6d5a) against its brief `tasks/T12-assignment-source.task.json` (on the branch) and
AGENTS.md "Current direction" (karpathy-guidelines, rule 10). Verdict accept or reject.

Files:
- tasks/reviews/t12-assignment-source-codex-review-2026-11-29.md
- tasks/reviews/t12-assignment-source-codex-review-2026-11-29.verdict.json

## Classification and review
- Base bac6d5a, head caf5585. Read-only; write only the two report files.

## Scope
- Inspect `git diff bac6d5a caf5585` and surrounding code; run the brief's "How to verify" and `npm test`; report counts.
- Lead notes: Orchestrator exception (config writer + cross-cutting), record tasks/T12-assignment-source.task.json on the branch. Lead checked: npm test 1345/1345; in-memory plan with agent2mind apply=true and the real strategy (agents: [opencode]) keeps all 10 fleet.json lanes (was: 1), CLAUDE.md table lists 10, maxConcurrent recomputed. Check: (1) mergeFleet keeps unlisted lanes verbatim except ready/dispatchable refreshed from scan - any field that should be refreshed too or must not be?; (2) removal flow end to end: Projects Remove -> projects[name].removed -> Apply drops the lane -> loadStrategy forgets the removal; assign clears it; (3) a listed agent still gets strategy settings on Apply (pre-existing, e.g. opencode lane name/provider fields change) - flag if you think T12 must also stop that; (4) Projects tab pending rule (public/app.js renderProjects); (5) global laneBlock(s) unchanged; (6) no fleet.json written by tests outside tmp.
- Also write the verdict file: `{"verdict":"accept|reject","reviewer":"codex/<model>","task":"t12-assignment-source","base":"bac6d5a","head":"caf5585",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}` (a reject needs at least one blocking finding; an accept none). Write the verdict from YOUR OWN findings: every finding heading in your report appears in the JSON with the same id and severity; never copy another verdict file.
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/t12-assignment-source-codex-review-2026-11-29.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/t12-assignment-source-codex-review-2026-11-29.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=codex branch=agent/codex/review-t12-assignment-source base=caf5585 -->
