# Task: independent review of codex's recovery-report-fix result

Type: review

## Goal
Review branch `agent/codex/recovery-report-fix` (head bd1e614, base 289541a) against its brief `tasks/agent-codex-recovery-report-fix.md` (committed on main) and
AGENTS.md "Current direction" (karpathy-guidelines, rule 10). Verdict accept or reject.

Files:
- tasks/reviews/recovery-report-fix-review-2026-11-28.md
- tasks/reviews/recovery-report-fix-review-2026-11-28.verdict.json

## Classification and review
- Base 289541a, head bd1e614. Read-only; write only the two report files.

## Scope
- Inspect `git diff 289541a bd1e614` and surrounding code; run the brief's "How to verify" and `npm test`; report counts.
- Lead notes: done:true and the notification happen only after decide returns ok with a job; a failed decide blocks the job awaiting-orchestrator with the real error, in both the scheduled (tick step 0) and immediate paths; the reviewer's stale-revision scenario is the regression test; no other behaviour in assessment.mjs changed.
- Also write the verdict file: `{"verdict":"accept|reject","reviewer":"muse/<model>","task":"recovery-report-fix","base":"289541a","head":"bd1e614",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}` (a reject needs at least one blocking finding; an accept none).
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/recovery-report-fix-review-2026-11-28.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/recovery-report-fix-review-2026-11-28.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=muse branch=agent/muse/review-recovery-report-fix base=bd1e614 -->
