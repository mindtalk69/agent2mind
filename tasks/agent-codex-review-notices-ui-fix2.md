# Task: independent review of muse's notices-ui-fix2 result

Type: review

## Goal
Review branch `agent/muse/notices-ui-fix2` (head a066499, base 61ab8cd) against its brief `tasks/agent-muse-notices-ui-fix2.md` (committed on main) and
AGENTS.md "Current direction" (karpathy-guidelines, rule 10). Verdict accept or reject.

Files:
- tasks/reviews/notices-ui-fix2-codex-review-2026-11-29.md
- tasks/reviews/notices-ui-fix2-codex-review-2026-11-29.verdict.json

## Classification and review
- Base 61ab8cd, head a066499. Read-only; write only the two report files.

## Scope
- Inspect `git diff 61ab8cd a066499` and surrounding code; run the brief's "How to verify" and `npm test`; report counts.
- Lead notes: Round 2: fixes codex B1 (sequence numbers: an older GET never overwrites a newer apply), B2 (ring in Atomic + Neural via their existing agent data + data-atomic-select/data-neural-select), N1 (open details + focus kept on poll), N2 (prototype-safe agentBadges). gate-push scope flagged test/atomic-view.test.mjs and test/neural-view.test.mjs: the brief asked for those tests but the lead left them out of Files - lead's omission, accept. Review only this fix diff; confirm each item; check the B1 rule also holds when the forced fetch fails, and that NOTICES_INFLIGHT handling cannot leave a stuck promise.
- Also write the verdict file: `{"verdict":"accept|reject","reviewer":"codex/<model>","task":"notices-ui-fix2","base":"61ab8cd","head":"a066499",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}` (a reject needs at least one blocking finding; an accept none). Write the verdict from YOUR OWN findings: every finding heading in your report appears in the JSON with the same id and severity; never copy another verdict file.
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/notices-ui-fix2-codex-review-2026-11-29.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/notices-ui-fix2-codex-review-2026-11-29.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=codex branch=agent/codex/review-notices-ui-fix2 base=a066499 -->
