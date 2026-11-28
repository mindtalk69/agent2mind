# Task: independent review of muse's notices-followups-fix result

Type: review

## Goal
Review branch `agent/muse/notices-followups-fix` (head 13a7bff, base 6b3fc30) against its brief `tasks/agent-muse-notices-followups-fix.md` (committed on main) and
AGENTS.md "Current direction" (karpathy-guidelines, rule 10). Verdict accept or reject.

Files:
- tasks/reviews/notices-followups-fix-codex-review-2026-11-29.md
- tasks/reviews/notices-followups-fix-codex-review-2026-11-29.verdict.json

## Classification and review
- Base 6b3fc30, head 13a7bff. Read-only; write only the two report files.

## Scope
- Inspect `git diff 6b3fc30 13a7bff` and surrounding code; run the brief's "How to verify" and `npm test`; report counts.
- Lead notes: Round 2 (small): fixes codex B1/dsh N1 (route test fixture finished time relative to now), codex S1/dsh N2 (CSS check matches full selectors; lead verified deleting only the default .atomic-overflow.has-notice-alert rule fails the test), dsh N3 (header comment). npm test 1346/1346. Review only this fix diff.
- Also write the verdict file: `{"verdict":"accept|reject","reviewer":"codex/<model>","task":"notices-followups-fix","base":"6b3fc30","head":"13a7bff",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}` (a reject needs at least one blocking finding; an accept none). Write the verdict from YOUR OWN findings: every finding heading in your report appears in the JSON with the same id and severity; never copy another verdict file.
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/notices-followups-fix-codex-review-2026-11-29.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/notices-followups-fix-codex-review-2026-11-29.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=codex branch=agent/codex/review-notices-followups-fix base=13a7bff -->
