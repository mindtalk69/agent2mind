# Task: independent review of codex's jev-evidence result

Type: review

## Goal
Review branch `agent/codex/jev-evidence` (head 4c160b4, base 91df8b8) against its brief `tasks/agent-codex-jev-evidence.md` (committed on main) and
AGENTS.md "Current direction" (karpathy-guidelines, rule 10). Verdict accept or reject.

Files:
- tasks/reviews/jev-evidence-muse-review-2026-11-28.md
- tasks/reviews/jev-evidence-muse-review-2026-11-28.verdict.json

## Classification and review
- Base 91df8b8, head 4c160b4. Read-only; write only the two report files.

## Scope
- Inspect `git diff 91df8b8 4c160b4` and surrounding code; run the brief's "How to verify" and `npm test`; report counts.
- Lead notes: decision gate (high impact, 2 reviewers): registry candidates AND lane summary both reach the payload within the 12k budget, canRunConfiguredModel/ready/modelMatch never trimmed; history matches by lane type via canonicalTypes; lane capabilities and pinned model present; thresholds, verdict rules, endpoint and question wording unchanged except pointing at existing fields. Lead live A/B on 3 decisions: codex wrong->best (conf 0->0.48, inScope 0.16->0.62), codebuddy escalate->accept (0.60/0.85), qwen inScope 0.21->0.73. Check nothing secret (keys, tokens, env) can enter the larger payload.
- Also write the verdict file: `{"verdict":"accept|reject","reviewer":"muse/<model>","task":"jev-evidence","base":"91df8b8","head":"4c160b4",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}` (a reject needs at least one blocking finding; an accept none).
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/jev-evidence-muse-review-2026-11-28.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/jev-evidence-muse-review-2026-11-28.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=muse branch=agent/muse/review-jev-evidence base=4c160b4 -->
