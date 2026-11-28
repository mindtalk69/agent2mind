# Task: independent review of codex's completion-ingest result

Type: review

## Goal
Review branch `agent/codex/completion-ingest` (head cb3dd4e, base 64eae64) against its brief `tasks/agent-codex-completion-ingest.md` (committed on main) and
AGENTS.md "Current direction" (karpathy-guidelines, rule 10). Verdict accept or reject.

Files:
- tasks/reviews/completion-ingest-muse-review-2026-11-28.md
- tasks/reviews/completion-ingest-muse-review-2026-11-28.verdict.json

## Classification and review
- Base 64eae64, head cb3dd4e. Read-only; write only the two report files.

## Scope
- Inspect `git diff 64eae64 cb3dd4e` and surrounding code; run the brief's "How to verify" and `npm test`; report counts.
- Lead notes: high impact (2 reviewers): done+exit0+commits>0 -> verifying (+ plan markVerifying) exactly once; done with 0 commits (real case today: codebuddy 429 reported state=done exit=0 commits=0), failed, setup-failed, timeout -> api.failure once with log tail so a 429 classifies as rate_limit; running/unknown -> nothing; idempotent across ticks and concurrent supervisors (the lease comment ~236); no sync child process on the tick path; interaction with T0 drain/kick, T19 recovery and decide guards; no review dispatch or accept added (T27).
- Also write the verdict file: `{"verdict":"accept|reject","reviewer":"muse/<model>","task":"completion-ingest","base":"64eae64","head":"cb3dd4e",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}` (a reject needs at least one blocking finding; an accept none).
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/completion-ingest-muse-review-2026-11-28.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/completion-ingest-muse-review-2026-11-28.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=muse branch=agent/muse/review-completion-ingest base=cb3dd4e -->
