# Task: independent review of muse's notices-ui-fix result

Type: review

## Goal
Review branch `agent/muse/notices-ui-fix` (head 61ab8cd, base ed9cff2) against its brief `tasks/agent-muse-notices-ui-fix.md` (committed on main) and
AGENTS.md "Current direction" (karpathy-guidelines, rule 10). Verdict accept or reject.

Files:
- tasks/reviews/notices-ui-fix-codex-review-2026-11-29.md
- tasks/reviews/notices-ui-fix-codex-review-2026-11-29.verdict.json

## Classification and review
- Base 1005791, head 61ab8cd. Read-only; write only the two report files.

## Scope
- Inspect `git diff ed9cff2 61ab8cd` and surrounding code; run the brief's "How to verify" and `npm test`; report counts.
- Lead notes: Full review of T10d part b (codebuddy rate limited until 13:02 WIB): base ed9cff2 = before the feature; briefs tasks/agent-muse-notices-ui.md and tasks/agent-muse-notices-ui-fix.md (lead found before review that dismissed notices stayed visible - API had no dismissed flag; fixed: collectNotices sets dismissed, view hides them). gate-push scope escalation on the two new files is the known (new file) false positive. Lead checked: npm test 1326/1326; on a spare port index serves #notices-btn/#notices-pop and notices-view.js (200), /api/notices notices all carry dismissed booleans. muse did not draw the from->to move line (no reusable agent-to-agent edge helper; brief allowed skipping) - confirm that is true. Check: every notice string escaped (title, project, branch, kind) in panel, Fleet pill (also the in-place paint path) and aria-labels; 60 s poll only while visible; click handler does not swallow other clicks; dark/light tokens.
- Also write the verdict file: `{"verdict":"accept|reject","reviewer":"codex/<model>","task":"notices-ui-fix","base":"ed9cff2","head":"61ab8cd",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}` (a reject needs at least one blocking finding; an accept none). Write the verdict from YOUR OWN findings: every finding heading in your report appears in the JSON with the same id and severity; never copy another verdict file.
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/notices-ui-fix-codex-review-2026-11-29.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/notices-ui-fix-codex-review-2026-11-29.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=codex branch=agent/codex/review-notices-ui-fix base=61ab8cd -->
