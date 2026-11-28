# Task: independent review of codex's assessment-reliability result

Type: review

## Goal
Review branch `agent/codex/assessment-reliability` (head 89396fe, base 34fdd29) against its brief `tasks/agent-codex-assessment-reliability.md`
and AGENTS.md "Current direction" (karpathy-guidelines rule 10). Verdict accept or reject.

Files:
- tasks/reviews/assessment-reliability-review-2026-11-28.md

## Classification and review
- Base 34fdd2937cd07fa682fed97f3db64bfe0d9aad95, head 89396fe. Read-only; write only the report.

## Scope
- Inspect `git diff 34fdd29 89396fe` and surrounding code; run the brief's "How to verify" commands and `npm test`; report counts.
- Lead notes to check: one supervisor cycle drains up to each job's local.maxConcurrent without running a job twice (leases, concurrent API calls); kick() during a tick yields exactly one follow-up; budget maxAttempts 2 = two automatic recoveries then orchestrator; decide('accept') guards (allowed states, review reference, hermes* cannot accept, idempotent, event after save) and that no existing caller (hermes-cli, server routes, tests) now breaks; this was first assigned to qwen (2 network failures) then codex.
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings (blocking | should-fix | note) with file:line and a concrete scenario.
- [ ] Checks performed, test counts, areas not verified.

## How to verify
```bash
test -s tasks/reviews/assessment-reliability-review-2026-11-28.md
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=codebuddy branch=agent/codebuddy/review-assessment-reliability base=89396fe -->
