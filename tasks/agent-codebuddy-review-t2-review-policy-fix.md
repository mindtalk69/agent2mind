# Task: independent review of codex's t2-review-policy-fix result

Type: review

## Goal
Review branch `agent/codex/t2-review-policy-fix` (head 359306b, base e1d1332) against its brief `tasks/agent-codex-t2-review-policy-fix.md` (committed on main) and
AGENTS.md "Current direction" (karpathy-guidelines, rule 10). Verdict accept or reject.

Files:
- tasks/reviews/t2-review-policy-fix-codebuddy-review-2026-11-29.md
- tasks/reviews/t2-review-policy-fix-codebuddy-review-2026-11-29.verdict.json

## Classification and review
- Base e1d1332, head 359306b. Read-only; write only the two report files.

## Scope
- Inspect `git diff e1d1332 359306b` and surrounding code; run the brief's "How to verify" and `npm test`; report counts.
- Lead notes: Round 2 of T2. Round 1: dsh S1 (re-dispatch kept old review under mandatory), dsh N1 (README/GUIDE), codebuddy N1 (corrupt roles test). Check: (1) markDispatched clears task.reviewer on every new attempt - but does a DUPLICATE dispatch of the same attempt (result.duplicate, same attemptId) now wipe a review recorded after the first dispatch? trace the duplicate path in markDispatched; (2) requiresReview is the single rule used by reviewError and markDispatched and matches assessment.mjs:1175-1176; (3) assessment.mjs change is only the reviewerPolicy argument; (4) docs wording; (5) corrupt roles.json test. Review the cumulative diff from the round-1 base too: git diff $(cat /srv/orca/briefs/agent2mind/codex-t2-review-policy.base) HEAD.
- Also write the verdict file: `{"verdict":"accept|reject","reviewer":"codebuddy/<model>","task":"t2-review-policy-fix","base":"e1d1332","head":"359306b",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}` (a reject needs at least one blocking finding; an accept none). Write the verdict from YOUR OWN findings: every finding heading in your report appears in the JSON with the same id and severity; never copy another verdict file.
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/t2-review-policy-fix-codebuddy-review-2026-11-29.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/t2-review-policy-fix-codebuddy-review-2026-11-29.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=codebuddy branch=agent/codebuddy/review-t2-review-policy-fix base=359306b -->
