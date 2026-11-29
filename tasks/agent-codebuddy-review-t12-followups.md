# Task: independent review of copilot's t12-followups result

Type: review

## Goal
Review branch `agent/copilot/t12-followups` (head 7284d89, base e750ce3) against its brief `tasks/agent-copilot-t12-followups.md` (committed on main) and
AGENTS.md "Current direction" (karpathy-guidelines, rule 10). Verdict accept or reject.

Files:
- tasks/reviews/t12-followups-codebuddy-review-2026-11-29.md
- tasks/reviews/t12-followups-codebuddy-review-2026-11-29.verdict.json

## Classification and review
- Base e750ce3, head 7284d89. Read-only; write only the two report files.

## Scope
- Inspect `git diff e750ce3 7284d89` and surrounding code; run the brief's "How to verify" and `npm test`; report counts.
- Lead notes: (1) My brief said a failed backup throws; as a result the prune in a read-only data/ directory now fails closed (EACCES) instead of the round-4 in-place write, and copilot rewrote the r4 test (test/strategy-removed.test.mjs ~line 116) to expect that. Judge whether fail-closed is correct here (loadStrategy swallows it; applyPlan reports it and the marker stays pending) or whether the backup should be skipped when the directory refuses new files so the in-place fallback still works. (2) Check backups never land in the repo data/ during tests and that each automatic prune producing a backup is acceptable (prunes are rare). (3) Error message keeps the fs code.
- Also write the verdict file: `{"verdict":"accept|reject","reviewer":"codebuddy/<model>","task":"t12-followups","base":"e750ce3","head":"7284d89",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}` (a reject needs at least one blocking finding; an accept none). Write the verdict from YOUR OWN findings: every finding heading in your report appears in the JSON with the same id and severity; never copy another verdict file.
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/t12-followups-codebuddy-review-2026-11-29.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/t12-followups-codebuddy-review-2026-11-29.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=codebuddy branch=agent/codebuddy/review-t12-followups base=7284d89 -->
