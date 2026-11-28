# Task: independent review of codex's review-gate-fix result

Type: review

## Goal
Review branch `agent/codex/review-gate-fix` (head 74415b6, base 7c7d9b9) against its brief `tasks/agent-codex-review-gate-fix.md` (committed on main) and
AGENTS.md "Current direction" (karpathy-guidelines, rule 10). Verdict accept or reject.

Files:
- tasks/reviews/review-gate-r2-muse-review-2026-11-28.md
- tasks/reviews/review-gate-r2-muse-review-2026-11-28.verdict.json

## Classification and review
- Base 7c7d9b9, head 74415b6. Read-only; write only the two report files.

## Scope
- Inspect `git diff 7c7d9b9 74415b6` and surrounding code; run the brief's "How to verify" and `npm test`; report counts.
- Lead notes: round 2 after dsh REJECT (tasks/reviews/review-gate-dsh-review-2026-11-28.md): B1 verdict bound to the reviewed implementation head/base, report path unique per attempt, stale same-day reuse rejected; B2 reviewer pool uses the same eligibility as dispatch (caps.policy.rules.review), agy/opencode not picked when excluded; S1 heading severity exact; S2 unparseable findings content fails closed; N1 re-read before blocking; N2 id-shaped check bullets not findings; muse N1 advisory+unreadable fleet reported; muse N2 partial shortfall dispatches available reviews then blocks. Review the full T27 diff 9726d23..head as well. roles.json now: reviewer native/hy3 (codebuddy), policy mandatory.
- Also write the verdict file: `{"verdict":"accept|reject","reviewer":"muse/<model>","task":"review-gate-fix","base":"7c7d9b9","head":"74415b6",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}` (a reject needs at least one blocking finding; an accept none). Write the verdict from YOUR OWN findings: every finding heading in your report appears in the JSON with the same id and severity; never copy another verdict file.
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/review-gate-r2-muse-review-2026-11-28.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/review-gate-r2-muse-review-2026-11-28.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=muse branch=agent/muse/review-review-gate-fix base=74415b6 -->
