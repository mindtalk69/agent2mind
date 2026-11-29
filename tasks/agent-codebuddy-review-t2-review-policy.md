# Task: independent review of codex's t2-review-policy result

Type: review

## Goal
Review branch `agent/codex/t2-review-policy` (head e1d1332, base 09b418c) against its brief `tasks/agent-codex-t2-review-policy.md` (committed on main) and
AGENTS.md "Current direction" (karpathy-guidelines, rule 10). Verdict accept or reject.

Files:
- tasks/reviews/t2-review-policy-codebuddy-review-2026-11-29.md
- tasks/reviews/t2-review-policy-codebuddy-review-2026-11-29.verdict.json

## Classification and review
- Base 09b418c, head e1d1332. Read-only; write only the two report files.

## Scope
- Inspect `git diff 09b418c e1d1332` and surrounding code; run the brief's "How to verify" and `npm test`; report counts.
- Lead notes: Operator decision 2026-11-29: mandatory = every implementation task needs an accepted independent review, a clean verdict accepts, no human approval from the reviewer policy. Check: (1) the plan rule now matches src/assessment.mjs:1172-1177 exactly (automatic = high or security; mandatory = all; review jobs exempt); (2) the CLI fallback when roles.json is missing/unreadable/corrupt: brief requires automatic, never disabled - verify what loadRoles() does on a parse error (does it throw and crash workplan?); (3) test/plan.test.mjs:185 (plan-level humanApprovalRequired at authorize) still holds; (4) no other caller of markTaskAccepted/validatePlan(plan.mjs) silently keeps the old default (server.mjs, assessment.mjs).
- Also write the verdict file: `{"verdict":"accept|reject","reviewer":"codebuddy/<model>","task":"t2-review-policy","base":"09b418c","head":"e1d1332",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}` (a reject needs at least one blocking finding; an accept none). Write the verdict from YOUR OWN findings: every finding heading in your report appears in the JSON with the same id and severity; never copy another verdict file.
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/t2-review-policy-codebuddy-review-2026-11-29.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/t2-review-policy-codebuddy-review-2026-11-29.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=codebuddy branch=agent/codebuddy/review-t2-review-policy base=e1d1332 -->
