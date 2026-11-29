# Task: independent review of claude's cli-models-cache result

Type: review

## Goal
Review branch `agent/claude/cli-models-cache` (head d47a19f, base 8ea59e4) against its brief `tasks/claude-cli-models-cache.md` (committed on main) and
AGENTS.md "Current direction" (karpathy-guidelines, rule 10). Verdict accept or reject.

Files:
- tasks/reviews/cli-models-cache-opencode-review-2026-11-29.md
- tasks/reviews/cli-models-cache-opencode-review-2026-11-29.verdict.json

## Classification and review
- Base 8ea59e4, head d47a19f. Read-only; write only the two report files.

## Scope
- Inspect `git diff 8ea59e4 d47a19f` and surrounding code; run the brief's "How to verify" and `npm test`; report counts.
- Lead notes: Small orchestrator bug fix in src/scan.mjs cliModels/cliModelsAsync/parseModelLine. Check: a line ending in ':' is dropped (could a real model id end with ':'?); cache entries carry parse mode and a mismatch is a miss AND not a fallback; behaviour change: an empty cached list within TTL now re-runs the listing (was: returned []) - acceptable? async and sync paths identical. Implementer 1495/1495.
- Also write the verdict file: `{"verdict":"accept|reject","reviewer":"opencode/<model>","task":"cli-models-cache","base":"8ea59e4","head":"d47a19f",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}` (a reject needs at least one blocking finding; an accept none). Write the verdict from YOUR OWN findings: every finding heading in your report appears in the JSON with the same id and severity; never copy another verdict file.
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/cli-models-cache-opencode-review-2026-11-29.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/cli-models-cache-opencode-review-2026-11-29.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=opencode branch=agent/opencode/review-cli-models-cache base=d47a19f -->
