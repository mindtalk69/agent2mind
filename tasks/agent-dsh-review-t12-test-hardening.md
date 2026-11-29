# Task: independent review of copilot's t12-test-hardening result

Type: review

## Goal
Review branch `agent/copilot/t12-test-hardening` (head b6308ab, base 5a51141) against its brief `tasks/agent-copilot-t12-test-hardening.md` (committed on main) and
AGENTS.md "Current direction" (karpathy-guidelines, rule 10). Verdict accept or reject.

Files:
- tasks/reviews/t12-test-hardening-dsh-review-2026-11-29.md
- tasks/reviews/t12-test-hardening-dsh-review-2026-11-29.verdict.json

## Classification and review
- Base 5a51141, head b6308ab. Read-only; write only the two report files.

## Scope
- Inspect `git diff 5a51141 b6308ab` and surrounding code; run the brief's "How to verify" and `npm test`; report counts.
- Lead notes: Implementer tests 1437/1437. B4 test mocks fs.readFileSync for one path to reach the new-file branch - judge whether that test proves the no-backup branch or only the mock; B3 exact count/mode/content.
- Also write the verdict file: `{"verdict":"accept|reject","reviewer":"dsh/<model>","task":"t12-test-hardening","base":"5a51141","head":"b6308ab",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}` (a reject needs at least one blocking finding; an accept none). Write the verdict from YOUR OWN findings: every finding heading in your report appears in the JSON with the same id and severity; never copy another verdict file.
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/t12-test-hardening-dsh-review-2026-11-29.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/t12-test-hardening-dsh-review-2026-11-29.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=dsh branch=agent/dsh/review-t12-test-hardening base=b6308ab -->
