# Task: independent review of codex's notices-feed result

Type: review

## Goal
Review branch `agent/codex/notices-feed` (head c407b50, base 5f20fa3) against its brief `tasks/agent-codex-notices-feed.md` (committed on main) and
AGENTS.md "Current direction" (karpathy-guidelines, rule 10). Verdict accept or reject.

Files:
- tasks/reviews/notices-feed-codebuddy-review-2026-11-28.md
- tasks/reviews/notices-feed-codebuddy-review-2026-11-28.verdict.json

## Classification and review
- Base 5f20fa3, head c407b50. Read-only; write only the two report files.

## Scope
- Inspect `git diff 5f20fa3 c407b50` and surrounding code; run the brief's "How to verify" and `npm test`; report counts.
- Lead notes: T10d part a. gate-push escalated scope only: the two files are listed in the brief with "(new file)" - lead judged false positive, confirm. Lead ran collectNotices on this host: 55 notices, unread 51 - 48 are fleet-audit reports (incl. 36 duplicates from the 2026-11-28 double-run bug), 7 failures (2 Hermes-held high, 5 old failed worktrees). Lead questions: (1) should the feed keep only the newest fleet-audit notice per project (and should audit notices count as unread)? say should-fix if yes; (2) /api/notices/dismiss does its own same-origin check - does it match the auth (A2M_TOKEN / loopback) the neighbouring POST routes get, or is a global gate applied earlier in the handler?; (3) the dismiss store data/notices-state.json is 600: lead will add the readable-test exemption + .gitignore at merge (do not flag); (4) titles carry no balance numbers; (5) log tails are classified only (160-char signal), nothing else from the log is returned.
- Also write the verdict file: `{"verdict":"accept|reject","reviewer":"codebuddy/<model>","task":"notices-feed","base":"5f20fa3","head":"c407b50",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}` (a reject needs at least one blocking finding; an accept none). Write the verdict from YOUR OWN findings: every finding heading in your report appears in the JSON with the same id and severity; never copy another verdict file.
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/notices-feed-codebuddy-review-2026-11-28.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/notices-feed-codebuddy-review-2026-11-28.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=codebuddy branch=agent/codebuddy/review-notices-feed base=c407b50 -->
