# Task: independent review of muse's fleet-live-test result

Type: review

## Goal
Review branch `agent/muse/fleet-live-test` (head 2d12b87, base ae42d1b) against its brief `tasks/agent-muse-fleet-live-test.md` (committed on main) and
AGENTS.md "Current direction" (karpathy-guidelines, rule 10). Verdict accept or reject.

Files:
- tasks/reviews/fleet-live-test-dsh-review-2026-11-29.md
- tasks/reviews/fleet-live-test-dsh-review-2026-11-29.verdict.json

## Classification and review
- Base ae42d1b, head 2d12b87. Read-only; write only the two report files.

## Scope
- Inspect `git diff ae42d1b 2d12b87` and surrounding code; run the brief's "How to verify" and `npm test`; report counts.
- Lead notes: Implementer 1512/1512; gate scope escalation = new test file (known false positive). Check: the Fleet card object 'a' at the card-actions line really carries runTemplate from the scan (is it the scan agent or a merged/derived card object? if derived, the Test button may never show); confirm() before any live POST; body exactly {"live":true}; VERIFY_GEN guard kept on both paths; load(true) after pass only; output snippet escaped; no Live test for branch agents; static Verify unchanged. Do NOT click Live test against a real agent (it sends a real prompt) - use a stub or reason from code.
- Also write the verdict file: `{"verdict":"accept|reject","reviewer":"dsh/<model>","task":"fleet-live-test","base":"ae42d1b","head":"2d12b87",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}` (a reject needs at least one blocking finding; an accept none). Write the verdict from YOUR OWN findings: every finding heading in your report appears in the JSON with the same id and severity; never copy another verdict file.
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/fleet-live-test-dsh-review-2026-11-29.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/fleet-live-test-dsh-review-2026-11-29.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=dsh branch=agent/dsh/review-fleet-live-test base=2d12b87 -->
