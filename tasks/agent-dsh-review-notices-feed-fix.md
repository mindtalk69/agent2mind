# Task: independent review of codex's notices-feed-fix result

Type: review

## Goal
Review branch `agent/codex/notices-feed-fix` (head 262a0d0, base 5f20fa3) against its brief `tasks/agent-codex-notices-feed-fix.md` (committed on main) and
AGENTS.md "Current direction" (karpathy-guidelines, rule 10). Verdict accept or reject.

Files:
- tasks/reviews/notices-feed-fix-dsh-review-2026-11-29.md
- tasks/reviews/notices-feed-fix-dsh-review-2026-11-29.verdict.json

## Classification and review
- Base c407b50, head 262a0d0. Read-only; write only the two report files.

## Scope
- Inspect `git diff 5f20fa3 262a0d0` and surrounding code; run the brief's "How to verify" and `npm test`; report counts.
- Lead notes: Full review of T10d part a (dsh replaces codebuddy, rate limited): base 5f20fa3 = before the feature, head 262a0d0 = feature + fix for muse S1. Briefs: tasks/agent-codex-notices-feed.md and tasks/agent-codex-notices-feed-fix.md. gate-push scope escalation on the new files is the known (new file) false positive. Lead ran it on this host: 19 notices, unread 7 (12 newest audits, 7 failures). Check auth of POST /api/notices/dismiss (global authorized() gate + same-origin), no balance numbers, log tails classified only, done/0-commit provider refusals included, newest audit per project, dismiss store 600 (lead adds readable exemption + gitignore at merge).
- Also write the verdict file: `{"verdict":"accept|reject","reviewer":"dsh/<model>","task":"notices-feed-fix","base":"5f20fa3","head":"262a0d0",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}` (a reject needs at least one blocking finding; an accept none). Write the verdict from YOUR OWN findings: every finding heading in your report appears in the JSON with the same id and severity; never copy another verdict file.
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/notices-feed-fix-dsh-review-2026-11-29.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/notices-feed-fix-dsh-review-2026-11-29.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=dsh branch=agent/dsh/review-notices-feed-fix base=262a0d0 -->
