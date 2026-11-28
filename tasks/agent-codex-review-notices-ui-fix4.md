# Task: independent review of muse's notices-ui-fix4 result

Type: review

## Goal
Review branch `agent/muse/notices-ui-fix4` (head 979d1c9, base a733679) against its brief `tasks/agent-muse-notices-ui-fix4.md` (committed on main) and
AGENTS.md "Current direction" (karpathy-guidelines, rule 10). Verdict accept or reject.

Files:
- tasks/reviews/notices-ui-fix4-codex-review-2026-11-29.md
- tasks/reviews/notices-ui-fix4-codex-review-2026-11-29.verdict.json

## Classification and review
- Base a733679, head 979d1c9. Read-only; write only the two report files.

## Scope
- Inspect `git diff a733679 979d1c9` and surrounding code; run the brief's "How to verify" and `npm test`; report counts.
- Lead notes: Round 4 (final before escalation): fixes your round-3 items - floor raised right after r.ok before the body (codex B1, dsh B1-window); .atomic-overflow.has-notice-alert ring CSS light+dark (codex B2, dsh B2b); overflow title/aria-label refreshed on live polls (codex B4, dsh B2b-live); Neural syncAlerts includes role nodes (codex B5); tests behavioural, exact id match (codex S1, S2). gate-push accepts; npm test 1342/1342. Review only this fix diff; reject only for a real, user-visible or correctness defect introduced or left unfixed from your round-3 list - new nice-to-haves go in as notes.
- Also write the verdict file: `{"verdict":"accept|reject","reviewer":"codex/<model>","task":"notices-ui-fix4","base":"a733679","head":"979d1c9",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}` (a reject needs at least one blocking finding; an accept none). Write the verdict from YOUR OWN findings: every finding heading in your report appears in the JSON with the same id and severity; never copy another verdict file.
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/notices-ui-fix4-codex-review-2026-11-29.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/notices-ui-fix4-codex-review-2026-11-29.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=codex branch=agent/codex/review-notices-ui-fix4 base=979d1c9 -->
