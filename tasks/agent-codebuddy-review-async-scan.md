# Task: independent review of codex's async-scan result

Type: review

## Goal
Review branch `agent/codex/async-scan` (head c4b8514, base 34fdd29) against its brief `tasks/agent-codex-async-scan.md`
and AGENTS.md "Current direction" (karpathy-guidelines rule 10). Verdict accept or reject.

Files:
- tasks/reviews/async-scan-review-2026-11-28.md

## Classification and review
- Base 34fdd2937cd07fa682fed97f3db64bfe0d9aad95, head c4b8514. Read-only; write only the report.

## Scope
- Inspect `git diff 34fdd29 c4b8514` and surrounding code; run the brief's "How to verify" commands and `npm test`; report counts.
- Lead notes to check: an explicit ?refresh=1 now returns the cached snapshot on first call instead of awaiting the fresh scan; live view uses the 15 s state cache instead of the old 5 s liveScan; any race when two refreshes overlap; capabilities snapshot still written (server.mjs ~199).
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings (blocking | should-fix | note) with file:line and a concrete scenario.
- [ ] Checks performed, test counts, areas not verified.

## How to verify
```bash
test -s tasks/reviews/async-scan-review-2026-11-28.md
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=codebuddy branch=agent/codebuddy/review-async-scan base=c4b8514 -->
