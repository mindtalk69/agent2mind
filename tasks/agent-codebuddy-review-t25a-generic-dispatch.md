# Task: independent review of codex's t25a-generic-dispatch result

Type: review

## Goal
Review branch `agent/codex/t25a-generic-dispatch` (head a8fb620, base 4b1c85d) against its brief `tasks/agent-codex-t25a-generic-dispatch.md` (committed on main) and
AGENTS.md "Current direction" (karpathy-guidelines, rule 10). Verdict accept or reject.

Files:
- tasks/reviews/t25a-generic-dispatch-codebuddy-review-2026-11-29.md
- tasks/reviews/t25a-generic-dispatch-codebuddy-review-2026-11-29.verdict.json

## Classification and review
- Base 4b1c85d, head a8fb620. Read-only; write only the two report files.

## Scope
- Inspect `git diff 4b1c85d a8fb620` and surrounding code; run the brief's "How to verify" and `npm test`; report counts.
- Lead notes: Shell executed on every dispatch once installed as root. Implementer: 10/10 dispatch tests, 1440/1440, no skips here. Lead check: the copy generated from the real /usr/local/bin/agent-dispatch diffs exactly as the brief's 3 snippets. Look for: set -euo pipefail traps (local+assignment in case branch, command substitution exit codes), word-splitting/globbing of tpl and flags (is pathname expansion of a template token a risk? should the copy set -f around it?), agent-id regex vs agent2mind envVar mapping, whether a built-in agent can be shadowed, anchors that could match the wrong case line, the CLI never writing the root file. gate-push escalated test_skipped (conditional skip when the real dispatcher is absent; allowed by the brief) - confirm it is conditional.
- Also write the verdict file: `{"verdict":"accept|reject","reviewer":"codebuddy/<model>","task":"t25a-generic-dispatch","base":"4b1c85d","head":"a8fb620",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}` (a reject needs at least one blocking finding; an accept none). Write the verdict from YOUR OWN findings: every finding heading in your report appears in the JSON with the same id and severity; never copy another verdict file.
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/t25a-generic-dispatch-codebuddy-review-2026-11-29.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/t25a-generic-dispatch-codebuddy-review-2026-11-29.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=codebuddy branch=agent/codebuddy/review-t25a-generic-dispatch base=a8fb620 -->
