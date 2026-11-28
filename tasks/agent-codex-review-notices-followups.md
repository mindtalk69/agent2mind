# Task: independent review of muse's notices-followups result

Type: review

## Goal
Review branch `agent/muse/notices-followups` (head 6b3fc30, base bac6d5a) against its brief `tasks/agent-muse-notices-followups.md` (committed on main) and
AGENTS.md "Current direction" (karpathy-guidelines, rule 10). Verdict accept or reject.

Files:
- tasks/reviews/notices-followups-codex-review-2026-11-29.md
- tasks/reviews/notices-followups-codex-review-2026-11-29.verdict.json

## Classification and review
- Base bac6d5a, head 6b3fc30. Read-only; write only the two report files.

## Scope
- Inspect `git diff bac6d5a 6b3fc30` and surrounding code; run the brief's "How to verify" and `npm test`; report counts.
- Lead notes: T10d+ follow-ups. gate-push scope flagged public/notices-view.js: the brief told muse to extract the item-1 helper into notices-view.js but left it out of Files - lead omission, accept. Check: a 200 dismiss with an unparseable body counts as success (refresh + 'notice dismissed'); CSS test fails on an empty rule body; runs older than 14 days dropped, undated kept.
- Also write the verdict file: `{"verdict":"accept|reject","reviewer":"codex/<model>","task":"notices-followups","base":"bac6d5a","head":"6b3fc30",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}` (a reject needs at least one blocking finding; an accept none). Write the verdict from YOUR OWN findings: every finding heading in your report appears in the JSON with the same id and severity; never copy another verdict file.
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/notices-followups-codex-review-2026-11-29.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/notices-followups-codex-review-2026-11-29.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=codex branch=agent/codex/review-notices-followups base=6b3fc30 -->
