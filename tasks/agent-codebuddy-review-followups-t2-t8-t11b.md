# Task: independent review of codex's followups-t2-t8-t11b result

Type: review

## Goal
Review branch `agent/codex/followups-t2-t8-t11b` (head 6a3df21, base c481399) against its brief `tasks/agent-codex-followups-t2-t8-t11b.md` (committed on main) and
AGENTS.md "Current direction" (karpathy-guidelines, rule 10). Verdict accept or reject.

Files:
- tasks/reviews/followups-t2-t8-t11b-codebuddy-review-2026-11-29.md
- tasks/reviews/followups-t2-t8-t11b-codebuddy-review-2026-11-29.verdict.json

## Classification and review
- Base c481399, head 6a3df21. Read-only; write only the two report files.

## Scope
- Inspect `git diff c481399 6a3df21` and surrounding code; run the brief's "How to verify" and `npm test`; report counts.
- Lead notes: Check: (1) resolveField now sets expiresAt to the LATEST expiry among non-stale agreeing origins (before: earliest of all) - is that a behaviour change beyond the brief for fields with no stale origin at all (two fresh sources, one expiring soon)? does it hide expiry of the shorter-lived source in a way that matters (freshness/stale flags downstream, adviseWorkers halving)? (2) markDispatched resets an existing review:<id> task to queued even if that review task is currently dispatched/running for the previous attempt - what happens to that running review job (assessment review gate) and is that acceptable? (3) review tasks skip the mismatch check; one unknown finding per task; (4) tests cover each item.
- Also write the verdict file: `{"verdict":"accept|reject","reviewer":"codebuddy/<model>","task":"followups-t2-t8-t11b","base":"c481399","head":"6a3df21",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}` (a reject needs at least one blocking finding; an accept none). Write the verdict from YOUR OWN findings: every finding heading in your report appears in the JSON with the same id and severity; never copy another verdict file.
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/followups-t2-t8-t11b-codebuddy-review-2026-11-29.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/followups-t2-t8-t11b-codebuddy-review-2026-11-29.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=codebuddy branch=agent/codebuddy/review-followups-t2-t8-t11b base=6a3df21 -->
