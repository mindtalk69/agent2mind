# Task: independent review of codex's review-gate result

Type: review

## Goal
Review branch `agent/codex/review-gate` (head 7c7d9b9, base 9726d23) against its brief `tasks/agent-codex-review-gate.md` (committed on main) and
AGENTS.md "Current direction" (karpathy-guidelines, rule 10). Verdict accept or reject.

Files:
- tasks/reviews/review-gate-muse-review-2026-11-28.md
- tasks/reviews/review-gate-muse-review-2026-11-28.verdict.json

## Classification and review
- Base 9726d23, head 7c7d9b9. Read-only; write only the two report files.

## Scope
- Inspect `git diff 9726d23 7c7d9b9` and surrounding code; run the brief's "How to verify" and `npm test`; report counts.
- Lead notes: high impact (closes the loop): policy modes disabled/advisory/automatic/mandatory exactly as the brief; implementer never reviews; 2 reviewers for high impact/security; review tasks dispatched once (idempotent across ticks/restarts); accept only when every verdict is valid, consistent with its report and isCleanAccept, via decide('accept') with a review reference; reject/invalid/inconsistent/missing/failed review -> awaiting-orchestrator with reasons; accept never merges or pushes; roles.json reviewer (provider/model, no agent id) mapped to a lane; no sync child process added on the tick path (defaultDispatch keeps its old sync fallback, now with an async exec option); interaction with T6 ingestion, T19 recovery and T0 drain.
- Also write the verdict file: `{"verdict":"accept|reject","reviewer":"muse/<model>","task":"review-gate","base":"9726d23","head":"7c7d9b9",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}` (a reject needs at least one blocking finding; an accept none). Write the verdict from YOUR OWN findings: every finding heading in your report appears in the JSON with the same id and severity; never copy another verdict file.
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/review-gate-muse-review-2026-11-28.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/review-gate-muse-review-2026-11-28.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=muse branch=agent/muse/review-review-gate base=7c7d9b9 -->
