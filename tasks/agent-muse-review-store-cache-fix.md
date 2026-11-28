# Task: independent review of copilot's store-cache-fix result

Type: review

## Goal
Review branch `agent/copilot/store-cache-fix` (head c977620, base a620968) against its brief `tasks/agent-copilot-store-cache-fix.md` (committed on main) and
AGENTS.md "Current direction" (karpathy-guidelines, rule 10). Verdict accept or reject.

Files:
- tasks/reviews/store-cache-r2-muse-review-2026-11-28.md
- tasks/reviews/store-cache-r2-muse-review-2026-11-28.verdict.json

## Classification and review
- Base a620968, head c977620. Read-only; write only the two report files.

## Scope
- Inspect `git diff a620968 c977620` and surrounding code; run the brief's "How to verify" and `npm test`; report counts.
- Lead notes: round 2 after muse REJECT B1 (same-inode truncate-and-rewrite larger read as append) + dsh N2 (same-size rewrite within one mtime tick): fingerprint of the bytes before offset checked on the growth and unchanged paths, full reload on mismatch, cheap when nothing changed (one small read, no re-parse); tests for both scenarios. This round ran on mai-code-2 (round 1 on GPT-6.1-Terra); judge it the same way. Review the full T13c diff 0574304..head too.
- Also write the verdict file: `{"verdict":"accept|reject","reviewer":"muse/<model>","task":"store-cache-fix","base":"a620968","head":"c977620",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}` (a reject needs at least one blocking finding; an accept none). Write the verdict from YOUR OWN findings: every finding heading in your report appears in the JSON with the same id and severity; never copy another verdict file.
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/store-cache-r2-muse-review-2026-11-28.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/store-cache-r2-muse-review-2026-11-28.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=muse branch=agent/muse/review-store-cache-fix base=c977620 -->
