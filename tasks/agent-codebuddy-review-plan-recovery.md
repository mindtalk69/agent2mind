# Task: independent review of codex's plan-recovery result

Type: review

## Goal
Review branch `agent/codex/plan-recovery` (head a0a93e2, base f9ee34a) against its brief `tasks/agent-codex-plan-recovery.md`
and AGENTS.md "Current direction" (karpathy-guidelines rule 10). Verdict accept or reject.

Files:
- tasks/reviews/plan-recovery-review-2026-11-28.md

## Classification and review
- Base f9ee34a, head a0a93e2. Read-only; write only the report.

## Scope
- Inspect `git diff f9ee34a a0a93e2` and surrounding code; run the brief's "How to verify" commands and `npm test`; report counts.
- Lead notes to check (high impact): a plan-backed worker failure reaches exactly one real second dispatch (auto within budget and orchestrator reassign), never two; the third failure returns to the orchestrator; revalidation clears only on a fresh valid assessment; idempotency when the same recovery arrives twice; interaction with the T0 drain/kick and decide guards merged just before; accepted jobs persist acceptedBy/reviewRef; nothing in src/server.mjs or mcp/ changed.
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings (blocking | should-fix | note) with file:line and a concrete scenario.
- [ ] Checks performed, test counts, areas not verified.

## How to verify
```bash
test -s tasks/reviews/plan-recovery-review-2026-11-28.md
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=codebuddy branch=agent/codebuddy/review-plan-recovery base=a0a93e2 -->
