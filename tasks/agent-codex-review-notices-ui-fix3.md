# Task: independent review of muse's notices-ui-fix3 result

Type: review

## Goal
Review branch `agent/muse/notices-ui-fix3` (head a733679, base a066499) against its brief `tasks/agent-muse-notices-ui-fix3.md` (committed on main) and
AGENTS.md "Current direction" (karpathy-guidelines, rule 10). Verdict accept or reject.

Files:
- tasks/reviews/notices-ui-fix3-codex-review-2026-11-29.md
- tasks/reviews/notices-ui-fix3-codex-review-2026-11-29.verdict.json

## Classification and review
- Base a066499, head a733679. Read-only; write only the two report files.

## Scope
- Inspect `git diff a066499 a733679` and surrounding code; run the brief's "How to verify" and `npm test`; report counts.
- Lead notes: Round 3 (last): fixes your round-2 items - codex B1 (dismiss floor: NOTICES_FLOOR=++NOTICES_SEQ on POST success; shouldApply(seq, applied, floor)), B3/dsh N4 (inflight promise registered before request code runs), dsh B2 (Neural cached def synced via NEURAL_CTRL.syncAlerts), B2b/codex B2 (Atomic __idle overflow ringed from data-overflow-ids), N1 (summary focus via data-focus-key), N3/S1 (unused helpers removed; tests assert real marking). gate-push accepts; npm test 1339/1339. Review only this fix diff; confirm each id; check the tests really fail without the marking.
- Also write the verdict file: `{"verdict":"accept|reject","reviewer":"codex/<model>","task":"notices-ui-fix3","base":"a066499","head":"a733679",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}` (a reject needs at least one blocking finding; an accept none). Write the verdict from YOUR OWN findings: every finding heading in your report appears in the JSON with the same id and severity; never copy another verdict file.
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/notices-ui-fix3-codex-review-2026-11-29.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/notices-ui-fix3-codex-review-2026-11-29.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=codex branch=agent/codex/review-notices-ui-fix3 base=a733679 -->
