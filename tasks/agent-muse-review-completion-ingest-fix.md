# Task: independent review of codex's completion-ingest-fix result

Type: review

## Goal
Review branch `agent/codex/completion-ingest-fix` (head 3876ab8, base cb3dd4e) against its brief `tasks/agent-codex-completion-ingest-fix.md` (committed on main) and
AGENTS.md "Current direction" (karpathy-guidelines, rule 10). Verdict accept or reject.

Files:
- tasks/reviews/completion-ingest-r2-muse-review-2026-11-28.md
- tasks/reviews/completion-ingest-r2-muse-review-2026-11-28.verdict.json

## Classification and review
- Base cb3dd4e, head 3876ab8. Read-only; write only the two report files.

## Scope
- Inspect `git diff cb3dd4e 3876ab8` and surrounding code; run the brief's "How to verify" and `npm test`; report counts.
- Lead notes: round 2 after dsh REJECT (tasks/reviews/completion-ingest-dsh-review-2026-11-28.md): B1 worker.done registered and recorded through the real recorder; S1 completion claim is a lease, reclaimable after expiry, only the current claim owner persists failure/recovery (race between two supervisors and a restart mid-JEV); S2 a test uses the real normalizeCoordinationEvent; S3 the codebuddy 429 case (done exit0 commits0 + 429 log) classifies as rate_limit; N2 recovery attempts get branch agent/<agent>/<task>-r<hash(failedAttempt)>, first attempt unchanged, and agent-dispatch accepts the new branch. Base for the whole T6 change is 9fd2a43 (main at dispatch); review the full diff 9fd2a43..head too.
- Also write the verdict file: `{"verdict":"accept|reject","reviewer":"muse/<model>","task":"completion-ingest-fix","base":"cb3dd4e","head":"3876ab8",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}` (a reject needs at least one blocking finding; an accept none). Write the verdict from YOUR OWN findings: every finding heading in your report appears in the JSON with the same id and severity; never copy another verdict file.
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/completion-ingest-r2-muse-review-2026-11-28.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/completion-ingest-r2-muse-review-2026-11-28.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=muse branch=agent/muse/review-completion-ingest-fix base=3876ab8 -->
