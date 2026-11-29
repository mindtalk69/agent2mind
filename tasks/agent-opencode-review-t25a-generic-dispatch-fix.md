# Task: independent review of codex's t25a-generic-dispatch-fix result

Type: review

## Goal
Review branch `agent/codex/t25a-generic-dispatch-fix` (head 7bee026, base 4b1c85d) against its brief `tasks/agent-codex-t25a-generic-dispatch-fix.md` (committed on main) and
AGENTS.md "Current direction" (karpathy-guidelines, rule 10). Verdict accept or reject.

Files:
- tasks/reviews/t25a-generic-dispatch-fix-opencode-review-2026-11-29.md
- tasks/reviews/t25a-generic-dispatch-fix-opencode-review-2026-11-29.verdict.json

## Classification and review
- Base 4b1c85d, head 7bee026. Read-only; write only the two report files.

## Scope
- Inspect `git diff a8fb620 7bee026` and surrounding code; run the brief's "How to verify" and `npm test`; report counts.
- Lead notes: Review T25a (agent/codex/t25a-generic-dispatch) plus its fix round (this branch): briefs tasks/agent-codex-t25a-generic-dispatch.md and -fix.md; dsh's reject is tasks/reviews/t25a-generic-dispatch-dsh-review-2026-11-29.md. Diff from the T25a base 4b1c85d. Implementer 1442/1442. Lead check: copy generated from the real /usr/local/bin/agent-dispatch differs only by the helper, the run_agent fallback (now with local -; set -f), the cmd_run fallback and export -f ... run_template. Verify the child-shell test really reproduces cmd_run's bash -c path, set -euo pipefail safety, no root write.
- Also write the verdict file: `{"verdict":"accept|reject","reviewer":"opencode/<model>","task":"t25a-generic-dispatch-fix","base":"4b1c85d","head":"7bee026",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}` (a reject needs at least one blocking finding; an accept none). Write the verdict from YOUR OWN findings: every finding heading in your report appears in the JSON with the same id and severity; never copy another verdict file.
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/t25a-generic-dispatch-fix-opencode-review-2026-11-29.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/t25a-generic-dispatch-fix-opencode-review-2026-11-29.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=kimi branch=agent/kimi/review-t25a-generic-dispatch-fix base=7bee026 -->
